import { PosCartItem, SaleConfirmationItem, BillLineItemSummary, StockUnit } from '../types/inventory';
import { toBanglaDigits } from '../i18n/translations';
import { formatVariantSpec } from './sku';
import { formatDualUnitTotals, isGaugeParentCategory, roundStockQuantity } from './units';

export type CartAddStatus =
  | 'ADDED'
  | 'INCREMENTED'
  | 'ALREADY_IN_CART'
  | 'DUPLICATE_UID'
  | 'EXCEEDS_STOCK'
  | 'OUT_OF_STOCK';

export interface AddItemToPosCartOptions {
  /**
   * When false (used by barcode scanner), scanning an item that is already
   * in the active bill leaves its quantity untouched instead of auto-incrementing.
   * Staff can still increase quantity using the + button in the Active Customer Bill.
   * Defaults to true.
   */
  incrementExisting?: boolean;
}

export interface CartAddResult {
  cart: PosCartItem[];
  status: CartAddStatus;
  item?: PosCartItem;
}

export interface PosCartTotals {
  lineCount: number;
  totalPieces: number;
  pieceCount: number;
  gaugeCount: number;
  hasPiece: boolean;
  hasGauge: boolean;
  grossBDT: number;
}

export interface BillLineAllocation {
  variantId: string;
  sku: string;
  unit?: StockUnit;
  quantity: number;
  unitPrice: number;
  grossBDT: number;
  discountBDT: number;
  netTotalBDT: number;
  paidAmountBDT: number;
  dueAmountBDT: number;
}

function isItemGauge(item: Pick<SaleConfirmationItem, 'unit' | 'parentCategory'>): boolean {
  return item.unit === 'GAUGE' || isGaugeParentCategory(item.parentCategory);
}

/**
 * Adds a scanned piece UID or catalog variant into the active POS multi-item bill cart.
 * - Blocks duplicate physical piece UID scans in the same bill.
 * - When options.incrementExisting === false, blocks auto-incrementing an already-added variant
 *   (returning ALREADY_IN_CART so holding a barcode in front of a scanner adds only once).
 * - Otherwise groups multiple additions of the same SKU into one line item while tracking UIDs.
 * - Supports decimal gauge quantities for FABRIC items and integer pieces for garments.
 * - Enforces live stock limits so cart quantity never exceeds available physical stock.
 */
export function addItemToPosCart(
  cart: PosCartItem[],
  item: SaleConfirmationItem,
  qtyToAdd: number = 1,
  options?: AddItemToPosCartOptions
): CartAddResult {
  const isGauge = isItemGauge(item);
  const unit: StockUnit = isGauge ? 'GAUGE' : 'PIECE';
  const maxStock = Math.max(0, roundStockQuantity(Number(item.currentStock) || 0, isGauge));
  if (maxStock <= 0) {
    return { cart, status: 'OUT_OF_STOCK' };
  }

  const minStep = isGauge ? 0.01 : 1;
  const rawQty = Number(qtyToAdd);
  const addQty = Math.max(
    minStep,
    roundStockQuantity(Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 1, isGauge)
  );
  const cleanUid =
    !isGauge && item.scannedPieceUid ? item.scannedPieceUid.trim().toUpperCase() : undefined;

  if (cleanUid) {
    const duplicateLine = cart.find(line =>
      line.scannedPieceUids.some(u => u.toUpperCase() === cleanUid)
    );
    if (duplicateLine) {
      return { cart, status: 'DUPLICATE_UID', item: duplicateLine };
    }
  }

  const existingIdx = cart.findIndex(line => line.variantId === item.variantId);
  if (existingIdx >= 0) {
    const existing = cart[existingIdx];
    if (options?.incrementExisting === false) {
      return { cart, status: 'ALREADY_IN_CART', item: existing };
    }

    const effectiveMax = Math.max(0, Math.min(maxStock, Math.max(existing.currentStock, maxStock)));
    const nextQty = roundStockQuantity(existing.quantity + addQty, isGauge);
    if (nextQty > effectiveMax + 0.0001) {
      return { cart, status: 'EXCEEDS_STOCK', item: existing };
    }

    const nextUids = cleanUid
      ? [...existing.scannedPieceUids, cleanUid]
      : [...existing.scannedPieceUids];

    const updated: PosCartItem = {
      ...existing,
      unit,
      unitPrice: item.unitPrice,
      currentStock: maxStock,
      quantity: Math.min(nextQty, effectiveMax),
      scannedPieceUid: nextUids[0],
      scannedPieceUids: nextUids,
    };

    const nextCart = cart.map((line, idx) => (idx === existingIdx ? updated : line));
    return { cart: nextCart, status: 'INCREMENTED', item: updated };
  }

  if (addQty > maxStock + 0.0001) {
    return { cart, status: 'EXCEEDS_STOCK' };
  }

  const created: PosCartItem = {
    ...item,
    unit,
    currentStock: maxStock,
    quantity: Math.min(addQty, maxStock),
    scannedPieceUid: cleanUid,
    scannedPieceUids: cleanUid ? [cleanUid] : [],
  };

  return { cart: [...cart, created], status: 'ADDED', item: created };
}

/**
 * Updates the quantity of an existing line item in the POS cart, clamped to [min..maxStock].
 * If quantity drops below the number of scanned UIDs attached to the line, trims trailing UIDs cleanly.
 */
export function updatePosCartItemQty(
  cart: PosCartItem[],
  variantId: string,
  nextQty: number,
  liveMaxStock?: number
): PosCartItem[] {
  const existingTarget = cart.find(line => line.variantId === variantId);
  const isGaugeTarget = existingTarget ? isItemGauge(existingTarget) : false;
  const rounded = roundStockQuantity(Number(nextQty) || 0, isGaugeTarget);
  if (rounded <= 0) {
    return cart.filter(line => line.variantId !== variantId);
  }

  return cart.map(line => {
    if (line.variantId !== variantId) return line;
    const isGauge = isItemGauge(line);
    const minQty = isGauge ? 0.01 : 1;
    const rawCap = typeof liveMaxStock === 'number' ? liveMaxStock : line.currentStock;
    const cap = Math.max(minQty, roundStockQuantity(rawCap, isGauge));
    const clamped = Math.min(Math.max(minQty, roundStockQuantity(nextQty, isGauge)), cap);
    const trimmedUids =
      !isGauge && line.scannedPieceUids.length > clamped
        ? line.scannedPieceUids.slice(0, Math.floor(clamped))
        : isGauge
          ? []
          : line.scannedPieceUids;

    return {
      ...line,
      currentStock:
        typeof liveMaxStock === 'number'
          ? Math.max(0, roundStockQuantity(liveMaxStock, isGauge))
          : line.currentStock,
      quantity: clamped,
      scannedPieceUid: trimmedUids[0],
      scannedPieceUids: trimmedUids,
    };
  });
}

export function removePosCartItem(cart: PosCartItem[], variantId: string): PosCartItem[] {
  return cart.filter(line => line.variantId !== variantId);
}

export function getPosCartTotals(cart: PosCartItem[]): PosCartTotals {
  let pieceCount = 0;
  let gaugeCount = 0;
  let hasPiece = false;
  let hasGauge = false;
  let grossBDT = 0;
  for (const item of cart) {
    const isGauge = isItemGauge(item);
    const qty = Math.max(0, roundStockQuantity(item.quantity || 0, isGauge));
    if (isGauge) {
      hasGauge = true;
      gaugeCount = roundStockQuantity(gaugeCount + qty, true);
    } else {
      hasPiece = true;
      pieceCount += qty;
    }
    grossBDT += Math.max(0, Math.round((item.unitPrice || 0) * qty));
  }
  const totalPieces = roundStockQuantity(pieceCount + gaugeCount, hasGauge);
  return {
    lineCount: cart.length,
    totalPieces,
    pieceCount,
    gaugeCount,
    hasPiece,
    hasGauge,
    grossBDT,
  };
}

/**
 * Largest-remainder integer distributor: allocates `totalAmount` proportionally across `weights`
 * with exact integer sum preservation and optional per-bucket caps (`caps[i]`).
 */
function distributeIntegerProportionally(
  weights: number[],
  totalAmount: number,
  caps?: number[]
): number[] {
  const n = weights.length;
  if (n === 0) return [];
  const safeTotal = Math.max(0, Math.round(totalAmount || 0));
  if (safeTotal === 0) return new Array(n).fill(0);

  const effectiveCaps = caps
    ? caps.map(c => Math.max(0, Math.round(c || 0)))
    : weights.map(() => safeTotal);
  const capSum = effectiveCaps.reduce((s, c) => s + c, 0);
  const target = Math.min(safeTotal, capSum);
  if (target === 0) return new Array(n).fill(0);

  const result = new Array(n).fill(0);
  let remaining = target;

  // Iterative largest-remainder allocation respecting per-item caps
  while (remaining > 0) {
    const eligibleIndices: number[] = [];
    let weightSum = 0;
    for (let i = 0; i < n; i++) {
      if (result[i] < effectiveCaps[i]) {
        eligibleIndices.push(i);
        weightSum += Math.max(0, weights[i]);
      }
    }
    if (eligibleIndices.length === 0) break;

    if (weightSum <= 0) {
      // Fallback: distribute evenly across remaining capacity
      let progressed = false;
      for (const idx of eligibleIndices) {
        if (remaining <= 0) break;
        const add = Math.min(1, effectiveCaps[idx] - result[idx]);
        if (add > 0) {
          result[idx] += add;
          remaining -= add;
          progressed = true;
        }
      }
      if (!progressed) break;
      continue;
    }

    const shares = eligibleIndices.map(idx => {
      const exact = (remaining * Math.max(0, weights[idx])) / weightSum;
      const room = effectiveCaps[idx] - result[idx];
      const floorVal = Math.min(room, Math.floor(exact));
      return {
        idx,
        floorVal,
        remainder: floorVal < room ? exact - floorVal : -1,
      };
    });

    let allocatedInPass = 0;
    for (const s of shares) {
      result[s.idx] += s.floorVal;
      allocatedInPass += s.floorVal;
    }
    remaining -= allocatedInPass;

    if (remaining > 0) {
      shares.sort((a, b) => b.remainder - a.remainder || weights[b.idx] - weights[a.idx] || a.idx - b.idx);
      let addedOne = false;
      for (const s of shares) {
        if (remaining <= 0) break;
        if (result[s.idx] < effectiveCaps[s.idx]) {
          result[s.idx] += 1;
          remaining -= 1;
          addedOne = true;
        }
      }
      if (!addedOne) break;
    }
  }

  return result;
}

/**
 * Proportionally allocates bill-level discount, immediate paid amount, and due amount
 * across all line items in a multi-item bill with exact Taka preservation:
 * - sum(line.grossBDT) === billGross
 * - sum(line.discountBDT) === safeBillDiscount
 * - sum(line.netTotalBDT) === billNet
 * - sum(line.paidAmountBDT) === safeBillPaid
 * - sum(line.dueAmountBDT) === safeBillDue
 * - For every line: line.grossBDT - line.discountBDT === line.netTotalBDT === line.paidAmountBDT + line.dueAmountBDT
 */
export function allocateBillAmountsAcrossItems(
  items: Array<{ variantId: string; sku: string; quantity: number; unitPrice: number; unit?: StockUnit }>,
  billDiscountBDT: number,
  billDueBDT: number
): BillLineAllocation[] {
  if (items.length === 0) return [];

  const resolvedQtys = items.map(it => {
    const isGauge = it.unit === 'GAUGE' || !Number.isInteger(Number(it.quantity));
    const minQ = isGauge ? 0.01 : 1;
    return Math.max(minQ, roundStockQuantity(Number(it.quantity) || 1, isGauge));
  });

  const lineGrosses = items.map((it, i) => {
    const qty = resolvedQtys[i];
    const unitPrice = Math.max(0, Math.round(it.unitPrice || 0));
    return Math.round(qty * unitPrice);
  });

  const totalGross = lineGrosses.reduce((s, g) => s + g, 0);
  const safeDiscount = Math.min(totalGross, Math.max(0, Math.round(billDiscountBDT || 0)));
  const totalNet = Math.max(0, totalGross - safeDiscount);
  const safeDue = Math.min(totalNet, Math.max(0, Math.round(billDueBDT || 0)));

  const lineDiscounts = distributeIntegerProportionally(lineGrosses, safeDiscount, lineGrosses);
  const lineNets = lineGrosses.map((g, i) => Math.max(0, g - lineDiscounts[i]));
  const lineDues = distributeIntegerProportionally(lineNets, safeDue, lineNets);

  return items.map((it, i) => {
    const qty = resolvedQtys[i];
    const unitPrice = Math.max(0, Math.round(it.unitPrice || 0));
    const grossBDT = lineGrosses[i];
    const discountBDT = lineDiscounts[i];
    const netTotalBDT = lineNets[i];
    const dueAmountBDT = lineDues[i];
    const paidAmountBDT = Math.max(0, netTotalBDT - dueAmountBDT);

    return {
      variantId: it.variantId,
      sku: it.sku,
      ...(it.unit ? { unit: it.unit } : {}),
      quantity: qty,
      unitPrice,
      grossBDT,
      discountBDT,
      netTotalBDT,
      paidAmountBDT,
      dueAmountBDT,
    };
  });
}

/**
 * Formats a concise human-readable item summary label for Due Records, Customer Ledgers, and SMS.
 */
export function formatMultiItemSummaryLabel(
  items: Array<{ productName: string; size?: string; color?: string; quantity: number; unit?: StockUnit }>,
  language: 'en' | 'bn' = 'en'
): string {
  if (items.length === 0) return language === 'bn' ? 'পোশাক বিক্রয়' : 'Boutique Purchase';
  const first = items[0];
  if (items.length === 1) {
    const spec = formatVariantSpec(first.size ?? '', first.color ?? '');
    return spec ? `${first.productName} (${spec})` : first.productName;
  }
  const others = items.length - 1;
  return language === 'bn'
    ? `${first.productName} + আরও ${toBanglaDigits(others)}টি`
    : `${first.productName} + ${others} more`;
}

export function buildBillLineItemSummaries(
  items: Array<{
    variantId: string;
    sku: string;
    productName: string;
    unit?: StockUnit;
    size?: string;
    color?: string;
    quantity: number;
    unitPrice: number;
    pieceUids?: string[];
  }>
): BillLineItemSummary[] {
  return items.map(it => {
    const isGauge = it.unit === 'GAUGE' || !Number.isInteger(Number(it.quantity));
    const minQ = isGauge ? 0.01 : 1;
    const qty = Math.max(minQ, roundStockQuantity(Number(it.quantity) || 1, isGauge));
    const unitPrice = Math.max(0, Math.round(it.unitPrice || 0));
    const summary: BillLineItemSummary = {
      variant_id: it.variantId,
      sku: it.sku,
      product_name: it.productName,
      ...(it.unit ? { unit: it.unit } : {}),
      quantity: qty,
      unit_price_bdt: unitPrice,
      line_total_bdt: Math.round(qty * unitPrice),
    };
    if (it.size) summary.size = it.size;
    if (it.color) summary.color = it.color;
    if (!isGauge && it.pieceUids && it.pieceUids.length > 0) {
      summary.piece_uids = [...it.pieceUids];
    }
    return summary;
  });
}

export function formatCartQuantitySummary(cart: PosCartItem[], language: 'en' | 'bn' = 'en'): string {
  const totals = getPosCartTotals(cart);
  return formatDualUnitTotals(totals.pieceCount, totals.gaugeCount, language);
}

