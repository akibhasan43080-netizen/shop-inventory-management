/**
 * Universal Bangla & English Input Utilities
 * Allows seamless typing from Avro Keyboard, Bijoy, Gboard Bengali, and English keyboards
 * across numeric fields, phone numbers, PINs, receipt codes, and bidirectional pricing calculators.
 */

const BN_DIGIT_MAP: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

/**
 * Converts all Bengali numerals (০-৯) to ASCII digits (0-9) while leaving all other
 * characters (including Bangla words, spaces, punctuation) completely untouched.
 */
export function banglaToEnglishDigits(raw: string | null | undefined): string {
  if (!raw) return '';
  return String(raw).replace(/[০-৯]/g, ch => BN_DIGIT_MAP[ch] ?? ch);
}

export interface SanitizeNumericOptions {
  allowDecimal?: boolean;
  allowNegative?: boolean;
  maxLength?: number;
}

/**
 * Normalizes a numeric input string from either English or Bangla (Avro) keyboards.
 * Preserves at most one decimal point (if allowDecimal) and optional leading '-' (if allowNegative).
 */
export function sanitizeNumericInput(
  raw: string,
  options: SanitizeNumericOptions = {}
): string {
  const { allowDecimal = false, allowNegative = false, maxLength } = options;
  const converted = banglaToEnglishDigits(raw);

  let result = '';
  let hasDecimal = false;
  let hasSign = false;

  for (let i = 0; i < converted.length; i++) {
    const ch = converted[i];
    if (ch >= '0' && ch <= '9') {
      result += ch;
    } else if (allowDecimal && ch === '.' && !hasDecimal) {
      hasDecimal = true;
      result += '.';
    } else if (allowNegative && ch === '-' && !hasSign && result.length === 0) {
      hasSign = true;
      result += '-';
    }
  }

  if (typeof maxLength === 'number' && maxLength > 0 && result.length > maxLength) {
    result = result.slice(0, maxLength);
  }

  return result;
}

/**
 * Extracts ASCII digits only from mixed Bangla/English input (ideal for PINs, integer amounts, counts).
 */
export function sanitizeDigitsOnly(raw: string, maxLength?: number): string {
  return sanitizeNumericInput(raw, { allowDecimal: false, allowNegative: false, maxLength });
}

/**
 * Safely parses a number from Bangla or English numeric strings.
 */
export function parseBanglaNumber(
  raw: string | number | null | undefined,
  fallback = 0
): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : fallback;
  }
  const clean = sanitizeNumericInput(String(raw ?? ''), {
    allowDecimal: true,
    allowNegative: true,
  });
  if (!clean || clean === '-' || clean === '.' || clean === '-.') {
    return fallback;
  }
  const parsed = Number(clean);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Safely parses a non-negative integer from Bangla or English input.
 */
export function parseBanglaInt(
  raw: string | number | null | undefined,
  fallback = 0
): number {
  const num = parseBanglaNumber(raw, fallback);
  return Math.round(num);
}

/**
 * Bidirectional Pricing Helpers for /matrix:
 * Given wholesale cost and markup percentage, computes suggested retail price (rounded BDT).
 */
export function calculateRetailFromMarkup(wholesale: number, markupPct: number): number | null {
  if (!Number.isFinite(wholesale) || !Number.isFinite(markupPct) || wholesale < 0) {
    return null;
  }
  return Math.max(0, Math.round(wholesale + wholesale * (markupPct / 100)));
}

/**
 * Given wholesale cost and retail price, computes clean editable markup percentage string
 * rounded to at most 2 decimal places without trailing zeroes (e.g. "50", "33.33", "-10").
 */
export function calculateMarkupFromRetail(wholesale: number, retail: number): string | null {
  if (!Number.isFinite(wholesale) || !Number.isFinite(retail) || wholesale <= 0 || retail < 0) {
    return null;
  }
  const rawPct = ((retail - wholesale) / wholesale) * 100;
  const rounded = Math.round(rawPct * 100) / 100;
  if (Object.is(rounded, -0)) return '0';
  return String(rounded);
}

/**
 * Calculates payment received and change returned for POS sale receipts.
 * When receivedInput is blank, assumes exact payment (received = paidAmountBDT, change = 0).
 */
export function computeSaleChange(
  paidAmountBDT: number,
  receivedInput: string
): { receivedAmountBDT: number; changeAmountBDT: number; shortfallBDT: number } {
  const cleanPaid = Math.max(0, Math.round(Number(paidAmountBDT) || 0));
  const trimmed = receivedInput.trim();
  if (!trimmed || cleanPaid === 0) {
    return { receivedAmountBDT: cleanPaid, changeAmountBDT: 0, shortfallBDT: 0 };
  }
  const cleanDigits = sanitizeDigitsOnly(trimmed);
  if (!cleanDigits) {
    return { receivedAmountBDT: cleanPaid, changeAmountBDT: 0, shortfallBDT: 0 };
  }
  const parsed = Math.max(0, Math.round(Number(cleanDigits) || 0));
  if (parsed >= cleanPaid) {
    return {
      receivedAmountBDT: parsed,
      changeAmountBDT: parsed - cleanPaid,
      shortfallBDT: 0,
    };
  }
  return {
    receivedAmountBDT: parsed,
    changeAmountBDT: 0,
    shortfallBDT: cleanPaid - parsed,
  };
}

/**
 * Generates up to 3 rounded BDT note amounts strictly above paidAmountBDT
 * so cashiers can tap common bills (e.g. ৳1,700 / ৳2,000 for ৳1,650) in one click.
 */
export function getQuickCashSuggestions(paidAmountBDT: number): number[] {
  const paid = Math.max(0, Math.round(Number(paidAmountBDT) || 0));
  if (paid <= 0) return [];
  const candidates = new Set<number>();
  const steps = [100, 500, 1000];
  for (const step of steps) {
    const next = Math.ceil((paid + 1) / step) * step;
    if (next > paid) candidates.add(next);
  }
  return Array.from(candidates)
    .sort((a, b) => a - b)
    .slice(0, 3);
}

