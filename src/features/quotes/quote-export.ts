import { formatSeconds } from '../../lib/transcript.ts';
import type { QuoteReconciliation, QuoteRecord } from './quote-types.ts';

const CSV_HEADERS = [
  'project',
  'recording_title',
  'speaker',
  'start_time',
  'end_time',
  'timestamp_precision',
  'verbatim_quote',
  'user_note',
  'tags',
  'source_status',
  'created_at',
] as const;

/**
 * Neutralizes spreadsheet formula injection risks when opening exported files in Excel or Sheets.
 */
export function sanitizeSpreadsheetCell(raw: string): string {
  const value = String(raw ?? '');
  if (/^[\t\r]|^\s*[=+\-@]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

export function escapeCsvCell(raw: string): string {
  const safe = sanitizeSpreadsheetCell(raw);
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function escapeTsvCell(raw: string): string {
  const safe = sanitizeSpreadsheetCell(raw);
  if (/[\t"\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export interface QuoteExportOptions {
  projectTitle: string;
  reconciliations?: Record<string, QuoteReconciliation>;
  includeBom?: boolean;
}

function buildQuoteRows(quotes: QuoteRecord[], options: QuoteExportOptions): string[][] {
  const reconciliations = options.reconciliations ?? {};
  return quotes.map(q => {
    const recInfo = reconciliations[q.id];
    const recordingTitle = recInfo?.resolvedRecordingTitle ?? q.recordingTitleSnapshot;
    const speaker = recInfo?.resolvedSpeakerAlias ?? q.speakerAliasSnapshot;
    const startTime = formatSeconds(q.startSeconds);
    const endTime = q.endSeconds !== undefined ? formatSeconds(q.endSeconds) : '';
    const status = recInfo?.status ?? 'current';
    const createdAtIso = Number.isFinite(q.createdAt) ? new Date(q.createdAt).toISOString() : '';

    return [
      options.projectTitle,
      recordingTitle,
      speaker,
      startTime,
      endTime,
      q.timestampPrecision,
      q.quoteText,
      q.annotation,
      q.tags.join('; '),
      status,
      createdAtIso,
    ];
  });
}

export function exportQuotesToCsv(quotes: QuoteRecord[], options: QuoteExportOptions): string {
  const includeBom = options.includeBom !== false;
  const rows = [CSV_HEADERS.slice(), ...buildQuoteRows(quotes, options)];
  const body = rows.map(row => row.map(escapeCsvCell).join(',')).join('\r\n');
  return includeBom ? `\uFEFF${body}` : body;
}

export function exportQuotesToTsv(quotes: QuoteRecord[], options: QuoteExportOptions): string {
  const includeBom = options.includeBom !== false;
  const rows = [CSV_HEADERS.slice(), ...buildQuoteRows(quotes, options)];
  const body = rows.map(row => row.map(escapeTsvCell).join('\t')).join('\r\n');
  return includeBom ? `\uFEFF${body}` : body;
}

function slugifyExportName(input: string): string {
  const slug = input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || 'project';
}

export function downloadQuotesFile(
  content: string,
  format: 'csv' | 'tsv',
  projectTitle: string
): void {
  const mime =
    format === 'csv'
      ? 'text/csv;charset=utf-8'
      : 'text/tab-separated-values;charset=utf-8';
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `catetin-kutipan-${slugifyExportName(projectTitle)}.${format}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
