import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateVariantMatrix,
  calculateMetrics,
  applyStockChange,
  STANDARD_SIZES,
  formatCustomSizeLabel,
  normalizeCustomSizesList,
  normalizeSizesList,
  mergeAvailableSizes,
  renameSizeInList,
  deleteSizeFromList,
} from './matrix';
import {
  generateSKU,
  sanitizeDesignCode,
  sanitizeSizeCode,
  ensureUniqueSKUs,
  resolveCollisionFreeDesignCode,
  formatVariantSpec,
} from './sku';
import { Product, Variant } from '../types/inventory';

test('sanitizeDesignCode extracts clean uppercase abbreviations', () => {
  assert.equal(sanitizeDesignCode('Regular Panjabi'), 'REG');
  assert.equal(sanitizeDesignCode('Jamdani Panjabi'), 'JAM');
  assert.equal(sanitizeDesignCode('Pure European Linen'), 'LIN');
});

test('generateSKU formats exact 5-tier Item Code matching diagram', () => {
  // Diagram example: Regular Punjabi • M • Navy -> STORE-REG-NAVY-M
  const sku1 = generateSKU('Regular Panjabi', 'Navy', 'M');
  assert.equal(sku1, 'STORE-REG-NAVY-M');

  // Jamdani Panjabi • L • Ivory Cream -> STORE-JAM-IVR-L
  const sku2 = generateSKU('Jamdani Panjabi', 'Ivory Cream', 'L');
  assert.equal(sku2, 'STORE-JAM-IVR-L');

  // Direct design code: REG • M • Navy
  const sku3 = generateSKU('REG', 'Navy', 'M');
  assert.equal(sku3, 'STORE-REG-NAVY-M');

  // Custom brand SKU prefix
  const customSku = generateSKU('Regular Panjabi', 'Navy', 'M', 'VLM');
  assert.equal(customSku, 'VLM-REG-NAVY-M');
});

test('ensureUniqueSKUs handles duplicates correctly', () => {
  const duplicates = ['STORE-REG-NAVY-M', 'STORE-REG-NAVY-M', 'STORE-REG-NAVY-L'];
  const unique = ensureUniqueSKUs(duplicates);
  assert.deepEqual(unique, ['STORE-REG-NAVY-M', 'STORE-REG-NAVY-M-2', 'STORE-REG-NAVY-L']);
});

test('generateVariantMatrix computes Cartesian product of sizes and colors', () => {
  const rows = generateVariantMatrix({
    productName: 'Regular Panjabi',
    designCode: 'REG',
    basePrice: 3200,
    sizes: ['M', 'L', 'XL'],
    colors: ['Navy', 'White'],
    defaultStock: 8,
    defaultMinAlert: 3,
  });

  // 2 colors * 3 sizes = 6 variants
  assert.equal(rows.length, 6);
  assert.equal(rows[0].price, 3200);
  assert.equal(rows[0].stock_quantity, 8);
  assert.equal(rows[0].min_stock_alert, 3);
  assert.equal(rows[0].selected, true);
  
  // Verify strict SKU format
  assert.ok(rows.every(r => r.sku.startsWith('STORE-REG-')));
  assert.ok(rows.some(r => r.sku === 'STORE-REG-NAVY-M'));
});

test('sanitizeSizeCode handles Bengali numerals, Free Size, and custom sizes', () => {
  assert.equal(sanitizeSizeCode('৩৮'), '38');
  assert.equal(sanitizeSizeCode('৪২'), '42');
  assert.equal(sanitizeSizeCode('ফ্রি সাইজ'), 'FREE');
  assert.equal(sanitizeSizeCode('3XL'), '3XL');
  assert.equal(sanitizeSizeCode('2-3Y'), '23Y');
});

test('generateVariantMatrix guarantees unique SKUs for custom and Bengali sizes', () => {
  const rows = generateVariantMatrix({
    productName: 'Regular Panjabi',
    designCode: 'REG',
    basePrice: 3200,
    sizes: ['৩৮', '৪০', '3XL', 'XXL'],
    colors: ['Navy'],
    defaultStock: 5,
    defaultMinAlert: 2,
  });

  assert.equal(rows.length, 4);
  const skus = rows.map(r => r.sku);
  assert.equal(new Set(skus).size, 4);
  assert.ok(skus.includes('STORE-REG-NAVY-38'));
  assert.ok(skus.includes('STORE-REG-NAVY-40'));
  assert.ok(skus.includes('STORE-REG-NAVY-3XL'));
  assert.ok(skus.includes('STORE-REG-NAVY-XXL'));
});

test('calculateMetrics calculates total styles, physical units, and valuation in BDT', () => {
  const dummyProducts: Product[] = [
    {
      id: 'p1',
      name: 'Regular Panjabi',
      design_code: 'REG',
      parent_category: 'MALE',
      category_id: 'sub-male-panjabi',
      base_price: 3200,
      description: 'Classic regular panjabi',
      created_at: new Date().toISOString(),
    },
    {
      id: 'p2',
      name: 'Dhakai Muslin Gold Zari Sharee',
      design_code: 'MUS',
      parent_category: 'FEMALE',
      category_id: 'sub-female-sharee',
      base_price: 12500,
      description: 'Heritage handloom sharee',
      created_at: new Date().toISOString(),
    },
  ];

  const dummyVariants: Variant[] = [
    {
      id: 'v1',
      product_id: 'p1',
      sku: 'STORE-REG-NAVY-M',
      size: 'M',
      color: 'Navy',
      price: 3200,
      stock_quantity: 5,
      min_stock_alert: 2,
      created_at: new Date().toISOString(),
    },
    {
      id: 'v2',
      product_id: 'p1',
      sku: 'STORE-REG-NAVY-L',
      size: 'L',
      color: 'Navy',
      price: 3200,
      stock_quantity: 1, // Low stock (<= 2)
      min_stock_alert: 2,
      created_at: new Date().toISOString(),
    },
    {
      id: 'v3',
      product_id: 'p2',
      sku: 'STORE-MUS-MRN-FREE',
      size: 'Free Size',
      color: 'Crimson Maroon',
      price: 12500,
      stock_quantity: 0, // Out of stock
      min_stock_alert: 2,
      created_at: new Date().toISOString(),
    },
  ];

  const metrics = calculateMetrics(dummyProducts, dummyVariants);
  assert.equal(metrics.totalStyles, 2);
  assert.equal(metrics.totalPhysicalUnits, 6); // 5 + 1 + 0 = 6
  assert.equal(metrics.lowStockCount, 2); // v2 has 1, v3 has 0
  assert.equal(metrics.outOfStockCount, 1); // v3 has 0
  assert.equal(metrics.totalValuationBDT, 5 * 3200 + 1 * 3200 + 0 * 12500); // 19200 BDT
});

test('applyStockChange reduces quantity on SALE and creates audit log', () => {
  const variant: Variant = {
    id: 'v-test',
    product_id: 'p-test',
    sku: 'STORE-REG-NAVY-M',
    size: 'M',
    color: 'Navy',
    price: 3200,
    stock_quantity: 10,
    min_stock_alert: 3,
    created_at: new Date().toISOString(),
  };

  const { updatedVariant, log } = applyStockChange(variant, -1, 'SALE', 'Test Sale Scan');
  assert.equal(updatedVariant.stock_quantity, 9);
  assert.equal(log.change_amount, -1);
  assert.equal(log.previous_stock, 10);
  assert.equal(log.new_stock, 9);
  assert.equal(log.type, 'SALE');
});

test('applyStockChange increases quantity on RESTOCK', () => {
  const variant: Variant = {
    id: 'v-test',
    product_id: 'p-test',
    sku: 'STORE-REG-NAVY-M',
    size: 'M',
    color: 'Navy',
    price: 3200,
    stock_quantity: 2,
    min_stock_alert: 3,
    created_at: new Date().toISOString(),
  };

  const { updatedVariant, log } = applyStockChange(variant, 5, 'RESTOCK', 'Factory batch arrival');
  assert.equal(updatedVariant.stock_quantity, 7);
  assert.equal(log.change_amount, 5);
  assert.equal(log.new_stock, 7);
  assert.equal(log.type, 'RESTOCK');
});

test('generateSKU omits color segment cleanly when color is blank', () => {
  assert.equal(generateSKU('Panjabi', '', 'M'), 'STORE-PAN-M');
  assert.equal(generateSKU('PNJ', '   ', 'L'), 'STORE-PNJ-L');
  assert.equal(formatVariantSpec('M', ''), 'M');
  assert.equal(formatVariantSpec('M', 'Navy'), 'M · Navy');
});

test('resolveCollisionFreeDesignCode increments design code to avoid SKU collisions across batches', () => {
  const existingSkus = ['STORE-PNJ-S', 'STORE-PNJ-M', 'STORE-PNJ2-M'];
  const code = resolveCollisionFreeDesignCode('PNJ', [], ['S', 'M', 'L'], existingSkus);
  assert.equal(code, 'PNJ3');
});

test('generateVariantMatrix supports optional empty colors and per-size inline quantities without SKU clashes', () => {
  const rows = generateVariantMatrix({
    productName: 'Panjabi',
    designCode: 'PNJ',
    basePrice: 3200,
    sizes: ['S', 'M', 'L'],
    colors: [],
    sizeQuantities: { S: 2, M: 4, L: 1 },
    existingSkus: ['STORE-PNJ-S', 'STORE-PNJ-M'],
  });

  assert.equal(rows.length, 3);
  assert.ok(rows.every(r => r.min_stock_alert === 1));
  assert.deepEqual(
    rows.map(r => ({ size: r.size, color: r.color, qty: r.stock_quantity, sku: r.sku })),
    [
      { size: 'S', color: '', qty: 2, sku: 'STORE-PNJ2-S' },
      { size: 'M', color: '', qty: 4, sku: 'STORE-PNJ2-M' },
      { size: 'L', color: '', qty: 1, sku: 'STORE-PNJ2-L' },
    ]
  );

  const customRows = generateVariantMatrix({
    productName: 'Panjabi',
    designCode: 'REG',
    skuPrefix: 'VLM',
    basePrice: 3200,
    sizes: ['M'],
    colors: ['Navy'],
  });
  assert.equal(customRows[0].sku, 'VLM-REG-NAVY-M');
});

test('custom size retention normalizes, deduplicates, and merges with standard sizes', () => {
  assert.equal(formatCustomSizeLabel('  3xl  '), '3XL');
  assert.equal(formatCustomSizeLabel('ফ্রি সাইজ'), 'ফ্রি সাইজ');

  const normalized = normalizeCustomSizesList(
    ['xl', ' 3xl ', '44', '3XL', '  ', 'ফ্রি সাইজ', 'm'],
    STANDARD_SIZES
  );
  assert.deepEqual(normalized, ['3XL', '44', 'ফ্রি সাইজ']);

  const merged = mergeAvailableSizes(STANDARD_SIZES, normalized);
  assert.deepEqual(merged, ['S', 'M', 'L', 'XL', 'XXL', '3XL', '44', 'ফ্রি সাইজ']);
});

test('normalizeSizesList, renameSizeInList, and deleteSizeFromList edit and delete sizes safely', () => {
  assert.deepEqual(
    normalizeSizesList([' s ', 'M', 'm', '44', 'ফ্রি সাইজ', '  ']),
    ['S', 'M', '44', 'ফ্রি সাইজ']
  );

  const renamed = renameSizeInList(['S', 'M', '44'], '44', ' 44 long ');
  assert.deepEqual(renamed, {
    success: true,
    nextSizes: ['S', 'M', '44 LONG'],
    formatted: '44 LONG',
  });

  const duplicateRename = renameSizeInList(['S', 'M', '44'], '44', 'm');
  assert.deepEqual(duplicateRename, { success: false, reason: 'duplicate' });

  const emptyRename = renameSizeInList(['S', 'M', '44'], '44', '   ');
  assert.deepEqual(emptyRename, { success: false, reason: 'empty' });

  const afterDelete = deleteSizeFromList(['S', 'M', '44 LONG'], 'm');
  assert.deepEqual(afterDelete, ['S', '44 LONG']);
});



