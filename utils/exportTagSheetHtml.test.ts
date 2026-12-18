import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTagSheetHtmlDocument } from './exportTagSheetHtml';

test('buildTagSheetHtmlDocument supports A4 Sheet and Thermal Label Roll printer modes', () => {
  const sheetHtml = buildTagSheetHtmlDocument({
    cardsHtml: '<div class="tag-card-print">TAG 1</div>',
    tagCount: 1,
    tagFormat: 'COMPACT_STICKER',
    printerOutputMode: 'SHEET_A4',
    language: 'en',
    brandName: 'Arshod Cloth Store',
  });
  assert.ok(sheetHtml.includes('size: A4 portrait;'));
  assert.ok(sheetHtml.includes('1.5&quot; × 1&quot;'));
  assert.ok(sheetHtml.includes('width: 1.5in;'));
  assert.ok(sheetHtml.includes('height: 1in;'));
  assert.ok(!sheetHtml.includes('page-break-after: always;'));

  const rollHtml = buildTagSheetHtmlDocument({
    cardsHtml: '<div class="tag-card-print">TAG 1</div>',
    tagCount: 1,
    tagFormat: 'COMPACT_STICKER',
    printerOutputMode: 'LABEL_ROLL',
    language: 'en',
    brandName: 'Arshod Cloth Store',
  });
  assert.ok(rollHtml.includes('size: 1.5in 1in;'));
  assert.ok(rollHtml.includes('page-break-after: always;'));
  assert.ok(sheetHtml.includes('border: none;'));
  assert.ok(sheetHtml.includes('border-top: none;'));
  assert.ok(!sheetHtml.includes('dashed #777777'));
  assert.ok(!sheetHtml.includes('dashed #B45309'));
  assert.ok(sheetHtml.includes('font-size: 14.5px;'));
  assert.ok(sheetHtml.includes('.tag-sku-line'));
  assert.ok(sheetHtml.includes('.tag-sku-line.tag-sku-long'));
  assert.ok(sheetHtml.includes('.tag-uid-line.tag-roll-sku-line'));
  assert.ok(sheetHtml.includes('.tag-name-spec'));

  const uidMatch = sheetHtml.match(/\.tag-uid-line\s*\{[^}]*font-size:\s*([\d.]+)px/);
  const skuMatch = sheetHtml.match(/\.tag-sku-line\s*\{[^}]*font-size:\s*([\d.]+)px/);
  const skuMarginMatch = sheetHtml.match(/\.tag-sku-line\s*\{[^}]*margin-top:\s*([\d.]+)px/);
  assert.ok(uidMatch && skuMatch && skuMarginMatch, 'Expected .tag-uid-line, .tag-sku-line, and margin-top rules');
  assert.ok(Number(uidMatch[1]) >= 10.5, 'Compact sticker UID should use opened vertical space');
  assert.ok(Number(skuMatch[1]) >= 10, 'Compact sticker SKU should stay prominently sized');
  assert.ok(Number(skuMarginMatch[1]) >= 2, 'Compact sticker SKU should drop lower into open space');

  const hangtagHtml = buildTagSheetHtmlDocument({
    cardsHtml: '<div class="tag-card-print">TAG 1</div>',
    tagCount: 1,
    tagFormat: 'HANGTAG',
    printerOutputMode: 'SHEET_A4',
    language: 'bn',
    brandName: 'Arshod Cloth Store',
  });
  assert.ok(hangtagHtml.includes('font-size: 23px;'));
  assert.ok(hangtagHtml.includes('border: none;'));
});
