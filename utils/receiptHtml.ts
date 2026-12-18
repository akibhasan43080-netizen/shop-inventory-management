import { getActiveBranding } from '../config/branding';
import { escapeHtml } from './exportHtmlReport';
import {
  formatMoney,
  formatPaymentMode,
  formatReceiptLineQty,
  formatReceiptNumber,
  formatReceiptTimestamp,
  formatReceiptTotalQtySummary,
  getReceiptTranslations,
  PopulatedThermalReceiptState,
  ReceiptLanguage,
  resolveActiveReceiptLanguage,
  resolveReceiptItems,
} from './thermalPrint';

export type ReceiptPaperMode = '80mm' | '58mm' | 'A4';

const RECEIPT_PAPER_STORAGE_KEY = 'store_pos_receipt_paper_size_v1';

export function getSavedReceiptPaperMode(): ReceiptPaperMode {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return '80mm';
  }
  const saved = localStorage.getItem(RECEIPT_PAPER_STORAGE_KEY);
  if (saved === '58mm' || saved === '80mm' || saved === 'A4') {
    return saved;
  }
  return '80mm';
}

export function saveReceiptPaperMode(mode: ReceiptPaperMode): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  localStorage.setItem(RECEIPT_PAPER_STORAGE_KEY, mode);
}

export function getReceiptPaperSpec(
  mode: ReceiptPaperMode,
  language: ReceiptLanguage = 'en'
): {
  label: string;
  shortLabel: string;
  pageCssSize: string;
  slipWidthCss: string;
  pageMarginCss: string;
} {
  const isBn = language === 'bn';
  switch (mode) {
    case '58mm':
      return {
        label: isBn ? '৫৮মিমি মিনি থার্মাল রোল' : '58mm Mini Thermal Roll',
        shortLabel: isBn ? '৫৮মিমি মিনি' : '58mm Mini',
        pageCssSize: '58mm auto',
        slipWidthCss: '56mm',
        pageMarginCss: '0',
      };
    case 'A4':
      return {
        label: isBn ? 'A4 / লেটার অফিস প্রিন্টার' : 'A4 / Letter Office Printer',
        shortLabel: isBn ? 'A4 / সাধারণ' : 'A4 / Standard',
        pageCssSize: 'A4 portrait',
        slipWidthCss: '105mm',
        pageMarginCss: '10mm',
      };
    case '80mm':
    default:
      return {
        label: isBn ? '৮০মিমি (৩.২") পস থার্মাল রোল' : '80mm (3.2") POS Thermal Roll',
        shortLabel: isBn ? '৮০মিমি পস' : '80mm POS',
        pageCssSize: '80mm auto',
        slipWidthCss: '78mm',
        pageMarginCss: '0',
      };
  }
}

export function buildReceiptHtmlDocument(
  receipt: PopulatedThermalReceiptState,
  paperMode: ReceiptPaperMode = '80mm',
  language?: ReceiptLanguage
): string {
  const activeLanguage = resolveActiveReceiptLanguage(language ?? receipt.language);
  const rt = getReceiptTranslations(activeLanguage);
  const spec = getReceiptPaperSpec(paperMode, activeLanguage);
  const isMini = paperMode === '58mm';
  const isA4 = paperMode === 'A4';

  const baseFontSize = isMini ? '9.5px' : isA4 ? '12px' : '10.5px';
  const headerBrandSize = isMini ? '14px' : isA4 ? '19px' : '16px';
  const paddingCss = isMini ? '2mm' : isA4 ? '8mm' : '2.5mm';

  const localizedSerial = formatReceiptNumber(receipt.dailyInvoiceSerial, activeLanguage);
  const localizedDate = receipt.timestampMs
    ? formatReceiptTimestamp(new Date(receipt.timestampMs), activeLanguage)
    : activeLanguage === 'bn'
      ? formatReceiptNumber(receipt.formattedDate, 'bn')
      : receipt.formattedDate;
  const localizedPaymentMode = formatPaymentMode(receipt.modeOfPayment, activeLanguage);
  const lineItems = resolveReceiptItems(receipt);
  const totalQtySummaryText = formatReceiptTotalQtySummary(lineItems, activeLanguage);
  const itemRowsHtml = lineItems
    .map((item, idx) => {
      const idxText = formatReceiptNumber(idx + 1, activeLanguage);
      const qtyText = formatReceiptLineQty(item, activeLanguage);
      const labelHtml = item.productName
        ? `<div style="font-weight:700;">${escapeHtml(item.productName)}</div><div style="font-size:0.88em;word-break:break-all;">${escapeHtml(item.sku)}${item.spec ? ` (${escapeHtml(item.spec)})` : ''}</div>`
        : `<div style="word-break:break-all;">${escapeHtml(item.sku)}</div>`;
      return `          <tr>
            <td>${escapeHtml(idxText)}</td>
            <td>${labelHtml}</td>
            <td style="text-align:center;">${escapeHtml(qtyText)}</td>
            <td style="text-align:right;padding-right:6px;white-space:nowrap;">${escapeHtml(formatMoney(item.unitPrice, activeLanguage))}</td>
            <td style="text-align:right;font-weight:700;white-space:nowrap;">${escapeHtml(formatMoney(item.totalLinePrice, activeLanguage))}</td>
          </tr>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="${activeLanguage}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(rt.invoiceHeading(localizedSerial))} (${escapeHtml(receipt.uniqueBillRecordNo)})</title>
  <style>
    @page {
      size: ${spec.pageCssSize};
      margin: ${spec.pageMarginCss};
    }

    *, *::before, *::after {
      box-sizing: border-box;
    }

    html, body {
      margin: 0;
      padding: 0;
      background: #F5F1EB;
      color: #000000;
      font-family: 'JetBrains Mono', 'Noto Sans Bengali', ui-monospace, SFMono-Regular, Menlo, monospace;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    .toolbar {
      position: sticky;
      top: 0;
      z-index: 20;
      background: #2C241E;
      color: #FAF8F5;
      padding: 10px 16px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      font-family: 'Plus Jakarta Sans', 'Noto Sans Bengali', system-ui, sans-serif;
    }

    .toolbar-meta {
      font-size: 12px;
      color: #D8CFC2;
    }

    .btn-print {
      background: #FAF8F5;
      color: #1F1914;
      border: 1px solid #DDD3C4;
      border-radius: 4px;
      padding: 8px 14px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }

    .slip-stage {
      padding: 20px 10px;
      display: flex;
      justify-content: center;
    }

    .receipt-slip {
      width: ${spec.slipWidthCss};
      max-width: 100%;
      height: auto;
      overflow: visible;
      background: #FFFFFF;
      color: #000000;
      padding: ${paddingCss};
      border: ${isA4 ? '1px solid #D1C6B4' : '1px dashed #CCCCCC'};
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.08);
      font-size: ${baseFontSize};
      font-weight: 600;
      line-height: 1.35;
    }

    .text-center { text-align: center; }
    .text-right { text-align: right; }
    .font-bold { font-weight: 700; }
    .brand { font-size: ${headerBrandSize}; font-weight: 800; letter-spacing: 0.04em; text-transform: uppercase; }
    .memo-badge { display: inline-block; font-weight: 800; font-size: 1.15em; border-bottom: 2px solid #000; padding-bottom: 1px; margin-top: 4px; }
    .meta-row { display: flex; justify-content: space-between; gap: 6px; margin-top: 2px; font-weight: 600; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: inherit; font-weight: 600; }
    th, td { padding: 3px 2px; vertical-align: top; }
    th { font-weight: 800; }
    thead tr { border-top: 1.5px dotted #000; border-bottom: 1.5px dotted #000; }
    tbody tr { border-bottom: 1px dotted #000; break-inside: avoid; page-break-inside: avoid; }
    .summary { margin-top: 6px; break-inside: avoid; page-break-inside: avoid; font-weight: 600; }
    .sum-row { display: flex; justify-content: flex-end; gap: 8px; margin-top: 2px; }
    .sum-val { min-width: 68px; text-align: right; font-weight: 700; }
    .grand-row { display: flex; justify-content: space-between; align-items: baseline; border-top: 1.5px dotted #000; margin-top: 4px; padding-top: 4px; font-weight: 800; font-size: 1.12em; flex-wrap: wrap; gap: 4px; }
    .footer { margin-top: 8px; padding-top: 5px; border-top: 1.5px dotted #000; font-size: 0.92em; font-weight: 600; break-inside: avoid; page-break-inside: avoid; }

    @media print {
      html, body {
        background: #FFFFFF !important;
        height: auto !important;
        overflow: visible !important;
      }
      .no-print {
        display: none !important;
      }
      .slip-stage {
        padding: 0 !important;
        display: block !important;
      }
      .receipt-slip {
        width: ${spec.slipWidthCss} !important;
        height: auto !important;
        overflow: visible !important;
        border: none !important;
        box-shadow: none !important;
        margin: ${isA4 ? '0 auto' : '0'} !important;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar no-print">
    <div>
      <strong>${escapeHtml(rt.invoiceHeading(localizedSerial))}</strong>
      <div class="toolbar-meta">${escapeHtml(spec.label)} · ${escapeHtml(receipt.uniqueBillRecordNo)}</div>
    </div>
    <button type="button" class="btn-print" onclick="window.print()">${escapeHtml(rt.printSavePdfBtn)}</button>
  </div>

  <div class="slip-stage">
    <div class="receipt-slip">
      <div class="text-center">
        <div class="brand">${escapeHtml(rt.brandName)}</div>
        <div>${escapeHtml(rt.address)}</div>
        <div>${escapeHtml(rt.contact)}</div>
        <div class="memo-badge">${escapeHtml(rt.salesMemo)}</div>
      </div>

      <div style="margin-top:6px;">
        <div class="meta-row"><span><strong>${escapeHtml(rt.spLabel)}</strong></span><span>${escapeHtml(receipt.productNameOrSP)}</span></div>
        <div class="meta-row"><span><strong>${escapeHtml(rt.dateLabel)}</strong></span><span>${escapeHtml(localizedDate)}</span></div>
        <div class="meta-row">
          <span><strong>${escapeHtml(rt.invoiceShortLabel)}</strong> #${escapeHtml(localizedSerial)}</span>
          <span><strong>${escapeHtml(rt.billShortLabel)}</strong> ${escapeHtml(receipt.uniqueBillRecordNo)}</span>
        </div>
      </div>

      <table>
        <thead>
          <tr>
            <th style="text-align:left;">${escapeHtml(rt.colIndex)}</th>
            <th style="text-align:left;">${escapeHtml(rt.colItemSku)}</th>
            <th style="text-align:center;">${escapeHtml(rt.colQty)}</th>
            <th style="text-align:right;padding-right:6px;white-space:nowrap;">${escapeHtml(rt.colUnitPrice)}</th>
            <th style="text-align:right;white-space:nowrap;">${escapeHtml(rt.colTotalShort)}</th>
          </tr>
        </thead>
        <tbody>
${itemRowsHtml}
        </tbody>
      </table>
      ${
        lineItems.length > 1
          ? `<div class="meta-row" style="font-size:0.9em;margin-top:4px;"><span>${escapeHtml(
              activeLanguage === 'bn'
                ? `মোট আইটেম: ${formatReceiptNumber(lineItems.length, activeLanguage)}`
                : `Items: ${lineItems.length}`
            )}</span><span><strong>${escapeHtml(totalQtySummaryText)}</strong></span></div>`
          : ''
      }

      <div class="summary">
        <div class="sum-row"><span>${escapeHtml(rt.subTotalLabel)}</span><span class="sum-val">${escapeHtml(formatMoney(receipt.subTotal, activeLanguage))}</span></div>
        <div class="sum-row"><span>${escapeHtml(rt.discountLabel)}</span><span class="sum-val">${escapeHtml(formatMoney(receipt.discount, activeLanguage))}</span></div>
        <div class="sum-row"><span>${escapeHtml(rt.amountDueLabel)}</span><span class="sum-val">${escapeHtml(formatMoney(receipt.amountDue, activeLanguage))}</span></div>
        <div class="sum-row"><span>${escapeHtml(rt.receiveAmountLabel)}</span><span class="sum-val">${escapeHtml(formatMoney(receipt.receiveAmount, activeLanguage))}</span></div>
        <div class="sum-row"><span>${escapeHtml(rt.cashAmountLabel)}</span><span class="sum-val">${escapeHtml(formatMoney(receipt.cashAmount, activeLanguage))}</span></div>
        <div class="sum-row"><span>${escapeHtml(rt.cardMfsLabel)}</span><span class="sum-val">${escapeHtml(formatMoney(receipt.cardAmount, activeLanguage))}</span></div>
        <div class="sum-row"><span>${escapeHtml(rt.changeLabel)}</span><span class="sum-val">${escapeHtml(formatMoney(receipt.change, activeLanguage))}</span></div>

        <div class="grand-row">
          <span>${escapeHtml(rt.payShortLabel)} ${escapeHtml(localizedPaymentMode)}</span>
          <span>${escapeHtml(rt.grandTotalLabel)} ${escapeHtml(formatMoney(receipt.grandTotal, activeLanguage))}</span>
        </div>
      </div>

      <div class="footer">
        <div>${escapeHtml(rt.policy1)}</div>
        <div>${escapeHtml(rt.policy2)}</div>
        <div class="text-center font-bold" style="letter-spacing:0.12em;padding-top:4px;">${escapeHtml(rt.thankYou)}</div>
        <div style="padding-top:3px;">${escapeHtml(rt.printDateLabel)} ${escapeHtml(localizedDate)}</div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

export function downloadReceiptHtml(
  receipt: PopulatedThermalReceiptState,
  paperMode: ReceiptPaperMode = '80mm',
  language?: ReceiptLanguage
): string {
  const html = buildReceiptHtmlDocument(receipt, paperMode, language);
  const safeBill = receipt.uniqueBillRecordNo.replace(/[^A-Za-z0-9_-]/g, '');
  const brandSlug = getActiveBranding('en').slug;
  const filename = `${brandSlug}-receipt-${safeBill || 'memo'}-${paperMode}.html`;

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
