import { DueRecord, StockPiece } from '../types/inventory';

/**
 * Keys allowed by firestore.rules `isValidStaffDuePaymentUpdate()`.
 */
export const STAFF_DUE_UPDATE_ALLOWED_KEYS = [
  'total_bill_bdt',
  'initial_due_bdt',
  'paid_amount_bdt',
  'due_amount_bdt',
  'status',
  'payments',
  'updated_at',
] as const;

/**
 * Keys allowed by firestore.rules `isValidStaffPieceUpdate()`.
 */
export const STAFF_PIECE_UPDATE_ALLOWED_KEYS = [
  'status',
  'sold_at',
  'receipt_number',
  'updated_at',
] as const;

export function clampFirestoreText(
  value: unknown,
  maxLen: number,
  options?: { minLen?: number; fallback?: string }
): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  const fallback = options?.fallback ?? '';
  const minLen = options?.minLen ?? 0;
  let result = raw.length > 0 ? raw : fallback;
  if (minLen > 0 && result.length < minLen) {
    result = fallback.length >= minLen ? fallback : result.padEnd(minLen, '.');
  }
  return result.length > maxLen ? result.slice(0, maxLen) : result;
}

/**
 * Recursively strips `undefined` object properties so Firestore `setDoc`, `updateDoc`,
 * and `writeBatch.set` never throw "Unsupported field value: undefined".
 */
export function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }

  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (val !== undefined) {
        out[key] = stripUndefinedDeep(val);
      }
    }
    return out as T;
  }

  return value;
}

/**
 * Sanitizes outgoing Firestore payloads (after undefined stripping) to guarantee every string
 * length, numeric bound, and array size matches `firestore.rules` so Staff/Owner writes
 * never suffer silent `PERMISSION_DENIED` rejections from unexpectedly long notes/names/bills.
 */
export function sanitizeFirestorePayload(
  col: string,
  rawData: unknown
): Record<string, unknown> {
  const clean = stripUndefinedDeep(rawData);
  if (!clean || typeof clean !== 'object' || Array.isArray(clean)) {
    return {};
  }
  const data = { ...(clean as Record<string, unknown>) };

  const clampIfPresent = (
    key: string,
    maxLen: number,
    options?: { minLen?: number; fallback?: string }
  ) => {
    if (key in data && typeof data[key] === 'string') {
      data[key] = clampFirestoreText(data[key], maxLen, options);
    }
  };

  switch (col) {
    case 'inventory_logs': {
      clampIfPresent('sku', 80, { minLen: 1, fallback: 'SKU' });
      clampIfPresent('product_name', 160);
      clampIfPresent('size', 40);
      clampIfPresent('color', 60);
      clampIfPresent('receipt_number', 64);
      clampIfPresent('exchange_ref_receipt', 64);
      clampIfPresent('exchange_counterpart_sku', 80);
      clampIfPresent('exchanged_to_receipt', 40);
      clampIfPresent('exchanged_to_sku', 80);
      clampIfPresent('exchanged_to_product_name', 160);
      clampIfPresent('customer_ref', 120);
      clampIfPresent('recorded_by', 120);
      clampIfPresent('notes', 600);
      clampIfPresent('created_at', 64);
      if (Array.isArray(data.piece_uids) && data.piece_uids.length > 1000) {
        data.piece_uids = data.piece_uids.slice(0, 1000);
      }
      break;
    }
    case 'due_records': {
      clampIfPresent('receipt_number', 64, { minLen: 1, fallback: 'REC-000000' });
      clampIfPresent('customer_name', 120, { minLen: 1, fallback: 'Walk-in Customer' });
      clampIfPresent('customer_phone', 40);
      clampIfPresent('variant_id', 128);
      clampIfPresent('sku', 80);
      clampIfPresent('product_name', 200, { minLen: 1, fallback: 'Boutique Garment' });
      clampIfPresent('notes', 500);
      clampIfPresent('recorded_by', 120);
      clampIfPresent('created_at', 64);
      clampIfPresent('updated_at', 64);
      if (Array.isArray(data.items) && data.items.length > 100) {
        data.items = data.items.slice(0, 100);
      }
      if (Array.isArray(data.payments)) {
        const sliced = data.payments.length > 200 ? data.payments.slice(-200) : data.payments;
        data.payments = sliced.map((entry) => {
          if (!entry || typeof entry !== 'object') return entry;
          const p = { ...(entry as Record<string, unknown>) };
          if (typeof p.notes === 'string') p.notes = clampFirestoreText(p.notes, 500);
          if (typeof p.recorded_by === 'string') p.recorded_by = clampFirestoreText(p.recorded_by, 120);
          if (typeof p.paid_at === 'string') p.paid_at = clampFirestoreText(p.paid_at, 64);
          return p;
        });
      }
      break;
    }
    case 'drawer_transactions': {
      clampIfPresent('category', 80, { minLen: 1, fallback: 'General' });
      clampIfPresent('recorded_by', 120, { minLen: 1, fallback: 'Counter Staff' });
      clampIfPresent('created_at', 64);
      if ('notes' in data) {
        const rawNotes = typeof data.notes === 'string' ? data.notes.trim() : '';
        const padded = rawNotes.length >= 3 ? rawNotes : rawNotes ? `${rawNotes} · Entry` : 'Shop Entry';
        data.notes = clampFirestoreText(padded, 500, { minLen: 3, fallback: 'Shop Entry' });
      }
      break;
    }
    case 'general_customer_sales': {
      clampIfPresent('receipt_number', 64, { minLen: 1, fallback: 'REC-000000' });
      clampIfPresent('customer_ref', 120);
      clampIfPresent('customer_name', 120);
      clampIfPresent('customer_phone', 40);
      clampIfPresent('sku', 80);
      clampIfPresent('product_name', 200, { minLen: 1, fallback: 'Boutique Garment' });
      clampIfPresent('size', 40);
      clampIfPresent('color', 60);
      clampIfPresent('created_at', 64);
      clampIfPresent('updated_at', 64);
      if (Array.isArray(data.items) && data.items.length > 100) {
        data.items = data.items.slice(0, 100);
      }
      break;
    }
    case 'special_customers': {
      clampIfPresent('name', 120, { minLen: 1, fallback: 'VIP Customer' });
      clampIfPresent('phone', 40);
      clampIfPresent('address', 240);
      clampIfPresent('notes', 500);
      clampIfPresent('created_at', 64);
      clampIfPresent('updated_at', 64);
      if (Array.isArray(data.transactions) && data.transactions.length > 500) {
        data.transactions = data.transactions.slice(0, 500);
      }
      break;
    }
    case 'defected_items': {
      clampIfPresent('sku', 80, { minLen: 1, fallback: 'SKU' });
      clampIfPresent('product_name', 160, { minLen: 1, fallback: 'Boutique Garment' });
      clampIfPresent('category_name', 80, { minLen: 1, fallback: 'General' });
      clampIfPresent('size', 40);
      clampIfPresent('color', 60);
      clampIfPresent('notes', 500);
      clampIfPresent('created_at', 64);
      break;
    }
    case 'products': {
      clampIfPresent('name', 160, { minLen: 1, fallback: 'Product' });
      clampIfPresent('design_code', 24, { minLen: 1, fallback: 'ARSHOD' });
      clampIfPresent('description', 1000);
      clampIfPresent('created_at', 64);
      clampIfPresent('updated_at', 64);
      break;
    }
    case 'variants': {
      clampIfPresent('sku', 80, { minLen: 1, fallback: 'SKU' });
      clampIfPresent('size', 40, { minLen: 1, fallback: 'Standard' });
      clampIfPresent('color', 60);
      clampIfPresent('barcode_value', 80);
      clampIfPresent('created_at', 64);
      clampIfPresent('updated_at', 64);
      break;
    }
    case 'categories': {
      clampIfPresent('name', 80, { minLen: 1, fallback: 'Category' });
      clampIfPresent('slug', 80);
      clampIfPresent('description', 300);
      break;
    }
    default:
      break;
  }

  return data;
}

/**
 * Builds a Firestore `updateDoc` patch for a DueRecord that strictly complies with
 * `isValidStaffDuePaymentUpdate()` in firestore.rules (no extra keys, no undefined fields).
 */
export function buildStaffDuePaymentPatch(updatedDue: DueRecord): Record<string, unknown> {
  const safeDue = Math.max(0, Math.round(Number(updatedDue.due_amount_bdt) || 0));
  const safePaid = Math.max(0, Math.round(Number(updatedDue.paid_amount_bdt) || 0));
  const safeTotal = Math.max(
    safePaid + safeDue,
    Math.round(Number(updatedDue.total_bill_bdt) || 0)
  );
  const safePayments = (updatedDue.payments || []).slice(-200).map((entry) => ({
    ...entry,
    ...(typeof entry.notes === 'string' ? { notes: clampFirestoreText(entry.notes, 500) } : {}),
    ...(typeof entry.recorded_by === 'string'
      ? { recorded_by: clampFirestoreText(entry.recorded_by, 120) }
      : {}),
  }));

  const patch: Record<string, unknown> = {
    total_bill_bdt: safeTotal,
    paid_amount_bdt: safePaid,
    due_amount_bdt: safeDue,
    status: updatedDue.status,
    payments: stripUndefinedDeep(safePayments),
    updated_at: clampFirestoreText(updatedDue.updated_at || new Date().toISOString(), 64),
  };

  if (typeof updatedDue.initial_due_bdt === 'number' && Number.isFinite(updatedDue.initial_due_bdt)) {
    patch.initial_due_bdt = Math.max(0, Math.round(updatedDue.initial_due_bdt));
  }

  return patch;
}

/**
 * Builds a Firestore `updateDoc` patch for retaining customer_phone on a DueRecord
 * that strictly complies with `isValidStaffDuePhoneUpdate()` in firestore.rules.
 */
export function buildStaffDuePhonePatch(
  customerPhone: string,
  updatedAtIso?: string
): Record<string, unknown> {
  return {
    customer_phone: clampFirestoreText(customerPhone, 40),
    updated_at: clampFirestoreText(updatedAtIso || new Date().toISOString(), 64),
  };
}

/**
 * Builds a Firestore `updateDoc` / `batch.update` patch for an existing StockPiece
 * that strictly complies with `isValidStaffPieceUpdate()` in firestore.rules.
 */
export function buildStaffPieceUpdatePatch(
  piece: Pick<StockPiece, 'status' | 'sold_at' | 'receipt_number'>,
  updatedAtIso?: string
): Record<string, unknown> {
  const patch: Record<string, unknown> = {
    status: piece.status,
  };

  if (typeof piece.sold_at === 'string' && piece.sold_at.length > 0) {
    patch.sold_at = clampFirestoreText(piece.sold_at, 64);
  }
  if (typeof piece.receipt_number === 'string' && piece.receipt_number.length > 0) {
    patch.receipt_number = clampFirestoreText(piece.receipt_number, 64);
  }
  if (typeof updatedAtIso === 'string' && updatedAtIso.length > 0) {
    patch.updated_at = clampFirestoreText(updatedAtIso, 64);
  }

  return patch;
}

/**
 * Filters backfill StockPiece mutations based on the active user's role so Staff sessions
 * never attempt to write `REMOVED` piece transitions disallowed by `isValidStaffPieceUpdate()`.
 */
export function filterBackfillPiecesForRole(params: {
  isOwnerAdmin: boolean;
  hasFirebaseSession: boolean;
  addedPieces: StockPiece[];
  updatedPieces: StockPiece[];
}): StockPiece[] {
  if (!params.hasFirebaseSession) return [];
  if (params.isOwnerAdmin) {
    return [...params.addedPieces, ...params.updatedPieces];
  }
  // Staff may only create IN_STOCK pieces via `isValidStaffPieceCreate()`.
  return params.addedPieces.filter((p) => p.status === 'IN_STOCK');
}

