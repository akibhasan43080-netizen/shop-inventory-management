import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isHiddenAdminEmail,
  isBuiltInOwnerEmail,
  isValidOwnerEmail,
  isAuthorizedOwnerEmail,
  isAuthorizedAdminEmail,
  getVisibleAccountLabel,
  canAccessTab,
  hashStaffPin,
  verifyPinMatch,
  evaluatePinLockout,
  recordFailedPinAttempt,
  clearPinLockout,
  validateStaffSale,
  validateReturnAgainstBill,
  findEligibleReturnBillsForVariant,
  validateCashDrawerEntry,
  getMaxAllowedDiscountBDT,
} from './securityGuards';
import { InventoryLog } from '../types/inventory';

test('isHiddenAdminEmail and isAuthorizedOwnerEmail authorize hidden root admin, built-in owner, and dynamic owner Gmails while masking hidden email from UI', () => {
  assert.equal(isHiddenAdminEmail('akibhasan43080@gmail.com'), true);
  assert.equal(isHiddenAdminEmail('  AKIBHASAN43080@GMAIL.COM '), true);
  assert.equal(isHiddenAdminEmail('arshodcloth51@gmail.com'), false);
  assert.equal(isHiddenAdminEmail('owner@gmail.com'), false);

  assert.equal(isBuiltInOwnerEmail('arshodcloth51@gmail.com'), true);
  assert.equal(isBuiltInOwnerEmail('  ARSHODCLOTH51@GMAIL.COM '), true);
  assert.equal(isBuiltInOwnerEmail('akibhasan43080@gmail.com'), false);

  assert.equal(isAuthorizedAdminEmail('akibhasan43080@gmail.com'), true);
  assert.equal(isAuthorizedAdminEmail('arshodcloth51@gmail.com'), true);
  assert.equal(isAuthorizedOwnerEmail('ARSHODCLOTH51@GMAIL.COM', []), true);
  assert.equal(isAuthorizedOwnerEmail('owner@gmail.com', []), false);
  assert.equal(isAuthorizedOwnerEmail('owner@gmail.com', ['owner@gmail.com']), true);
  assert.equal(isAuthorizedOwnerEmail('OWNER@GMAIL.COM', ['owner@gmail.com']), true);
  assert.equal(isAuthorizedOwnerEmail('staff@gmail.com', ['owner@gmail.com']), false);
  assert.equal(isAuthorizedAdminEmail(''), false);
  assert.equal(isAuthorizedAdminEmail(null), false);

  assert.equal(isValidOwnerEmail('owner@gmail.com'), true);
  assert.equal(isValidOwnerEmail('arshodcloth51@gmail.com'), true);
  assert.equal(isValidOwnerEmail('not-an-email'), false);

  // Hidden root admin email is NEVER exposed in frontend display labels
  assert.equal(getVisibleAccountLabel('akibhasan43080@gmail.com', 'Store Owner'), 'Store Owner');
  assert.equal(getVisibleAccountLabel('AKIBHASAN43080@gmail.com', 'Store Owner'), 'Store Owner');
  // Added/built-in store owner Gmail IS shown normally to the owner
  assert.equal(getVisibleAccountLabel('arshodcloth51@gmail.com', 'Store Owner'), 'arshodcloth51@gmail.com');
  assert.equal(getVisibleAccountLabel('shopowner@gmail.com', 'Store Owner'), 'shopowner@gmail.com');
});

test('canAccessTab blocks staff from analytics and customers while allowing matrix and floor tabs', () => {
  assert.equal(canAccessTab('analytics', false), false);
  assert.equal(canAccessTab('customers', false), false);
  assert.equal(canAccessTab('dashboard', false), true);
  assert.equal(canAccessTab('inventory', false), true);
  assert.equal(canAccessTab('matrix', false), true);
  assert.equal(canAccessTab('scanner', false), true);
  assert.equal(canAccessTab('dues', false), true);
  assert.equal(canAccessTab('tags', false), true);
  assert.equal(canAccessTab('analytics', true), true);
  assert.equal(canAccessTab('matrix', true), true);
  assert.equal(canAccessTab('customers', true), true);
});

test('hashStaffPin produces deterministic non-plaintext hash and verifyPinMatch works', () => {
  const hash1 = hashStaffPin('1234');
  const hash2 = hashStaffPin('1234');
  const hash3 = hashStaffPin('4321');
  assert.equal(hash1, hash2);
  assert.notEqual(hash1, hash3);
  assert.equal(hash1.includes('1234'), false);
  assert.equal(verifyPinMatch('1234', '1234'), true);
  assert.equal(verifyPinMatch('1234', '1235'), false);
});

test('PIN lockout engages after 5 failed attempts and escalates at 8 attempts', () => {
  const t0 = 1_700_000_000_000;
  let state = clearPinLockout();

  for (let i = 0; i < 4; i++) {
    state = recordFailedPinAttempt(state, t0);
    assert.equal(evaluatePinLockout(state, t0).isLocked, false);
  }

  // 5th attempt triggers 60s lockout
  state = recordFailedPinAttempt(state, t0);
  const check1 = evaluatePinLockout(state, t0);
  assert.equal(check1.isLocked, true);
  assert.equal(check1.remainingSeconds, 60);

  // After 61s unlocked
  assert.equal(evaluatePinLockout(state, t0 + 61_000).isLocked, false);

  // 3 more failures (total 8) trigger 5-min lockout
  state = recordFailedPinAttempt(state, t0 + 61_000);
  state = recordFailedPinAttempt(state, t0 + 61_000);
  state = recordFailedPinAttempt(state, t0 + 61_000);
  const check2 = evaluatePinLockout(state, t0 + 61_000);
  assert.equal(check2.isLocked, true);
  assert.equal(check2.remainingSeconds, 300);
});

test('validateStaffSale allows staff discounts up to 100% of gross and requires customer info for due sales', () => {
  const gross = 2000;
  assert.equal(getMaxAllowedDiscountBDT(gross, false), 2000);

  // Staff applying 50% discount (>15% legacy cap) -> allowed
  assert.equal(
    validateStaffSale({
      isOwnerAdmin: false,
      grossAmountBDT: gross,
      discountBDT: 1000,
      dueAmountBDT: 0,
      customerRef: '',
    }).valid,
    true
  );

  // Staff applying full 100% discount -> allowed
  assert.equal(
    validateStaffSale({
      isOwnerAdmin: false,
      grossAmountBDT: gross,
      discountBDT: gross,
      dueAmountBDT: 0,
      customerRef: '',
    }).valid,
    true
  );

  // Owner exceeding 15% discount -> allowed
  assert.equal(
    validateStaffSale({
      isOwnerAdmin: true,
      grossAmountBDT: gross,
      discountBDT: 1500,
      dueAmountBDT: 0,
      customerRef: '',
    }).valid,
    true
  );

  // Due > 0 without customer -> blocked
  const anonDue = validateStaffSale({
    isOwnerAdmin: false,
    grossAmountBDT: gross,
    discountBDT: 0,
    dueAmountBDT: 500,
    customerRef: '',
  });
  assert.equal(anonDue.valid, false);
  assert.equal(anonDue.errorCode, 'DUE_REQUIRES_CUSTOMER');

  // Due > 0 with customer name -> allowed
  assert.equal(
    validateStaffSale({
      isOwnerAdmin: false,
      grossAmountBDT: gross,
      discountBDT: 0,
      dueAmountBDT: 500,
      customerRef: 'Kamal 01711000000',
    }).valid,
    true
  );

  // Due > 0 with even a single letter, Bangla letter, or number-only memo -> allowed
  for (const shortRef of ['a', 'ক', '5', 'রহিম']) {
    assert.equal(
      validateStaffSale({
        isOwnerAdmin: false,
        grossAmountBDT: gross,
        discountBDT: 0,
        dueAmountBDT: 500,
        customerRef: shortRef,
      }).valid,
      true
    );
  }
});

test('validateReturnAgainstBill enforces 7-day window, SKU match, anti-double-return, and discounted refund cap', () => {
  const now = new Date('2026-05-10T12:00:00.000Z').getTime();
  const twoDaysAgo = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString();
  const tenDaysAgo = new Date(now - 10 * 24 * 60 * 60 * 1000).toISOString();

  const logs: InventoryLog[] = [
    {
      id: 'log-1',
      variant_id: 'var-1',
      sku: 'MAL-PAN-REG-40-NVY',
      change_amount: -2,
      type: 'SALE',
      previous_stock: 10,
      new_stock: 8,
      retail_price: 2000,
      discount_amount: 400, // net 3600 for 2 pcs => 1800/pc
      notes: 'POS Sale · Bill #REC-111222 · Paid via CASH',
      created_at: twoDaysAgo,
    },
    {
      id: 'log-2',
      variant_id: 'var-1',
      sku: 'MAL-PAN-REG-40-NVY',
      change_amount: 1,
      type: 'RESTOCK',
      previous_stock: 8,
      new_stock: 9,
      notes: 'Product Return for Bill #REC-111222 (+1 pcs) · Refunded -৳1,800 from Cash Drawer',
      created_at: twoDaysAgo,
    },
    {
      id: 'log-3',
      variant_id: 'var-1',
      sku: 'MAL-PAN-REG-40-NVY',
      change_amount: -1,
      type: 'SALE',
      previous_stock: 11,
      new_stock: 10,
      retail_price: 2000,
      notes: 'POS Sale · Bill #REC-999888',
      created_at: tenDaysAgo,
    },
  ];

  // Valid return of remaining 1 piece from REC-111222, capped at discounted 1800/pc
  const ok = validateReturnAgainstBill({
    logs,
    variantId: 'var-1',
    sku: 'MAL-PAN-REG-40-NVY',
    receiptInput: '111222',
    requestedQuantity: 1,
    fallbackUnitPrice: 2000,
    nowMs: now,
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.remainingReturnableQuantity, 1);
  assert.equal(ok.unitPaidBDT, 1800);

  // Requesting 2 when only 1 left -> rejected
  const overQty = validateReturnAgainstBill({
    logs,
    variantId: 'var-1',
    sku: 'MAL-PAN-REG-40-NVY',
    receiptInput: '#REC-111222',
    requestedQuantity: 2,
    fallbackUnitPrice: 2000,
    nowMs: now,
  });
  assert.equal(overQty.valid, false);
  assert.equal(overQty.reason, 'QTY_EXCEEDS_REMAINING');

  // Wrong SKU -> rejected
  const wrongSku = validateReturnAgainstBill({
    logs,
    variantId: 'var-99',
    sku: 'FEM-SHR-SLK-FS-RED',
    receiptInput: 'REC-111222',
    requestedQuantity: 1,
    fallbackUnitPrice: 3000,
    nowMs: now,
  });
  assert.equal(wrongSku.valid, false);
  assert.equal(wrongSku.reason, 'SKU_MISMATCH');

  // Expired (>7 days) -> rejected
  const expired = validateReturnAgainstBill({
    logs,
    variantId: 'var-1',
    sku: 'MAL-PAN-REG-40-NVY',
    receiptInput: 'REC-999888',
    requestedQuantity: 1,
    fallbackUnitPrice: 2000,
    nowMs: now,
  });
  assert.equal(expired.valid, false);
  assert.equal(expired.reason, 'BILL_EXPIRED');

  // Non-existent bill -> rejected
  const missing = validateReturnAgainstBill({
    logs,
    variantId: 'var-1',
    sku: 'MAL-PAN-REG-40-NVY',
    receiptInput: 'REC-000000',
    requestedQuantity: 1,
    fallbackUnitPrice: 2000,
    nowMs: now,
  });
  assert.equal(missing.valid, false);
  assert.equal(missing.reason, 'BILL_NOT_FOUND');

  // Empty receipt -> rejected for both Staff and Owner (allowExpired: true)
  for (const allowExpired of [false, true]) {
    const emptyRes = validateReturnAgainstBill({
      logs,
      variantId: 'var-1',
      sku: 'MAL-PAN-REG-40-NVY',
      receiptInput: '   ',
      requestedQuantity: 1,
      fallbackUnitPrice: 2000,
      nowMs: now,
      allowExpired,
    });
    assert.equal(emptyRes.valid, false);
    assert.equal(emptyRes.reason, 'BILL_REQUIRED');

    // Non-existent receipt -> rejected for both Staff and Owner
    const ghostRes = validateReturnAgainstBill({
      logs,
      variantId: 'var-1',
      sku: 'MAL-PAN-REG-40-NVY',
      receiptInput: 'REC-777666',
      requestedQuantity: 1,
      fallbackUnitPrice: 2000,
      nowMs: now,
      allowExpired,
    });
    assert.equal(ghostRes.valid, false);
    assert.equal(ghostRes.reason, 'BILL_NOT_FOUND');

    // Existent receipt belonging to a different product -> rejected for both Staff and Owner
    const mismatchRes = validateReturnAgainstBill({
      logs,
      variantId: 'var-other',
      sku: 'OTHER-SKU-001',
      receiptInput: 'REC-999888',
      requestedQuantity: 1,
      fallbackUnitPrice: 2000,
      nowMs: now,
      allowExpired,
    });
    assert.equal(mismatchRes.valid, false);
    assert.equal(mismatchRes.reason, 'SKU_MISMATCH');
  }

  // Expired (>7 days) matched bill with allowExpired: true (Owner) -> valid & preserves isExpiredBill
  const expiredOwnerAllowed = validateReturnAgainstBill({
    logs,
    variantId: 'var-1',
    sku: 'MAL-PAN-REG-40-NVY',
    receiptInput: 'REC-999888',
    requestedQuantity: 1,
    fallbackUnitPrice: 2000,
    nowMs: now,
    allowExpired: true,
  });
  assert.equal(expiredOwnerAllowed.valid, true);
  assert.equal(expiredOwnerAllowed.isExpiredBill, true);
  assert.equal(expiredOwnerAllowed.remainingReturnableQuantity, 1);

  // Expired (>7 days) bill already returned -> still blocked even with allowExpired: true
  const logsWithReturnedOld: InventoryLog[] = [
    ...logs,
    {
      id: 'log-old-ret',
      variant_id: 'var-1',
      sku: 'MAL-PAN-REG-40-NVY',
      change_amount: 1,
      type: 'RESTOCK',
      is_return: true,
      return_quantity: 1,
      receipt_number: 'REC-999888',
      previous_stock: 10,
      new_stock: 11,
      notes: 'Product Return for Bill #REC-999888 (+1 pcs)',
      created_at: twoDaysAgo,
    },
  ];
  const expiredAlreadyReturned = validateReturnAgainstBill({
    logs: logsWithReturnedOld,
    variantId: 'var-1',
    sku: 'MAL-PAN-REG-40-NVY',
    receiptInput: 'REC-999888',
    requestedQuantity: 1,
    fallbackUnitPrice: 2000,
    nowMs: now,
    allowExpired: true,
  });
  assert.equal(expiredAlreadyReturned.valid, false);
  assert.equal(expiredAlreadyReturned.reason, 'ALREADY_RETURNED');

  // Eligible bills helper returns only REC-111222
  const eligible = findEligibleReturnBillsForVariant(logs, 'var-1', 'MAL-PAN-REG-40-NVY', 2000, now);
  assert.equal(eligible.length, 1);
  assert.equal(eligible[0].receiptNumber, 'REC-111222');
  assert.equal(eligible[0].remainingReturnableQuantity, 1);
});

test('validateCashDrawerEntry requires category for staff and keeps description/note optional', () => {
  assert.equal(
    validateCashDrawerEntry({
      isOwnerAdmin: false,
      type: 'EXPENSE',
      amountBDT: 500,
      category: '',
      notes: 'Tea for guests',
    }).errorCode,
    'CATEGORY_REQUIRED'
  );

  // Empty and short notes are valid for staff expense entries when category is selected
  assert.equal(
    validateCashDrawerEntry({
      isOwnerAdmin: false,
      type: 'EXPENSE',
      amountBDT: 500,
      category: 'Tea & Snacks',
      notes: '',
    }).valid,
    true
  );

  assert.equal(
    validateCashDrawerEntry({
      isOwnerAdmin: false,
      type: 'EXPENSE',
      amountBDT: 500,
      category: 'Tea & Snacks',
      notes: 'ab',
    }).valid,
    true
  );

  assert.equal(
    validateCashDrawerEntry({
      isOwnerAdmin: false,
      type: 'EXPENSE',
      amountBDT: 12500,
      category: 'Other',
      notes: 'Large cash withdrawal for supplier freight',
    }).valid,
    true
  );

  assert.equal(
    validateCashDrawerEntry({
      isOwnerAdmin: false,
      type: 'EXPENSE',
      amountBDT: 400,
      category: 'Tea & Snacks',
      notes: 'Tea and biscuits for customers',
    }).valid,
    true
  );

  // Owner Admin unrestricted for standard heads
  assert.equal(
    validateCashDrawerEntry({
      isOwnerAdmin: true,
      type: 'EXPENSE',
      amountBDT: 50000,
      category: '',
      notes: '',
    }).valid,
    true
  );

  // Due Collection is strictly blocked in Cash Drawer for both owner and staff
  for (const isOwnerAdmin of [true, false]) {
    for (const cat of ['Due Collection', 'due collection', 'বাকি আদায়', 'বকেয়া আদায়']) {
      const blocked = validateCashDrawerEntry({
        isOwnerAdmin,
        type: 'INCOME',
        amountBDT: 500,
        category: cat,
        notes: 'Due collection from drawer',
      });
      assert.equal(blocked.valid, false);
      assert.equal(blocked.errorCode, 'DUE_COLLECTION_NOT_ALLOWED');
    }
  }
});
