import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_BRANDING,
  getBrandMonogram,
  getBrandSlug,
  normalizeBrandingConfig,
  resolveBrandingForLanguage,
  sanitizeSkuPrefix,
} from './branding';

test('sanitizeSkuPrefix normalizes custom prefixes and enforces STORE fallback', () => {
  assert.equal(sanitizeSkuPrefix('vlm'), 'VLM');
  assert.equal(sanitizeSkuPrefix('  Velvet-12345  '), 'VELVET12');
  assert.equal(sanitizeSkuPrefix('x'), 'STORE');
  assert.equal(sanitizeSkuPrefix(''), 'STORE');
  assert.equal(sanitizeSkuPrefix(undefined), 'STORE');
});

test('getBrandMonogram builds 2-letter monogram from English or Bangla store names', () => {
  assert.equal(getBrandMonogram('Your Store Name'), 'YS');
  assert.equal(getBrandMonogram('Velvet & Loom'), 'VL');
  assert.equal(getBrandMonogram('Atelier'), 'AT');
  assert.equal(getBrandMonogram(''), 'ST');
});

test('getBrandSlug generates clean filename prefixes for customizable brands', () => {
  assert.equal(getBrandSlug('Your Store Name'), 'store');
  assert.equal(getBrandSlug('Velvet Loom Studio'), 'velvet-loom-studio');
  assert.equal(getBrandSlug('   '), 'store');
});

test('normalizeBrandingConfig preserves safe custom fields and rejects invalid logo schemes', () => {
  const normalized = normalizeBrandingConfig({
    storeNameEn: '  Metro Threads  ',
    skuPrefix: 'mtr-99',
    logoUrl: 'javascript:alert(1)',
  });
  assert.equal(normalized.storeNameEn, 'Metro Threads');
  assert.equal(normalized.storeNameBn, DEFAULT_BRANDING.storeNameBn);
  assert.equal(normalized.skuPrefix, 'MTR99');
  assert.equal(normalized.logoUrl, '');

  const withDataLogo = normalizeBrandingConfig({
    logoUrl: 'data:image/png;base64,AAAA',
  });
  assert.equal(withDataLogo.logoUrl, 'data:image/png;base64,AAAA');
});

test('resolveBrandingForLanguage returns localized fields and currency footer', () => {
  const custom = normalizeBrandingConfig({
    storeNameEn: 'North Market',
    storeNameBn: 'নর্থ মার্কেট',
    locationEn: '45 Oak Ave',
    locationBn: '৪৫ ওক এভিনিউ',
    skuPrefix: 'NMT',
  });
  const en = resolveBrandingForLanguage(custom, 'en');
  assert.equal(en.storeName, 'North Market');
  assert.equal(en.locationWithCurrency, '45 Oak Ave · Currency: BDT (৳)');
  assert.equal(en.skuPrefix, 'NMT');

  const bn = resolveBrandingForLanguage(custom, 'bn');
  assert.equal(bn.storeName, 'নর্থ মার্কেট');
  assert.equal(bn.locationWithCurrency, '৪৫ ওক এভিনিউ · মুদ্রা: টাকা (৳)');
});
