import Papa from 'papaparse';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

function sanitizeCsvValue(value: unknown): unknown {
  if (typeof value === 'string') {
    // Prevent spreadsheet formula injection
    if (/^[=+\-@\t\r]/.test(value)) {
      return `'${value}`;
    }
  }
  return value;
}

export function downloadCsv(filename: string, rows: Array<Record<string, unknown>>) {
  const safeRows = rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      out[k] = sanitizeCsvValue(v);
    }
    return out;
  });
  const csv = Papa.unparse(safeRows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename.endsWith('.csv') ? filename : `${filename}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function downloadPdfReport(params: {
  filename: string;
  title: string;
  subtitle?: string;
  rows: Array<Record<string, unknown>>;
}) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  // Header band in industrial navy
  doc.setFillColor(12, 27, 48);
  doc.rect(0, 0, pageWidth, 64, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('Workshop Machine Failure Forecaster (ML-10)', 32, 28);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.text(params.title, 32, 46);

  doc.setTextColor(71, 85, 105);
  doc.setFontSize(9);
  doc.text(
    `${params.subtitle || 'Generated report'}  ·  Exported: ${new Date().toLocaleString()}  ·  Records: ${params.rows.length}`,
    32,
    84
  );

  if (params.rows.length === 0) {
    doc.setFontSize(11);
    doc.text('No records available for this report.', 32, 120);
  } else {
    const keys = Object.keys(params.rows[0]);
    const head = [keys.map((k) => k.replace(/_/g, ' '))];
    const body = params.rows.slice(0, 500).map((row) =>
      keys.map((k) => {
        const val = row[k];
        if (val === null || val === undefined) return '—';
        if (typeof val === 'number') return Number.isInteger(val) ? String(val) : val.toFixed(4);
        if (typeof val === 'boolean') return val ? 'Yes' : 'No';
        return String(val).slice(0, 80);
      })
    );

    autoTable(doc, {
      startY: 96,
      head,
      body,
      styles: { fontSize: 7.5, cellPadding: 4, overflow: 'linebreak' },
      headStyles: { fillColor: [2, 132, 199], textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [244, 246, 249] },
      margin: { left: 28, right: 28 },
    });
  }

  // Disclaimer footer
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `ML-10 Academic Prototype — Advisory predictive estimates only; do not guarantee physical failure prevention. Page ${i} of ${pageCount}`,
      32,
      doc.internal.pageSize.getHeight() - 18
    );
  }

  doc.save(params.filename.endsWith('.pdf') ? params.filename : `${params.filename}.pdf`);
}
