import test from 'node:test';
import assert from 'node:assert/strict';
import {
  banglaToEnglishDigits,
  sanitizeNumericInput,
  sanitizeDigitsOnly,
  parseBanglaNumber,
  calculateRetailFromMarkup,
  calculateMarkupFromRetail,
  computeSaleChange,
  getQuickCashSuggestions,
} from './banglaInput';
import {
  sanitizeDesignCode,
  buildSubCategoryDesignCodeMap,
  resolveCollisionFreeDesignCode,
  sanitizeColorCode,
} from './sku';
import { normalizePhoneDigits, normalizeReceiptCode, parseCustomerReference } from './ledger';
import { extractReceiptNumber, normalizeReceiptInput } from './securityGuards';

test('banglaToEnglishDigits and numeric sanitizers handle Avro Keyboard Bangla numerals cleanly', () => {
  assert.equal(banglaToEnglishDigits('২৫০০'), '2500');
  assert.equal(banglaToEnglishDigits('০১৭১২-৩৪৫৬৭৮'), '01712-345678');
  assert.equal(banglaToEnglishDigits('রফিকুল ০১৭১১০০০০০০'), 'রফিকুল 01711000000');

  assert.equal(sanitizeDigitsOnly('১২৩৪৫', 4), '1234');
  assert.equal(sanitizeDigitsOnly('৳২,৫০০ টাকা'), '2500');
  assert.equal(sanitizeNumericInput('৩৩.৫%', { allowDecimal: true }), '33.5');
  assert.equal(sanitizeNumericInput('-১৫.২৫', { allowDecimal: true, allowNegative: true }), '-15.25');
  assert.equal(sanitizeNumericInput('১২.৩.৪', { allowDecimal: true }), '12.34');
  assert.equal(parseBanglaNumber('৩২০০'), 3200);
});

test('Phone numbers and receipt codes typed with Avro Bangla digits normalize properly', () => {
  assert.equal(normalizePhoneDigits('০১৭১২-৩৪৫৬৭৮'), '01712345678');
  assert.equal(normalizeReceiptCode('#REC-৮০১৪২১'), 'REC-801421');
  assert.equal(normalizeReceiptInput('৮০১৪২১'), 'REC-801421');
  assert.equal(extractReceiptNumber('বিল #REC-৮০১৪২১'), 'REC-801421');

  const parsed = parseCustomerReference('রফিকুল ইসলাম ০১৭১১-০০০০০০');
  assert.equal(parsed.customerName, 'রফিকুল ইসলাম');
  assert.equal(parsed.customerPhone, '01711-000000');
});

test('Bidirectional Markup % <-> Retail Price calculation works in both directions', () => {
  // Wholesale + Markup % -> Retail
  assert.equal(calculateRetailFromMarkup(2000, 50), 3000);
  assert.equal(calculateRetailFromMarkup(1500, 33.33), 2000);
  assert.equal(calculateRetailFromMarkup(2000, 0), 2000);

  // Wholesale + Retail -> Markup %
  assert.equal(calculateMarkupFromRetail(2000, 3000), '50');
  assert.equal(calculateMarkupFromRetail(2000, 3200), '60');
  assert.equal(calculateMarkupFromRetail(1500, 2000), '33.33');
  assert.equal(calculateMarkupFromRetail(2000, 1800), '-10');
  assert.equal(calculateMarkupFromRetail(2000, 2000), '0');
  assert.equal(calculateMarkupFromRetail(0, 2000), null);
});

test('Bengali sub-categories and product names generate distinct non-DSN design codes', () => {
  const gabardine = sanitizeDesignCode('গেবাডিন পেন্ট');
  const fatua = sanitizeDesignCode('ফুতুয়া');
  const batik = sanitizeDesignCode('বাটিক ড্রেস');
  const customBangla = sanitizeDesignCode('মখমল শাল');

  assert.equal(gabardine, 'GBD');
  assert.equal(fatua, 'FTU');
  assert.equal(batik, 'BTK');
  assert.notEqual(customBangla, 'DSN');
  assert.notEqual(gabardine, fatua);

  // Colors in Bangla also transliterate cleanly
  assert.equal(sanitizeColorCode('কমলা'), 'ORG');
  assert.equal(sanitizeColorCode('আকাশি'), 'SKY');
  assert.notEqual(sanitizeColorCode('পিস্তা'), 'COL');
});

test('buildSubCategoryDesignCodeMap and resolveCollisionFreeDesignCode never allow duplicate design codes', () => {
  const categories = [
    { id: 'c1', name: 'গেবাডিন পেন্ট' },
    { id: 'c2', name: 'ফুতুয়া' },
    { id: 'c3', name: 'গেবাডিন প্যান্ট (প্রিমিয়াম)' },
    { id: 'c4', name: 'Panjabi' },
  ];

  const codeMap = buildSubCategoryDesignCodeMap(categories);
  const allCodes = Array.from(codeMap.values());
  // Strictly unique across every single sub-category
  assert.equal(new Set(allCodes).size, categories.length);
  assert.equal(codeMap.get('c1'), 'GBD');
  assert.equal(codeMap.get('c2'), 'FTU');
  assert.equal(codeMap.get('c3'), 'GBD2');

  // Even when a new product in /matrix has no overlapping sizes/SKUs, reservedDesignCodes blocks reuse
  const nextCode = resolveCollisionFreeDesignCode(
    'গেবাডিন পেন্ট',
    [],
    ['XL'],
    ['ARSHOD-GBD-M'],
    'ARSHOD',
    ['GBD', 'GBD2', 'FTU']
  );
  assert.equal(nextCode, 'GBD3');
});

test('computeSaleChange and getQuickCashSuggestions compute receipt change accurately with English & Bangla digits', () => {
  // Blank input assumes exact payment
  assert.deepEqual(computeSaleChange(1650, ''), {
    receivedAmountBDT: 1650,
    changeAmountBDT: 0,
    shortfallBDT: 0,
  });

  // Customer pays 2000 (typed in Bangla digits) for 1650 bill -> 350 change
  assert.deepEqual(computeSaleChange(1650, '২০০০'), {
    receivedAmountBDT: 2000,
    changeAmountBDT: 350,
    shortfallBDT: 0,
  });

  // Underpayment flags shortfall without negative change
  assert.deepEqual(computeSaleChange(1650, '1000'), {
    receivedAmountBDT: 1000,
    changeAmountBDT: 0,
    shortfallBDT: 650,
  });

  // Full due (paidAmount = 0) yields 0 received and 0 change
  assert.deepEqual(computeSaleChange(0, '500'), {
    receivedAmountBDT: 0,
    changeAmountBDT: 0,
    shortfallBDT: 0,
  });

  // Quick BDT note suggestions
  assert.deepEqual(getQuickCashSuggestions(1650), [1700, 2000]);
  assert.deepEqual(getQuickCashSuggestions(3200), [3300, 3500, 4000]);
  assert.deepEqual(getQuickCashSuggestions(0), []);
});

