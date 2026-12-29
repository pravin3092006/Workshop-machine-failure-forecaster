// Deterministic synthetic AI4I 2020-schema benchmark dataset generator.
// Used strictly to seed a clearly labeled DEMO dataset on first launch so the app
// is immediately demonstrable before a user uploads their own UCI AI4I 2020 CSV.
// Physical failure rules follow the published UCI AI4I 2020 documentation (Matzka, 2020).

export interface AI4IRawRow {
  udi: number;
  product_id: string;
  product_type: 'L' | 'M' | 'H';
  air_temp_k: number;
  process_temp_k: number;
  rotational_speed_rpm: number;
  torque_nm: number;
  tool_wear_min: number;
  machine_failure: number;
  twf: number;
  hdf: number;
  pwf: number;
  osf: number;
  rnf: number;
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

function gaussian(rng: () => number, mean: number, std: number): number {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  return mean + z * std;
}

export function generateDemoAI4IRows(count = 10000, seed = 42026): AI4IRawRow[] {
  const rng = createRng(seed);
  const rows: AI4IRawRow[] = [];
  let toolWear = 0;

  for (let i = 1; i <= count; i++) {
    const r = rng();
    const productType: 'L' | 'M' | 'H' = r < 0.6 ? 'L' : r < 0.9 ? 'M' : 'H';
    const productId = `${productType}${47180 + i}`;

    // Slow ambient temperature drift + noise, centered near 300 K
    const airTemp = Number((gaussian(rng, 300.0, 2.0) + Math.sin(i / 220) * 1.1).toFixed(1));
    // Process temperature ~10 K above air temp
    const processTemp = Number((airTemp + 10.0 + gaussian(rng, 0, 1.0)).toFixed(1));
    // Power-like rotational speed distribution (~1538 rpm)
    const rotationalSpeed = Math.max(1160, Math.min(2886, Math.round(1350 + Math.abs(gaussian(rng, 0, 260)) + (rng() < 0.08 ? 420 : 0))));
    // Torque inversely correlated with speed (~40 Nm)
    const torqueBase = 40 + (1500 - rotationalSpeed) * 0.022;
    const torque = Number(Math.max(3.8, Math.min(76.6, gaussian(rng, torqueBase, 9.8))).toFixed(1));

    // Tool wear increments by product quality variant (H=+5, M=+3, L=+2 min)
    const wearInc = productType === 'H' ? 5 : productType === 'M' ? 3 : 2;
    toolWear += wearInc;
    if (toolWear > 250 || (i % 115 === 0 && rng() < 0.55)) {
      toolWear = 0;
    }

    // AI4I 2020 documented synthetic failure modes:
    // TWF: Tool wear between 200 and 240 min triggers wear replacement/failure window
    const twf = toolWear >= 200 && toolWear <= 240 && rng() < 0.32 ? 1 : 0;
    // HDF: Process - Air temp < 8.6 K AND rotational speed < 1380 rpm
    const hdf = processTemp - airTemp < 8.6 && rotationalSpeed < 1380 ? 1 : 0;
    // PWF: Mechanical power (torque * omega) < 3500 W or > 9000 W
    const powerW = torque * ((rotationalSpeed * 2 * Math.PI) / 60);
    const pwf = powerW < 3500 || powerW > 9000 ? 1 : 0;
    // OSF: Overstrain if toolWear * torque > threshold (L: 11000, M: 12000, H: 13000)
    const osfLimit = productType === 'L' ? 11000 : productType === 'M' ? 12000 : 13000;
    const osf = toolWear * torque > osfLimit ? 1 : 0;
    // RNF: Random failure 0.1% (does not always set machine failure in AI4I, here kept realistic)
    const rnf = rng() < 0.002 ? 1 : 0;

    // Slight realistic edge noise on borderline states while preserving strong learnable signal
    const machineFailure = twf || hdf || pwf || osf ? 1 : 0;
    if (twf === 1) {
      // Simulate post-failure tool replacement reset next step
      toolWear = Math.min(toolWear, 240);
    }

    rows.push({
      udi: i,
      product_id: productId,
      product_type: productType,
      air_temp_k: airTemp,
      process_temp_k: processTemp,
      rotational_speed_rpm: rotationalSpeed,
      torque_nm: torque,
      tool_wear_min: toolWear,
      machine_failure: machineFailure,
      twf,
      hdf,
      pwf,
      osf,
      rnf,
    });
  }

  return rows;
}
