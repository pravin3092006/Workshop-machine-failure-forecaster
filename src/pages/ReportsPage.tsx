import { useState } from 'react';
import { FileDown, FileText } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { downloadCsv, downloadPdfReport } from '../lib/exports';
import { NoticeBanner, Panel, PanelHeader } from '../components/UiPrimitives';

const REPORT_CARDS = [
  {
    key: 'machines',
    title: 'Machine Health Report',
    description: 'Complete registered workshop inventory including status, installation dates, failure history flags, and demo indicators.',
  },
  {
    key: 'predictions',
    title: 'Failure Prediction Report',
    description: 'All prediction runs with sensor readings, probabilities, model version, observed outcomes, and human override audit fields.',
  },
  {
    key: 'evaluation',
    title: 'Model Evaluation Report',
    description: 'Calculated Accuracy, Precision, Recall, F1-score, ROC-AUC, split strategy, and sample sizes across all training versions.',
  },
  {
    key: 'maintenance',
    title: 'Maintenance Report',
    description: 'User-entered maintenance logs, technician names, parts replaced, notes, and post-maintenance wear reset boundaries.',
  },
  {
    key: 'inspections',
    title: 'Inspection Report',
    description: 'Scheduled, pending, and completed inspections with assigned technicians, priorities, hours, and completion timestamps.',
  },
  {
    key: 'datasets',
    title: 'Dataset Validation Report',
    description: 'Import history showing total rows, valid records, missing values, duplicates, rejected rows, and failure counts.',
  },
] as const;

export function ReportsPage() {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const exportReport = async (key: string, format: 'csv' | 'pdf') => {
    setBusyKey(`${key}-${format}`);
    setError(null);
    setStatusMsg(null);
    try {
      const data = await apiRequest<{
        title: string;
        generated_at: string;
        rows: Array<Record<string, unknown>>;
      }>(`/api/reports/${key}`);
      const stamp = new Date().toISOString().slice(0, 10);
      if (format === 'csv') {
        downloadCsv(`ml10_${key}_report_${stamp}.csv`, data.rows);
      } else {
        downloadPdfReport({
          filename: `ml10_${key}_report_${stamp}.pdf`,
          title: data.title,
          subtitle: 'Workshop Machine Failure Forecaster (ML-10) Export',
          rows: data.rows,
        });
      }
      setStatusMsg(`Downloaded ${data.title} (${format.toUpperCase()}) with ${data.rows.length} record(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-5">
      <NoticeBanner tone="info" title="Evidence-ready exports.">
        Reports pull live records directly from SQLite and export to sanitized CSV or formatted PDF tables suitable for academic ML-10 project documentation.
      </NoticeBanner>

      {error && <NoticeBanner tone="danger">{error}</NoticeBanner>}
      {statusMsg && <NoticeBanner tone="success">{statusMsg}</NoticeBanner>}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {REPORT_CARDS.map((card) => (
          <Panel key={card.key} className="flex flex-col">
            <PanelHeader title={card.title} />
            <div className="p-5 flex-1 flex flex-col justify-between gap-5">
              <p className="text-xs text-slate-600 leading-relaxed">{card.description}</p>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={busyKey === `${card.key}-csv`}
                  onClick={() => exportReport(card.key, 'csv')}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md disabled:opacity-50"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  {busyKey === `${card.key}-csv` ? 'Exporting...' : 'Export CSV'}
                </button>
                <button
                  type="button"
                  disabled={busyKey === `${card.key}-pdf`}
                  onClick={() => exportReport(card.key, 'pdf')}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-sky-600 hover:bg-sky-700 rounded-md disabled:opacity-50"
                >
                  <FileText className="w-3.5 h-3.5" />
                  {busyKey === `${card.key}-pdf` ? 'Generating...' : 'Export PDF'}
                </button>
              </div>
            </div>
          </Panel>
        ))}
      </div>
    </div>
  );
}
