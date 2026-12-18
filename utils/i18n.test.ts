import test from 'node:test';
import assert from 'node:assert/strict';
import { toBanglaDigits, translations } from '../i18n/translations';

test('toBanglaDigits converts standard arabic digits to authentic Bangla numerals', () => {
  assert.equal(toBanglaDigits(0), '০');
  assert.equal(toBanglaDigits(12345), '১২৩৪৫');
  assert.equal(toBanglaDigits('7890'), '৭৮৯০');
  assert.equal(toBanglaDigits('SKU-102'), 'SKU-১০২');
});

test('translations dictionary contains all keys for both English and Bangla', () => {
  const enKeys = Object.keys(translations.en);
  const bnKeys = Object.keys(translations.bn);

  assert.equal(enKeys.length, bnKeys.length, 'English and Bangla dictionaries must have matching key count');
  
  for (const key of enKeys) {
    assert.ok(key in translations.bn, `Key ${key} must exist in Bangla translations`);
  }
});
