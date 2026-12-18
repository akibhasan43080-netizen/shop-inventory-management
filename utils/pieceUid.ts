import { StockPiece, StockPieceSource, Variant, InventoryLogType } from '../types/inventory';

/**
 * Unambiguous 32-character alphabet (omits visually confusing 0, O, 1, I)
 * 32^6 = 1,073,741,824 unique combinations per prefix
 */
const UID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const UID_LENGTH = 6;

export const SAMPLE_BARCODE_VALUE = 'SAMPLE-000000';
export const SAMPLE_SHORT_BARCODE = '00000000';
export const SAMPLE_DISPLAY_UID = 'SAMPLE-000000';

/**
 * Detect if a scanned code belongs to a clearly marked SAMPLE preview tag
 */
export function isSampleBarcode(rawCode: string): boolean {
  const clean = (rawCode || '').trim().toUpperCase();
  return clean === SAMPLE_SHORT_BARCODE || clean.startsWith('SAMPLE-') || clean === 'SAMPLE';
}

/**
 * Generate a single random 6-character alphanumeric token using crypto when available
 */
function randomToken(length = UID_LENGTH): string {
  const chars: string[] = [];
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint8Array(length);
    crypto.getRandomValues(buf);
    for (let i = 0; i < length; i++) {
      chars.push(UID_ALPHABET[buf[i] % UID_ALPHABET.length]);
    }
  } else {
    for (let i = 0; i < length; i++) {
      chars.push(UID_ALPHABET[Math.floor(Math.random() * UID_ALPHABET.length)]);
    }
  }
  return chars.join('');
}

/**
 * Generate a globally unique short alphanumeric piece UID (e.g. "U-7K2M9X")
 * guaranteed never to collide with any active or historical UID in `usedUids`.
 * Automatically registers the newly minted UID into `usedUids`.
 */
export function generateUniquePieceUid(usedUids: Set<string>): string {
  let attempts = 0;
  while (attempts < 2000) {
    const candidate = `U-${randomToken(UID_LENGTH)}`;
    if (!usedUids.has(candidate)) {
      usedUids.add(candidate);
      return candidate;
    }
    attempts++;
  }
  // Ultra-rare fallback with 8 chars if somehow saturated
  let fallback = `U-${randomToken(8)}`;
  while (usedUids.has(fallback)) {
    fallback = `U-${randomToken(8)}`;
  }
  usedUids.add(fallback);
  return fallback;
}

/**
 * Mint `count` brand-new IN_STOCK StockPiece records for a variant
 */
export function mintStockPieces(params: {
  variantId: string;
  productId: string;
  sku: string;
  count: number;
  source: StockPieceSource;
  usedUids: Set<string>;
  batchId?: string;
  createdAt?: string;
}): StockPiece[] {
  const cleanCount = Math.max(0, Math.round(Number(params.count) || 0));
  if (cleanCount === 0) return [];

  const nowIso = params.createdAt || new Date().toISOString();
  const batchId = params.batchId || `batch-${Date.now()}-${randomToken(4)}`;
  const skuUpper = params.sku.trim().toUpperCase();
  const minted: StockPiece[] = [];

  for (let i = 0; i < cleanCount; i++) {
    minted.push({
      uid: generateUniquePieceUid(params.usedUids),
      variant_id: params.variantId,
      product_id: params.productId,
      sku: skuUpper,
      status: 'IN_STOCK',
      source: params.source,
      batch_id: batchId,
      created_at: nowIso,
    });
  }

  return minted;
}

/**
 * Automatically ensure every existing variant has 1-to-1 active IN_STOCK StockPiece records
 * matching its `stock_quantity`. Runs idempotently without modifying already-synced variants.
 */
export function backfillMissingPiecesForVariants(
  variants: Variant[],
  existingPieces: StockPiece[],
  usedUids: Set<string>,
  excludeVariantIds?: Set<string>
): {
  nextPieces: StockPiece[];
  addedPieces: StockPiece[];
  updatedPieces: StockPiece[];
  changed: boolean;
} {
  // Always ensure all existing UIDs (active, sold, removed) are registered in usedUids
  for (const p of existingPieces) {
    if (p.uid) usedUids.add(p.uid.trim().toUpperCase());
  }

  const activeByVariant = new Map<string, StockPiece[]>();
  for (const p of existingPieces) {
    if (p.status === 'IN_STOCK') {
      const list = activeByVariant.get(p.variant_id) || [];
      list.push(p);
      activeByVariant.set(p.variant_id, list);
    }
  }

  const addedPieces: StockPiece[] = [];
  const removedIds = new Set<string>();
  const nowIso = new Date().toISOString();
  const migrationBatchId = `migration-${Date.now()}`;

  for (const v of variants) {
    if (excludeVariantIds?.has(v.id)) continue;
    const targetQty = Math.max(0, Math.round(Number(v.stock_quantity) || 0));
    const active = activeByVariant.get(v.id) || [];

    if (active.length < targetQty) {
      const missing = targetQty - active.length;
      const newlyMinted = mintStockPieces({
        variantId: v.id,
        productId: v.product_id,
        sku: v.sku,
        count: missing,
        source: 'MIGRATION',
        usedUids,
        batchId: migrationBatchId,
        createdAt: nowIso,
      });
      addedPieces.push(...newlyMinted);
    } else if (active.length > targetQty) {
      // Trim oldest active pieces if stock_quantity was lowered externally
      const sortedOldestFirst = [...active].sort((a, b) => a.created_at.localeCompare(b.created_at));
      const excess = active.length - targetQty;
      for (let i = 0; i < excess; i++) {
        removedIds.add(sortedOldestFirst[i].uid);
      }
    }
  }

  if (addedPieces.length === 0 && removedIds.size === 0) {
    return {
      nextPieces: existingPieces,
      addedPieces: [],
      updatedPieces: [],
      changed: false,
    };
  }

  const updatedPieces: StockPiece[] = [];
  const nextPieces = existingPieces.map(p => {
    if (removedIds.has(p.uid)) {
      const updated: StockPiece = {
        ...p,
        status: 'REMOVED',
        sold_at: nowIso,
      };
      updatedPieces.push(updated);
      return updated;
    }
    return p;
  });

  return {
    nextPieces: [...addedPieces, ...nextPieces],
    addedPieces,
    updatedPieces,
    changed: true,
  };
}

/**
 * Reconcile per-piece StockPiece records atomically with any stock change
 * (SALE, RESTOCK, RETURN, or ADJUSTMENT).
 * - On increase: mints exact count of brand-new never-used UIDs.
 * - On decrease: removes exact `targetPieceUid` first (if scanned & active), then FIFO oldest active UIDs.
 * - For gauge-tracked (`FABRIC`) items: skips piece UID tracking completely.
 */
export function reconcilePiecesOnStockChange(params: {
  variant: Variant;
  newStock: number;
  changeAmount: number;
  type: InventoryLogType;
  pieces: StockPiece[];
  usedUids: Set<string>;
  targetPieceUid?: string;
  targetPieceUids?: string[];
  receiptNumber?: string;
  source?: StockPieceSource;
  batchId?: string;
  isGauge?: boolean;
}): {
  nextPieces: StockPiece[];
  addedPieces: StockPiece[];
  removedPieces: StockPiece[];
} {
  const {
    variant,
    newStock,
    changeAmount,
    type,
    pieces,
    usedUids,
    targetPieceUid,
    targetPieceUids,
    receiptNumber,
    source,
    batchId,
    isGauge,
  } = params;

  if (isGauge) {
    return {
      nextPieces: pieces,
      addedPieces: [],
      removedPieces: [],
    };
  }

  for (const p of pieces) {
    if (p.uid) usedUids.add(p.uid.trim().toUpperCase());
  }

  const nowIso = new Date().toISOString();
  const activeForVariant = pieces
    .filter(p => p.variant_id === variant.id && p.status === 'IN_STOCK')
    .sort((a, b) => a.created_at.localeCompare(b.created_at)); // FIFO oldest first

  const cleanTargetStock = Math.max(0, Math.round(newStock));

  // Case 1: Stock increased (RESTOCK, RETURN, positive ADJUSTMENT)
  if (changeAmount > 0 || cleanTargetStock > activeForVariant.length) {
    const needed = Math.max(changeAmount > 0 ? changeAmount : 0, cleanTargetStock - activeForVariant.length);
    const resolvedSource: StockPieceSource =
      source || (type === 'RESTOCK' ? 'RESTOCK' : 'ADJUSTMENT');

    const addedPieces = mintStockPieces({
      variantId: variant.id,
      productId: variant.product_id,
      sku: variant.sku,
      count: needed,
      source: resolvedSource,
      usedUids,
      batchId,
      createdAt: nowIso,
    });

    return {
      nextPieces: [...addedPieces, ...pieces],
      addedPieces,
      removedPieces: [],
    };
  }

  // Case 2: Stock decreased (SALE, negative ADJUSTMENT)
  const unitsToRemove = Math.max(0, activeForVariant.length - cleanTargetStock);
  if (unitsToRemove === 0) {
    return {
      nextPieces: pieces,
      addedPieces: [],
      removedPieces: [],
    };
  }

  const selectedToRemove: StockPiece[] = [];
  const requestedUids: string[] = [];
  if (targetPieceUid && targetPieceUid.trim()) {
    requestedUids.push(targetPieceUid.trim().toUpperCase());
  }
  if (Array.isArray(targetPieceUids)) {
    for (const u of targetPieceUids) {
      const clean = (u || '').trim().toUpperCase();
      if (clean && !requestedUids.includes(clean)) {
        requestedUids.push(clean);
      }
    }
  }

  // Priority 1: Exact scanned piece UIDs (supports single and multi-piece scans in one bill)
  for (const normUid of requestedUids) {
    if (selectedToRemove.length >= unitsToRemove) break;
    const exactMatch = activeForVariant.find(p => p.uid.toUpperCase() === normUid);
    if (exactMatch && !selectedToRemove.some(p => p.uid === exactMatch.uid)) {
      selectedToRemove.push(exactMatch);
    }
  }

  // Priority 2: FIFO remaining oldest active pieces
  for (const candidate of activeForVariant) {
    if (selectedToRemove.length >= unitsToRemove) break;
    if (!selectedToRemove.some(p => p.uid === candidate.uid)) {
      selectedToRemove.push(candidate);
    }
  }

  const removeUidSet = new Set(selectedToRemove.map(p => p.uid));
  const nextStatus = type === 'SALE' ? 'SOLD' : 'REMOVED';
  const removedPieces: StockPiece[] = [];

  const nextPieces = pieces.map(p => {
    if (removeUidSet.has(p.uid)) {
      const updated: StockPiece = {
        ...p,
        status: nextStatus,
        sold_at: nowIso,
        ...(receiptNumber ? { receipt_number: receiptNumber } : {}),
      };
      removedPieces.push(updated);
      return updated;
    }
    return p;
  });

  return {
    nextPieces,
    addedPieces: [],
    removedPieces,
  };
}
