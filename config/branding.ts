export interface StoreBrandingConfig {
  storeNameEn: string;
  storeNameBn: string;
  taglineEn: string;
  taglineBn: string;
  sidebarTaglineEn: string;
  sidebarTaglineBn: string;
  locationEn: string;
  locationBn: string;
  phoneEn: string;
  phoneBn: string;
  currencyLabelEn: string;
  currencyLabelBn: string;
  skuPrefix: string;
  logoUrl: string;
}

export const BRANDING_STORAGE_KEY = 'store_pos_branding_v1';

export const DEFAULT_BRANDING: StoreBrandingConfig = {
  storeNameEn: 'Your Store Name',
  storeNameBn: 'আপনার দোকানের নাম',
  taglineEn: 'Inventory & Stock Dashboard',
  taglineBn: 'ইনভেন্টরি ও স্টক ড্যাশবোর্ড',
  sidebarTaglineEn: 'Store Stockroom',
  sidebarTaglineBn: 'দোকান স্টকরুম',
  locationEn: '123 Market Street, Your City',
  locationBn: '১২৩ মার্কেট রোড, আপনার শহর',
  phoneEn: '+880 1XXX-XXXXXX',
  phoneBn: '+৮৮০ ১XXX-XXXXXX',
  currencyLabelEn: 'Currency: BDT (৳)',
  currencyLabelBn: 'মুদ্রা: টাকা (৳)',
  skuPrefix: 'STORE',
  logoUrl: '',
};

/**
 * Normalizes a custom SKU prefix to uppercase ASCII alphanumeric characters (2–8 chars).
 * Falls back to 'STORE' if input has no valid ASCII alphanumeric characters.
 */
export function sanitizeSkuPrefix(raw?: string | null): string {
  const clean = String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  return clean.length >= 2 ? clean : DEFAULT_BRANDING.skuPrefix;
}

/**
 * Derives a clean 1–2 character monogram from the store name for the default SVG badge.
 */
export function getBrandMonogram(storeName?: string | null): string {
  const clean = String(storeName || '').trim();
  if (!clean) return 'ST';
  const words = clean
    .split(/\s+/)
    .filter(w => /[\p{L}\p{N}]/u.test(w));
  if (words.length >= 2) {
    const first = words[0].match(/[\p{L}\p{N}]/u)?.[0] || '';
    const second = words[1].match(/[\p{L}\p{N}]/u)?.[0] || '';
    const combined = `${first}${second}`.toUpperCase();
    if (combined.trim()) return combined;
  }
  const single = words[0] || clean;
  const chars = Array.from(single).filter(c => /[\p{L}\p{N}]/u.test(c));
  return chars.slice(0, 2).join('').toUpperCase() || 'ST';
}

/**
 * Builds a safe filename/slug prefix derived from the active store name.
 */
export function getBrandSlug(storeName?: string | null): string {
  const ascii = String(storeName || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!ascii || ascii === 'your-store-name') return 'store';
  return ascii.slice(0, 24).replace(/-+$/g, '') || 'store';
}

export function normalizeBrandingConfig(
  partial?: Partial<StoreBrandingConfig> | null
): StoreBrandingConfig {
  const input = partial || {};
  const strOrDefault = (val: unknown, fallback: string, maxLen = 120): string => {
    if (typeof val !== 'string') return fallback;
    const trimmed = val.trim();
    return trimmed ? trimmed.slice(0, maxLen) : fallback;
  };
  const cleanLogo =
    typeof input.logoUrl === 'string' &&
    (input.logoUrl.startsWith('data:image/') ||
      input.logoUrl.startsWith('https://') ||
      input.logoUrl.startsWith('http://') ||
      input.logoUrl.startsWith('/'))
      ? input.logoUrl.trim()
      : '';

  return {
    storeNameEn: strOrDefault(input.storeNameEn, DEFAULT_BRANDING.storeNameEn, 80),
    storeNameBn: strOrDefault(input.storeNameBn, DEFAULT_BRANDING.storeNameBn, 80),
    taglineEn: strOrDefault(input.taglineEn, DEFAULT_BRANDING.taglineEn, 80),
    taglineBn: strOrDefault(input.taglineBn, DEFAULT_BRANDING.taglineBn, 80),
    sidebarTaglineEn: strOrDefault(input.sidebarTaglineEn, DEFAULT_BRANDING.sidebarTaglineEn, 60),
    sidebarTaglineBn: strOrDefault(input.sidebarTaglineBn, DEFAULT_BRANDING.sidebarTaglineBn, 60),
    locationEn: strOrDefault(input.locationEn, DEFAULT_BRANDING.locationEn, 140),
    locationBn: strOrDefault(input.locationBn, DEFAULT_BRANDING.locationBn, 140),
    phoneEn: strOrDefault(input.phoneEn, DEFAULT_BRANDING.phoneEn, 40),
    phoneBn: strOrDefault(input.phoneBn, DEFAULT_BRANDING.phoneBn, 40),
    currencyLabelEn: strOrDefault(input.currencyLabelEn, DEFAULT_BRANDING.currencyLabelEn, 40),
    currencyLabelBn: strOrDefault(input.currencyLabelBn, DEFAULT_BRANDING.currencyLabelBn, 40),
    skuPrefix: sanitizeSkuPrefix(input.skuPrefix),
    logoUrl: cleanLogo,
  };
}

export function loadStoredBranding(): StoreBrandingConfig {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return DEFAULT_BRANDING;
  }
  try {
    const raw = localStorage.getItem(BRANDING_STORAGE_KEY);
    if (!raw) return DEFAULT_BRANDING;
    const parsed = JSON.parse(raw) as Partial<StoreBrandingConfig>;
    return normalizeBrandingConfig(parsed);
  } catch {
    return DEFAULT_BRANDING;
  }
}

export function saveStoredBranding(config: StoreBrandingConfig): StoreBrandingConfig {
  const normalized = normalizeBrandingConfig(config);
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(BRANDING_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // ignore storage quota errors
    }
  }
  return normalized;
}

export function resetStoredBranding(): StoreBrandingConfig {
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(BRANDING_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  return DEFAULT_BRANDING;
}

export interface ResolvedStoreBranding {
  storeName: string;
  tagline: string;
  sidebarTagline: string;
  location: string;
  locationWithCurrency: string;
  phone: string;
  skuPrefix: string;
  monogram: string;
  logoUrl: string;
  slug: string;
}

export function resolveBrandingForLanguage(
  config: StoreBrandingConfig,
  language: 'en' | 'bn'
): ResolvedStoreBranding {
  const isBn = language === 'bn';
  const storeName = isBn ? config.storeNameBn : config.storeNameEn;
  const tagline = isBn ? config.taglineBn : config.taglineEn;
  const sidebarTagline = isBn ? config.sidebarTaglineBn : config.sidebarTaglineEn;
  const location = isBn ? config.locationBn : config.locationEn;
  const currencyLabel = isBn ? config.currencyLabelBn : config.currencyLabelEn;
  const phone = isBn ? config.phoneBn : config.phoneEn;

  return {
    storeName,
    tagline,
    sidebarTagline,
    location,
    locationWithCurrency: `${location} · ${currencyLabel}`,
    phone,
    skuPrefix: sanitizeSkuPrefix(config.skuPrefix),
    monogram: getBrandMonogram(storeName),
    logoUrl: config.logoUrl,
    slug: getBrandSlug(config.storeNameEn),
  };
}

/**
 * Synchronous helper for non-React utilities (receipts, HTML exports, SMS presets, SKU defaults).
 */
export function getActiveBranding(language: 'en' | 'bn' = 'en'): ResolvedStoreBranding {
  return resolveBrandingForLanguage(loadStoredBranding(), language);
}
