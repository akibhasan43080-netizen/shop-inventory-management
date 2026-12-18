/**
 * Standalone Offline HTML Report Generator for Arshod Cloth Store
 * Produces self-contained, visually polished .html reports (zero external assets)
 * with an interactive Print / Save as PDF toolbar button.
 */

import { toBanglaDigits } from '../i18n/translations';
import { formatStockQuantity, formatUnitQuantity } from './units';

export type ReportLanguage = 'en' | 'bn';

export interface HtmlReportSummaryCard {
  label: string;
  value: string;
  sub?: string;
  tone?: 'neutral' | 'dark' | 'positive' | 'warning' | 'danger';
}

export interface HtmlReportMetaItem {
  label: string;
  value: string;
}

export interface HtmlReportTableSection {
  title?: string;
  subtitle?: string;
  headers: string[];
  rows: (string | number | null | undefined)[][];
  /** 0-based column indices that should be right-aligned with tabular numerals */
  numericColumns?: number[];
  /** 0-based column indices that should render in monospace (e.g. SKU, Receipt #) */
  monoColumns?: number[];
  /** 0-based column indices that must never wrap or split mid-word (e.g. Type/Status badges like রিস্টক) */
  nowrapColumns?: number[];
  /** 0-based row indices inside `rows` that act as totals/summary rows */
  summaryRowIndices?: number[];
  /** Optional parallel array of horizontal sub-row notes rendered cleanly below each row */
  rowNotes?: (string | null | undefined)[];
  /** Label shown before each sub-row note (defaults to 'Note' / 'নোট') */
  rowNoteLabel?: string;
  emptyMessage?: string;
}

export interface HtmlReportOptions {
  filenamePrefix: string;
  title: string;
  subtitle?: string;
  language: ReportLanguage;
  periodLabel?: string;
  generatedAt?: Date;
  orientation?: 'portrait' | 'landscape';
  metadata?: HtmlReportMetaItem[];
  summaryCards?: HtmlReportSummaryCard[];
  /** Single-table shorthand */
  headers?: string[];
  rows?: (string | number | null | undefined)[][];
  numericColumns?: number[];
  monoColumns?: number[];
  nowrapColumns?: number[];
  summaryRowIndices?: number[];
  rowNotes?: (string | null | undefined)[];
  rowNoteLabel?: string;
  emptyMessage?: string;
  /** Multi-table sections (takes precedence over single-table shorthand if provided) */
  sections?: HtmlReportTableSection[];
  footerNote?: string;
}

export function escapeHtml(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatReportNumber(num: number, language: ReportLanguage): string {
  const formatted = Math.round(num).toLocaleString('en-BD');
  return language === 'bn' ? toBanglaDigits(formatted) : formatted;
}

export function formatReportStockQty(
  num: number,
  isGauge: boolean,
  language: ReportLanguage,
  withUnit = false
): string {
  if (!withUnit) return formatStockQuantity(num, language, isGauge);
  return formatUnitQuantity(num, isGauge ? 'GAUGE' : 'PIECE', language);
}

export function formatReportCurrency(amount: number, language: ReportLanguage): string {
  const isNegative = amount < 0;
  const formatted = Math.round(Math.abs(amount)).toLocaleString('en-BD');
  const localized = language === 'bn' ? toBanglaDigits(formatted) : formatted;
  return `${isNegative ? '-৳ ' : '৳ '}${localized}`;
}

const BANGLA_MONTHS_BN = [
  'বৈশাখ',
  'জ্যৈষ্ঠ',
  'আষাঢ়',
  'শ্রাবণ',
  'ভাদ্র',
  'আশ্বিন',
  'কার্তিক',
  'অগ্রহায়ণ',
  'পৌষ',
  'মাঘ',
  'ফাল্গুন',
  'চৈত্র',
] as const;

const BANGLA_MONTHS_EN = [
  'Boishakh',
  'Jyoishtho',
  'Asharh',
  'Shrabon',
  'Bhadro',
  'Ashwin',
  'Kartik',
  'Ogrohayon',
  'Poush',
  'Magh',
  'Falgun',
  'Chaitra',
] as const;

function isGregorianLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Convert a Gregorian Date into the official Bangladesh Revised Bangla Calendar (বাংলা একাডেমি বঙ্গাব্দ).
 * Uses Asia/Dhaka date boundaries so reports always match Bangladesh local dates.
 */
export function formatBanglaCalendarDate(date: Date, language: ReportLanguage): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const gYear = Number(parts.find(p => p.type === 'year')?.value ?? date.getFullYear());
  const gMonth = Number(parts.find(p => p.type === 'month')?.value ?? date.getMonth() + 1);
  const gDay = Number(parts.find(p => p.type === 'day')?.value ?? date.getDate());

  const isBeforePohelaBoishakh = gMonth < 4 || (gMonth === 4 && gDay < 14);
  const banglaYear = isBeforePohelaBoishakh ? gYear - 594 : gYear - 593;
  const anchorYear = isBeforePohelaBoishakh ? gYear - 1 : gYear;

  const anchorUtc = Date.UTC(anchorYear, 3, 14); // April 14 = 1 Boishakh
  const targetUtc = Date.UTC(gYear, gMonth - 1, gDay);
  let remainingDays = Math.max(0, Math.round((targetUtc - anchorUtc) / 86400000));

  // Official Bangladesh 2019 revised month lengths (Falgun is 30 days in Gregorian leap years)
  const falgunDays = isGregorianLeapYear(anchorYear + 1) ? 30 : 29;
  const monthLengths = [31, 31, 31, 31, 31, 31, 30, 30, 30, 30, falgunDays, 30];

  let monthIndex = 0;
  while (monthIndex < 11 && remainingDays >= monthLengths[monthIndex]) {
    remainingDays -= monthLengths[monthIndex];
    monthIndex++;
  }
  const banglaDay = remainingDays + 1;

  const bnFormatted = `${toBanglaDigits(String(banglaDay))} ${BANGLA_MONTHS_BN[monthIndex]} ${toBanglaDigits(String(banglaYear))} বঙ্গাব্দ`;
  if (language === 'bn') {
    return bnFormatted;
  }
  return `${banglaDay} ${BANGLA_MONTHS_EN[monthIndex]} ${banglaYear} BS (${toBanglaDigits(String(banglaDay))} ${BANGLA_MONTHS_BN[monthIndex]} ${toBanglaDigits(String(banglaYear))})`;
}

function formatGeneratedTimestamp(date: Date, language: ReportLanguage): string {
  const formatted = date.toLocaleString('en-US', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  return language === 'bn' ? toBanglaDigits(formatted) : formatted;
}

function isLikelyNumericCell(val: string | number | null | undefined): boolean {
  if (typeof val === 'number') return true;
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed) return false;
  return /^[-+]?৳\s?[\d,০-৯.]+$/.test(trimmed) || /^[-+]?[\d,০-৯]+(\.[\d০-৯]+)?%?$/.test(trimmed);
}

function renderTableSection(section: HtmlReportTableSection, language: ReportLanguage): string {
  const numericSet = new Set(section.numericColumns ?? []);
  const monoSet = new Set(section.monoColumns ?? []);
  const nowrapSet = new Set(section.nowrapColumns ?? []);
  const summarySet = new Set(section.summaryRowIndices ?? []);

  const headingHtml = section.title
    ? `
      <div class="section-head">
        <div>
          <h2 class="section-title">${escapeHtml(section.title)}</h2>
          ${section.subtitle ? `<p class="section-sub">${escapeHtml(section.subtitle)}</p>` : ''}
        </div>
        <div class="section-count">
          ${escapeHtml(
            language === 'bn'
              ? `মোট সারি: ${toBanglaDigits(String(Math.max(0, section.rows.length - summarySet.size)))}`
              : `Records: ${Math.max(0, section.rows.length - summarySet.size)}`
          )}
        </div>
      </div>
    `
    : '';

  if (section.rows.length === 0) {
    const emptyText =
      section.emptyMessage ||
      (language === 'bn' ? 'এই বিভাগে কোনো তথ্য পাওয়া যায়নি।' : 'No records found for this report.');
    return `
      <section class="report-section">
        ${headingHtml}
        <div class="empty-box">${escapeHtml(emptyText)}</div>
      </section>
    `;
  }

  const headCells = section.headers
    .map((header, colIdx) => {
      const classes: string[] = [];
      if (numericSet.has(colIdx)) classes.push('num');
      if (nowrapSet.has(colIdx)) classes.push('nowrap');
      const cls = classes.length > 0 ? ` class="${classes.join(' ')}"` : '';
      return `<th${cls}>${escapeHtml(header)}</th>`;
    })
    .join('');

  const noteLabel = section.rowNoteLabel ?? (language === 'bn' ? 'নোট' : 'Note');
  const colSpan = Math.max(1, section.headers.length);

  const bodyRows = section.rows
    .map((row, rowIdx) => {
      const isSummary = summarySet.has(rowIdx);
      const rawNote = section.rowNotes?.[rowIdx];
      const cleanedNote = typeof rawNote === 'string' ? rawNote.trim() : '';
      const hasNote = cleanedNote.length > 0 && cleanedNote !== '—' && cleanedNote !== '-';
      const stripeClass = rowIdx % 2 === 1 ? 'row-alt' : 'row-base';

      const cells = section.headers
        .map((_, colIdx) => {
          const rawVal = row[colIdx];
          const text = rawVal === null || rawVal === undefined || rawVal === '' ? '—' : String(rawVal);
          const classes: string[] = [];
          if (numericSet.has(colIdx) || (!isSummary && isLikelyNumericCell(rawVal))) {
            classes.push('num');
          }
          if (monoSet.has(colIdx)) {
            classes.push('mono');
          }
          if (nowrapSet.has(colIdx)) {
            classes.push('nowrap');
          }
          const clsAttr = classes.length > 0 ? ` class="${classes.join(' ')}"` : '';
          return `<td${clsAttr}>${escapeHtml(text)}</td>`;
        })
        .join('');

      const rowClasses = [stripeClass];
      if (isSummary) rowClasses.push('summary-row');
      if (hasNote) rowClasses.push('has-note-subrow');

      const mainTr = `<tr class="${rowClasses.join(' ')}">${cells}</tr>`;
      if (!hasNote) {
        return mainTr;
      }

      const subTr = `<tr class="note-subrow ${stripeClass}"><td colspan="${colSpan}"><div class="note-line"><span class="note-label">${escapeHtml(noteLabel)}:</span><span class="note-text">${escapeHtml(cleanedNote)}</span></div></td></tr>`;
      return `${mainTr}\n${subTr}`;
    })
    .join('\n');

  const tableClass = section.headers.length >= 8 ? ' class="wide-table"' : '';

  return `
    <section class="report-section">
      ${headingHtml}
      <div class="table-wrap">
        <table${tableClass}>
          <thead>
            <tr>${headCells}</tr>
          </thead>
          <tbody>
            ${bodyRows}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

export function buildHtmlReportDocument(options: HtmlReportOptions): string {
  const {
    filenamePrefix,
    title,
    subtitle,
    language,
    periodLabel,
    generatedAt = new Date(),
    metadata = [],
    summaryCards = [],
    footerNote,
  } = options;

  const sections: HtmlReportTableSection[] =
    options.sections && options.sections.length > 0
      ? options.sections
      : [
          {
            headers: options.headers ?? [],
            rows: options.rows ?? [],
            numericColumns: options.numericColumns,
            monoColumns: options.monoColumns,
            nowrapColumns: options.nowrapColumns,
            summaryRowIndices: options.summaryRowIndices,
            rowNotes: options.rowNotes,
            rowNoteLabel: options.rowNoteLabel,
            emptyMessage: options.emptyMessage,
          },
        ];

  const maxColumns = sections.reduce((max, sec) => Math.max(max, sec.headers.length), 0);
  const orientation = options.orientation ?? (maxColumns >= 7 ? 'landscape' : 'portrait');
  const dateStamp = generatedAt.toISOString().slice(0, 10);
  const fullFilename = `${filenamePrefix}-${dateStamp}.html`;

  const storeName = language === 'bn' ? 'আরশদ ক্লথ স্টোর' : 'Arshod Cloth Store';
  const storeAddress =
    language === 'bn'
      ? 'শাহজালাল মার্কেট, কুলাউড়া, মৌলভীবাজার, সিলেট'
      : 'Shahjalal Market, Kulaura, Moulvibazar, Sylhet';
  const printBtnLabel = language === 'bn' ? 'প্রিন্ট / PDF ডাউনলোড' : 'Print / Save as PDF';
  const offlineLabel =
    language === 'bn'
      ? 'অফলাইন রিপোর্ট · ইন্টারনেট ছাড়াই দেখুন ও প্রিন্ট করুন'
      : 'Offline Report · View & Print Anytime Without Internet';
  const englishDateLabel = language === 'bn' ? 'ইংরেজি তারিখ' : 'English Date';
  const banglaDateLabel = language === 'bn' ? 'বাংলা তারিখ' : 'Bangla Date';
  const periodCaption = language === 'bn' ? 'সময়কাল / পরিসর' : 'Scope';
  const formattedTimestamp = formatGeneratedTimestamp(generatedAt, language);
  const formattedBanglaDate = formatBanglaCalendarDate(generatedAt, language);

  const totalRecords = sections.reduce((sum, sec) => {
    const summaryCount = sec.summaryRowIndices ? sec.summaryRowIndices.length : 0;
    return sum + Math.max(0, sec.rows.length - summaryCount);
  }, 0);

  const summaryGridHtml =
    summaryCards.length > 0
      ? `
        <div class="kpi-grid cols-${Math.min(4, summaryCards.length)}">
          ${summaryCards
            .map(card => {
              const toneClass = card.tone ? ` tone-${card.tone}` : ' tone-neutral';
              return `
                <div class="kpi-card${toneClass}">
                  <div class="kpi-label">${escapeHtml(card.label)}</div>
                  <div class="kpi-value">${escapeHtml(card.value)}</div>
                  ${card.sub ? `<div class="kpi-sub">${escapeHtml(card.sub)}</div>` : ''}
                </div>
              `;
            })
            .join('')}
        </div>
      `
      : '';

  const metadataStripHtml =
    metadata.length > 0
      ? `
        <div class="meta-strip">
          ${metadata
            .map(
              item => `
                <div class="meta-item">
                  <span class="meta-label">${escapeHtml(item.label)}:</span>
                  <span class="meta-value">${escapeHtml(item.value)}</span>
                </div>
              `
            )
            .join('')}
        </div>
      `
      : '';

  const sectionsHtml = sections.map(sec => renderTableSection(sec, language)).join('\n');

  const docTitle = `${title} — ${storeName}`;
  const defaultFooterNote =
    footerNote ||
    (language === 'bn'
      ? `মোট রেকর্ড: ${toBanglaDigits(String(totalRecords))} টি · ${storeAddress}`
      : `Total Records: ${totalRecords} · ${storeAddress}`);

  return `<!DOCTYPE html>
<html lang="${language === 'bn' ? 'bn' : 'en'}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(docTitle)}</title>
  <style>
    :root {
      --bg-canvas: #F4EFE7;
      --bg-paper: #FFFFFF;
      --bg-tint: #FAF8F5;
      --bg-summary: #F5EFE6;
      --ink-primary: #1F1914;
      --ink-secondary: #5C4F43;
      --ink-muted: #8C7A6B;
      --border-hairline: #E6DFD3;
      --border-strong: #2C241E;
      --accent-dark: #2C241E;
      --accent-brass: #9A6B2F;
      --tone-pos-bg: #F2FAF5;
      --tone-pos-border: #C6E8D2;
      --tone-pos-ink: #166534;
      --tone-warn-bg: #FEF9EE;
      --tone-warn-border: #F2D8A7;
      --tone-warn-ink: #92400E;
      --tone-danger-bg: #FEF3F2;
      --tone-danger-border: #F5C2C0;
      --tone-danger-ink: #991B1B;
    }

    *, *::before, *::after {
      box-sizing: border-box;
    }

    html, body {
      margin: 0;
      padding: 0;
      background-color: var(--bg-canvas);
      color: var(--ink-primary);
      font-family: 'Noto Sans Bengali', 'Nirmala UI', 'Kohinoor Bangla', 'Bangla Sangam MN', 'Vrinda', 'SolaimanLipi', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      font-size: 13.5px;
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }

    html[lang="bn"] .doc-stamp-row,
    html[lang="bn"] .kpi-value,
    html[lang="bn"] .kpi-sub,
    html[lang="bn"] .section-count,
    html[lang="bn"] tbody td.num,
    html[lang="bn"] tbody td.mono {
      font-family: 'Noto Sans Bengali', 'Nirmala UI', 'Kohinoor Bangla', 'Bangla Sangam MN', 'Vrinda', 'SolaimanLipi', sans-serif;
      font-variant-numeric: normal;
      font-feature-settings: "tnum" 0, "lnum" 0;
    }

    /* Sticky Top Action Bar (hidden during print / PDF) */
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 50;
      background: #1F1914;
      color: #FAF8F5;
      border-bottom: 1px solid #3B3027;
      padding: 12px 24px;
    }

    .toolbar-inner {
      max-width: 1140px;
      margin: 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
    }

    .toolbar-brand {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }

    .toolbar-title {
      font-size: 13px;
      font-weight: 600;
      color: #FAF8F5;
      letter-spacing: 0.01em;
    }

    .toolbar-sub {
      font-size: 11px;
      color: #B9AA9B;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }

    .toolbar-actions {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-shrink: 0;
    }

    .btn-print {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 9px 18px;
      background: #FAF8F5;
      color: #1F1914;
      border: 1px solid #E5DDD0;
      border-radius: 3px;
      font-family: inherit;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      transition: background-color 0.15s ease, transform 0.1s ease;
    }

    .btn-print:hover {
      background: #EFE7DB;
    }

    .btn-print:active {
      transform: scale(0.98);
    }

    .btn-print svg {
      width: 16px;
      height: 16px;
      flex-shrink: 0;
    }

    /* Main Paper Sheet */
    .page-container {
      padding: 28px 20px 48px;
    }

    .sheet {
      max-width: 1140px;
      margin: 0 auto;
      background: var(--bg-paper);
      border: 1px solid var(--border-hairline);
      border-radius: 3px;
      padding: 36px 40px 32px;
    }

    /* Editorial Brand Header */
    .doc-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 24px;
      padding-bottom: 20px;
      border-bottom: 2px solid var(--border-strong);
      margin-bottom: 24px;
      flex-wrap: wrap;
    }

    .brand-kicker {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: var(--accent-brass);
      margin-bottom: 4px;
    }

    .doc-title {
      margin: 0;
      font-family: 'Iowan Old Style', 'Palatino Linotype', 'Book Antiqua', Georgia, 'Noto Serif Bengali', serif;
      font-size: 26px;
      font-weight: 700;
      line-height: 1.2;
      color: var(--ink-primary);
      letter-spacing: -0.01em;
    }

    .doc-subtitle {
      margin: 6px 0 0;
      font-size: 13px;
      color: var(--ink-secondary);
      max-width: 640px;
    }

    .doc-stamp {
      text-align: right;
      font-size: 12px;
      color: var(--ink-secondary);
      line-height: 1.65;
      flex-shrink: 0;
    }

    .doc-stamp-store {
      font-family: 'Iowan Old Style', 'Palatino Linotype', Georgia, serif;
      font-size: 16px;
      font-weight: 700;
      color: var(--ink-primary);
    }

    .doc-stamp-row {
      font-variant-numeric: tabular-nums;
    }

    .doc-stamp-label {
      color: var(--ink-muted);
      margin-right: 4px;
    }

    /* Metadata Strip */
    .meta-strip {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 24px;
      padding: 12px 16px;
      background: var(--bg-tint);
      border: 1px solid var(--border-hairline);
      border-radius: 2px;
      margin-bottom: 22px;
      font-size: 12.5px;
    }

    .meta-label {
      color: var(--ink-muted);
      font-weight: 600;
      margin-right: 6px;
    }

    .meta-value {
      color: var(--ink-primary);
      font-weight: 600;
    }

    /* KPI Summary Grid */
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 14px;
      margin-bottom: 26px;
    }

    .kpi-grid.cols-1 { grid-template-columns: minmax(0, 1fr); }
    .kpi-grid.cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .kpi-grid.cols-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .kpi-grid.cols-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }

    .kpi-card {
      padding: 15px 16px;
      border: 1px solid var(--border-hairline);
      border-top: 3px solid var(--ink-muted);
      border-radius: 3px;
      background: var(--bg-tint);
    }

    .kpi-card.tone-dark {
      background: #2C241E;
      border-color: #2C241E;
      border-top-color: #D4AF37;
      color: #FAF8F5;
    }

    .kpi-card.tone-dark .kpi-label {
      color: #C9BCB0;
    }

    .kpi-card.tone-dark .kpi-value {
      color: #FAF8F5;
    }

    .kpi-card.tone-dark .kpi-sub {
      color: #D9CBB9;
    }

    .kpi-card.tone-positive {
      background: var(--tone-pos-bg);
      border-color: var(--tone-pos-border);
      border-top-color: #15803D;
    }

    .kpi-card.tone-positive .kpi-value {
      color: var(--tone-pos-ink);
    }

    .kpi-card.tone-warning {
      background: var(--tone-warn-bg);
      border-color: var(--tone-warn-border);
      border-top-color: #B45309;
    }

    .kpi-card.tone-warning .kpi-value {
      color: var(--tone-warn-ink);
    }

    .kpi-card.tone-danger {
      background: var(--tone-danger-bg);
      border-color: var(--tone-danger-border);
      border-top-color: #B91C1C;
    }

    .kpi-card.tone-danger .kpi-value {
      color: var(--tone-danger-ink);
    }

    .kpi-label {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--ink-muted);
      margin-bottom: 6px;
    }

    .kpi-value {
      font-size: 20px;
      font-weight: 700;
      color: var(--ink-primary);
      font-variant-numeric: tabular-nums;
      line-height: 1.25;
    }

    .kpi-sub {
      font-size: 11.5px;
      color: var(--ink-secondary);
      margin-top: 4px;
      font-variant-numeric: tabular-nums;
    }

    /* Sections & Tables */
    .report-section {
      margin-top: 24px;
    }

    .report-section:first-of-type {
      margin-top: 0;
    }

    .section-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 10px;
      padding-bottom: 6px;
      border-bottom: 1px solid var(--border-hairline);
      break-after: avoid;
      page-break-after: avoid;
    }

    .section-title {
      margin: 0;
      padding-left: 10px;
      border-left: 3px solid var(--accent-brass);
      font-family: 'Iowan Old Style', 'Palatino Linotype', Georgia, 'Noto Serif Bengali', serif;
      font-size: 16px;
      font-weight: 700;
      color: var(--ink-primary);
    }

    .section-sub {
      margin: 2px 0 0;
      font-size: 12px;
      color: var(--ink-muted);
    }

    .section-count {
      font-size: 11.5px;
      font-weight: 600;
      color: var(--ink-muted);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .table-wrap {
      width: 100%;
      overflow-x: auto;
      border: 1px solid var(--border-hairline);
      border-radius: 2px;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12.5px;
      background: var(--bg-paper);
    }

    thead {
      display: table-header-group;
    }

    thead th {
      background: #2C241E;
      color: #FAF8F5;
      font-size: 11px;
      font-weight: 700;
      text-align: left;
      padding: 10px 11px;
      letter-spacing: 0.03em;
      white-space: nowrap;
      border-bottom: 1px solid #1F1914;
    }

    thead th.num {
      text-align: right;
    }

    tbody tr {
      border-bottom: 1px solid #EFEAE1;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    tbody tr.row-base {
      background: var(--bg-paper);
    }

    tbody tr.row-alt {
      background: #FCFBF9;
    }

    tbody tr:hover {
      background: #F6F1E9;
    }

    tbody tr.has-note-subrow {
      border-bottom: none;
      break-after: avoid;
      page-break-after: avoid;
    }

    tbody tr.has-note-subrow td {
      padding-bottom: 4px;
    }

    tbody tr.note-subrow {
      border-bottom: 1px solid #E6DFD3;
      break-before: avoid;
      page-break-before: avoid;
    }

    tbody tr.note-subrow td {
      padding: 2px 11px 9px;
      font-size: 11.5px;
      color: var(--ink-secondary);
      line-height: 1.45;
    }

    .note-line {
      display: flex;
      align-items: baseline;
      gap: 6px;
      padding: 4px 10px;
      background: #F7F3EC;
      border-radius: 2px;
      border: 1px solid #ECE5D8;
    }

    .note-label {
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--ink-muted);
      white-space: nowrap;
      flex-shrink: 0;
    }

    .note-text {
      color: var(--ink-secondary);
      word-break: normal;
      overflow-wrap: break-word;
    }

    tbody td {
      padding: 8.5px 11px;
      color: var(--ink-primary);
      vertical-align: top;
      word-break: normal;
      overflow-wrap: break-word;
    }

    thead th.nowrap,
    tbody td.nowrap {
      white-space: nowrap;
      word-break: keep-all;
      overflow-wrap: normal;
    }

    tbody td.num {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      font-weight: 600;
    }

    tbody td.mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Noto Sans Bengali', monospace;
      font-size: 11.5px;
      white-space: nowrap;
    }

    table.wide-table {
      font-size: 11.8px;
    }

    table.wide-table thead th {
      padding: 9px 8px;
      font-size: 10.5px;
    }

    table.wide-table tbody td {
      padding: 7.5px 8px;
    }

    table.wide-table tbody tr.note-subrow td {
      padding: 2px 8px 8px;
    }

    tbody tr.summary-row {
      background: var(--bg-summary) !important;
      border-top: 2px solid var(--border-strong);
      border-bottom: 2px solid var(--border-strong);
    }

    tbody tr.summary-row td {
      font-weight: 700;
      color: var(--ink-primary);
      padding-top: 10px;
      padding-bottom: 10px;
    }

    .empty-box {
      padding: 28px 16px;
      text-align: center;
      background: var(--bg-tint);
      border: 1px dashed var(--border-hairline);
      color: var(--ink-muted);
      font-size: 13px;
    }

    /* Report Footer */
    .doc-footer {
      margin-top: 28px;
      padding-top: 14px;
      border-top: 1px solid var(--border-hairline);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
      font-size: 11.5px;
      color: var(--ink-muted);
    }

    @media (max-width: 780px) {
      .sheet {
        padding: 22px 18px;
      }
      .kpi-grid.cols-3,
      .kpi-grid.cols-4 {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      .doc-stamp {
        text-align: left;
      }
    }

    @media (max-width: 480px) {
      .kpi-grid.cols-2,
      .kpi-grid.cols-3,
      .kpi-grid.cols-4 {
        grid-template-columns: 1fr;
      }
    }

    @page {
      size: A4 ${orientation};
      margin: 10mm;
    }

    @media print {
      .no-print {
        display: none !important;
      }
      html, body {
        background: #FFFFFF !important;
        font-size: 11.5px;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      .page-container {
        padding: 0 !important;
      }
      .sheet {
        max-width: none !important;
        margin: 0 !important;
        padding: 0 !important;
        border: none !important;
        border-radius: 0 !important;
      }
      .table-wrap {
        overflow: visible !important;
      }
      table {
        font-size: 10.5px;
      }
      table.wide-table {
        font-size: 9.8px;
      }
      thead th {
        padding: 7px 8px;
        font-size: 10px;
      }
      table.wide-table thead th {
        padding: 6px 6px;
        font-size: 9.5px;
      }
      tbody td {
        padding: 6px 8px;
      }
      table.wide-table tbody td {
        padding: 5.5px 6px;
      }
      tbody tr.has-note-subrow td {
        padding-bottom: 2px;
      }
      tbody tr.note-subrow td {
        padding: 1px 8px 6px;
        font-size: 9.8px;
      }
      .note-line {
        padding: 2.5px 7px;
      }
      .kpi-grid {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .kpi-value {
        font-size: 16px;
      }
    }
  </style>
</head>
<body>
  <header class="toolbar no-print">
    <div class="toolbar-inner">
      <div class="toolbar-brand">
        <span class="toolbar-title">${escapeHtml(title)}</span>
        <span class="toolbar-sub">${escapeHtml(fullFilename)}</span>
      </div>
      <div class="toolbar-actions">
        <button type="button" class="btn-print" id="arshod-print-btn" onclick="window.print()">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="6 9 6 2 18 2 18 9"></polyline>
            <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
            <rect x="6" y="14" width="12" height="8"></rect>
          </svg>
          <span>${escapeHtml(printBtnLabel)}</span>
        </button>
      </div>
    </div>
  </header>

  <main class="page-container">
    <article class="sheet">
      <div class="doc-header">
        <div>
          <div class="brand-kicker">${escapeHtml(storeName)} · ${escapeHtml(storeAddress)}</div>
          <h1 class="doc-title">${escapeHtml(title)}</h1>
          ${subtitle ? `<p class="doc-subtitle">${escapeHtml(subtitle)}</p>` : ''}
        </div>
        <div class="doc-stamp">
          ${
            periodLabel
              ? `<div class="doc-stamp-row"><span class="doc-stamp-label">${escapeHtml(periodCaption)}:</span><strong>${escapeHtml(periodLabel)}</strong></div>`
              : ''
          }
          <div class="doc-stamp-row"><span class="doc-stamp-label">${escapeHtml(englishDateLabel)}:</span>${escapeHtml(formattedTimestamp)}</div>
          <div class="doc-stamp-row"><span class="doc-stamp-label">${escapeHtml(banglaDateLabel)}:</span>${escapeHtml(formattedBanglaDate)}</div>
        </div>
      </div>

      ${metadataStripHtml}
      ${summaryGridHtml}
      ${sectionsHtml}

      <footer class="doc-footer">
        <div>${escapeHtml(defaultFooterNote)}</div>
        <div>${escapeHtml(offlineLabel)}</div>
      </footer>
    </article>
  </main>
</body>
</html>`;
}

export function downloadHtmlReport(options: HtmlReportOptions): void {
  const generatedAt = options.generatedAt ?? new Date();
  const htmlContent = buildHtmlReportDocument({ ...options, generatedAt });
  const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const dateStamp = generatedAt.toISOString().slice(0, 10);
  const safePrefix = options.filenamePrefix
    .replace(/[^a-zA-Z0-9\u0980-\u09FF_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'arshod-report';

  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', `${safePrefix}-${dateStamp}.html`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
}
