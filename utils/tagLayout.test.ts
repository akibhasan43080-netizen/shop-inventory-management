import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCode128RenderConfig,
  estimateTagTextWidthPx,
  shouldStackTagNameAndSpec,
} from './tagLayout';

test('shouldStackTagNameAndSpec keeps typical short/medium product name + size/color on one row for 1.5x1 sticker', () => {
  assert.equal(shouldStackTagNameAndSpec('a', 'S', 'COMPACT_STICKER'), false);
  assert.equal(shouldStackTagNameAndSpec('Panjabi', 'M · Black', 'COMPACT_STICKER'), false);
  assert.equal(shouldStackTagNameAndSpec('T-Shirt', 'XL · Navy', 'COMPACT_STICKER'), false);
  assert.equal(shouldStackTagNameAndSpec('Cotton Kurti', 'M · Blue', 'COMPACT_STICKER'), false);
  assert.equal(shouldStackTagNameAndSpec('টিশার্ট', 'L · কালো', 'COMPACT_STICKER'), false);
  assert.equal(shouldStackTagNameAndSpec('গেবাডিন পেন্ট ১২', '32 · কালো', 'COMPACT_STICKER'), false);
});

test('shouldStackTagNameAndSpec stacks onto two rows only when combined text truly overflows 1.5in width', () => {
  assert.equal(
    shouldStackTagNameAndSpec('প্রিমিয়াম এমব্রয়ডারি পাঞ্জাবি', 'XXL · কালো', 'COMPACT_STICKER'),
    true
  );
  assert.equal(
    shouldStackTagNameAndSpec('Embroidered Silk Panjabi', 'XXL · Emerald', 'COMPACT_STICKER'),
    true
  );
  assert.equal(
    shouldStackTagNameAndSpec('Kurti', 'Free Size · Light Sky Blue', 'COMPACT_STICKER'),
    true
  );
});

test('shouldStackTagNameAndSpec handles missing spec and Hangtag wider budget cleanly', () => {
  assert.equal(shouldStackTagNameAndSpec('Very Long Product Name', '', 'COMPACT_STICKER'), false);
  assert.equal(shouldStackTagNameAndSpec('Panjabi', 'Size: M · Black', 'HANGTAG'), false);
  assert.equal(
    shouldStackTagNameAndSpec('Embroidered Premium Jamdani Saree', 'Size: Free · Maroon', 'HANGTAG'),
    true
  );
  assert.ok(estimateTagTextWidthPx('WIDE', 11) > estimateTagTextWidthPx('iiii', 11));
});

test('computeCode128RenderConfig uses enlarged exact integer width=2 for 8-digit Code-128C barcodes and crisp width=1 fallback for long SKUs', () => {
  const shortNumericCfg = computeCode128RenderConfig({
    code: '48291036',
    format: 'COMPACT_STICKER',
    isStacked: false,
    isSample: false,
  });
  assert.equal(shortNumericCfg.barcodeFormat, 'CODE128C');
  assert.equal(Number.isInteger(shortNumericCfg.width), true);
  assert.equal(shortNumericCfg.width, 2);
  assert.ok(shortNumericCfg.margin >= 10);
  assert.equal(shortNumericCfg.marginTop, 1);
  assert.equal(shortNumericCfg.marginBottom, 1);
  assert.equal(shortNumericCfg.height, 56);

  const stackedCfg = computeCode128RenderConfig({
    code: '48291036',
    format: 'COMPACT_STICKER',
    isStacked: true,
    isSample: false,
  });
  assert.equal(stackedCfg.barcodeFormat, 'CODE128C');
  assert.equal(stackedCfg.width, 2);
  assert.equal(stackedCfg.height, 46);
  assert.equal(stackedCfg.marginTop, 1);
  assert.equal(stackedCfg.marginBottom, 1);

  const sampleCfg = computeCode128RenderConfig({
    code: '00000000',
    format: 'COMPACT_STICKER',
    isStacked: false,
    isSample: true,
  });
  assert.equal(sampleCfg.barcodeFormat, 'CODE128C');
  assert.equal(sampleCfg.width, 2);
  assert.equal(sampleCfg.height, 44);

  const stackedSampleCfg = computeCode128RenderConfig({
    code: '00000000',
    format: 'COMPACT_STICKER',
    isStacked: true,
    isSample: true,
  });
  assert.equal(stackedSampleCfg.width, 2);
  assert.equal(stackedSampleCfg.height, 36);

  const rollCfg = computeCode128RenderConfig({
    code: '73910428',
    format: 'COMPACT_STICKER',
    isStacked: false,
    isSample: false,
    isRollTag: true,
  });
  assert.equal(rollCfg.barcodeFormat, 'CODE128C');
  assert.equal(rollCfg.width, 2);
  assert.equal(rollCfg.height, 56);
  assert.equal(rollCfg.marginTop, 1);
  assert.equal(rollCfg.marginBottom, 1);

  const longSkuCfg = computeCode128RenderConfig({
    code: 'ARSHOD-EMBROIDERED-PANJABI-XXL-NAVY',
    format: 'COMPACT_STICKER',
    isStacked: false,
    isSample: false,
  });
  assert.equal(longSkuCfg.barcodeFormat, 'CODE128');
  assert.equal(Number.isInteger(longSkuCfg.width), true);
  assert.equal(longSkuCfg.width, 1);
  assert.ok(longSkuCfg.margin >= 8);

  const shortHangtagCfg = computeCode128RenderConfig({
    code: '48291036',
    format: 'HANGTAG',
    isStacked: false,
    isSample: false,
  });
  assert.equal(shortHangtagCfg.barcodeFormat, 'CODE128C');
  assert.equal(shortHangtagCfg.width, 2);
  assert.equal(shortHangtagCfg.height, 64);
  assert.ok(shortHangtagCfg.margin >= 10);
  assert.equal(shortHangtagCfg.marginTop, 2);
  assert.equal(shortHangtagCfg.marginBottom, 2);

  const longHangtagCfg = computeCode128RenderConfig({
    code: 'ARSHOD-KURTI-FREE-MAROON',
    format: 'HANGTAG',
    isStacked: false,
    isSample: false,
  });
  assert.equal(longHangtagCfg.barcodeFormat, 'CODE128');
  assert.equal(longHangtagCfg.width, 1);
  assert.equal(longHangtagCfg.height, 64);
  assert.ok(longHangtagCfg.margin >= 10);
});
