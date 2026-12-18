import test from 'node:test';
import assert from 'node:assert/strict';
import { formatAuditNoteForDisplay, formatDrawerCategoryLabel } from './auditNotes';
import { buildHtmlReportDocument } from './exportHtmlReport';
import { getReturnLogQuantity, isReturnInventoryLog } from './ledger';
import { enrichAuditLog } from '../components/AuditLogDetailModal';
import { InventoryLog } from '../types/inventory';

test('formatAuditNoteForDisplay translates legacy technical intake memos into plain shop-floor Bangla and plain English', () => {
  const initNote = 'Initial production batch intake · Wholesale: ৳500/pc';
  assert.equal(
    formatAuditNoteForDisplay(initNote, 'bn'),
    'নতুন পোশাক যোগ (প্রাথমিক স্টক) · পাইকারি দর: ৳500/পিস'
  );
  assert.equal(
    formatAuditNoteForDisplay(initNote, 'en'),
    'New Product Added (Opening Stock) · Wholesale: ৳500/pc'
  );

  const restockNote = 'Stockroom replenishment intake (+10 pcs) · Wholesale: ৳500/pc · Paid from Cash Drawer (-৳5,000)';
  assert.equal(
    formatAuditNoteForDisplay(restockNote, 'bn'),
    'নতুন মাল রিসিভ (+10 পিস) · পাইকারি দর: ৳500/পিস · ক্যাশ ড্রয়ার থেকে পরিশোধ (-৳5,000)'
  );
  assert.equal(
    formatAuditNoteForDisplay(restockNote, 'en'),
    'New Stock Received (+10 pcs) · Wholesale: ৳500/pc · Paid from Cash Drawer (-৳5,000)'
  );

  const lotNote = 'Stockroom intake lot: চালান-৪৫ (+5 pcs) · Wholesale: ৳600/pc';
  assert.equal(
    formatAuditNoteForDisplay(lotNote, 'bn'),
    'নতুন মাল রিসিভ · চালান: চালান-৪৫ (+5 পিস) · পাইকারি দর: ৳600/পিস'
  );

  const returnNote = 'Product Return for Bill #REC-801421 (+1 pcs) · Refunded -৳700 from Cash Drawer · Note: সাইজ পরিবর্তন';
  assert.equal(
    formatAuditNoteForDisplay(returnNote, 'bn'),
    'পণ্য রিটার্ন · বিল #REC-801421 (+1 পিস) · ক্যাশ ড্রয়ার থেকে ফেরত -৳700 · নোট: সাইজ পরিবর্তন'
  );
});

test('Bangla auto-generated sale and return memos remain 100% parseable by ledger and AuditLogDetailModal', () => {
  const bnReturnLog: InventoryLog = {
    id: 'log-bn-ret',
    variant_id: 'var-1',
    sku: 'TEST-SKU-1',
    change_amount: 0,
    type: 'RESTOCK',
    previous_stock: 5,
    new_stock: 5,
    notes: 'পণ্য রিটার্ন (বিল #REC-551122) (+2 পিস) · ত্রুটিযুক্ত পণ্য (স্টকে যোগ হয়নি) · ক্যাশ ড্রয়ার থেকে ফেরত -৳1,400',
    created_at: new Date().toISOString(),
  };

  assert.equal(isReturnInventoryLog(bnReturnLog), true);
  assert.equal(getReturnLogQuantity(bnReturnLog), 2);

  const enriched = enrichAuditLog(bnReturnLog, [], [], [], [], [], [], []);
  assert.equal(enriched.isReturn, true);
  assert.equal(enriched.receiptNumber, 'REC-551122');
  assert.equal(enriched.isRefundedFromDrawer, true);
  assert.equal(enriched.financials.refundAmount, 1400);

  // Bangla-generated note renders cleanly in English mode too
  const enDisplay = formatAuditNoteForDisplay(
    'নতুন মাল রিসিভ (+5 পিস) · পাইকারি দর: ৳500/পিস · ক্যাশ ড্রয়ার থেকে পরিশোধ (-৳2,500)',
    'en'
  );
  assert.equal(enDisplay, 'New Stock Received (+5 pcs) · Wholesale: ৳500/pc · Paid from Cash Drawer (-৳2,500)');
});

test('HTML Stock Movement History report applies nowrap on Type column and prevents mid-word Bengali breaks', () => {
  const html = buildHtmlReportDocument({
    filenamePrefix: 'arshod-analytics-summary-today',
    title: 'হিসাব নিকাশ ও সারসংক্ষেপ রিপোর্ট',
    language: 'bn',
    orientation: 'landscape',
    sections: [
      {
        title: 'স্টক পরিবর্তন হিস্ট্রি',
        headers: [
          'তারিখ ও সময়',
          'রশিদ #',
          'ধরন',
          'পোশাক ও সাইজ/রঙ',
          'SKU কোড',
          'পরিবর্তন',
          'মজুত (পূর্ব → নতুন)',
          'ডিসকাউন্ট',
          'মোট মূল্য',
          'মাধ্যম ও ক্রেতা',
        ],
        rows: [
          ['Nov 29, 2026, 02:10 PM', '—', 'রিস্টক', 'Regular Panjabi (M / Navy)', 'ARSHOD-TEST-M', '+১০', '০ → ১০', '—', '৳ ৫,০০০', '—'],
        ],
        monoColumns: [1, 4],
        nowrapColumns: [2],
        numericColumns: [5, 6, 7, 8],
      },
    ],
  });

  assert.equal(html.includes('<table class="wide-table">'), true);
  assert.equal(html.includes('<th class="nowrap">ধরন</th>'), true);
  assert.equal(html.includes('<td class="nowrap">রিস্টক</td>'), true);
  assert.equal(html.includes('word-break: keep-all;'), true);
  assert.equal(html.includes('word-break: normal;'), true);
});

test('formatDrawerCategoryLabel shows easy shop-floor Bangla for system Cash Drawer heads while preserving English mode', () => {
  assert.equal(formatDrawerCategoryLabel('Customer Refund', 'bn'), 'ক্রেতাকে টাকা ফেরত');
  assert.equal(formatDrawerCategoryLabel('Due Collection', 'bn'), 'বাকি আদায়');
  assert.equal(formatDrawerCategoryLabel('Stock Purchase', 'bn'), 'মাল কেনা');
  assert.equal(formatDrawerCategoryLabel('দোকান খরচ (Shop Expense)', 'bn'), 'দোকান খরচ');

  assert.equal(formatDrawerCategoryLabel('Customer Refund', 'en'), 'Customer Refund');
  assert.equal(formatDrawerCategoryLabel('Due Collection', 'en'), 'Due Collection');
  assert.equal(formatDrawerCategoryLabel('Stock Purchase', 'en'), 'Stock Purchase');
});

