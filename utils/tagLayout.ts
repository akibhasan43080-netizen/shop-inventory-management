/**
 * Pure layout helpers for deciding whether a printable tag's Product Name and
 * Size/Color specification fit cleanly on a single row without crowding or
 * overflowing the physical tag width (1.5" sticker or 2.2" hangtag).
 */

export type TagLayoutFormat = 'COMPACT_STICKER' | 'HANGTAG';

/**
 * Estimates rendered text width in CSS pixels at a given font size, accounting
 * for narrow Latin characters, wide uppercase Latin, and Bengali glyphs/marks.
 */
export function estimateTagTextWidthPx(text: string, fontSizePx: number): number {
  if (!text) return 0;
  const scale = fontSizePx / 11;
  let width = 0;

  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;

    // Bengali combining vowel signs, halant, anusvara, visarga, chandrabindu
    if (
      (code >= 0x09be && code <= 0x09cc) ||
      code === 0x09cd ||
      code === 0x09d7 ||
      (code >= 0x0981 && code <= 0x0983) ||
      code === 0x09bc
    ) {
      width += 2.3 * scale;
      continue;
    }

    // Bengali base letters & numerals
    if (code >= 0x0980 && code <= 0x09ff) {
      width += 7.8 * scale;
      continue;
    }

    // Narrow punctuation, spaces, slim Latin glyphs
    if (' iljtfrI1.,:;\'"/|-'.includes(ch)) {
      width += 3.8 * scale;
      continue;
    }

    // Wide uppercase Latin
    if ('WMGOQBDHNRUKVXYZA'.includes(ch)) {
      width += 7.8 * scale;
      continue;
    }

    // Other uppercase Latin
    if (code >= 65 && code <= 90) {
      width += 7.0 * scale;
      continue;
    }

    // Default lowercase Latin, digits, other characters
    width += 6.1 * scale;
  }

  return width;
}

/**
 * Returns true when product name + spec label should stack onto two rows
 * instead of sharing one horizontal row, preventing overlap, clipping, or
 * a cramped appearance on the physical label.
 */
export function shouldStackTagNameAndSpec(
  productName: string,
  specLabel: string,
  format: TagLayoutFormat = 'COMPACT_STICKER'
): boolean {
  const cleanName = productName.trim();
  const cleanSpec = specLabel.trim();
  if (!cleanName || !cleanSpec) return false;

  if (format === 'COMPACT_STICKER') {
    // Physical sticker: 1.5in = 144px wide minus ~11px horizontal print padding = ~133px usable.
    // Match actual 9.5px name / 8.8px spec print sizing so normal items stay on 1 row unless truly overflowing.
    const nameWidth = estimateTagTextWidthPx(cleanName, 9.5);
    const specWidth = estimateTagTextWidthPx(cleanSpec, 8.8);
    const separatorWidth = 7; // " · " with gap
    return nameWidth + separatorWidth + specWidth > 129;
  }

  // Hangtag: 2.2in = 211px wide minus ~26px horizontal padding = ~185px usable.
  // Keep budget at 168px at 15px bold font so long boutique titles wrap cleanly to 2 rows.
  const nameWidth = estimateTagTextWidthPx(cleanName, 15);
  const specWidth = estimateTagTextWidthPx(cleanSpec, 12.5);
  const separatorWidth = 14;
  return nameWidth + separatorWidth + specWidth > 168;
}

export interface Code128RenderConfig {
  barcodeFormat: 'CODE128C' | 'CODE128';
  width: number;
  height: number;
  margin: number;
  marginTop: number;
  marginBottom: number;
}

/**
 * Computes large, ultra-scannable, thermal-printer-safe JsBarcode Code-128 dimensions:
 * - For compact 8-digit numeric codes (Code-128C, only 79 modules!), uses exact integer `width: 2`
 *   so bars are ~2x wider and fill ~85–90% of the 1.5"x1" sticker width — effortlessly scannable
 *   even at real physical sticker dimensions (~75% browser zoom) with zero fractional distortion.
 * - Uses the full vertical space freed by removing the UID line (`44px` on stickers, `62px` on hangtags)
 *   so phone cameras & handheld laser scanners lock on immediately from normal reading distance.
 */
export function computeCode128RenderConfig(params: {
  code: string;
  format: TagLayoutFormat;
  isStacked: boolean;
  isSample: boolean;
  isRollTag?: boolean;
}): Code128RenderConfig {
  const cleanCode = (params.code || '').trim();
  const isCompactNumeric =
    cleanCode.length >= 4 && cleanCode.length <= 10 && cleanCode.length % 2 === 0 && /^\d+$/.test(cleanCode);
  const barcodeFormat: 'CODE128C' | 'CODE128' = isCompactNumeric ? 'CODE128C' : 'CODE128';
  const estModules = isCompactNumeric
    ? (cleanCode.length / 2) * 11 + 35
    : Math.max(60, cleanCode.length * 11 + 35);

  if (params.format === 'COMPACT_STICKER') {
    const margin = isCompactNumeric ? 10 : cleanCode.length > 16 ? 8 : 10;
    // Exact integer width=2 for compact 79-module Code-128C (178px wide -> crisp 2x wider bars);
    // exact integer width=1 fallback for long alphanumeric strings so bars never overflow or bleed.
    const width = estModules * 2 + margin * 2 <= 196 ? 2 : 1;

    let height = 56;
    if (params.isRollTag && !params.isStacked) {
      height = 56;
    } else if (params.isStacked && params.isSample) {
      height = 36;
    } else if (params.isSample) {
      height = 44;
    } else if (params.isStacked) {
      height = 46;
    }

    return { barcodeFormat, width, height, margin, marginTop: 1, marginBottom: 1 };
  }

  // Hangtag (2.2in wide -> ~190px usable inner width): tall 64px bars with exact integer width=2 when fitting cleanly
  const margin = 10;
  const width = estModules * 2 + margin * 2 <= 196 ? 2 : 1;

  return {
    barcodeFormat,
    width,
    height: 64,
    margin,
    marginTop: 2,
    marginBottom: 2,
  };
}


