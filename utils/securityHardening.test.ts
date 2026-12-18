import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeSheetTextCell, normalizeSheetCell } from './sheetsDiff';
import { sanitizeTagCardsHtml, buildTagSheetHtmlDocument } from './exportTagSheetHtml';
import { validateAndSanitizeImportPayload, MAX_IMPORT_JSON_BYTES } from './importValidation';
import {
  hashStaffPin,
  hashStaffPinPbkdf2,
  verifyStaffPinHashAsync,
  isValidStaffPinHashFormat,
} from './securityGuards';
import {
  sanitizeFirestorePayload,
  buildStaffDuePaymentPatch,
} from './firestoreSanitize';

test('sanitizeSheetTextCell escapes spreadsheet formula triggers cleanly', () => {
  assert.equal(sanitizeSheetTextCell('=CMD("calc")'), `'=CMD("calc")`);
  assert.equal(sanitizeSheetTextCell('+SUM(A1:A5)'), `'+SUM(A1:A5)`);
  assert.equal(sanitizeSheetTextCell('-100+20'), `'-100+20`);
  assert.equal(sanitizeSheetTextCell('@IMPORTXML("https://evil.test")'), `'@IMPORTXML("https://evil.test")`);
  assert.equal(sanitizeSheetTextCell('  =1+1'), `'  =1+1`);
  assert.equal(sanitizeSheetTextCell('\t=HYPERLINK("https://evil.test")'), `'\t=HYPERLINK("https://evil.test")`);
  assert.equal(sanitizeSheetTextCell('Regular Cotton Panjabi'), 'Regular Cotton Panjabi');
  assert.equal(sanitizeSheetTextCell(null), '');
  assert.equal(sanitizeSheetTextCell(undefined), '');
});

test('normalizeSheetCell unescapes a single leading apostrophe for stable diffing', () => {
  const escaped = sanitizeSheetTextCell('=HYPERLINK("x")');
  assert.equal(normalizeSheetCell(escaped), '=HYPERLINK("x")');
  assert.equal(normalizeSheetCell("'kept"), "'kept");
});

test('sanitizeTagCardsHtml strips active scripts, handlers, and dangerous URLs while keeping valid SVG markup', () => {
  const dirtyHtml = `
    <div class="tag-card" onclick="alert(1)">
      <div class="tag-sku">MAL-PAN-REG-40-NVY</div>
      <script>fetch('https://evil.test')</script>
      <iframe src="https://evil.test"></iframe>
      <a href="javascript:alert(2)">Bad</a>
      <svg class="tag-barcode-svg"><rect x="0" y="0" width="10" height="20"></rect><foreignObject><div>XSS</div></foreignObject></svg>
      <img src="x" onerror="alert(3)" />
    </div>
  `;
  const clean = sanitizeTagCardsHtml(dirtyHtml);
  assert.doesNotMatch(clean, /<script/i);
  assert.doesNotMatch(clean, /<iframe/i);
  assert.doesNotMatch(clean, /<foreignObject/i);
  assert.doesNotMatch(clean, /onclick=/i);
  assert.doesNotMatch(clean, /onerror=/i);
  assert.doesNotMatch(clean, /javascript:/i);
  assert.match(clean, /MAL-PAN-REG-40-NVY/);
  assert.match(clean, /<svg class="tag-barcode-svg">/);

  const docHtml = buildTagSheetHtmlDocument({
    brandName: 'Print <script>alert(1)</script>',
    cardsHtml: dirtyHtml,
    tagCount: 1,
    tagFormat: 'HANGTAG',
    language: 'en',
  });
  assert.doesNotMatch(docHtml, /<script>fetch/);
  assert.match(docHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test('hashStaffPinPbkdf2 produces random-salted SHA-256 hashes and verifies sample & changed PINs', async () => {
  const h1 = await hashStaffPinPbkdf2('1234');
  const h2 = await hashStaffPinPbkdf2('1234');
  assert.equal(isValidStaffPinHashFormat(h1), true);
  assert.match(h1, /^pbkdf2_v1\$[a-f0-9]{32}\$[a-f0-9]{64}$/);
  assert.notEqual(h1, h2, 'PBKDF2 hashes must use unique random salts');

  assert.equal(await verifyStaffPinHashAsync('1234', h1), true);
  assert.equal(await verifyStaffPinHashAsync('9999', h1), false);

  // Legacy hash backward compatibility
  const legacyHash = hashStaffPin('1234');
  assert.equal(isValidStaffPinHashFormat(legacyHash), true);
  assert.equal(await verifyStaffPinHashAsync('1234', legacyHash), true);
  assert.equal(await verifyStaffPinHashAsync('0000', legacyHash), false);
});

test('validateAndSanitizeImportPayload blocks oversized, prototype-polluting, and malformed backups while allowing valid ones', () => {
  assert.equal(validateAndSanitizeImportPayload('').valid, false);
  assert.equal(validateAndSanitizeImportPayload('{"categories":[]}').valid, false);

  const oversized = 'a'.repeat(MAX_IMPORT_JSON_BYTES + 10);
  assert.equal(validateAndSanitizeImportPayload(oversized).valid, false);

  const protoPayload = '{"__proto__":{"polluted":true},"categories":[{"id":"c1","name":"Panjabi","parent_category":"MALE"}],"products":[],"variants":[]}';
  assert.equal(validateAndSanitizeImportPayload(protoPayload).valid, false);

  const badDocIdPayload = JSON.stringify({
    categories: [{ id: '../evil', name: 'Panjabi', parent_category: 'MALE' }],
    products: [],
    variants: [],
  });
  assert.equal(validateAndSanitizeImportPayload(badDocIdPayload).valid, false);

  const validPayload = JSON.stringify({
    categories: [{ id: 'cat-panjabi', name: 'Panjabi', parent_category: 'MALE', extraHackerKey: true }],
    products: [
      {
        id: 'prod-reg',
        name: 'Regular Panjabi',
        design_code: 'REG',
        parent_category: 'MALE',
        category_id: 'cat-panjabi',
        base_price: 1850,
        description: 'Cotton',
        created_at: '2026-01-01T00:00:00.000Z',
        injected: 'strip-me',
      },
    ],
    variants: [
      {
        id: 'var-reg-40',
        product_id: 'prod-reg',
        sku: 'MAL-PAN-REG-40-NVY',
        size: '40',
        color: 'Navy',
        price: 1850,
        stock_quantity: 5,
        min_stock_alert: 2,
        created_at: '2026-01-01T00:00:00.000Z',
      },
    ],
  });

  const ok = validateAndSanitizeImportPayload(validPayload);
  assert.equal(ok.valid, true);
  if (ok.valid) {
    assert.equal(ok.data.categories.length, 1);
    assert.equal('extraHackerKey' in ok.data.categories[0], false);
    assert.equal('injected' in ok.data.products[0], false);
  }
});

test('sanitizeFirestorePayload and buildStaffDuePaymentPatch enforce firestore.rules length and invariant bounds', () => {
  // Drawer transaction notes must be 3..500 chars and undefined stripped
  const drawerShort = sanitizeFirestorePayload('drawer_transactions', {
    id: 'drw-1',
    type: 'EXPENSE',
    amount_bdt: 100,
    notes: 'hi',
    category: 'Tea',
    extraUndef: undefined,
  });
  assert.equal((drawerShort.notes as string).length >= 3, true);
  assert.equal('extraUndef' in drawerShort, false);

  const drawerLong = sanitizeFirestorePayload('drawer_transactions', {
    id: 'drw-2',
    notes: 'x'.repeat(800),
    category: 'C'.repeat(120),
  });
  assert.equal((drawerLong.notes as string).length, 500);
  assert.equal((drawerLong.category as string).length, 80);

  // Inventory log notes clamped to 600 chars & customer_ref to 120 chars
  const logPayload = sanitizeFirestorePayload('inventory_logs', {
    sku: 'S'.repeat(100),
    product_name: 'P'.repeat(250),
    customer_ref: 'N'.repeat(200),
    notes: 'M'.repeat(900),
  });
  assert.equal((logPayload.sku as string).length, 80);
  assert.equal((logPayload.product_name as string).length, 160);
  assert.equal((logPayload.customer_ref as string).length, 120);
  assert.equal((logPayload.notes as string).length, 600);

  // Staff due payment patch caps payments array at 200 and keeps total >= paid + due
  const manyPayments = Array.from({ length: 210 }, (_, idx) => ({
    id: `p-${idx}`,
    amount: 10,
    payment_method: 'CASH' as const,
    notes: 'Z'.repeat(600),
    paid_at: '2026-12-01T10:00:00.000Z',
  }));
  const duePatch = buildStaffDuePaymentPatch({
    id: 'due-1',
    receipt_number: 'REC-101',
    customer_name: 'Test',
    product_name: 'Panjabi',
    quantity: 1,
    total_bill_bdt: 2000,
    paid_amount_bdt: 1500,
    due_amount_bdt: 700,
    initial_due_bdt: 700,
    payment_method: 'CASH',
    status: 'PARTIAL',
    payments: manyPayments,
    created_at: '2026-12-01T10:00:00.000Z',
    updated_at: '2026-12-01T10:05:00.000Z',
  });
  assert.equal((duePatch.payments as Array<Record<string, unknown>>).length, 200);
  assert.equal(
    ((duePatch.payments as Array<Record<string, unknown>>)[0].notes as string).length,
    500
  );
  assert.equal(duePatch.total_bill_bdt, 2200);
});
