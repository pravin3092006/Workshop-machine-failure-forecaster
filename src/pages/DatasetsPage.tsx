import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, Download, Trash2, Upload } from 'lucide-react';
import { apiRequest, downloadAuthenticatedFile, formatDateTime } from '../lib/api';
import {
  EmptyState,
  MetricTile,
  Modal,
  NoticeBanner,
  Panel,
  PanelHeader,
} from '../components/UiPrimitives';
import type { DatasetItem, DatasetRecord } from '../types';

export function DatasetsPage() {
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const [datasetName, setDatasetName] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const [previewTarget, setPreviewTarget] = useState<DatasetItem | null>(null);
  const [previewRows, setPreviewRows] = useState<DatasetRecord[]>([]);
  const [previewTotal, setPreviewTotal] = useState(0);
  const [previewOffset, setPreviewOffset] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [jumpPage, setJumpPage] = useState('1');
  const [failureOnly, setFailureOnly] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [errorsModal, setErrorsModal] = useState<DatasetItem | null>(null);

  const loadDatasets = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest<DatasetItem[]>('/api/datasets');
      setDatasets(data);
      setError(null);
      if (data.length > 0 && !previewTarget) {
        const sel = data.find((d) => d.is_selected) || data[0];
        setPreviewTarget(sel);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load datasets.');
    } finally {
      setLoading(false);
    }
  }, [previewTarget]);

  useEffect(() => {
    loadDatasets();
  }, [loadDatasets]);

  useEffect(() => {
    if (!previewTarget) return;
    let active = true;
    setLoadingPreview(true);
    apiRequest<{ total: number; rows: DatasetRecord[] }>(
      `/api/datasets/${previewTarget.id}/preview?limit=${pageSize}&offset=${previewOffset}&failureOnly=${failureOnly}`
    )
      .then((res) => {
        if (active) {
          setPreviewRows(res.rows);
          setPreviewTotal(res.total);
          setJumpPage(String(Math.floor(previewOffset / pageSize) + 1));
        }
      })
      .catch(() => {
        if (active) setPreviewRows([]);
      })
      .finally(() => {
        if (active) setLoadingPreview(false);
      });
    return () => {
      active = false;
    };
  }, [previewTarget, previewOffset, pageSize, failureOnly]);

  const totalPages = Math.max(1, Math.ceil(previewTotal / pageSize));
  const currentPage = Math.floor(previewOffset / pageSize) + 1;

  const handleJump = (e: FormEvent) => {
    e.preventDefault();
    const target = Math.min(totalPages, Math.max(1, Number(jumpPage) || 1));
    setPreviewOffset((target - 1) * pageSize);
  };

  const handleUpload = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setError('Select a CSV file before uploading.');
      return;
    }
    setUploading(true);
    setError(null);
    setUploadSuccess(null);
    try {
      const fd = new FormData();
      fd.append('file', selectedFile);
      if (datasetName.trim()) fd.append('name', datasetName.trim());
      const res = await apiRequest<{
        id: number;
        name: string;
        valid_rows: number;
        total_rows: number;
        failed_rows_count: number;
      }>('/api/datasets/upload', { method: 'POST', body: fd });
      setUploadSuccess(
        `Uploaded "${res.name}" — ${res.valid_rows.toLocaleString()} of ${res.total_rows.toLocaleString()} rows valid (${res.failed_rows_count} rejected).`
      );
      setSelectedFile(null);
      setDatasetName('');
      if (fileRef.current) fileRef.current.value = '';
      setPreviewOffset(0);
      setPreviewTarget(null);
      await loadDatasets();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleSelect = async (ds: DatasetItem) => {
    try {
      await apiRequest(`/api/datasets/${ds.id}/select`, { method: 'POST' });
      setPreviewTarget(ds);
      setPreviewOffset(0);
      await loadDatasets();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not select dataset.');
    }
  };

  const handleDelete = async (ds: DatasetItem) => {
    try {
      await apiRequest(`/api/datasets/${ds.id}`, { method: 'DELETE' });
      if (previewTarget?.id === ds.id) setPreviewTarget(null);
      await loadDatasets();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove dataset.');
    }
  };

  const activeDs = previewTarget || datasets.find((d) => d.is_selected) || datasets[0];

  return (
    <div className="space-y-6">
      <NoticeBanner tone="warning" title="Dataset note (UCI AI4I 2020):">
        The AI4I 2020 dataset is synthetic benchmark data. Its <span className="font-mono font-semibold">Type</span> column denotes product quality variants (L, M, H), not machine categories like Wood, Milling, or Drilling. Missing sensor values are rejected rather than invented.
      </NoticeBanner>

      {error && <NoticeBanner tone="danger">{error}</NoticeBanner>}
      {uploadSuccess && <NoticeBanner tone="success">{uploadSuccess}</NoticeBanner>}

      {/* Active Dataset Summary Strip */}
      {activeDs && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
          <MetricTile label="Total Rows" value={activeDs.total_rows.toLocaleString()} subtext="Imported in SQLite" tone="cyan" />
          <MetricTile label="Valid Rows" value={activeDs.valid_rows.toLocaleString()} subtext="Ready for ML" tone="green" />
          <MetricTile label="Failures" value={activeDs.failure_count.toLocaleString()} subtext="Target = 1" tone="red" />
          <MetricTile
            label="Failure Rate"
            value={`${((activeDs.failure_count / Math.max(1, activeDs.valid_rows)) * 100).toFixed(2)}%`}
            subtext="Class balance"
            tone="amber"
          />
          <MetricTile label="Missing" value={activeDs.missing_values_count} subtext="Not imputed" />
          <MetricTile label="Duplicates" value={activeDs.duplicate_rows_count} subtext="Flagged rows" />
        </div>
      )}

      {/* Upload Form */}
      <Panel>
        <PanelHeader
          title="Upload AI4I 2020 CSV Dataset"
          description="Batch import with column, type, missing-value, and duplicate validation"
          action={
            <a
              href="https://archive.ics.uci.edu/dataset/601/ai4i+2020+predictive+maintenance+dataset"
              target="_blank"
              rel="noreferrer"
              className="text-xs font-semibold text-sky-700 hover:text-sky-800 whitespace-nowrap"
            >
              UCI Reference
            </a>
          }
        />
        <form onSubmit={handleUpload} className="p-6 grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <label className="md:col-span-4 block">
            <span className="text-xs font-medium text-slate-700">Dataset Label (optional)</span>
            <input
              type="text"
              value={datasetName}
              onChange={(e) => setDatasetName(e.target.value)}
              placeholder="e.g. AI4I 2020 Official CSV (10,000 rows)"
              className="mt-1.5 w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </label>
          <label className="md:col-span-5 block">
            <span className="text-xs font-medium text-slate-700">CSV File *</span>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
              className="mt-1.5 w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-slate-300 file:text-xs file:font-medium file:bg-slate-50 file:text-slate-700 hover:file:bg-slate-100"
            />
          </label>
          <div className="md:col-span-3">
            <button
              type="submit"
              disabled={uploading || !selectedFile}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-50 rounded-lg transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              {uploading ? 'Importing...' : 'Upload & Validate'}
            </button>
          </div>
        </form>
      </Panel>

      {/* Import History */}
      <Panel className="overflow-hidden">
        <PanelHeader
          title="Import History"
          description="Select an active dataset for training, evaluation, and replay"
        />
        {loading ? (
          <div className="p-6 text-xs text-slate-500">Loading datasets...</div>
        ) : datasets.length === 0 ? (
          <EmptyState title="No datasets uploaded" description="Upload a UCI AI4I 2020 CSV file to begin." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200/80 bg-slate-50/70 text-slate-500 font-medium">
                  <th className="py-3 px-5">Dataset</th>
                  <th className="py-3 px-5 text-right">Rows</th>
                  <th className="py-3 px-5 text-right">Valid</th>
                  <th className="py-3 px-5 text-right">Failed</th>
                  <th className="py-3 px-5 text-right">Failures</th>
                  <th className="py-3 px-5">Imported</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {datasets.map((ds) => (
                  <tr
                    key={ds.id}
                    className={`hover:bg-slate-50/80 transition-colors ${ds.is_selected ? 'bg-sky-50/40' : ''}`}
                  >
                    <td className="py-3 px-5">
                      <div className="font-semibold text-slate-900">{ds.name}</div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {ds.filename}
                        {ds.is_demo && ' · Synthetic demo'}
                        {ds.is_selected && ' · Active'}
                      </div>
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {ds.total_rows.toLocaleString()}
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums text-emerald-700 font-medium">
                      {ds.valid_rows.toLocaleString()}
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums">
                      {ds.failed_rows_count > 0 ? (
                        <button
                          type="button"
                          onClick={() => setErrorsModal(ds)}
                          className="text-red-700 underline font-medium"
                        >
                          {ds.failed_rows_count}
                        </button>
                      ) : (
                        <span className="text-slate-400">0</span>
                      )}
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-700">
                      {ds.failure_count.toLocaleString()} ({((ds.failure_count / Math.max(1, ds.valid_rows)) * 100).toFixed(1)}%)
                    </td>
                    <td className="py-3 px-5 font-mono text-slate-500 whitespace-nowrap">
                      {formatDateTime(ds.created_at)}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {!ds.is_selected ? (
                          <button
                            type="button"
                            onClick={() => handleSelect(ds)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-sky-700 border border-sky-200 bg-white hover:bg-sky-50 rounded-md"
                          >
                            <Check className="w-3 h-3" />
                            Select
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setPreviewTarget(ds);
                              setPreviewOffset(0);
                            }}
                            className="px-2.5 py-1 text-[11px] font-medium text-slate-700 border border-slate-200 bg-white hover:bg-slate-50 rounded-md"
                          >
                            Preview
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            downloadAuthenticatedFile(`/api/datasets/${ds.id}/export`, ds.filename).catch(
                              (err) => setError(err instanceof Error ? err.message : 'Export failed.')
                            )
                          }
                          className="p-1.5 text-slate-500 hover:text-sky-700 rounded-md"
                          title="Export CSV"
                          aria-label={`Export ${ds.name}`}
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(ds)}
                          className="p-1.5 text-slate-500 hover:text-red-700 rounded-md"
                          title="Remove dataset"
                          aria-label={`Remove ${ds.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Full Paginated Preview Table for All 10,000 Rows */}
      {previewTarget && (
        <Panel className="overflow-hidden">
          <PanelHeader
            title={`All Records Browser — ${previewTarget.name}`}
            description={`Browsing ${previewTotal.toLocaleString()} stored rows (page ${currentPage} of ${totalPages})`}
            action={
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPreviewOffset(0);
                  }}
                  aria-label="Rows per page"
                  className="px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-md font-mono"
                >
                  <option value={25}>25 / page</option>
                  <option value={50}>50 / page</option>
                  <option value={100}>100 / page</option>
                  <option value={200}>200 / page</option>
                </select>
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={failureOnly}
                    onChange={(e) => {
                      setFailureOnly(e.target.checked);
                      setPreviewOffset(0);
                    }}
                    className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                  />
                  Failures only
                </label>
              </div>
            }
          />
          <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs font-mono">
              <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-500 font-sans font-medium">
                <tr>
                  <th className="py-2.5 px-3">UDI</th>
                  <th className="py-2.5 px-3">Product ID</th>
                  <th className="py-2.5 px-3">Type</th>
                  <th className="py-2.5 px-3 text-right">Air [K]</th>
                  <th className="py-2.5 px-3 text-right">Proc [K]</th>
                  <th className="py-2.5 px-3 text-right">Speed</th>
                  <th className="py-2.5 px-3 text-right">Torque</th>
                  <th className="py-2.5 px-3 text-right">Wear</th>
                  <th className="py-2.5 px-3 text-right">Fail</th>
                  <th className="py-2.5 px-3 text-center">TWF</th>
                  <th className="py-2.5 px-3 text-center">HDF</th>
                  <th className="py-2.5 px-3 text-center">PWF</th>
                  <th className="py-2.5 px-3 text-center">OSF</th>
                  <th className="py-2.5 px-3 text-center">RNF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {loadingPreview ? (
                  <tr>
                    <td colSpan={14} className="py-8 text-center font-sans text-slate-500">
                      Loading rows...
                    </td>
                  </tr>
                ) : (
                  previewRows.map((r) => (
                    <tr key={r.id} className={r.machine_failure === 1 ? 'bg-red-50/45' : 'hover:bg-slate-50/70'}>
                      <td className="py-2 px-3 text-slate-500">{r.udi ?? '—'}</td>
                      <td className="py-2 px-3 text-slate-700">{r.product_id ?? '—'}</td>
                      <td className="py-2 px-3 font-semibold">{r.product_type}</td>
                      <td className="py-2 px-3 text-right">{r.air_temp_k.toFixed(1)}</td>
                      <td className="py-2 px-3 text-right">{r.process_temp_k.toFixed(1)}</td>
                      <td className="py-2 px-3 text-right">{r.rotational_speed_rpm}</td>
                      <td className="py-2 px-3 text-right">{r.torque_nm.toFixed(1)}</td>
                      <td className="py-2 px-3 text-right">{r.tool_wear_min}</td>
                      <td className={`py-2 px-3 text-right font-semibold ${r.machine_failure === 1 ? 'text-red-700' : 'text-slate-400'}`}>
                        {r.machine_failure}
                      </td>
                      <td className="py-2 px-3 text-center text-slate-500">{r.twf}</td>
                      <td className="py-2 px-3 text-center text-slate-500">{r.hdf}</td>
                      <td className="py-2 px-3 text-center text-slate-500">{r.pwf}</td>
                      <td className="py-2 px-3 text-center text-slate-500">{r.osf}</td>
                      <td className="py-2 px-3 text-center text-slate-500">{r.rnf}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="px-5 py-3.5 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 bg-slate-50/40">
            <span className="font-mono tabular-nums">
              Rows {(previewOffset + 1).toLocaleString()}–{Math.min(previewTotal, previewOffset + pageSize).toLocaleString()} of {previewTotal.toLocaleString()}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <form onSubmit={handleJump} className="inline-flex items-center gap-1.5 mr-2">
                <span>Page</span>
                <input
                  type="number"
                  min={1}
                  max={totalPages}
                  value={jumpPage}
                  onChange={(e) => setJumpPage(e.target.value)}
                  className="w-16 px-2 py-1 text-xs font-mono border border-slate-300 rounded-md bg-white text-center"
                />
                <span>/ {totalPages}</span>
                <button
                  type="submit"
                  className="px-2 py-1 text-xs border border-slate-300 rounded-md bg-white hover:bg-slate-50"
                >
                  Go
                </button>
              </form>
              <button
                type="button"
                disabled={previewOffset === 0}
                onClick={() => setPreviewOffset(0)}
                className="px-2.5 py-1 border border-slate-300 rounded-md bg-white hover:bg-slate-50 disabled:opacity-40"
              >
                First
              </button>
              <button
                type="button"
                disabled={previewOffset === 0}
                onClick={() => setPreviewOffset(Math.max(0, previewOffset - pageSize))}
                className="px-2.5 py-1 border border-slate-300 rounded-md bg-white hover:bg-slate-50 disabled:opacity-40"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={previewOffset + pageSize >= previewTotal}
                onClick={() => setPreviewOffset(previewOffset + pageSize)}
                className="px-2.5 py-1 border border-slate-300 rounded-md bg-white hover:bg-slate-50 disabled:opacity-40"
              >
                Next
              </button>
              <button
                type="button"
                disabled={previewOffset + pageSize >= previewTotal}
                onClick={() => setPreviewOffset((totalPages - 1) * pageSize)}
                className="px-2.5 py-1 border border-slate-300 rounded-md bg-white hover:bg-slate-50 disabled:opacity-40"
              >
                Last
              </button>
            </div>
          </div>
        </Panel>
      )}

      {/* Validation Errors Modal */}
      <Modal
        open={Boolean(errorsModal)}
        title={`Validation Errors — ${errorsModal?.name || ''}`}
        onClose={() => setErrorsModal(null)}
      >
        {errorsModal && errorsModal.validation_errors.length === 0 ? (
          <p className="text-xs text-slate-600">No row validation errors recorded.</p>
        ) : (
          <div className="max-h-96 overflow-y-auto border border-slate-200 rounded-lg">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 px-3">CSV Row</th>
                  <th className="py-2 px-3">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {errorsModal?.validation_errors.map((err, i) => (
                  <tr key={i}>
                    <td className="py-2 px-3 font-mono text-slate-700">#{err.row}</td>
                    <td className="py-2 px-3 text-slate-700">{err.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
    </div>
  );
}
