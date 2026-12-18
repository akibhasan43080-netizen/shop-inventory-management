/**
 * SKU / Item Code Generation utilities for Arshod Clothing
 * Implements 5-Tier Catalog Level 5: Item Code
 * Strict format: ARSHOD-[DESIGN_CODE]-[COLOR_CODE]-[SIZE_CODE]
 * Example from diagram: ARSHOD-REG-NAVY-M
 */

const KNOWN_COLOR_CODES: Record<string, string> = {
  NAVY: 'NAVY',
  'NAVY BLUE': 'NAVY',
  'MIDNIGHT NAVY': 'NAV',
  IVORY: 'IVR',
  'IVORY CREAM': 'IVR',
  WHITE: 'WHT',
  BLACK: 'BLK',
  MAROON: 'MRN',
  CRIMSON: 'CRIM',
  'CRIMSON MAROON': 'MRN',
  EMERALD: 'EMR',
  'EMERALD GREEN': 'EMR',
  'SKY BLUE': 'SKY',
  BLUE: 'BLU',
  'OLIVE SAGE': 'OLV',
  OLIVE: 'OLV',
  'SAND DUNE': 'SND',
  SAND: 'SND',
  'BLUSH PINK': 'PNK',
  PINK: 'PNK',
  'MINT MIST': 'MNT',
  MINT: 'MNT',
  'CHAMPAGNE GOLD': 'GLD',
  GOLD: 'GLD',
  'ROSE DUST': 'RSD',
  'ROYAL YELLOW': 'YLW',
  YELLOW: 'YLW',
  GREY: 'GRY',
  GRAY: 'GRY',
  CHARCOAL: 'CHAR',
  BROWN: 'BRN',
  BEIGE: 'BEIG',
  PURPLE: 'PRP',
  LILAC: 'LLC',
  CORAL: 'CRL',
  TEAL: 'TEAL',
  RUST: 'RUST',
};

/**
 * Transliterates Bengali script (vowels, consonants, vowel signs, digits) into clean uppercase ASCII.
 * Ensures Bengali product names and colors (e.g. "গেবাডিন পেন্ট", "ফুতুয়া", "বাটিক") always generate
 * meaningful, distinct codes instead of collapsing into generic fallbacks like "DSN" or "COL".
 */
export function transliterateBanglaToAscii(input: string): string {
  if (!input) return '';
  const map: Record<string, string> = {
    // Digits
    '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
    '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9',
    // Independent Vowels
    'অ': 'A', 'আ': 'A', 'ই': 'I', 'ঈ': 'I', 'উ': 'U', 'ঊ': 'U',
    'ঋ': 'R', 'এ': 'E', 'ঐ': 'OI', 'ও': 'O', 'ঔ': 'OU',
    // Consonants
    'ক': 'K', 'খ': 'KH', 'গ': 'G', 'ঘ': 'GH', 'ঙ': 'NG',
    'চ': 'C', 'ছ': 'CH', 'জ': 'J', 'ঝ': 'JH', 'ঞ': 'N',
    'ট': 'T', 'ঠ': 'TH', 'ড': 'D', 'ঢ': 'DH', 'ণ': 'N',
    'ত': 'T', 'থ': 'TH', 'দ': 'D', 'ধ': 'DH', 'ন': 'N',
    'প': 'P', 'ফ': 'F', 'ব': 'B', 'ভ': 'BH', 'ম': 'M',
    'য': 'J', 'র': 'R', 'ল': 'L', 'শ': 'S', 'ষ': 'S', 'স': 'S', 'হ': 'H',
    'ড়': 'R', 'ঢ়': 'RH', 'য়': 'Y', 'ৎ': 'T', 'ং': 'NG', 'ঃ': 'H', 'ঁ': '',
    // Nukta decomposed pairs handled cleanly via base letters + ignore nukta
    '়': '',
    // Vowel signs (kars) & hasanta
    'া': 'A', 'ি': 'I', 'ী': 'I', 'ু': 'U', 'ূ': 'U', 'ৃ': 'R',
    'ে': 'E', 'ৈ': 'OI', 'ো': 'O', 'ৌ': 'OU', '্': '',
  };

  let out = '';
  for (const ch of input) {
    out += map[ch] !== undefined ? map[ch] : ch;
  }
  return out;
}

/**
 * Sanitize color string into a clean 3-4 letter uppercase code
 */
export function sanitizeColorCode(color: string): string {
  if (!color) return 'COL';
  if (color.includes('নেভি') || color.includes('নীল')) return 'NAVY';
  if (color.includes('সাদা')) return 'WHT';
  if (color.includes('কালো')) return 'BLK';
  if (color.includes('মেরুন') || color.includes('লাল')) return 'MRN';
  if (color.includes('সবুজ')) return 'EMR';
  if (color.includes('হলুদ') || color.includes('সোনালী') || color.includes('সোনালি')) return 'GLD';
  if (color.includes('গোলাপি') || color.includes('গোলাপী')) return 'PNK';
  if (color.includes('কমলা')) return 'ORG';
  if (color.includes('আকাশি') || color.includes('আকাশী')) return 'SKY';
  if (color.includes('খয়েরি') || color.includes('খয়েরি') || color.includes('বাদামি') || color.includes('বাদামী')) return 'BRN';
  if (color.includes('বেগুনি') || color.includes('বেগুনী')) return 'PRP';
  if (color.includes('জলপাই')) return 'OLV';
  if (color.includes('ছাই') || color.includes('ধূসর')) return 'GRY';
  if (color.includes('ক্রিম') || color.includes('অফ হোয়াইট') || color.includes('অফ-হোয়াইট')) return 'IVR';

  const clean = transliterateBanglaToAscii(color)
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, '')
    .trim();
  if (!clean) return 'COL';
  if (KNOWN_COLOR_CODES[clean]) {
    return KNOWN_COLOR_CODES[clean];
  }
  
  // Single word color like "NAVY", "BLACK", "WHITE"
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 1) {
    if (words[0].length <= 4) return words[0];
    const withoutVowels = words[0].replace(/[AEIOU]/g, '');
    if (withoutVowels.length >= 3) return withoutVowels.slice(0, 4);
    return words[0].slice(0, 4);
  }

  // Multi-word e.g. "Forest Green" -> "FGR" or initials
  if (words.length >= 2) {
    const initials = words.map(w => w[0]).join('');
    if (initials.length >= 2 && initials.length <= 4) return initials;
    return (words[0].slice(0, 2) + words[1].slice(0, 2)).slice(0, 4);
  }

  return clean.slice(0, 4) || 'COL';
}

/**
 * Sanitize size into a clean code (S, M, L, XL, XXL, FREE, GAJ, GAJ1, etc.)
 */
export function sanitizeSizeCode(size: string): string {
  if (!size) return 'STD';
  const trimmed = size.trim();
  const normalized = transliterateBanglaToAscii(trimmed);
  const boltMatch = trimmed.match(/(?:থান|roll|bolt|cut)\s*([0-9০-৯]+)/i);
  const isGaugeUnit = /(?:গজ|gauge|gaj|goj|yard|yd)/i.test(trimmed);
  if (boltMatch && isGaugeUnit) {
    const boltNum = transliterateBanglaToAscii(boltMatch[1]).replace(/\D/g, '');
    return boltNum ? `GAJ${boltNum}` : 'GAJ';
  }
  if (trimmed.includes('গজ') && !boltMatch) return 'GAJ';
  if (trimmed.includes('ফ্রি')) return 'FREE';
  if (trimmed.includes('কাস্টম')) return 'CUST';
  const clean = normalized.toUpperCase().replace(/[^A-Z0-9]/g, '').trim();
  if (clean === 'GAUGE' || clean === 'GAJ' || clean === 'GOJ' || clean === 'YARD' || clean === 'YARDS') {
    return 'GAJ';
  }
  if (clean === 'FREESIZE' || clean === 'FREE') return 'FREE';
  if (clean === 'CUSTOM') return 'CUST';
  return clean || 'STD';
}

/**
 * Extract or sanitize design code (e.g. "REG", "JAM", "LIN", "MUS", "CHK", "GBD", "FTU", "CHT")
 */
export function sanitizeDesignCode(designCodeOrName: string): string {
  const raw = (designCodeOrName || '').trim();
  if (!raw) return 'DSN';

  // Common Bengali clothing & fabric terms (ordered from specific to broad)
  const bnPatterns: Array<[string[], string]> = [
    [['জামদানি', 'জামদানী'], 'JAM'],
    [['মসলিন'], 'MUS'],
    [['কাতান'], 'KAT'],
    [['সিল্ক'], 'SLK'],
    [['লিনেন'], 'LIN'],
    [['গেবাডিন', 'গ্যাবার্ডিন', 'গ্যাবাডিন', 'গাবার্ডিন', 'গেবার্ডিন'], 'GBD'],
    [['ফুতুয়া', 'ফতুয়া', 'ফতুয়া', 'ফুতুয়া'], 'FTU'],
    [['জিন্স', 'ডেনিম'], 'JNS'],
    [['টি-শার্ট', 'টিশার্ট', 'টি শার্ট'], 'TSH'],
    [['পোলো'], 'PLO'],
    [['কাবলি', 'কাবলী'], 'KBL'],
    [['পায়জামা', 'পায়জামা', 'পাজামা'], 'PJM'],
    [['থ্রি-পিস', 'থ্রি পিস', 'থ্রিপিস'], '3PC'],
    [['টু-পিস', 'টু পিস', 'টুপিস'], '2PC'],
    [['সালোয়ার', 'সালোয়ার', 'সেলোয়ার'], 'SLW'],
    [['কামিজ'], 'KMZ'],
    [['ওড়না', 'ওড়না'], 'ORN'],
    [['বোরকা'], 'BRK'],
    [['আবায়া', 'আবায়া'], 'ABY'],
    [['হিজাব'], 'HJB'],
    [['ফ্রক'], 'FRK'],
    [['স্কার্ট'], 'SKT'],
    [['লেহেঙ্গা', 'লেহঙ্গা'], 'LHG'],
    [['গাউন'], 'GWN'],
    [['ব্লেজার'], 'BLZ'],
    [['জ্যাকেট'], 'JKT'],
    [['হুডি'], 'HOD'],
    [['সোয়েটার', 'সোয়েটার'], 'SWT'],
    [['লুঙ্গি', 'লুঙ্গী'], 'LNG'],
    [['বাটিক'], 'BTK'],
    [['ছিট কাপড়', 'ছিট কাপড়', 'ছিট'], 'CHT'],
    [['গজ কাপড়', 'গজ কাপড়'], 'GAJ'],
    [['পপলিন'], 'POP'],
    [['ভয়েল', 'ভয়েল'], 'VYL'],
    [['জর্জেট'], 'GRG'],
    [['টুইল'], 'TWL'],
    [['ভেলভেট'], 'VLV'],
    [['ডোরিয়া', 'ডোরিয়া'], 'DOR'],
    [['সুতি', 'কটন'], 'CTN'],
    [['লন'], 'LWN'],
    [['বয়েজ পাঞ্জাবি', 'বয়েজ পাঞ্জাবি'], 'KPNJ'],
    [['পাঞ্জাবি', 'পাঞ্জাবী'], 'PNJ'],
    [['শাড়ি', 'শাড়ি'], 'SHR'],
    [['কুর্তি', 'কুর্তী'], 'KRT'],
    [['শার্ট'], 'SHT'],
    [['প্যান্ট', 'পেন্ট'], 'PNT'],
    [['টপস', 'টপ'], 'TOP'],
  ];

  for (const [keywords, code] of bnPatterns) {
    if (keywords.some(kw => raw.includes(kw))) {
      return code;
    }
  }

  // Transliterate any remaining Bengali text to clean ASCII so Bengali names never collapse to DSN
  const transliterated = transliterateBanglaToAscii(raw);
  const clean = transliterated.toUpperCase().replace(/[^A-Z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return 'DSN';

  // If already a clean short code (2-5 uppercase chars with no spaces), use directly
  if (!clean.includes(' ') && clean.length >= 2 && clean.length <= 5) {
    return clean;
  }

  // Known English design patterns
  if (clean.includes('REGULAR')) return 'REG';
  if (clean.includes('JAMDANI')) return 'JAM';
  if (clean.includes('LINEN')) return 'LIN';
  if (clean.includes('MUSLIN')) return 'MUS';
  if (clean.includes('CHIKAN') || clean.includes('CHIKANKARI')) return 'CHK';
  if (clean.includes('KATAN')) return 'KAT';
  if (clean.includes('SILK')) return 'SLK';
  if (clean.includes('OXFORD')) return 'OXF';
  if (clean.includes('TUNIC')) return 'TNC';
  if (clean.includes('GABARDINE') || clean.includes('GEBADIN')) return 'GBD';
  if (clean.includes('FATUA') || clean.includes('FUTUA')) return 'FTU';
  if (clean.includes('CHIT') || clean.includes('THANCUT')) return 'CHT';
  if (clean.includes('POPLIN')) return 'POP';
  if (clean.includes('VOILE')) return 'VYL';
  if (clean.includes('GEORGETTE')) return 'GRG';
  if (clean.includes('COTTON')) return 'CTN';
  if (clean.includes('LAWN')) return 'LWN';
  if (clean.includes('FABRIC')) return 'FAB';

  // Words breakdown
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 1) {
    const first = words[0];
    if (first.length <= 4) return first;
    return first.slice(0, 3);
  }

  return clean.slice(0, 4) || 'DSN';
}

/**
 * Legacy alias for sanitizeDesignCode
 */
export const sanitizeCode = sanitizeDesignCode;

/**
 * Builds a deterministic, strictly unique design-code map for all sub-categories.
 * Guarantees that no two different sub-categories ever share the same default design code.
 */
export function buildSubCategoryDesignCodeMap(
  categories: Array<{ id: string; name: string }>
): Map<string, string> {
  const result = new Map<string, string>();
  const usedCodes = new Set<string>();

  for (const cat of categories) {
    const base = sanitizeDesignCode(cat.name).toUpperCase();
    let candidate = base;
    if (usedCodes.has(candidate)) {
      let n = 2;
      while (usedCodes.has(`${base}${n}`)) {
        n++;
      }
      candidate = `${base}${n}`;
    }
    usedCodes.add(candidate);
    result.set(cat.id, candidate);
  }

  return result;
}

/**
 * Strictly generate Level 5 Item Code (SKU)
 * With color:    ARSHOD-[DESIGN]-[COLOR]-[SIZE]  (e.g. ARSHOD-REG-NAVY-M)
 * Without color: ARSHOD-[DESIGN]-[SIZE]          (e.g. ARSHOD-PNJ-M)
 */
export function generateSKU(
  designCodeOrName: string,
  color: string,
  size: string,
  prefix = 'ARSHOD'
): string {
  const dsnCode = sanitizeDesignCode(designCodeOrName);
  const sizeCode = sanitizeSizeCode(size);
  const trimmedColor = (color || '').trim();
  if (!trimmedColor) {
    return `${prefix}-${dsnCode}-${sizeCode}`.toUpperCase();
  }
  const colorCode = sanitizeColorCode(trimmedColor);
  return `${prefix}-${dsnCode}-${colorCode}-${sizeCode}`.toUpperCase();
}

/**
 * Resolve a collision-free design code against all existing SKUs AND all reserved design codes
 * (existing products + other sub-categories).
 * Guarantees that no two different sub-categories or products ever share the same design code.
 */
export function resolveCollisionFreeDesignCode(
  baseDesignCodeOrName: string,
  colors: string[],
  sizes: string[],
  existingSkus: Iterable<string> = [],
  prefix = 'ARSHOD',
  reservedDesignCodes: Iterable<string> = []
): string {
  const baseCode = sanitizeDesignCode(baseDesignCodeOrName).toUpperCase();
  const existingSet = new Set<string>();
  for (const s of existingSkus) {
    if (s && s.trim()) existingSet.add(s.trim().toUpperCase());
  }

  const reservedSet = new Set<string>();
  for (const code of reservedDesignCodes) {
    if (code && code.trim()) reservedSet.add(code.trim().toUpperCase());
  }

  if (existingSet.size === 0 && reservedSet.size === 0) {
    return baseCode;
  }

  const effectiveColors = colors.map(c => c.trim()).filter(Boolean);
  const colorList = effectiveColors.length > 0 ? effectiveColors : [''];
  const validSizes = sizes.map(s => s.trim()).filter(Boolean);

  const hasCollision = (candidateCode: string): boolean => {
    const upperCandidate = candidateCode.toUpperCase();
    if (reservedSet.has(upperCandidate)) return true;
    if (existingSet.size > 0 && validSizes.length > 0) {
      for (const color of colorList) {
        for (const size of validSizes) {
          const sku = generateSKU(upperCandidate, color, size, prefix);
          if (existingSet.has(sku)) return true;
        }
      }
    }
    return false;
  };

  if (!hasCollision(baseCode)) {
    return baseCode;
  }

  // Try clean numeric family suffixes (PNJ2, PNJ3, GBD2, ...)
  for (let n = 2; n <= 999; n++) {
    const candidate = `${baseCode}${n}`;
    if (!hasCollision(candidate)) {
      return candidate;
    }
  }

  return `${baseCode}${Date.now().toString(36).slice(-3).toUpperCase()}`;
}

/**
 * Ensure unique SKUs in a list, optionally also avoiding any SKUs already in the database
 */
export function ensureUniqueSKUs(skus: string[], existingSkus?: Iterable<string>): string[] {
  const used = new Set<string>();
  if (existingSkus) {
    for (const s of existingSkus) {
      if (s && s.trim()) used.add(s.trim().toUpperCase());
    }
  }

  return skus.map(rawSku => {
    const upper = rawSku.trim().toUpperCase();
    if (!used.has(upper)) {
      used.add(upper);
      return upper;
    }
    let counter = 2;
    while (used.has(`${upper}-${counter}`)) {
      counter++;
    }
    const resolved = `${upper}-${counter}`;
    used.add(resolved);
    return resolved;
  });
}

/**
 * Cleanly format Size + optional Color without dangling separators when color is omitted.
 * Examples: ("M", "Navy") -> "M · Navy", ("M", "") -> "M"
 */
export function formatVariantSpec(size: string, color?: string | null, separator = ' · '): string {
  const cleanSize = (size || '').trim();
  const cleanColor = (color || '').trim();
  if (cleanSize && cleanColor) return `${cleanSize}${separator}${cleanColor}`;
  return cleanSize || cleanColor || '';
}

/**
 * Normalizes any SKU or Piece UID into strict Code-128 printable ASCII (char codes 32–126)
 * so JsBarcode never throws or leaves a blank SVG if a SKU contains Bengali or Unicode glyphs.
 */
export function sanitizeCode128BarcodeValue(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const transliterated = transliterateBanglaToAscii(trimmed);
  const asciiOnly = Array.from(transliterated)
    .filter(ch => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code <= 126;
    })
    .join('')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toUpperCase();
  return asciiOnly || 'ARSHOD-ITEM';
}

/**
 * Generates a deterministic, compact 8-digit pure-numeric Code-128C barcode ("10000000"–"99999999")
 * from any variant SKU.
 * Why 8 digits: Code-128C packs 2 digits per symbol (only 79 modules total vs 200+ for full SKUs
 * and 123 for U-XXXXXX UIDs), making bars 2x–3x wider and dramatically easier for phone cameras
 * and handheld scanners to capture on compact 1.5"x1" stickers without requiring any DB migration.
 */
export function computeVariantShortBarcode(sku: string): string {
  const canonical = sanitizeCode128BarcodeValue(sku).replace(/[^A-Z0-9]/g, '');
  if (!canonical) return '10000001';

  // Dual-pass 32-bit FNV-1a + avalanche mix for near-zero collision probability across 90,000,000 values
  let h = 2166136261;
  for (let i = 0; i < canonical.length; i++) {
    h ^= canonical.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;

  const num = 10000000 + ((h >>> 0) % 90000000);
  return String(num);
}

/**
 * Returns true if the string is a pure even-length numeric string optimal for Code-128C compression.
 */
export function isCode128CNumeric(code: string): boolean {
  const clean = (code || '').trim();
  return clean.length >= 4 && clean.length % 2 === 0 && /^\d+$/.test(clean);
}


