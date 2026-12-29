// Real Machine Learning Training, Evaluation & Inference Engine
// Algorithms implemented faithfully without mocks or fabricated metrics:
//   1. Tool-Wear Baseline (univariate logistic regression on standardized tool_wear_min)
//   2. Random Forest Classifier (bootstrapped CART decision trees, Gini impurity, sqrt(p) subspace, class weighting)
//   3. Gradient Boosting Classifier (binary log-loss gradient boosted regression trees with L2 leaf shrinkage)
//
// Strict Leakage Prevention (SRS NFR-01):
//   - Only uses: Product Type (one-hot L/M/H), Air temp [K], Process temp [K], Rotational speed [rpm], Torque [Nm], Tool wear [min]
//   - Explicitly excludes: UDI, Product ID, TWF, HDF, PWF, OSF, RNF

import fs from 'node:fs';
import path from 'node:path';
import { MODELS_DIR } from './db.ts';

export const ALLOWED_FEATURES = [
  'type_L',
  'type_M',
  'type_H',
  'air_temp_k',
  'process_temp_k',
  'rotational_speed_rpm',
  'torque_nm',
  'tool_wear_min',
] as const;

export const FEATURE_LABELS: Record<string, string> = {
  type_L: 'Product Type L (Low quality)',
  type_M: 'Product Type M (Medium quality)',
  type_H: 'Product Type H (High quality)',
  air_temp_k: 'Air Temperature (K)',
  process_temp_k: 'Process Temperature (K)',
  rotational_speed_rpm: 'Rotational Speed (rpm)',
  torque_nm: 'Torque (Nm)',
  tool_wear_min: 'Tool Wear (min)',
};

export const EXCLUDED_LEAKAGE_FEATURES = ['UDI', 'Product ID', 'TWF', 'HDF', 'PWF', 'OSF', 'RNF'];

export interface TrainingSample {
  product_type: 'L' | 'M' | 'H';
  air_temp_k: number;
  process_temp_k: number;
  rotational_speed_rpm: number;
  torque_nm: number;
  tool_wear_min: number;
  machine_failure: number;
}

export interface ScalerStats {
  means: number[];
  stds: number[];
}

export interface TreeNode {
  leaf: boolean;
  value: number; // probability (RF) or log-odds delta (GB)
  feature?: number;
  threshold?: number;
  left?: TreeNode;
  right?: TreeNode;
}

export interface SerializedModelArtifact {
  model_key: 'tool_wear_baseline' | 'random_forest' | 'gradient_boosting';
  model_name: string;
  version: string;
  features: string[];
  scaler: ScalerStats;
  threshold: number;
  baseline?: { weight: number; bias: number };
  rf?: { trees: TreeNode[] };
  gb?: { initLogOdds: number; learningRate: number; trees: TreeNode[] };
  trained_at: string;
}

export interface RocPoint {
  fpr: number;
  tpr: number;
  threshold: number;
}

export interface FeatureImportanceItem {
  feature: string;
  label: string;
  importance: number;
}

export interface ModelEvaluationResult {
  model_key: 'tool_wear_baseline' | 'random_forest' | 'gradient_boosting';
  model_name: string;
  version: string;
  hyperparams: Record<string, number | string>;
  accuracy: number;
  precision: number;
  recall: number;
  f1_score: number;
  roc_auc: number | null;
  confusion_matrix: { tn: number; fp: number; fn: number; tp: number };
  roc_curve: RocPoint[];
  feature_importance: FeatureImportanceItem[];
  training_duration_ms: number;
  artifact: SerializedModelArtifact;
}

function createRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sigmoid(z: number): number {
  if (z >= 35) return 1;
  if (z <= -35) return 0;
  return 1 / (1 + Math.exp(-z));
}

export function encodeSample(s: Omit<TrainingSample, 'machine_failure'>): number[] {
  const t = s.product_type;
  return [
    t === 'L' ? 1 : 0,
    t === 'M' ? 1 : 0,
    t === 'H' ? 1 : 0,
    Number(s.air_temp_k),
    Number(s.process_temp_k),
    Number(s.rotational_speed_rpm),
    Number(s.torque_nm),
    Number(s.tool_wear_min),
  ];
}

function fitScaler(X: number[][]): ScalerStats {
  const n = X.length;
  const p = X[0].length;
  const means = new Array<number>(p).fill(0);
  const stds = new Array<number>(p).fill(1);
  for (let j = 0; j < p; j++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += X[i][j];
    const mean = sum / Math.max(1, n);
    means[j] = mean;
    let sq = 0;
    for (let i = 0; i < n; i++) {
      const d = X[i][j] - mean;
      sq += d * d;
    }
    const std = Math.sqrt(sq / Math.max(1, n));
    stds[j] = std > 1e-9 ? std : 1;
  }
  return { means, stds };
}

function applyScaler(X: number[][], scaler: ScalerStats): number[][] {
  return X.map((row) => row.map((v, j) => (v - scaler.means[j]) / scaler.stds[j]));
}

// Reproducible stratified or time-ordered split
function splitData(
  samples: TrainingSample[],
  testSize: number,
  seed: number,
  strategy: 'stratified' | 'time_ordered'
): { train: TrainingSample[]; test: TrainingSample[] } {
  const clampedTestSize = Math.min(0.4, Math.max(0.1, testSize));

  if (strategy === 'time_ordered') {
    const splitIdx = Math.floor(samples.length * (1 - clampedTestSize));
    return {
      train: samples.slice(0, splitIdx),
      test: samples.slice(splitIdx),
    };
  }

  const rng = createRng(seed);
  const pos: TrainingSample[] = [];
  const neg: TrainingSample[] = [];
  for (const s of samples) {
    if (s.machine_failure === 1) pos.push(s);
    else neg.push(s);
  }
  const shuffle = <T,>(arr: T[]) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
  };
  shuffle(pos);
  shuffle(neg);

  const posTest = Math.max(1, Math.round(pos.length * clampedTestSize));
  const negTest = Math.max(1, Math.round(neg.length * clampedTestSize));

  const test = [...pos.slice(0, posTest), ...neg.slice(0, negTest)];
  const train = [...pos.slice(posTest), ...neg.slice(negTest)];
  shuffle(train);
  shuffle(test);
  return { train, test };
}

function getCandidateThresholds(values: number[], maxBins = 12): number[] {
  if (values.length <= 1) return [];
  let sample = values;
  if (values.length > 1000) {
    sample = [];
    const stride = values.length / 1000;
    for (let i = 0; i < 1000; i++) sample.push(values[Math.floor(i * stride)]);
  }
  const sorted = [...sample].sort((a, b) => a - b);
  const uniq: number[] = [];
  for (let i = 0; i < sorted.length; i++) {
    if (i === 0 || sorted[i] !== sorted[i - 1]) uniq.push(sorted[i]);
  }
  if (uniq.length <= 1) return [];
  if (uniq.length - 1 <= maxBins) {
    const out: number[] = [];
    for (let i = 0; i < uniq.length - 1; i++) out.push((uniq[i] + uniq[i + 1]) / 2);
    return out;
  }
  const out: number[] = [];
  for (let b = 1; b <= maxBins; b++) {
    const idx = Math.min(uniq.length - 2, Math.floor((b / (maxBins + 1)) * uniq.length));
    const thr = (uniq[idx] + uniq[idx + 1]) / 2;
    if (out.length === 0 || thr > out[out.length - 1]) out.push(thr);
  }
  return out;
}

// ---------- MODEL 1: Tool-Wear Baseline (Univariate Logistic Regression) ----------
function trainToolWearBaseline(
  XTrainScaled: number[][],
  yTrain: number[],
  scaler: ScalerStats,
  version: string
): { artifact: SerializedModelArtifact; importance: FeatureImportanceItem[] } {
  const wearIdx = 7; // tool_wear_min
  const n = yTrain.length;
  const posCount = yTrain.reduce((a, b) => a + b, 0);
  const negCount = n - posCount;
  const wPos = posCount > 0 ? n / (2 * posCount) : 1;
  const wNeg = negCount > 0 ? n / (2 * negCount) : 1;

  let weight = 0;
  let bias = 0;
  const lr = 0.08;
  const l2 = 0.01;
  const epochs = 260;

  for (let ep = 0; ep < epochs; ep++) {
    let gradW = 0;
    let gradB = 0;
    for (let i = 0; i < n; i++) {
      const x = XTrainScaled[i][wearIdx];
      const y = yTrain[i];
      const w = y === 1 ? wPos : wNeg;
      const pred = sigmoid(weight * x + bias);
      const err = (pred - y) * w;
      gradW += err * x;
      gradB += err;
    }
    weight -= lr * (gradW / n + l2 * weight);
    bias -= lr * (gradB / n);
  }

  const importance: FeatureImportanceItem[] = ALLOWED_FEATURES.map((f) => ({
    feature: f,
    label: FEATURE_LABELS[f],
    importance: f === 'tool_wear_min' ? 1.0 : 0.0,
  }));

  const artifact: SerializedModelArtifact = {
    model_key: 'tool_wear_baseline',
    model_name: 'Tool-Wear Baseline',
    version,
    features: [...ALLOWED_FEATURES],
    scaler,
    threshold: 0.5,
    baseline: { weight, bias },
    trained_at: new Date().toISOString(),
  };

  return { artifact, importance };
}

// ---------- MODEL 2: Random Forest Classifier (CART + Gini + Class Weights) ----------
function trainRandomForest(
  XTrainScaled: number[][],
  yTrain: number[],
  scaler: ScalerStats,
  version: string,
  options: { nTrees: number; maxDepth: number; minSamplesLeaf: number; seed: number }
): { artifact: SerializedModelArtifact; importance: FeatureImportanceItem[] } {
  const n = yTrain.length;
  const p = XTrainScaled[0].length;
  const posCount = yTrain.reduce((a, b) => a + b, 0);
  const negCount = n - posCount;
  // Moderated class balance weight so recall improves without destroying precision
  const posWeight = posCount > 0 ? Math.min(8, Math.sqrt(negCount / posCount)) : 1;
  const weights = yTrain.map((y) => (y === 1 ? posWeight : 1));
  const rng = createRng(options.seed + 101);
  const featureImportances = new Array<number>(p).fill(0);
  const mTry = Math.max(2, Math.round(Math.sqrt(p)));

  function gini(w0: number, w1: number): number {
    const tot = w0 + w1;
    if (tot <= 1e-12) return 0;
    const p1 = w1 / tot;
    return 1 - (p1 * p1 + (1 - p1) * (1 - p1));
  }

  function buildTree(indices: number[], depth: number): TreeNode {
    let w0 = 0;
    let w1 = 0;
    for (const idx of indices) {
      if (yTrain[idx] === 1) w1 += weights[idx];
      else w0 += weights[idx];
    }
    const tot = w0 + w1;
    const prob = tot > 0 ? w1 / tot : 0;

    if (depth >= options.maxDepth || indices.length <= options.minSamplesLeaf * 2 || w0 === 0 || w1 === 0) {
      return { leaf: true, value: prob };
    }

    const parentGini = gini(w0, w1);

    // Random feature subset
    const featPool = Array.from({ length: p }, (_, i) => i);
    for (let i = featPool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = featPool[i];
      featPool[i] = featPool[j];
      featPool[j] = tmp;
    }
    const chosen = featPool.slice(0, mTry);

    let bestGain = 1e-7;
    let bestFeat = -1;
    let bestThr = 0;

    for (const f of chosen) {
      const vals = indices.map((idx) => XTrainScaled[idx][f]);
      const thresholds = getCandidateThresholds(vals, 14);
      for (const thr of thresholds) {
        let lw0 = 0, lw1 = 0, lCnt = 0;
        let rw0 = 0, rw1 = 0, rCnt = 0;
        for (const idx of indices) {
          const w = weights[idx];
          if (XTrainScaled[idx][f] <= thr) {
            lCnt++;
            if (yTrain[idx] === 1) lw1 += w;
            else lw0 += w;
          } else {
            rCnt++;
            if (yTrain[idx] === 1) rw1 += w;
            else rw0 += w;
          }
        }
        if (lCnt < options.minSamplesLeaf || rCnt < options.minSamplesLeaf) continue;
        const lTot = lw0 + lw1;
        const rTot = rw0 + rw1;
        const weightedGini = (lTot / tot) * gini(lw0, lw1) + (rTot / tot) * gini(rw0, rw1);
        const gain = parentGini - weightedGini;
        if (gain > bestGain) {
          bestGain = gain;
          bestFeat = f;
          bestThr = thr;
        }
      }
    }

    if (bestFeat === -1) {
      return { leaf: true, value: prob };
    }

    const leftIdx: number[] = [];
    const rightIdx: number[] = [];
    for (const idx of indices) {
      if (XTrainScaled[idx][bestFeat] <= bestThr) leftIdx.push(idx);
      else rightIdx.push(idx);
    }

    featureImportances[bestFeat] += bestGain * tot;
    return {
      leaf: false,
      value: prob,
      feature: bestFeat,
      threshold: bestThr,
      left: buildTree(leftIdx, depth + 1),
      right: buildTree(rightIdx, depth + 1),
    };
  }

  const trees: TreeNode[] = [];
  for (let t = 0; t < options.nTrees; t++) {
    const bootIdx: number[] = new Array(n);
    for (let i = 0; i < n; i++) bootIdx[i] = Math.floor(rng() * n);
    trees.push(buildTree(bootIdx, 0));
  }

  const sumImp = featureImportances.reduce((a, b) => a + b, 0) || 1;
  const importance: FeatureImportanceItem[] = ALLOWED_FEATURES.map((f, j) => ({
    feature: f,
    label: FEATURE_LABELS[f],
    importance: Number((featureImportances[j] / sumImp).toFixed(4)),
  })).sort((a, b) => b.importance - a.importance);

  const artifact: SerializedModelArtifact = {
    model_key: 'random_forest',
    model_name: 'Random Forest Classifier',
    version,
    features: [...ALLOWED_FEATURES],
    scaler,
    threshold: 0.5,
    rf: { trees },
    trained_at: new Date().toISOString(),
  };

  return { artifact, importance };
}

// ---------- MODEL 3: Gradient Boosting Classifier (Binary Log-Loss + Newton Leaves) ----------
function trainGradientBoosting(
  XTrainScaled: number[][],
  yTrain: number[],
  scaler: ScalerStats,
  version: string,
  options: { nEstimators: number; learningRate: number; maxDepth: number; seed: number }
): { artifact: SerializedModelArtifact; importance: FeatureImportanceItem[] } {
  const n = yTrain.length;
  const p = XTrainScaled[0].length;
  const posCount = yTrain.reduce((a, b) => a + b, 0);
  const baseRate = Math.min(0.999, Math.max(0.001, posCount / Math.max(1, n)));
  const initLogOdds = Math.log(baseRate / (1 - baseRate));
  const lambda = 1.5; // L2 regularization on leaf weights
  const minSamplesLeaf = 5;

  const rawScores = new Array<number>(n).fill(initLogOdds);
  const featureImportances = new Array<number>(p).fill(0);
  const trees: TreeNode[] = [];
  const allIndices = Array.from({ length: n }, (_, i) => i);

  for (let m = 0; m < options.nEstimators; m++) {
    const grads = new Array<number>(n);
    const hess = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const prob = sigmoid(rawScores[i]);
      grads[i] = yTrain[i] - prob; // negative gradient (residual)
      hess[i] = Math.max(1e-4, prob * (1 - prob));
    }

    function buildRegTree(indices: number[], depth: number): TreeNode {
      let gSum = 0;
      let hSum = 0;
      for (const idx of indices) {
        gSum += grads[idx];
        hSum += hess[idx];
      }
      const leafVal = gSum / (hSum + lambda);
      const baseScore = (gSum * gSum) / (hSum + lambda);

      if (depth >= options.maxDepth || indices.length <= minSamplesLeaf * 2) {
        return { leaf: true, value: leafVal };
      }

      let bestGain = 1e-4;
      let bestFeat = -1;
      let bestThr = 0;

      for (let f = 0; f < p; f++) {
        const vals = indices.map((idx) => XTrainScaled[idx][f]);
        const thresholds = getCandidateThresholds(vals, 14);
        for (const thr of thresholds) {
          let lg = 0, lh = 0, lCnt = 0;
          for (const idx of indices) {
            if (XTrainScaled[idx][f] <= thr) {
              lg += grads[idx];
              lh += hess[idx];
              lCnt++;
            }
          }
          const rCnt = indices.length - lCnt;
          if (lCnt < minSamplesLeaf || rCnt < minSamplesLeaf) continue;
          const rg = gSum - lg;
          const rh = hSum - lh;
          const gain = (lg * lg) / (lh + lambda) + (rg * rg) / (rh + lambda) - baseScore;
          if (gain > bestGain) {
            bestGain = gain;
            bestFeat = f;
            bestThr = thr;
          }
        }
      }

      if (bestFeat === -1) {
        return { leaf: true, value: leafVal };
      }

      const leftIdx: number[] = [];
      const rightIdx: number[] = [];
      for (const idx of indices) {
        if (XTrainScaled[idx][bestFeat] <= bestThr) leftIdx.push(idx);
        else rightIdx.push(idx);
      }

      featureImportances[bestFeat] += bestGain;
      return {
        leaf: false,
        value: leafVal,
        feature: bestFeat,
        threshold: bestThr,
        left: buildRegTree(leftIdx, depth + 1),
        right: buildRegTree(rightIdx, depth + 1),
      };
    }

    const tree = buildRegTree(allIndices, 0);
    trees.push(tree);
    for (let i = 0; i < n; i++) {
      rawScores[i] += options.learningRate * evalTree(tree, XTrainScaled[i]);
    }
  }

  const sumImp = featureImportances.reduce((a, b) => a + b, 0) || 1;
  const importance: FeatureImportanceItem[] = ALLOWED_FEATURES.map((f, j) => ({
    feature: f,
    label: FEATURE_LABELS[f],
    importance: Number((featureImportances[j] / sumImp).toFixed(4)),
  })).sort((a, b) => b.importance - a.importance);

  const artifact: SerializedModelArtifact = {
    model_key: 'gradient_boosting',
    model_name: 'Gradient Boosting Classifier',
    version,
    features: [...ALLOWED_FEATURES],
    scaler,
    threshold: 0.5,
    gb: { initLogOdds, learningRate: options.learningRate, trees },
    trained_at: new Date().toISOString(),
  };

  return { artifact, importance };
}

function evalTree(node: TreeNode, x: number[]): number {
  let curr = node;
  while (!curr.leaf && curr.feature !== undefined && curr.threshold !== undefined) {
    if (x[curr.feature] <= curr.threshold) {
      if (!curr.left) break;
      curr = curr.left;
    } else {
      if (!curr.right) break;
      curr = curr.right;
    }
  }
  return curr.value;
}

export function predictProbabilityFromArtifact(
  artifact: SerializedModelArtifact,
  sample: Omit<TrainingSample, 'machine_failure'>
): number {
  const raw = encodeSample(sample);
  const scaled = raw.map((v, j) => (v - artifact.scaler.means[j]) / artifact.scaler.stds[j]);
  return predictScaled(artifact, scaled);
}

function predictScaled(artifact: SerializedModelArtifact, scaled: number[]): number {
  if (artifact.model_key === 'tool_wear_baseline' && artifact.baseline) {
    return sigmoid(artifact.baseline.weight * scaled[7] + artifact.baseline.bias);
  }
  if (artifact.model_key === 'random_forest' && artifact.rf) {
    const trees = artifact.rf.trees;
    let sum = 0;
    for (const t of trees) sum += evalTree(t, scaled);
    return Math.min(0.9999, Math.max(0.0001, sum / Math.max(1, trees.length)));
  }
  if (artifact.model_key === 'gradient_boosting' && artifact.gb) {
    let score = artifact.gb.initLogOdds;
    for (const t of artifact.gb.trees) {
      score += artifact.gb.learningRate * evalTree(t, scaled);
    }
    return Math.min(0.9999, Math.max(0.0001, sigmoid(score)));
  }
  throw new Error(`Invalid model artifact: ${artifact.model_key}`);
}

export function computeLocalContributions(
  artifact: SerializedModelArtifact,
  sample: Omit<TrainingSample, 'machine_failure'>
): Array<{ feature: string; label: string; value: string | number; impact: number; direction: 'increases' | 'decreases' | 'neutral' }> {
  const raw = encodeSample(sample);
  const scaled = raw.map((v, j) => (v - artifact.scaler.means[j]) / artifact.scaler.stds[j]);
  const baseProb = predictScaled(artifact, scaled);

  const continuousDefs: Array<{ idx: number; key: string; val: number; unit: string }> = [
    { idx: 7, key: 'tool_wear_min', val: sample.tool_wear_min, unit: 'min' },
    { idx: 6, key: 'torque_nm', val: sample.torque_nm, unit: 'Nm' },
    { idx: 5, key: 'rotational_speed_rpm', val: sample.rotational_speed_rpm, unit: 'rpm' },
    { idx: 4, key: 'process_temp_k', val: sample.process_temp_k, unit: 'K' },
    { idx: 3, key: 'air_temp_k', val: sample.air_temp_k, unit: 'K' },
  ];

  const contributions: Array<{
    feature: string;
    label: string;
    value: string | number;
    impact: number;
    direction: 'increases' | 'decreases' | 'neutral';
  }> = continuousDefs.map((d) => {
    const perturbed = [...scaled];
    perturbed[d.idx] = 0; // feature replaced with training set mean
    const meanProb = predictScaled(artifact, perturbed);
    const delta = baseProb - meanProb;
    return {
      feature: d.key,
      label: FEATURE_LABELS[d.key],
      value: `${d.val} ${d.unit}`,
      impact: Number(delta.toFixed(4)),
      direction: Math.abs(delta) < 0.005 ? 'neutral' : delta > 0 ? 'increases' : 'decreases',
    };
  });

  // Evaluate Product Type contribution against reference baseline (all zeroed means)
  const typePerturbed = [...scaled];
  typePerturbed[0] = 0;
  typePerturbed[1] = 0;
  typePerturbed[2] = 0;
  const typeDelta = baseProb - predictScaled(artifact, typePerturbed);
  contributions.push({
    feature: 'product_type',
    label: 'AI4I Product Type',
    value: `Type ${sample.product_type}`,
    impact: Number(typeDelta.toFixed(4)),
    direction: Math.abs(typeDelta) < 0.005 ? 'neutral' : typeDelta > 0 ? 'increases' : 'decreases',
  });

  return contributions.sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));
}

function computeMetricsAndRoc(
  yTrue: number[],
  probs: number[],
  threshold: number
): {
  accuracy: number;
  precision: number;
  recall: number;
  f1_score: number;
  roc_auc: number | null;
  confusion_matrix: { tn: number; fp: number; fn: number; tp: number };
  roc_curve: RocPoint[];
} {
  let tp = 0, tn = 0, fp = 0, fn = 0;
  for (let i = 0; i < yTrue.length; i++) {
    const pred = probs[i] >= threshold ? 1 : 0;
    if (yTrue[i] === 1 && pred === 1) tp++;
    else if (yTrue[i] === 0 && pred === 0) tn++;
    else if (yTrue[i] === 0 && pred === 1) fp++;
    else fn++;
  }

  const total = Math.max(1, yTrue.length);
  const accuracy = (tp + tn) / total;
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1_score = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  const posTotal = tp + fn;
  const negTotal = tn + fp;
  if (posTotal === 0 || negTotal === 0) {
    return {
      accuracy: Number(accuracy.toFixed(4)),
      precision: Number(precision.toFixed(4)),
      recall: Number(recall.toFixed(4)),
      f1_score: Number(f1_score.toFixed(4)),
      roc_auc: null,
      confusion_matrix: { tn, fp, fn, tp },
      roc_curve: [
        { fpr: 0, tpr: 0, threshold: 1 },
        { fpr: 1, tpr: 1, threshold: 0 },
      ],
    };
  }

  // Exact ROC curve across sorted probability thresholds
  const pairs = yTrue.map((y, i) => ({ y, p: probs[i] })).sort((a, b) => b.p - a.p);
  const fullCurve: RocPoint[] = [{ fpr: 0, tpr: 0, threshold: 1 }];
  let cumTp = 0;
  let cumFp = 0;
  let prevP = Infinity;

  for (const item of pairs) {
    if (item.p !== prevP) {
      fullCurve.push({
        fpr: cumFp / negTotal,
        tpr: cumTp / posTotal,
        threshold: Number(prevP === Infinity ? 1 : prevP.toFixed(4)),
      });
      prevP = item.p;
    }
    if (item.y === 1) cumTp++;
    else cumFp++;
  }
  fullCurve.push({ fpr: 1, tpr: 1, threshold: 0 });

  // Trapezoidal AUC
  let auc = 0;
  for (let i = 1; i < fullCurve.length; i++) {
    auc += (fullCurve[i].fpr - fullCurve[i - 1].fpr) * ((fullCurve[i].tpr + fullCurve[i - 1].tpr) / 2);
  }

  // Downsample curve cleanly to <= 65 points for compact storage & fast rendering
  let curve = fullCurve;
  if (fullCurve.length > 65) {
    const sampled: RocPoint[] = [fullCurve[0]];
    const step = (fullCurve.length - 2) / 62;
    for (let i = 1; i <= 62; i++) {
      sampled.push(fullCurve[Math.round(i * step)]);
    }
    sampled.push(fullCurve[fullCurve.length - 1]);
    curve = sampled;
  }

  return {
    accuracy: Number(accuracy.toFixed(4)),
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    f1_score: Number(f1_score.toFixed(4)),
    roc_auc: Number(auc.toFixed(4)),
    confusion_matrix: { tn, fp, fn, tp },
    roc_curve: curve.map((pt) => ({
      fpr: Number(pt.fpr.toFixed(4)),
      tpr: Number(pt.tpr.toFixed(4)),
      threshold: pt.threshold,
    })),
  };
}

export function trainAllThreeModels(params: {
  samples: TrainingSample[];
  testSize?: number;
  randomSeed?: number;
  splitStrategy?: 'stratified' | 'time_ordered';
  rfTrees?: number;
  rfMaxDepth?: number;
  gbEstimators?: number;
  gbLearningRate?: number;
  versionTag: string;
}): {
  trainSamples: number;
  testSamples: number;
  positiveTestSamples: number;
  results: ModelEvaluationResult[];
} {
  const testSize = params.testSize ?? 0.2;
  const randomSeed = params.randomSeed ?? 42;
  const splitStrategy = params.splitStrategy ?? 'stratified';

  const { train, test } = splitData(params.samples, testSize, randomSeed, splitStrategy);
  const XTrainRaw = train.map((s) => encodeSample(s));
  const yTrain = train.map((s) => s.machine_failure);
  const XTestRaw = test.map((s) => encodeSample(s));
  const yTest = test.map((s) => s.machine_failure);

  // Fit scaler strictly on training fold to prevent leakage
  const scaler = fitScaler(XTrainRaw);
  const XTrainScaled = applyScaler(XTrainRaw, scaler);
  const XTestScaled = applyScaler(XTestRaw, scaler);

  const positiveTestSamples = yTest.reduce((a, b) => a + b, 0);

  const results: ModelEvaluationResult[] = [];

  // 1. Tool-Wear Baseline
  {
    const t0 = Date.now();
    const { artifact, importance } = trainToolWearBaseline(XTrainScaled, yTrain, scaler, `${params.versionTag}-twb`);
    const probs = XTestScaled.map((x) => predictScaled(artifact, x));
    const evalStats = computeMetricsAndRoc(yTest, probs, artifact.threshold);
    results.push({
      model_key: 'tool_wear_baseline',
      model_name: 'Tool-Wear Baseline',
      version: artifact.version,
      hyperparams: { feature: 'tool_wear_min', solver: 'class-balanced logistic', l2: 0.01, epochs: 260 },
      ...evalStats,
      feature_importance: importance,
      training_duration_ms: Date.now() - t0,
      artifact,
    });
  }

  // 2. Random Forest Classifier
  {
    const nTrees = Math.min(80, Math.max(10, params.rfTrees ?? 35));
    const maxDepth = Math.min(12, Math.max(3, params.rfMaxDepth ?? 7));
    const t0 = Date.now();
    const { artifact, importance } = trainRandomForest(XTrainScaled, yTrain, scaler, `${params.versionTag}-rf`, {
      nTrees,
      maxDepth,
      minSamplesLeaf: 3,
      seed: randomSeed,
    });
    const probs = XTestScaled.map((x) => predictScaled(artifact, x));
    const evalStats = computeMetricsAndRoc(yTest, probs, artifact.threshold);
    results.push({
      model_key: 'random_forest',
      model_name: 'Random Forest Classifier',
      version: artifact.version,
      hyperparams: { n_estimators: nTrees, max_depth: maxDepth, min_samples_leaf: 3, criterion: 'gini', max_features: 'sqrt' },
      ...evalStats,
      feature_importance: importance,
      training_duration_ms: Date.now() - t0,
      artifact,
    });
  }

  // 3. Gradient Boosting Classifier
  {
    const nEstimators = Math.min(80, Math.max(15, params.gbEstimators ?? 45));
    const learningRate = Math.min(0.4, Math.max(0.03, params.gbLearningRate ?? 0.12));
    const t0 = Date.now();
    const { artifact, importance } = trainGradientBoosting(XTrainScaled, yTrain, scaler, `${params.versionTag}-gb`, {
      nEstimators,
      learningRate,
      maxDepth: 3,
      seed: randomSeed,
    });
    const probs = XTestScaled.map((x) => predictScaled(artifact, x));
    const evalStats = computeMetricsAndRoc(yTest, probs, artifact.threshold);
    results.push({
      model_key: 'gradient_boosting',
      model_name: 'Gradient Boosting Classifier',
      version: artifact.version,
      hyperparams: { n_estimators: nEstimators, learning_rate: learningRate, max_depth: 3, loss: 'log_loss', l2_lambda: 1.5 },
      ...evalStats,
      feature_importance: importance,
      training_duration_ms: Date.now() - t0,
      artifact,
    });
  }

  return {
    trainSamples: train.length,
    testSamples: test.length,
    positiveTestSamples,
    results,
  };
}

export function saveModelArtifact(artifact: SerializedModelArtifact): string {
  if (!fs.existsSync(MODELS_DIR)) {
    fs.mkdirSync(MODELS_DIR, { recursive: true });
  }
  const safeName = artifact.version.replace(/[^a-zA-Z0-9_-]/g, '_');
  const fullPath = path.join(MODELS_DIR, `${safeName}.json`);
  fs.writeFileSync(fullPath, JSON.stringify(artifact), 'utf-8');
  return path.relative(process.cwd(), fullPath);
}

export function loadModelArtifact(relativePath: string): SerializedModelArtifact {
  const resolved = path.resolve(process.cwd(), relativePath);
  const modelsRoot = path.resolve(MODELS_DIR);
  if (!resolved.startsWith(modelsRoot + path.sep)) {
    throw new Error('Invalid model artifact path.');
  }
  const raw = fs.readFileSync(resolved, 'utf-8');
  return JSON.parse(raw) as SerializedModelArtifact;
}
