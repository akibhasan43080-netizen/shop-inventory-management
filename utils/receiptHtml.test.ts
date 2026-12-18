import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReceiptHtmlDocument, getReceiptPaperSpec } from './receiptHtml';
import { formatMoney, formatPaymentMode, formatReceiptTimestamp } from './thermalPrint';

const SAMPLE_RECEIPT = {
  uniqueBillRecordNo: 'REC-123456',
  productNameOrSP: 'Sample Garment Panjabi (Staff)',
  sku: 'STORE-REG-NAVY-M (M/Navy)',
  quantity: 1,
  unitPrice: 3200,
  subTotal: 3200,
  discount: 200,
  amountDue: 0,
  receiveAmount: 3000,
  cashAmount: 3000,
  cardAmount: 0,
  change: 0,
  modeOfPayment: 'Cash',
  grandTotal: 3000,
  dailyInvoiceSerial: 4,
  formattedDate: '30-Nov-2026  07:30 PM',
  totalLinePrice: 3200,
};

test('getReceiptPaperSpec supports 80mm, 58mm, and A4 printers in both languages', () => {
  assert.equal(getReceiptPaperSpec('58mm', 'en').pageCssSize, '58mm auto');
  assert.equal(getReceiptPaperSpec('80mm', 'en').pageCssSize, '80mm auto');
  assert.equal(getReceiptPaperSpec('A4', 'en').pageCssSize, 'A4 portrait');
  assert.equal(getReceiptPaperSpec('80mm', 'bn').shortLabel, '৮০মিমি পস');
});

test('buildReceiptHtmlDocument embeds selected paper @page rules and escaped receipt fields in EN & BN', () => {
  const html58En = buildReceiptHtmlDocument(SAMPLE_RECEIPT, '58mm', 'en');
  assert.ok(html58En.includes('size: 58mm auto;'));
  assert.ok(html58En.includes('width: 56mm;'));
  assert.ok(html58En.includes('REC-123456'));
  assert.ok(html58En.includes('Sales Memo'));
  assert.ok(html58En.includes('Grand Total: 3,000.00'));

  const htmlBn = buildReceiptHtmlDocument(SAMPLE_RECEIPT, '80mm', 'bn');
  assert.ok(htmlBn.includes('<html lang="bn">'));
  assert.ok(htmlBn.includes('বিক্রয় মেমো'));
  assert.ok(htmlBn.includes('আপনার দোকানের নাম'));
  assert.ok(htmlBn.includes('সর্বমোট: ৩,০০০.০০'));
  assert.ok(htmlBn.includes('মাধ্যম: ক্যাশ'));
  assert.ok(!htmlBn.includes('Sales Memo'));

  const htmlA4 = buildReceiptHtmlDocument(SAMPLE_RECEIPT, 'A4', 'en');
  assert.ok(htmlA4.includes('size: A4 portrait;'));
  assert.ok(htmlA4.includes('width: 105mm;'));
});

test('thermalPrint money, timestamp, and payment mode helpers respect language mode', () => {
  assert.equal(formatMoney(3200, 'en'), '3,200.00');
  assert.equal(formatMoney(3200, 'bn'), '৩,২০০.০০');
  assert.equal(formatPaymentMode('বিকাশ / নগদ (MFS)', 'en'), 'bKash / Nagad (MFS)');
  assert.equal(formatPaymentMode('Cash', 'bn'), 'ক্যাশ');
  const d = new Date(2026, 11, 1, 9, 15, 0);
  assert.ok(formatReceiptTimestamp(d, 'bn').includes('০১-ডিসে-২০২৬'));
  assert.ok(formatReceiptTimestamp(d, 'en').includes('01-Dec-2026'));
});

test('buildReceiptHtmlDocument expands naturally for 15+ item rows without clipping summary or footer', () => {
  const manyItems = Array.from({ length: 15 }, (_, idx) => ({
    productName: `Boutique Item ${idx + 1}`,
    sku: `STORE-ITEM-${idx + 1}-L`,
    spec: 'L/Ivory',
    quantity: 1,
    unitPrice: 1000,
    totalLinePrice: 1000,
  }));
  const html = buildReceiptHtmlDocument(
    {
      ...SAMPLE_RECEIPT,
      quantity: 15,
      subTotal: 15000,
      discount: 500,
      receiveAmount: 14500,
      cashAmount: 14500,
      grandTotal: 14500,
      items: manyItems,
    },
    '80mm',
    'en'
  );
  assert.ok(html.includes('Boutique Item 1'));
  assert.ok(html.includes('Boutique Item 15'));
  assert.ok(html.includes('Items: 15'));
  assert.ok(html.includes('Total Qty: 15'));
  assert.ok(html.includes('Grand Total: 14,500.00'));
  assert.ok(html.includes('height: auto;'));
  assert.ok(html.includes('overflow: visible;'));
});

