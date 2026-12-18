import { banglaToEnglishDigits } from './banglaInput';
import { computeVariantShortBarcode } from './sku';

export interface ScannerStockLookupItem {
  code: string;
  sku: string;
  productName: string;
  spec: string;
  variantId: string;
  isPieceUid: boolean;
}

/**
 * Live-filters in-stock lookup items for the POS Scanner quick-lookup window.
 * Matches multi-word queries across compact 8-digit barcode, Piece UID, SKU,
 * product design name (Bangla or English), and size/color spec, while normalizing Bengali digits (০-৯ -> 0-9).
 */
export function filterScannerLookupItems(
  items: ScannerStockLookupItem[],
  rawQuery: string
): ScannerStockLookupItem[] {
  const normalizedQuery = banglaToEnglishDigits(rawQuery).trim().toLowerCase();
  if (!normalizedQuery) return items;

  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return items;

  return items.filter(item => {
    const shortBarcode = item.sku ? computeVariantShortBarcode(item.sku) : '';
    const haystack = banglaToEnglishDigits(
      `${item.code} ${shortBarcode} ${item.sku} ${item.productName} ${item.spec}`
    ).toLowerCase();
    return tokens.every(token => haystack.includes(token));
  });
}
