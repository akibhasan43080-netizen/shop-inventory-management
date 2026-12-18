import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHtmlReportDocument,
  escapeHtml,
  formatBanglaCalendarDate,
  formatReportCurrency,
  formatReportNumber,
} from './exportHtmlReport';

test('escapeHtml safely escapes special HTML characters', () => {
  assert.equal(
    escapeHtml(`<script>alert("x&'y")</script>`),
    '&lt;script&gt;alert(&quot;x&amp;&#39;y&quot;)&lt;/script&gt;'
  );
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
});

test('formatReportCurrency and formatReportNumber localize English and Bangla digits', () => {
  assert.equal(formatReportCurrency(12500, 'en'), '৳ 12,500');
  assert.equal(formatReportCurrency(-450, 'en'), '-৳ 450');
  assert.equal(formatReportCurrency(12500, 'bn'), '৳ ১২,৫০০');
  assert.equal(formatReportNumber(3045, 'bn'), '৩,০৪৫');
});

test('formatBanglaCalendarDate converts Gregorian dates accurately using Bangladesh revised calendar', () => {
  // April 14 -> 1 Boishakh
  assert.equal(formatBanglaCalendarDate(new Date('2026-04-14T06:00:00Z'), 'bn'), '১ বৈশাখ ১৪৩৩ বঙ্গাব্দ');
  // Feb 21 -> 8 Falgun
  assert.equal(formatBanglaCalendarDate(new Date('2026-02-21T06:00:00Z'), 'bn'), '৮ ফাল্গুন ১৪৩২ বঙ্গাব্দ');
  // Leap year Feb 29, 2024 -> 16 Falgun 1430
  assert.equal(formatBanglaCalendarDate(new Date('2024-02-29T06:00:00Z'), 'bn'), '১৬ ফাল্গুন ১৪৩০ বঙ্গাব্দ');
  // Nov 27, 2026 -> 12 Ogrohayon 1433
  assert.equal(formatBanglaCalendarDate(new Date('2026-11-27T06:00:00Z'), 'bn'), '১২ অগ্রহায়ণ ১৪৩৩ বঙ্গাব্দ');
  assert.equal(
    formatBanglaCalendarDate(new Date('2026-11-27T06:00:00Z'), 'en'),
    '12 Ogrohayon 1433 BS (১২ অগ্রহায়ণ ১৪৩৩)'
  );
});

test('buildHtmlReportDocument generates offline-only standalone HTML with Print / PDF button', () => {
  const html = buildHtmlReportDocument({
    filenamePrefix: 'arshod-test-report',
    title: 'Executive Summary <Report>',
    subtitle: 'Offline financial snapshot',
    language: 'en',
    periodLabel: 'Last 7 Days',
    generatedAt: new Date('2026-11-24T10:30:00Z'),
    metadata: [{ label: 'Customer', value: 'A & B <Boutique>' }],
    summaryCards: [
      { label: 'Sales Revenue', value: '৳ 45,000', sub: '12 units sold', tone: 'dark' },
      { label: 'Net Profit', value: '৳ 18,500', tone: 'positive' },
    ],
    headers: ['Date', 'Item', 'Amount'],
    rows: [
      ['Nov 24', 'Jamdani Sharee <Gold>', '৳ 12,500'],
      ['Total', '1 item', '৳ 12,500'],
    ],
    numericColumns: [2],
    summaryRowIndices: [1],
  });

  // Valid standalone HTML5 document
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.includes('<meta charset="UTF-8" />'));

  // Strictly offline: zero external HTTP(S) URLs
  assert.equal(/https?:\/\//i.test(html), false, 'HTML report must not reference any external URLs');

  // Print / Save as PDF toolbar button & print CSS
  assert.ok(html.includes('onclick="window.print()"'));
  assert.ok(html.includes('Print / Save as PDF'));
  assert.ok(html.includes('@media print'));
  assert.ok(html.includes('.no-print'));

  // Brand name appears strictly ONCE in <body>, updated Sylhet location, and Bangla calendar date shown
  const bodyHtml = html.slice(html.indexOf('<body>'));
  assert.equal((bodyHtml.match(/Arshod Cloth Store/g) || []).length, 1);
  assert.ok(bodyHtml.includes('Shahjalal Market, Kulaura, Moulvibazar, Sylhet'));
  assert.ok(bodyHtml.includes('9 Ogrohayon 1433 BS'));

  // Proper HTML escaping of user/dynamic data
  assert.ok(html.includes('Executive Summary &lt;Report&gt;'));
  assert.ok(html.includes('A &amp; B &lt;Boutique&gt;'));
  assert.ok(html.includes('Jamdani Sharee &lt;Gold&gt;'));
  assert.equal(html.includes('<Gold>'), false);

  // Highlighted summary row & numeric alignment
  assert.ok(html.includes('summary-row'));
  assert.ok(html.includes('<td class="num">৳ 12,500</td>'));
});

test('buildHtmlReportDocument supports Bangla multi-section reports and empty state', () => {
  const html = buildHtmlReportDocument({
    filenamePrefix: 'arshod-bn-summary',
    title: 'অ্যানালিটিক্স ও সারসংক্ষেপ রিপোর্ট',
    language: 'bn',
    periodLabel: 'আজকের হিসাব',
    generatedAt: new Date('2026-11-27T06:00:00Z'),
    sections: [
      {
        title: 'ক্যাটাগরিভিত্তিক স্টক ও বিক্রয়',
        headers: ['ক্যাটাগরি', 'মজুত', 'বিক্রয় আয়'],
        rows: [['পুরুষ — পাঞ্জাবি', '১২', '৳ ২৪,০০০']],
        numericColumns: [1, 2],
      },
      {
        title: 'ফাঁকা বিভাগ',
        headers: ['তারিখ', 'বিবরণ'],
        rows: [],
      },
    ],
  });

  const bodyHtml = html.slice(html.indexOf('<body>'));
  assert.ok(html.includes('<html lang="bn">'));
  assert.equal((bodyHtml.match(/আরশদ ক্লথ স্টোর/g) || []).length, 1);
  assert.ok(bodyHtml.includes('শাহজালাল মার্কেট, কুলাউড়া, মৌলভীবাজার, সিলেট'));
  assert.ok(bodyHtml.includes('১২ অগ্রহায়ণ ১৪৩৩ বঙ্গাব্দ'));
  assert.ok(html.includes('প্রিন্ট / PDF ডাউনলোড'));
  assert.ok(html.includes('ক্যাটাগরিভিত্তিক স্টক ও বিক্রয়'));
  assert.ok(html.includes('এই বিভাগে কোনো তথ্য পাওয়া যায়নি।'));
  assert.equal(/https?:\/\//i.test(html), false);
});

test('buildHtmlReportDocument renders horizontal note sub-rows beneath parent rows', () => {
  const html = buildHtmlReportDocument({
    filenamePrefix: 'arshod-audit-test',
    title: 'Audit Trail',
    language: 'bn',
    headers: ['তারিখ', 'রশিদ #', 'পোশাকের নাম', 'মোট বিল'],
    rows: [
      ['Nov 22', '#REC-876854', 'Regular Panjabi', '৳ ৩,২০০'],
      ['Nov 21', '—', 'Junior Panjabi', '৳ ১,৮৫০'],
    ],
    rowNotes: ['Bill #REC-876854 · Paid via Cash · <Verified>', null],
  });

  assert.ok(html.includes('class="row-base has-note-subrow"'));
  assert.ok(html.includes('<tr class="note-subrow row-base"><td colspan="4">'));
  assert.ok(html.includes('Bill #REC-876854 · Paid via Cash · &lt;Verified&gt;'));
  assert.ok(html.includes('নোট:'));
  // Second row has no note so it should not render a sub-row
  assert.equal(html.includes('class="note-subrow row-alt"'), false);
});

