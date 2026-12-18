/**
 * Standalone Offline Printable HTML Barcode Tag Sheet Generator
 * Produces a self-contained .html file containing the rendered CODE128 SVG barcodes,
 * exact A4 cutting-guide grid (1.5" x 1" sticker or 2.2" x 3.1" hangtag),
 * and an interactive Print / Save as PDF toolbar button (same experience as HTML reports).
 */

import { toBanglaDigits } from '../i18n/translations';
import { getBrandSlug } from '../config/branding';
import { escapeHtml, ReportLanguage } from './exportHtmlReport';

export type TagSheetFormat = 'HANGTAG' | 'COMPACT_STICKER';
export type TagPrinterOutputMode = 'SHEET_A4' | 'LABEL_ROLL';

export interface TagSheetHtmlOptions {
  /** Inner HTML of the rendered tag cards (containing inline JsBarcode SVGs, with .no-print controls stripped) */
  cardsHtml: string;
  tagCount: number;
  tagFormat: TagSheetFormat;
  printerOutputMode?: TagPrinterOutputMode;
  language: ReportLanguage;
  brandName: string;
  generatedAt?: Date;
}

function formatDateStamp(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function formatReadableTimestamp(date: Date, language: ReportLanguage): string {
  const formatted = date.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  return language === 'bn' ? toBanglaDigits(formatted) : formatted;
}

/**
 * Defense-in-depth HTML sanitizer for exported barcode tag card markup.
 * Strips executable elements (<script>, <iframe>, <object>, <embed>, <foreignObject>,
 * <style>, <link>, <meta>, <base>, <form>), inline event handlers (on*),
 * and unsafe URI schemes (javascript:, vbscript:, data:text/html).
 */
export function sanitizeTagCardsHtml(rawHtml: string): string {
  if (!rawHtml || typeof rawHtml !== 'string') return '';
  let clean = rawHtml;
  // Remove paired dangerous elements and their contents
  clean = clean.replace(
    /<\s*(script|iframe|object|embed|style|form|foreignobject)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi,
    ''
  );
  // Remove self-closing or unclosed dangerous tags
  clean = clean.replace(
    /<\s*\/?\s*(script|iframe|object|embed|style|link|meta|base|form|foreignobject)\b[^>]*\/?>/gi,
    ''
  );
  // Strip inline event handler attributes (e.g. onload=..., onclick=..., onerror=...)
  clean = clean.replace(
    /\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
    ''
  );
  // Strip unsafe URL protocols in href/src/xlink:href/action/formaction attributes
  clean = clean.replace(
    /(\s(?:href|src|xlink:href|action|formaction)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (_match, prefix: string, dq?: string, sq?: string, bare?: string) => {
      const val = (dq ?? sq ?? bare ?? '').trim();
      const normalized = val.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
      if (
        normalized.startsWith('javascript:') ||
        normalized.startsWith('vbscript:') ||
        normalized.startsWith('data:text/html')
      ) {
        return `${prefix}"#"`;
      }
      return _match;
    }
  );
  return clean;
}

export function buildTagSheetHtmlDocument(options: TagSheetHtmlOptions): string {
  const {
    cardsHtml,
    tagCount,
    tagFormat,
    printerOutputMode = 'SHEET_A4',
    language,
    brandName,
    generatedAt = new Date(),
  } = options;

  const isBn = language === 'bn';
  const isSticker = tagFormat === 'COMPACT_STICKER';
  const isLabelRoll = printerOutputMode === 'LABEL_ROLL';
  const localizedCount = isBn ? toBanglaDigits(tagCount) : String(tagCount);
  const dateStamp = formatDateStamp(generatedAt);
  const brandSlug = getBrandSlug(brandName);
  const filename = `${brandSlug}-barcode-tags-${isSticker ? 'sticker' : 'hangtag'}-${isLabelRoll ? 'roll-' : ''}${dateStamp}.html`;

  const docTitle = isBn
    ? `বারকোড ট্যাগ শিট (${localizedCount}টি)`
    : `Barcode Tag Sheet (${localizedCount} tags)`;

  const formatLabel = isSticker
    ? isBn
      ? 'ছোট স্টিকার লেবেল (১.৫" × ১")'
      : 'Compact Sticker Label (1.5" × 1")'
    : isBn
      ? 'বুটিক হ্যাংট্যাগ (২.২" × ৩.১")'
      : 'Boutique Hangtag (2.2" × 3.1")';

  const printerModeLabel = isLabelRoll
    ? isBn
      ? 'থার্মাল লেবেল রোল (প্রতি পেজে ১টি)'
      : 'Thermal Label Roll (1 tag/label)'
    : isBn
      ? 'A4 / লেটার শিট (ইঙ্কজেট/লেজার)'
      : 'A4 / Letter Sheet (Inkjet/Laser)';

  const printBtnLabel = isBn ? 'প্রিন্ট / PDF সেভ করুন' : 'Print / Save as PDF';
  const offlineHint = isLabelRoll
    ? isBn
      ? 'থার্মাল রোল লেবেল প্রিন্টারের জন্য প্রস্তুত (প্রতিটি ট্যাগ আলাদা লেবেলে প্রিন্ট হবে)'
      : 'Thermal Label Roll ready · Each barcode tag prints on its own label'
    : isBn
      ? 'অফলাইন প্রিন্টযোগ্য শিট · A4 / Letter কাগজে প্রিন্ট বা PDF সেভ করতে উপরের বাটনে ক্লিক করুন'
      : 'Offline printable sheet · Click Print / Save as PDF above for A4/Letter output';
  const generatedLabel = isBn ? 'তৈরির সময়' : 'Generated';

  const pageCssSize = isLabelRoll
    ? isSticker
      ? '1.5in 1in'
      : '2.3in 3.2in'
    : 'A4 portrait';
  const pageCssMargin = isLabelRoll ? (isSticker ? '0' : '1.5mm') : '7mm';

  return `<!DOCTYPE html>
<html lang="${isBn ? 'bn' : 'en'}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(brandName)} — ${escapeHtml(docTitle)}</title>
  <style>
    @page {
      size: ${pageCssSize};
      margin: ${pageCssMargin};
    }

    *, *::before, *::after {
      box-sizing: border-box;
    }

    html, body {
      margin: 0;
      padding: 0;
      background: #F5F1EB;
      color: #1F1914;
      font-family: 'Noto Sans Bengali', 'Nirmala UI', 'Kohinoor Bangla', 'Bangla Sangam MN', 'Vrinda', 'SolaimanLipi', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    .toolbar {
      position: sticky;
      top: 0;
      z-index: 50;
      background: #2C241E;
      color: #FAF8F5;
      border-bottom: 1px solid #43372E;
      padding: 12px 20px;
      box-shadow: 0 2px 10px rgba(31, 25, 20, 0.14);
    }

    .toolbar-inner {
      max-width: 1080px;
      margin: 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
    }

    .toolbar-title {
      font-size: 15px;
      font-weight: 700;
      letter-spacing: 0.01em;
    }

    .toolbar-meta {
      font-size: 12px;
      color: #D8CFC2;
      margin-top: 2px;
    }

    .btn-print {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      background: #FAF8F5;
      color: #1F1914;
      border: 1px solid #DDD3C4;
      border-radius: 4px;
      padding: 9px 16px;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      font-family: inherit;
    }

    .btn-print:hover {
      background: #EDE5D8;
    }

    .btn-print svg {
      width: 16px;
      height: 16px;
    }

    .sheet-wrapper {
      max-width: 210mm;
      margin: 18px auto 32px;
      background: #FFFFFF;
      border: 1px solid #E8E2D9;
      border-radius: 4px;
      padding: 7mm;
      box-shadow: 0 4px 18px rgba(31, 25, 20, 0.07);
    }

    .sheet-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding-bottom: 10px;
      margin-bottom: 12px;
      border-bottom: 1px solid #E8E2D9;
      font-size: 12px;
      color: #6B5E52;
      flex-wrap: wrap;
    }

    .print-tag-grid {
      display: ${isLabelRoll ? 'flex' : 'grid'};
      ${isLabelRoll ? 'flex-direction: column; align-items: center; gap: 10px;' : `grid-template-columns: ${isSticker ? 'repeat(4, 1.5in)' : 'repeat(3, 2.2in)'}; gap: ${isSticker ? '3.5mm' : '5mm'}; justify-content: start; align-items: start;`}
    }

    .tag-card-print {
      position: relative;
      background: #FFFFFF;
      border: none;
      border-radius: 2px;
      padding: ${isSticker ? '0.3mm 1mm' : '2.4mm 2.8mm'};
      width: ${isSticker ? '1.5in' : '2.2in'};
      ${isSticker ? 'height: 1in;' : ''}
      min-height: ${isSticker ? '1in' : '2.85in'};
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      gap: ${isSticker ? '0.5px' : '4px'};
      text-align: center;
      break-inside: avoid;
      page-break-inside: avoid;
      ${isLabelRoll ? 'break-after: page; page-break-after: always;' : ''}
      overflow: hidden;
    }

    .tag-vertical-uid {
      position: absolute;
      right: 0.4mm;
      top: 52%;
      transform: translateY(-50%) rotate(180deg);
      writing-mode: vertical-rl;
      text-orientation: mixed;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 8.5px;
      font-weight: 800;
      line-height: 1;
      letter-spacing: 0.04em;
      color: #000000;
      white-space: nowrap;
      pointer-events: none;
    }

    .tag-logo-wrap {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 2px 0 4px;
      flex-shrink: 0;
    }

    .tag-logo-img {
      max-width: 132px;
      max-height: 40px;
      width: auto;
      height: auto;
      object-fit: contain;
      display: block;
      margin: 0 auto;
    }

    .tag-hangtag-uid {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 9.5px;
      font-weight: 700;
      letter-spacing: 0.04em;
      line-height: 1;
      color: #000000;
    }

    .tag-card-print svg {
      max-width: 100% !important;
      ${isSticker ? 'width: 100% !important; height: auto !important; max-height: 46px !important;' : 'width: 100% !important; height: auto !important;'}
      flex-shrink: 0;
      display: block;
      margin: 0 auto;
      shape-rendering: geometricPrecision;
    }

    .tag-card-print.tag-roll-tag svg {
      ${isSticker ? 'max-height: 46px !important;' : ''}
    }

    .tag-card-print.tag-stacked svg {
      ${isSticker ? 'max-height: 38px !important;' : ''}
    }

    .tag-card-print.tag-card-sample svg {
      ${isSticker ? 'max-height: 36px !important;' : ''}
    }

    .tag-card-print.tag-stacked.tag-card-sample svg {
      ${isSticker ? 'max-height: 30px !important;' : ''}
    }

    .tag-brand {
      display: block;
      width: 100%;
      max-width: 100%;
      box-sizing: border-box;
      flex-shrink: 0;
      font-weight: 800;
      font-size: ${isSticker ? '7.5px' : '13px'};
      line-height: 1.02;
      text-transform: uppercase;
      letter-spacing: ${isSticker ? (isBn ? 'normal' : '0.01em') : '0.02em'};
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      color: #000000;
      padding: ${isSticker ? '0 3px' : '0 2px'};
    }

    .tag-name-spec {
      width: 100%;
      max-width: 100%;
      box-sizing: border-box;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: ${isSticker ? '2px' : '5px'};
      white-space: nowrap;
      overflow: hidden;
      line-height: 1.05;
      padding: 0 1px;
      margin-top: ${isSticker ? '0.5px' : '7px'};
    }

    .tag-name-spec-stacked {
      width: 100%;
      max-width: 100%;
      box-sizing: border-box;
      margin-top: ${isSticker ? '0.5px' : '7px'};
    }

    .tag-card-print.tag-card-sample .tag-name-spec,
    .tag-card-print.tag-card-sample .tag-name-spec-stacked {
      margin-top: ${isSticker ? '0.5px' : '5px'};
    }

    .tag-name {
      font-weight: 700;
      font-size: ${isSticker ? '9.5px' : '15px'};
      line-height: ${isSticker ? '1.06' : '1.2'};
      min-width: 0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      color: #000000;
    }

    .tag-spec-sep,
    .tag-meta {
      font-size: ${isSticker ? '8.8px' : '12.5px'};
      font-weight: 700;
      line-height: 1.06;
      color: #000000;
      font-family: ${isBn ? "'Noto Sans Bengali', 'Nirmala UI', 'Kohinoor Bangla', 'Bangla Sangam MN', sans-serif" : "ui-monospace, SFMono-Regular, Menlo, 'Noto Sans Bengali', monospace"};
    }

    .tag-name-spec .tag-meta {
      flex-shrink: 0;
      max-width: 65%;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .tag-card-print.tag-stacked .tag-name {
      font-size: ${isSticker ? '8.8px' : '14.5px'};
      line-height: 1.04;
      margin-top: 0;
    }

    .tag-card-print.tag-stacked .tag-meta {
      font-size: ${isSticker ? '8px' : '12px'};
      line-height: 1.04;
      margin-top: 0;
      max-width: 100%;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .tag-barcode-wrap {
      width: 100%;
      flex-shrink: 0;
      margin: ${isSticker ? '0' : '2px 0'};
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: center;
      gap: ${isSticker ? '2px' : '7px'};
      overflow: hidden;
    }

    .tag-card-print.tag-stacked .tag-barcode-wrap {
      gap: ${isSticker ? '1.5px' : '5px'};
    }

    .tag-uid-sku {
      width: 100%;
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: ${isSticker ? '0' : '2px'};
      max-width: 100%;
      min-width: 0;
    }

    .tag-price {
      flex-shrink: 0;
      font-family: ${isBn ? "'Noto Sans Bengali', 'Nirmala UI', 'Kohinoor Bangla', 'Bangla Sangam MN', sans-serif" : "'Inter', ui-monospace, SFMono-Regular, Menlo, 'Noto Sans Bengali', sans-serif"};
      font-variant-numeric: ${isBn ? 'normal' : 'tabular-nums'};
      font-weight: 800;
      font-size: ${isSticker ? '14.5px' : '23px'};
      line-height: ${isSticker ? '1.02' : '1.12'};
      padding-top: ${isSticker ? '0' : '3px'};
      border-top: none;
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: center;
      gap: 1px;
      color: #000000;
    }

    .tag-card-print.tag-stacked .tag-price {
      font-size: ${isSticker ? '13.5px' : '23px'};
    }

    .tag-card-print.tag-stacked.tag-card-sample .tag-price {
      font-size: ${isSticker ? '12.5px' : '23px'};
    }

    .tag-price-label {
      font-size: ${isSticker ? '10px' : '11px'};
      font-weight: 700;
      color: #000000;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }

    .tag-price-amount {
      font-size: ${isSticker ? '14.5px' : '23px'};
      font-weight: 800;
      line-height: 1.12;
      color: #000000;
    }

    .tag-price svg {
      display: inline-block;
      margin: 0 2px 0 0;
      width: ${isSticker ? '8px' : '11px'};
      height: ${isSticker ? '10px' : '13px'};
    }

    .tag-card-sample {
      border: none !important;
      background: #FFFBEB !important;
    }

    .tag-sample-banner {
      background: #92400E;
      color: #FFFFFF;
      font-weight: 800;
      font-size: ${isSticker ? '5.5px' : '9px'};
      letter-spacing: 0.08em;
      text-transform: uppercase;
      padding: ${isSticker ? '0.5px 2px' : '2.5px 6px'};
      margin-bottom: ${isSticker ? '0' : '5px'};
      border-radius: 1px;
      text-align: center;
    }

    .tag-uid-line {
      font-family: ui-monospace, SFMono-Regular, Menlo, 'Noto Sans Bengali', monospace;
      font-size: ${isSticker ? '11px' : '15px'};
      font-weight: 800;
      color: #000000;
      letter-spacing: ${isSticker ? '0.04em' : '0.06em'};
      line-height: ${isSticker ? '1.06' : '1.1'};
      margin-top: 0;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .tag-card-print.tag-stacked .tag-uid-line {
      font-size: ${isSticker ? '10px' : '14.5px'};
    }

    .tag-card-print.tag-card-sample .tag-uid-line {
      font-size: ${isSticker ? '9.5px' : '12px'};
      letter-spacing: ${isSticker ? '0.025em' : '0.03em'};
      color: #78350F;
    }

    .tag-card-print.tag-stacked.tag-card-sample .tag-uid-line {
      font-size: ${isSticker ? '8.5px' : '12px'};
    }

    .tag-uid-line.tag-roll-sku-line {
      font-size: ${isSticker ? '10px' : '15px'};
      letter-spacing: ${isSticker ? '0.01em' : '0.06em'};
    }

    .tag-card-print.tag-stacked .tag-uid-line.tag-roll-sku-line {
      font-size: ${isSticker ? '9.5px' : '14.5px'};
    }

    .tag-uid-line.tag-roll-sku-line.tag-sku-long {
      font-size: ${isSticker ? '8.5px' : '13px'};
      letter-spacing: 0;
    }

    .tag-card-print.tag-stacked .tag-uid-line.tag-roll-sku-line.tag-sku-long {
      font-size: ${isSticker ? '8px' : '12.5px'};
    }

    .tag-sku-line {
      font-family: ui-monospace, SFMono-Regular, Menlo, 'Noto Sans Bengali', monospace;
      font-size: ${isSticker ? '10px' : '10px'};
      font-weight: 800;
      color: #000000;
      letter-spacing: ${isSticker ? '0.01em' : '0.02em'};
      line-height: ${isSticker ? '1.06' : '1.05'};
      margin-top: ${isSticker ? '2px' : '0'};
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .tag-card-print.tag-stacked .tag-sku-line {
      font-size: ${isSticker ? '9.5px' : '9.5px'};
      margin-top: ${isSticker ? '1.5px' : '0'};
    }

    .tag-card-print.tag-card-sample .tag-sku-line {
      font-size: ${isSticker ? '9px' : '9.5px'};
      margin-top: ${isSticker ? '1.5px' : '0'};
      color: #78350F;
    }

    .tag-card-print.tag-stacked.tag-card-sample .tag-sku-line {
      margin-top: ${isSticker ? '1px' : '0'};
    }

    .tag-sku-line.tag-sku-long {
      font-size: ${isSticker ? '8.5px' : '9.5px'};
      letter-spacing: 0;
    }

    .tag-card-print.tag-stacked .tag-sku-line.tag-sku-long {
      font-size: ${isSticker ? '8px' : '9px'};
    }

    .tag-card-print.tag-card-sample .tag-sku-line.tag-sku-long {
      font-size: ${isSticker ? '7.5px' : '9px'};
    }

    .tag-footer {
      font-size: 7px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      border-top: none;
      padding-top: 3px;
      margin-top: 4px;
      display: flex;
      justify-content: space-between;
      color: #222222;
    }

    .no-print {
      display: block;
    }

    @media print {
      html, body {
        background: #FFFFFF !important;
      }

      .no-print,
      .toolbar,
      .sheet-banner {
        display: none !important;
      }

      .sheet-wrapper {
        max-width: none !important;
        margin: 0 !important;
        padding: 0 !important;
        border: none !important;
        box-shadow: none !important;
      }
    }
  </style>
</head>
<body>
  <header class="toolbar no-print">
    <div class="toolbar-inner">
      <div>
        <div class="toolbar-title">${escapeHtml(brandName)} — ${escapeHtml(docTitle)}</div>
        <div class="toolbar-meta">${escapeHtml(formatLabel)} · ${escapeHtml(printerModeLabel)} · ${escapeHtml(filename)}</div>
      </div>
      <button type="button" class="btn-print" id="store-tags-print-btn" onclick="window.print()">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="6 9 6 2 18 2 18 9"></polyline>
          <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
          <rect x="6" y="14" width="12" height="8"></rect>
        </svg>
        <span>${escapeHtml(printBtnLabel)}</span>
      </button>
    </div>
  </header>

  <main class="sheet-wrapper">
    <div class="sheet-banner no-print">
      <span>${escapeHtml(offlineHint)}</span>
      <span>${escapeHtml(generatedLabel)}: ${escapeHtml(formatReadableTimestamp(generatedAt, language))}</span>
    </div>
    <div class="print-tag-grid">${sanitizeTagCardsHtml(cardsHtml)}</div>
  </main>
</body>
</html>`;
}

export function downloadTagSheetHtml(options: TagSheetHtmlOptions): string {
  const generatedAt = options.generatedAt ?? new Date();
  const dateStamp = formatDateStamp(generatedAt);
  const formatSlug = options.tagFormat === 'COMPACT_STICKER' ? 'sticker' : 'hangtag';
  const modeSlug = options.printerOutputMode === 'LABEL_ROLL' ? 'roll-' : '';
  const brandSlug = getBrandSlug(options.brandName);
  const filename = `${brandSlug}-barcode-tags-${formatSlug}-${modeSlug}${dateStamp}.html`;

  const html = buildTagSheetHtmlDocument({ ...options, generatedAt });
  const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}
