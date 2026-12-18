import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolvePaymentSplit,
  applyPaidNowInput,
  applyDueInput,
  clampSplitForNetPayable,
} from './paymentSplit';

test('default empty dueInput resolves to full Paid Now and zero Due', () => {
  const split = resolvePaymentSplit(3200, { dueInput: '', paidInputOverride: null });
  assert.equal(split.paidAmountBDT, 3200);
  assert.equal(split.dueAmountBDT, 0);
  assert.equal(split.paidDisplayValue, '3200');
});

test('editing Paid Now updates Due end-to-end and supports Bangla numerals', () => {
  const s1 = applyPaidNowInput(5850, '৪০০০');
  assert.equal(s1.dueInput, '1850');
  assert.equal(s1.paidInputOverride, '4000');
  const r1 = resolvePaymentSplit(5850, s1);
  assert.equal(r1.paidAmountBDT, 4000);
  assert.equal(r1.dueAmountBDT, 1850);
  assert.equal(r1.paidDisplayValue, '4000');

  // Typing above netPayable clamps to netPayable and clears Due
  const s2 = applyPaidNowInput(5850, '9000');
  assert.equal(s2.dueInput, '');
  assert.equal(s2.paidInputOverride, '5850');
  const r2 = resolvePaymentSplit(5850, s2);
  assert.equal(r2.paidAmountBDT, 5850);
  assert.equal(r2.dueAmountBDT, 0);
});

test('clearing Paid Now to blank sets full Due while keeping input blank for smooth typing', () => {
  const s = applyPaidNowInput(3200, '');
  assert.equal(s.dueInput, '3200');
  assert.equal(s.paidInputOverride, '');
  const r = resolvePaymentSplit(3200, s);
  assert.equal(r.paidAmountBDT, 0);
  assert.equal(r.dueAmountBDT, 3200);
  assert.equal(r.paidDisplayValue, '');
});

test('editing Due updates Paid Now end-to-end and resets paidInputOverride', () => {
  const s1 = applyDueInput(5850, '1200');
  assert.equal(s1.dueInput, '1200');
  assert.equal(s1.paidInputOverride, null);
  const r1 = resolvePaymentSplit(5850, s1);
  assert.equal(r1.paidAmountBDT, 4650);
  assert.equal(r1.dueAmountBDT, 1200);
  assert.equal(r1.paidDisplayValue, '4650');

  // Clearing Due restores full Paid Now
  const s2 = applyDueInput(5850, '');
  const r2 = resolvePaymentSplit(5850, s2);
  assert.equal(r2.paidAmountBDT, 5850);
  assert.equal(r2.dueAmountBDT, 0);
  assert.equal(r2.paidDisplayValue, '5850');
});

test('changing netPayable via discount or quantity clamps Due and keeps invariant exact', () => {
  const s = clampSplitForNetPayable(2500, { dueInput: '3000', paidInputOverride: '0' });
  assert.equal(s.dueInput, '2500');
  assert.equal(s.paidInputOverride, null);
  const r = resolvePaymentSplit(2500, s);
  assert.equal(r.paidAmountBDT + r.dueAmountBDT, 2500);
  assert.equal(r.paidAmountBDT, 0);
  assert.equal(r.dueAmountBDT, 2500);
});
