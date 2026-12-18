import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const rulesText = fs.readFileSync(rulesPath, 'utf8');

test('firestore.rules enforces global default-deny catch-all and rules_version 2', () => {
  assert.match(rulesText, /^rules_version\s*=\s*'2';/m);
  assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/m);
});

test('firestore.rules requires email_verified == true on hidden admin, built-in owner, registered owners, and owner_accounts get', () => {
  const hiddenAdminBlock = rulesText.match(/function isHiddenMasterAdmin\(\)\s*\{[\s\S]*?\}/);
  assert.ok(hiddenAdminBlock, 'isHiddenMasterAdmin helper missing');
  assert.match(hiddenAdminBlock[0], /request\.auth\.token\.email_verified\s*==\s*true/);
  assert.match(hiddenAdminBlock[0], /'akibhasan43080@gmail\.com'/);

  const builtInOwnerBlock = rulesText.match(/function isBuiltInStoreOwner\(\)\s*\{[\s\S]*?\}/);
  assert.ok(builtInOwnerBlock, 'isBuiltInStoreOwner helper missing');
  assert.match(builtInOwnerBlock[0], /request\.auth\.token\.email_verified\s*==\s*true/);
  assert.match(builtInOwnerBlock[0], /'arshodcloth51@gmail\.com'/);

  const ownerAdminBlock = rulesText.match(/function isOwnerAdmin\(\)\s*\{[\s\S]*?\}/);
  assert.ok(ownerAdminBlock, 'isOwnerAdmin helper missing');
  assert.match(ownerAdminBlock[0], /isHiddenMasterAdmin\(\)/);
  assert.match(ownerAdminBlock[0], /isBuiltInStoreOwner\(\)/);
  assert.match(ownerAdminBlock[0], /isRegisteredOwner\(\)/);

  const registeredOwnerBlock = rulesText.match(/function isRegisteredOwner\(\)\s*\{[\s\S]*?\}/);
  assert.ok(registeredOwnerBlock, 'isRegisteredOwner helper missing');
  assert.match(registeredOwnerBlock[0], /request\.auth\.token\.email_verified\s*==\s*true/);

  const ownerAccountsBlock = rulesText.match(/match \/owner_accounts\/\{ownerEmail\}\s*\{[\s\S]*?allow list:/);
  assert.ok(ownerAccountsBlock, 'owner_accounts match block missing');
  assert.match(ownerAccountsBlock[0], /request\.auth\.token\.email_verified\s*==\s*true/);
});

test('firestore.rules restricts category delete strictly to Owner Admin', () => {
  const categoriesBlock = rulesText.match(/match \/categories\/\{categoryId\}\s*\{[\s\S]*?\}/);
  assert.ok(categoriesBlock, 'categories match block missing');
  assert.match(categoriesBlock[0], /allow delete:\s*if\s*isOwnerAdmin\(\)\s*&&\s*isValidId\(categoryId\);/);
  assert.doesNotMatch(categoriesBlock[0], /allow delete:[^\n]*isSignedIn\(\)/);
});

test('firestore.rules supports PBKDF2-SHA256 and legacy pinh_ hashes in settings/pin_check', () => {
  const pinCheckFn = rulesText.match(/function isValidPinCheckDoc\(data\)\s*\{[\s\S]*?\n\s*\}/);
  assert.ok(pinCheckFn, 'isValidPinCheckDoc helper missing');
  assert.match(pinCheckFn[0], /pbkdf2_v1/);
  assert.match(pinCheckFn[0], /pinh_/);
  assert.match(pinCheckFn[0], /<= 128/);
});

test('firestore.rules enforces closed key allowlists (hasAll + hasOnly) and balance invariants across Staff writes', () => {
  const requiredAllowlistedHelpers = [
    'isValidStaffPieceCreate',
    'isValidStaffLogCreate',
    'isValidStaffDueCreate',
    'isValidStaffSpecialCustomerCreate',
    'isValidStaffGeneralSaleCreate',
    'isValidStaffDrawerCreate',
    'isValidStaffDefectedCreate',
    'isValidRetainedReceipt',
  ];

  for (const fnName of requiredAllowlistedHelpers) {
    const fnRegex = new RegExp(`function ${fnName}\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n\\s*\\}`);
    const match = rulesText.match(fnRegex);
    assert.ok(match, `Helper ${fnName} missing`);
    assert.match(match[0], /hasAll\(/, `${fnName} must enforce hasAll()`);
    assert.match(match[0], /hasOnly\(/, `${fnName} must enforce hasOnly()`);
  }

  const dueUpdateFn = rulesText.match(/function isValidStaffDuePaymentUpdate\(\)\s*\{[\s\S]*?\n\s*\}/);
  assert.ok(dueUpdateFn, 'isValidStaffDuePaymentUpdate missing');
  assert.match(dueUpdateFn[0], /data\.paid_amount_bdt \+ data\.due_amount_bdt <= data\.total_bill_bdt/);
  assert.match(dueUpdateFn[0], /data\.due_amount_bdt == 0 && data\.status == 'PAID'/);

  const generalUpdateFn = rulesText.match(/function isValidStaffGeneralSalePaymentUpdate\(\)\s*\{[\s\S]*?\n\s*\}/);
  assert.ok(generalUpdateFn, 'isValidStaffGeneralSalePaymentUpdate missing');
  assert.match(generalUpdateFn[0], /data\.paid_amount_bdt \+ data\.due_amount_bdt <= data\.total_bill_bdt/);
});

test('firestore.rules verifies first and last elements in custom_sizes bounded array', () => {
  const customSizesFn = rulesText.match(/function isValidCustomSizesDoc\(data\)\s*\{[\s\S]*?\n\s*\}/);
  assert.ok(customSizesFn, 'isValidCustomSizesDoc missing');
  assert.match(customSizesFn[0], /data\.sizes\.size\(\)\s*<=\s*100/);
  assert.match(customSizesFn[0], /data\.sizes\[data\.sizes\.size\(\)\s*-\s*1\]/);
});

test('firestore.rules allows FABRIC parent category, optional StockUnit, and decimal gauge quantities', () => {
  for (const fnName of [
    'isValidStaffCategoryCreate',
    'isValidStaffCategoryUpdate',
    'isValidStaffProductCreate',
    'isValidStaffDefectedCreate',
  ]) {
    const fnRegex = new RegExp(`function ${fnName}\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n\\s*\\}`);
    const match = rulesText.match(fnRegex);
    assert.ok(match, `${fnName} missing`);
    assert.match(match[0], /'FABRIC'/, `${fnName} must allow FABRIC`);
  }

  const logFn = rulesText.match(/function isValidStaffLogCreate\([^)]*\)\s*\{[\s\S]*?\n\s*\}/);
  assert.ok(logFn, 'isValidStaffLogCreate missing');
  assert.match(logFn[0], /'unit'/);
  assert.match(logFn[0], /data\.change_amount is number/);
  assert.match(logFn[0], /data\.unit in \['PIECE', 'GAUGE'\]/);

  const variantUpdateFn = rulesText.match(/function isValidStaffVariantStockUpdate\(\)\s*\{[\s\S]*?\n\s*\}/);
  assert.ok(variantUpdateFn, 'isValidStaffVariantStockUpdate missing');
  assert.match(variantUpdateFn[0], /stock_quantity is number/);
});

