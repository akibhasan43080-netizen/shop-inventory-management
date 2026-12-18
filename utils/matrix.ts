import { MatrixRowItem, Product, Variant, InventoryLog, DashboardMetrics } from '../types/inventory';
import { generateSKU, ensureUniqueSKUs, resolveCollisionFreeDesignCode } from './sku';
import { isGaugeParentCategory, roundStockQuantity } from './units';
import { getActiveBranding, sanitizeSkuPrefix } from '../config/branding';

export const STANDARD_SIZES: readonly string[] = ['S', 'M', 'L', 'XL', 'XXL'];

/**
 * Formats a raw size string cleanly (collapses whitespace, uppercases ASCII letters while preserving Bangla).
 */
export function formatCustomSizeLabel(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[a-z]+/g, m => m.toUpperCase());
}

/**
 * Normalizes and deduplicates a list of custom sizes, excluding standard sizes (case-insensitive).
 */
export function normalizeCustomSizesList(
  sizes: readonly unknown[],
  standardSizes: readonly string[] = STANDARD_SIZES
): string[] {
  const seen = new Set(standardSizes.map(s => s.trim().toLowerCase()));
  const result: string[] = [];
  for (const item of sizes) {
    if (typeof item !== 'string') continue;
    const formatted = formatCustomSizeLabel(item);
    if (!formatted || formatted.length > 40) continue;
    const key = formatted.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(formatted);
  }
  return result;
}

/**
 * Normalizes and deduplicates a complete list of garment sizes while preserving order.
 */
export function normalizeSizesList(sizes: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of sizes) {
    if (typeof item !== 'string') continue;
    const formatted = formatCustomSizeLabel(item);
    if (!formatted || formatted.length > 40) continue;
    const key = formatted.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(formatted);
  }
  return result;
}

/**
 * Merges base/standard sizes with retained custom sizes in deterministic order without duplicates.
 */
export function mergeAvailableSizes(
  standardSizes: readonly string[],
  customSizes: readonly string[]
): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const sz of [...standardSizes, ...customSizes]) {
    const clean = sz.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(clean);
  }
  return merged;
}

export type SizeMutationResult =
  | { success: true; nextSizes: string[]; formatted: string }
  | { success: false; reason: 'empty' | 'too_long' | 'duplicate' | 'not_found' };

/**
 * Renames an existing size in place while preventing duplicates and validating length.
 */
export function renameSizeInList(
  sizes: readonly string[],
  oldSize: string,
  newRawSize: string
): SizeMutationResult {
  const formatted = formatCustomSizeLabel(newRawSize);
  if (!formatted) {
    return { success: false, reason: 'empty' };
  }
  if (formatted.length > 40) {
    return { success: false, reason: 'too_long' };
  }

  const targetIdx = sizes.findIndex(s => s.toLowerCase() === oldSize.trim().toLowerCase());
  if (targetIdx === -1) {
    return { success: false, reason: 'not_found' };
  }

  const hasDuplicate = sizes.some(
    (s, idx) => idx !== targetIdx && s.toLowerCase() === formatted.toLowerCase()
  );
  if (hasDuplicate) {
    return { success: false, reason: 'duplicate' };
  }

  const nextSizes = sizes.map((s, idx) => (idx === targetIdx ? formatted : s));
  return { success: true, nextSizes, formatted };
}

/**
 * Deletes a size from the ordered sizes list (case-insensitive match).
 */
export function deleteSizeFromList(sizes: readonly string[], targetSize: string): string[] {
  const targetKey = targetSize.trim().toLowerCase();
  return sizes.filter(s => s.toLowerCase() !== targetKey);
}

export interface MatrixOptions {
  productName: string;
  designCode?: string;
  basePrice: number;
  wholesalePrice?: number;
  sizes: string[];
  colors?: string[];
  sizeQuantities?: Record<string, number>;
  existingSkus?: Iterable<string>;
  reservedDesignCodes?: Iterable<string>;
  defaultStock?: number;
  defaultMinAlert?: number;
  isGauge?: boolean;
  skuPrefix?: string;
}

/**
 * Resolves the unit wholesale (buying/cost) price for a variant.
 * Falls back to product wholesale_price or 65% of retail price if not yet explicitly recorded.
 */
export function resolveWholesalePrice(variant: Variant, product?: Product): number {
  const explicitVarWholesale = Number(variant.wholesale_price);
  if (!isNaN(explicitVarWholesale) && explicitVarWholesale > 0) {
    return Math.round(explicitVarWholesale);
  }
  const explicitProdWholesale = Number(product?.wholesale_price);
  if (!isNaN(explicitProdWholesale) && explicitProdWholesale > 0) {
    return Math.round(explicitProdWholesale);
  }
  const retail = Number(variant.price) || Number(product?.base_price) || 0;
  return Math.round(retail * 0.65);
}

/**
 * Generate Cartesian product matrix of variants with strict Level 5 Item Codes.
 * Color is optional: when `colors` is empty, generates 1 variant per size with `color: ''`
 * and omits the color segment from the SKU (e.g. STORE-PNJ-M).
 * If `existingSkus` or `reservedDesignCodes` is provided, automatically disambiguates
 * the design code family (e.g. PNJ -> PNJ2) so no identical codes or SKUs are ever produced.
 */
export function generateVariantMatrix(options: MatrixOptions): MatrixRowItem[] {
  const {
    productName,
    designCode,
    basePrice,
    wholesalePrice,
    sizes,
    colors = [],
    sizeQuantities,
    existingSkus,
    reservedDesignCodes,
    defaultStock = 1,
    defaultMinAlert = 1,
    isGauge = false,
    skuPrefix,
  } = options;

  const validSizes = sizes.map(s => s.trim()).filter(Boolean);
  if (validSizes.length === 0) {
    return [];
  }

  const validColors = colors.map(c => c.trim()).filter(Boolean);
  const effectiveColors = validColors.length > 0 ? validColors : [''];
  const effectivePrefix = sanitizeSkuPrefix(skuPrefix ?? getActiveBranding().skuPrefix);

  const rawCode = designCode && designCode.trim() ? designCode.trim() : productName;
  const codeToUse =
    existingSkus || reservedDesignCodes
      ? resolveCollisionFreeDesignCode(
          rawCode,
          validColors,
          validSizes,
          existingSkus ?? [],
          effectivePrefix,
          reservedDesignCodes ?? []
        )
      : rawCode;

  const retailNum = Number(basePrice) || 0;
  const wholesaleNum =
    wholesalePrice !== undefined && Number(wholesalePrice) > 0
      ? Math.round(Number(wholesalePrice))
      : Math.round(retailNum * 0.65);

  const rows: MatrixRowItem[] = [];

  for (const color of effectiveColors) {
    for (const size of validSizes) {
      const sku = generateSKU(codeToUse, color, size, effectivePrefix);
      const id = `var-draft-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const explicitSizeQty =
        sizeQuantities && typeof sizeQuantities[size] === 'number'
          ? Math.max(0, roundStockQuantity(sizeQuantities[size], isGauge))
          : Math.max(0, roundStockQuantity(Number(defaultStock) || 0, isGauge));

      rows.push({
        id,
        size,
        color,
        sku,
        price: retailNum,
        wholesale_price: wholesaleNum,
        stock_quantity: explicitSizeQty,
        min_stock_alert: Math.max(0, roundStockQuantity(Number(defaultMinAlert) || 1, isGauge)),
        selected: true,
      });
    }
  }

  const uniqueSkus = ensureUniqueSKUs(rows.map(r => r.sku), existingSkus);
  return rows.map((row, idx) => ({ ...row, sku: uniqueSkus[idx] }));
}

/**
 * Calculate dashboard summary metrics including both Retail Valuation and Wholesale Valuation
 */
export function calculateMetrics(products: Product[], variants: Variant[]): DashboardMetrics {
  const totalStyles = products.length;
  const productMap = new Map<string, Product>(products.map(p => [p.id, p]));
  let totalPhysicalUnits = 0;
  let totalPieceUnits = 0;
  let totalGaugeUnits = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  let totalValuationBDT = 0;
  let totalWholesaleValuationBDT = 0;

  for (const v of variants) {
    const prod = productMap.get(v.product_id);
    const isGauge = isGaugeParentCategory(prod?.parent_category);
    const qty = Math.max(0, roundStockQuantity(Number(v.stock_quantity) || 0, isGauge));
    const retailPrice = Number(v.price) || 0;
    const wholesalePrice = resolveWholesalePrice(v, prod);

    totalPhysicalUnits += qty;
    if (isGauge) {
      totalGaugeUnits += qty;
    } else {
      totalPieceUnits += qty;
    }
    totalValuationBDT += Math.round(qty * retailPrice);
    totalWholesaleValuationBDT += Math.round(qty * wholesalePrice);

    if (qty === 0) {
      outOfStockCount++;
      lowStockCount++;
    } else if (qty <= (Number(v.min_stock_alert) || 1)) {
      lowStockCount++;
    }
  }

  const projectedGrossMarginBDT = Math.max(0, totalValuationBDT - totalWholesaleValuationBDT);

  return {
    totalStyles,
    totalPhysicalUnits: roundStockQuantity(totalPhysicalUnits, totalGaugeUnits > 0),
    totalPieceUnits: roundStockQuantity(totalPieceUnits, false),
    totalGaugeUnits: roundStockQuantity(totalGaugeUnits, true),
    lowStockCount,
    totalValuationBDT,
    totalWholesaleValuationBDT,
    projectedGrossMarginBDT,
    outOfStockCount,
  };
}

/**
 * Pure function to calculate stock delta and return new variant and log record
 */
export function applyStockChange(
  variant: Variant,
  changeAmount: number,
  type: 'SALE' | 'RESTOCK' | 'ADJUSTMENT',
  notes?: string,
  wholesalePrice?: number,
  discountAmount?: number,
  isGauge = false
): { updatedVariant: Variant; log: InventoryLog } {
  const previous_stock = roundStockQuantity(variant.stock_quantity, isGauge);
  const delta = roundStockQuantity(changeAmount, isGauge);
  const new_stock = Math.max(0, roundStockQuantity(previous_stock + delta, isGauge));

  const effectiveWholesale =
    wholesalePrice !== undefined && !isNaN(Number(wholesalePrice)) && Number(wholesalePrice) > 0
      ? Math.round(Number(wholesalePrice))
      : resolveWholesalePrice(variant);

  const updatedVariant: Variant = {
    ...variant,
    stock_quantity: new_stock,
    wholesale_price: effectiveWholesale,
  };

  const log: InventoryLog = {
    id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    variant_id: variant.id,
    product_id: variant.product_id,
    sku: variant.sku,
    size: variant.size,
    color: variant.color,
    change_amount: delta,
    type,
    previous_stock,
    new_stock,
    wholesale_price: effectiveWholesale,
    retail_price: variant.price,
    discount_amount: typeof discountAmount === 'number' && discountAmount > 0 ? Math.round(discountAmount) : 0,
    notes: notes || (type === 'SALE' ? 'বারকোড স্ক্যান বিক্রয়' : type === 'RESTOCK' ? 'নতুন মাল রিসিভ' : 'স্টক সমন্বয়'),
    created_at: new Date().toISOString(),
  };

  return { updatedVariant, log };
}

