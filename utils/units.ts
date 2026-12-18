import { Language, toBanglaDigits } from '../i18n/translations';
import { ParentCategory, StockUnit } from '../types/inventory';

export type { StockUnit };

export const GIRA_PER_GAUGE = 16;
export const MIN_GAUGE_GIRA_STEP = 1 / GIRA_PER_GAUGE; // 0.0625 gauge = 1 gira

export function isGaugeParentCategory(parentCategory?: ParentCategory | string | null): boolean {
  return parentCategory === 'FABRIC';
}

export function getUnitForParentCategory(parentCategory?: ParentCategory | string | null): StockUnit {
  return parentCategory === 'FABRIC' ? 'GAUGE' : 'PIECE';
}

export function isPieceTrackedParentCategory(parentCategory?: ParentCategory | string | null): boolean {
  return parentCategory !== 'FABRIC';
}

export function resolveStockUnit(options: {
  unit?: StockUnit | string | null;
  parentCategory?: ParentCategory | string | null;
}): StockUnit {
  if (options.unit === 'GAUGE') return 'GAUGE';
  if (options.unit === 'PIECE') return 'PIECE';
  if (options.parentCategory === 'FABRIC') return 'GAUGE';
  return 'PIECE';
}

/**
 * Rounds gauge quantities to max 4 decimal places (exact for 1/16 গিরা = 0.0625 গজ steps)
 * and piece quantities to whole integers.
 */
export function roundStockQuantity(qty: number, isGauge: boolean): number {
  const num = Number(qty);
  if (!Number.isFinite(num)) return 0;
  return isGauge ? Math.round(num * 10000) / 10000 : Math.round(num);
}

/**
 * Formats numeric stock quantity cleanly without trailing zeroes
 * (e.g. 50 -> "50" / "৫০", 3.125 -> "3.125" / "৩.১২৫", 0.0625 -> "0.0625" / "০.০৬২৫").
 */
export function formatStockQuantity(
  qty: number,
  language: Language = 'en',
  isGauge?: boolean
): string {
  const num = Number(qty);
  const safe = Number.isFinite(num)
    ? isGauge === false
      ? Math.round(num)
      : Math.round(num * 10000) / 10000
    : 0;
  const formatted = Number.isInteger(safe)
    ? String(safe)
    : safe.toFixed(4).replace(/\.?0+$/, '');
  return language === 'bn' ? toBanglaDigits(formatted) : formatted;
}

export function getGiraLabel(language: Language = 'en'): string {
  return language === 'bn' ? 'গিরা' : 'gira';
}

export function getUnitLabel(unit: StockUnit, language: Language = 'en', plural = true): string {
  if (unit === 'GAUGE') {
    return language === 'bn' ? 'গজ' : 'gauge';
  }
  if (language === 'bn') return 'পিস';
  return plural ? 'pcs' : 'pc';
}

export function getPerUnitSuffix(unit: StockUnit, language: Language = 'en'): string {
  if (unit === 'GAUGE') {
    return language === 'bn' ? '/গজ' : '/gauge';
  }
  return language === 'bn' ? '/পিস' : '/pc';
}

/**
 * Converts (গজ, গিরা) where 16 গিরা = 1 গজ into canonical GAUGE decimal float.
 * Example: gaugeGiraToGauge(3, 2) -> 3.125
 */
export function gaugeGiraToGauge(gaj: number, gira: number): number {
  const safeGaj = Number.isFinite(Number(gaj)) ? Math.max(0, Number(gaj)) : 0;
  const safeGira = Number.isFinite(Number(gira)) ? Math.max(0, Number(gira)) : 0;
  return roundStockQuantity(safeGaj + safeGira / GIRA_PER_GAUGE, true);
}

/**
 * Normalizes integer gaj + gira so gira is always wrapped cleanly into [0..15].
 * Example: normalizeGajGira(2, 18) -> { gaj: 3, gira: 2 }
 */
export function normalizeGajGira(gaj: number, gira: number): { gaj: number; gira: number } {
  const safeGaj = Number.isFinite(Number(gaj)) ? Math.max(0, Math.floor(Number(gaj))) : 0;
  const safeGira = Number.isFinite(Number(gira)) ? Math.max(0, Math.round(Number(gira))) : 0;
  const totalGira = safeGaj * GIRA_PER_GAUGE + safeGira;
  return {
    gaj: Math.floor(totalGira / GIRA_PER_GAUGE),
    gira: totalGira % GIRA_PER_GAUGE,
  };
}

/**
 * Splits a canonical GAUGE quantity into whole `গজ` and `গিরা` (0..15).
 * `isExactGira` is true whenever the value is an exact 1/16th step (e.g. 3.125 -> 3 গজ 2 গিরা).
 */
export function splitGaugeToGajAndGira(totalGauge: number): {
  gaj: number;
  gira: number;
  isExactGira: boolean;
} {
  const absVal = Math.max(0, roundStockQuantity(Math.abs(Number(totalGauge) || 0), true));
  const rawTotalGira = absVal * GIRA_PER_GAUGE;
  const nearestGira = Math.round(rawTotalGira);
  const isExactGira = Math.abs(rawTotalGira - nearestGira) < 0.002;
  if (isExactGira) {
    return {
      gaj: Math.floor(nearestGira / GIRA_PER_GAUGE),
      gira: nearestGira % GIRA_PER_GAUGE,
      isExactGira: true,
    };
  }
  const wholeGaj = Math.floor(absVal);
  const approxGira = Math.round((absVal - wholeGaj) * GIRA_PER_GAUGE);
  if (approxGira >= GIRA_PER_GAUGE) {
    return { gaj: wholeGaj + 1, gira: 0, isExactGira: false };
  }
  return { gaj: wholeGaj, gira: approxGira, isExactGira: false };
}

/**
 * Formats a GAUGE quantity cleanly in গজ + গিরা when it represents exact 1/16th গিরা units
 * (e.g. 3.125 -> "৩ গজ ২ গিরা" / "3 gauge 2 gira", 0.5 -> "৮ গিরা" / "8 gira", 50 -> "৫০ গজ" / "50 gauge").
 * Falls back to decimal gauge only for non-1/16th legacy floats (e.g. 2.3 -> "২.৩ গজ").
 */
export function formatGaugeWithGira(qty: number, language: Language = 'en'): string {
  const rounded = roundStockQuantity(qty, true);
  const sign = rounded < 0 ? '-' : '';
  const absVal = Math.abs(rounded);
  const { gaj, gira, isExactGira } = splitGaugeToGajAndGira(absVal);
  const gaugeLbl = getUnitLabel('GAUGE', language);
  const giraLbl = getGiraLabel(language);

  if (!isExactGira) {
    return `${sign}${formatStockQuantity(absVal, language, true)} ${gaugeLbl}`;
  }
  if (absVal === 0) {
    return `${formatStockQuantity(0, language, true)} ${gaugeLbl}`;
  }

  const formatInt = (n: number) => (language === 'bn' ? toBanglaDigits(n) : String(n));
  if (gaj > 0 && gira > 0) {
    return `${sign}${formatInt(gaj)} ${gaugeLbl} ${formatInt(gira)} ${giraLbl}`;
  }
  if (gaj === 0 && gira > 0) {
    return `${sign}${formatInt(gira)} ${giraLbl}`;
  }
  return `${sign}${formatInt(gaj)} ${gaugeLbl}`;
}

export function formatUnitQuantity(
  qty: number,
  unit: StockUnit,
  language: Language = 'en'
): string {
  if (unit === 'GAUGE') {
    return formatGaugeWithGira(qty, language);
  }
  const rounded = roundStockQuantity(qty, false);
  const absNum = Math.abs(rounded);
  const label = getUnitLabel(unit, language, absNum !== 1);
  return `${formatStockQuantity(rounded, language, false)} ${label}`;
}

export function formatSignedUnitQuantity(
  delta: number,
  unit: StockUnit,
  language: Language = 'en'
): string {
  if (unit === 'GAUGE') {
    const rounded = roundStockQuantity(delta, true);
    const sign = rounded > 0 ? '+' : '';
    return `${sign}${formatGaugeWithGira(rounded, language)}`;
  }
  const rounded = roundStockQuantity(delta, false);
  const sign = rounded > 0 ? '+' : rounded < 0 ? '-' : '';
  const absVal = Math.abs(rounded);
  const label = getUnitLabel(unit, language, absVal !== 1);
  return `${sign}${formatStockQuantity(absVal, language, false)} ${label}`;
}

/**
 * Formats combined piece + gauge stock/volume summary without ever mixing the two incompatible units.
 * e.g. "12 pcs + 50 gauge" / "১২ পিস + ৫০ গজ", or only the active unit when the other is 0.
 */
export function formatDualUnitTotals(
  pieceQty: number,
  gaugeQty: number,
  language: Language = 'en'
): string {
  const cleanPiece = roundStockQuantity(Math.max(0, Number(pieceQty) || 0), false);
  const cleanGauge = roundStockQuantity(Math.max(0, Number(gaugeQty) || 0), true);
  if (cleanPiece > 0 && cleanGauge > 0) {
    return `${formatUnitQuantity(cleanPiece, 'PIECE', language)} + ${formatUnitQuantity(cleanGauge, 'GAUGE', language)}`;
  }
  if (cleanGauge > 0 && cleanPiece === 0) {
    return formatUnitQuantity(cleanGauge, 'GAUGE', language);
  }
  return formatUnitQuantity(cleanPiece, 'PIECE', language);
}

/**
 * Extracts a numeric quantity from parenthesized log/return notes in English or Bangla,
 * supporting pieces, gauge decimals, and composite `গজ + গিরা` (16 গিরা = 1 গজ) expressions.
 */
export function parseQuantityFromNote(notes?: string | null): number {
  if (!notes) return 0;
  const normalized = notes.replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));

  // 1. Composite: (+3 গজ 2 গিরা) or (+3 gauge 2 gira)
  const compositeMatch = normalized.match(
    /\(\s*[+-]?\s*(\d+(?:\.\d+)?)\s*(?:গজ|gauge|gaj|yds?)\s+(\d+(?:\.\d+)?)\s*(?:গিরা|gira)\s*\)/i
  );
  if (compositeMatch) {
    const gaj = Number(compositeMatch[1]);
    const gira = Number(compositeMatch[2]);
    if (Number.isFinite(gaj) && Number.isFinite(gira)) {
      return gaugeGiraToGauge(gaj, gira);
    }
  }

  // 2. Standalone gira: (+2 গিরা) or (+2 gira)
  const giraOnlyMatch = normalized.match(
    /\(\s*[+-]?\s*(\d+(?:\.\d+)?)\s*(?:গিরা|gira)\s*\)/i
  );
  if (giraOnlyMatch) {
    const gira = Number(giraOnlyMatch[1]);
    if (Number.isFinite(gira) && gira > 0) {
      return gaugeGiraToGauge(0, gira);
    }
  }

  // 3. Standard pcs or decimal gauge: (+2 pcs) / (+2.5 গজ) / (+1 পিস)
  const singleMatch = normalized.match(
    /\(\s*[+-]?\s*(\d+(?:\.\d+)?)\s*(?:pcs?|পিস|গজ|gauge|gaj|yds?)\s*\)/i
  );
  if (singleMatch) {
    const val = Number(singleMatch[1]);
    if (Number.isFinite(val) && val > 0) {
      return roundStockQuantity(val, true);
    }
  }

  return 0;
}
