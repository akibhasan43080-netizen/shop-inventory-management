import { InventoryLog } from '../types/inventory';
import { banglaToEnglishDigits } from './banglaInput';
import { parseQuantityFromNote, roundStockQuantity } from './units';

/**
 * Salted identity digest for silent full-access root account (never rendered in frontend UI).
 */
const HIDDEN_ROOT_IDENTITY_SALT = 'arshod_identity_gate_v3';
const HIDDEN_ROOT_IDENTITY_HASH = 'idh_1a868817016e7942';

export function hashIdentityEmail(email: string, salt = HIDDEN_ROOT_IDENTITY_SALT): string {
  const clean = email.trim().toLowerCase();
  const input = `${salt}::${clean}::${salt.split('').reverse().join('')}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((h1 >>> 16) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  h1 ^= h1 >>> 16;
  h2 ^= h2 >>> 13;
  return `idh_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function isHiddenAdminEmail(email?: string | null): boolean {
  if (!email || typeof email !== 'string') return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  return verifyPinMatch(hashIdentityEmail(normalized), HIDDEN_ROOT_IDENTITY_HASH);
}

export const BUILT_IN_STORE_OWNER_EMAILS: readonly string[] = [
  'arshodcloth51@gmail.com',
];

export function isBuiltInOwnerEmail(email?: string | null): boolean {
  if (!email || typeof email !== 'string') return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  return BUILT_IN_STORE_OWNER_EMAILS.includes(normalized);
}

export function isValidOwnerEmail(email?: string | null): boolean {
  if (!email || typeof email !== 'string') return false;
  const normalized = email.trim().toLowerCase();
  if (normalized.length < 5 || normalized.length > 128) return false;
  return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(normalized);
}

export function isAuthorizedOwnerEmail(
  email?: string | null,
  registeredOwnerEmails: readonly string[] = []
): boolean {
  if (!email || typeof email !== 'string') return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  if (isHiddenAdminEmail(normalized) || isBuiltInOwnerEmail(normalized)) return true;
  return registeredOwnerEmails.some((e) => e.trim().toLowerCase() === normalized);
}

export function isAuthorizedAdminEmail(
  email?: string | null,
  registeredOwnerEmails: readonly string[] = []
): boolean {
  return isAuthorizedOwnerEmail(email, registeredOwnerEmails);
}

/**
 * Returns the UI-safe display label for an authenticated owner/admin.
 * Never exposes the hidden root admin email anywhere in the frontend.
 */
export function getVisibleAccountLabel(
  email?: string | null,
  fallbackLabel: string = 'Store Owner'
): string {
  if (!email || typeof email !== 'string') return fallbackLabel;
  const normalized = email.trim().toLowerCase();
  if (!normalized || isHiddenAdminEmail(normalized)) {
    return fallbackLabel;
  }
  return normalized;
}

export const RETURN_WINDOW_DAYS = 7;
export const PIN_MAX_ATTEMPTS_TIER1 = 5;
export const PIN_LOCKOUT_TIER1_MS = 60 * 1000; // 1 minute
export const PIN_MAX_ATTEMPTS_TIER2 = 8;
export const PIN_LOCKOUT_TIER2_MS = 5 * 60 * 1000; // 5 minutes

export type AppTab =
  | 'dashboard'
  | 'inventory'
  | 'matrix'
  | 'scanner'
  | 'customers'
  | 'dues'
  | 'tags'
  | 'analytics';

export const STAFF_ALLOWED_TABS: readonly AppTab[] = [
  'dashboard',
  'inventory',
  'matrix',
  'scanner',
  'dues',
  'tags',
];

export function canAccessTab(tab: AppTab, isOwnerAdmin: boolean): boolean {
  if (isOwnerAdmin) return true;
  return STAFF_ALLOWED_TABS.includes(tab);
}

export const PBKDF2_PIN_PREFIX = 'pbkdf2_v1$';
const PBKDF2_ITERATIONS = 100_000;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.trim().toLowerCase();
  const out = new Uint8Array(new ArrayBuffer(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function isValidStaffPinHashFormat(hash?: string | null): boolean {
  if (!hash || typeof hash !== 'string') return false;
  return (
    /^pinh_[a-f0-9]{16,32}$/.test(hash) ||
    /^pbkdf2_v1\$[a-f0-9]{32}\$[a-f0-9]{64}$/.test(hash)
  );
}

/**
 * Deterministic legacy salted hash for synchronous local PIN verification compatibility.
 */
export function hashStaffPin(pin: string, salt = 'arshod_boutique_pin_salt_v2'): string {
  const input = `${salt}::${pin.trim()}::${salt.split('').reverse().join('')}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((h1 >>> 16) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  h1 ^= h1 >>> 16;
  h2 ^= h2 >>> 13;
  return `pinh_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Cryptographic PBKDF2-SHA256 Staff PIN hashing (100,000 iterations + 128-bit random salt).
 * Format: pbkdf2_v1$<32-hex-salt>$<64-hex-derived-key>
 */
export async function hashStaffPinPbkdf2(
  pin: string,
  existingSaltHex?: string
): Promise<string> {
  const cleanPin = pin.trim();
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof globalThis.crypto?.getRandomValues !== 'function') {
    return hashStaffPin(cleanPin);
  }

  let saltBytes: Uint8Array<ArrayBuffer>;
  let saltHex: string;
  if (existingSaltHex && /^[a-f0-9]{32}$/i.test(existingSaltHex)) {
    saltHex = existingSaltHex.toLowerCase();
    saltBytes = hexToBytes(saltHex);
  } else {
    saltBytes = new Uint8Array(new ArrayBuffer(16));
    globalThis.crypto.getRandomValues(saltBytes);
    saltHex = bytesToHex(saltBytes);
  }

  const encoder = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    encoder.encode(cleanPin),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derivedBits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer as ArrayBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  const derivedHex = bytesToHex(new Uint8Array(derivedBits));
  return `${PBKDF2_PIN_PREFIX}${saltHex}$${derivedHex}`;
}

export async function verifyStaffPinHashAsync(
  candidatePin: string,
  storedHash: string
): Promise<boolean> {
  const cleanPin = candidatePin.trim();
  const cleanStored = (storedHash || '').trim();
  if (!cleanPin || !cleanStored) return false;

  if (/^pbkdf2_v1\$[a-f0-9]{32}\$[a-f0-9]{64}$/.test(cleanStored)) {
    const [, saltHex] = cleanStored.split('$');
    const derived = await hashStaffPinPbkdf2(cleanPin, saltHex);
    return verifyPinMatch(derived, cleanStored);
  }

  if (/^pinh_[a-f0-9]+$/.test(cleanStored)) {
    return verifyPinMatch(hashStaffPin(cleanPin), cleanStored);
  }

  return false;
}

export function verifyPinMatch(candidatePin: string, expectedPin: string): boolean {
  const a = candidatePin.trim();
  const b = expectedPin.trim();
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export interface PinLockoutState {
  failedAttempts: number;
  lockedUntilMs: number;
}

export function evaluatePinLockout(
  state: PinLockoutState,
  nowMs: number = Date.now()
): { isLocked: boolean; remainingSeconds: number } {
  if (state.lockedUntilMs > nowMs) {
    return {
      isLocked: true,
      remainingSeconds: Math.max(1, Math.ceil((state.lockedUntilMs - nowMs) / 1000)),
    };
  }
  return { isLocked: false, remainingSeconds: 0 };
}

export function recordFailedPinAttempt(
  state: PinLockoutState,
  nowMs: number = Date.now()
): PinLockoutState {
  const nextAttempts = (state.failedAttempts || 0) + 1;
  let lockedUntilMs = state.lockedUntilMs || 0;

  if (nextAttempts >= PIN_MAX_ATTEMPTS_TIER2) {
    lockedUntilMs = nowMs + PIN_LOCKOUT_TIER2_MS;
  } else if (nextAttempts >= PIN_MAX_ATTEMPTS_TIER1) {
    lockedUntilMs = nowMs + PIN_LOCKOUT_TIER1_MS;
  }

  return {
    failedAttempts: nextAttempts,
    lockedUntilMs,
  };
}

export function clearPinLockout(): PinLockoutState {
  return { failedAttempts: 0, lockedUntilMs: 0 };
}

export interface StaffSaleValidationInput {
  isOwnerAdmin: boolean;
  grossAmountBDT: number;
  discountBDT: number;
  dueAmountBDT: number;
  customerRef: string;
}

export interface StaffSaleValidationResult {
  valid: boolean;
  maxAllowedDiscountBDT: number;
  errorCode?: 'DUE_REQUIRES_CUSTOMER';
}

export function getMaxAllowedDiscountBDT(grossAmountBDT: number, _isOwnerAdmin: boolean): number {
  return Math.max(0, Math.round(grossAmountBDT || 0));
}

export function validateStaffSale(input: StaffSaleValidationInput): StaffSaleValidationResult {
  const maxAllowedDiscountBDT = getMaxAllowedDiscountBDT(input.grossAmountBDT, input.isOwnerAdmin);

  if (input.dueAmountBDT > 0 && input.customerRef.trim().length === 0) {
    return {
      valid: false,
      maxAllowedDiscountBDT,
      errorCode: 'DUE_REQUIRES_CUSTOMER',
    };
  }

  return {
    valid: true,
    maxAllowedDiscountBDT,
  };
}

/**
 * Extracts a normalized receipt number (e.g. "REC-123456") from a log note or raw input.
 */
export function extractReceiptNumber(text?: string | null): string | null {
  if (!text) return null;
  const match = banglaToEnglishDigits(text).toUpperCase().match(/REC-\d{4,10}/);
  return match ? match[0] : null;
}

export function normalizeReceiptInput(raw: string): string {
  const cleaned = banglaToEnglishDigits(raw || '').trim().toUpperCase().replace(/^#/, '');
  if (/^\d{4,10}$/.test(cleaned)) {
    return `REC-${cleaned}`;
  }
  return cleaned;
}

export interface EligibleReturnBill {
  receiptNumber: string;
  saleLog: InventoryLog;
  soldQuantity: number;
  alreadyReturnedQuantity: number;
  remainingReturnableQuantity: number;
  unitPaidBDT: number;
  daysSinceSale: number;
}

export interface ReturnBillValidationResult {
  valid: boolean;
  reason?:
    | 'BILL_REQUIRED'
    | 'BILL_NOT_FOUND'
    | 'SKU_MISMATCH'
    | 'BILL_EXPIRED'
    | 'ALREADY_RETURNED'
    | 'QTY_EXCEEDS_REMAINING';
  receiptNumber?: string;
  soldQuantity?: number;
  alreadyReturnedQuantity?: number;
  remainingReturnableQuantity?: number;
  unitPaidBDT?: number;
  daysSinceSale?: number;
  saleCreatedAt?: string;
  isExpiredBill?: boolean;
}

export function validateReturnAgainstBill(params: {
  logs: InventoryLog[];
  variantId: string;
  sku: string;
  receiptInput: string;
  requestedQuantity: number;
  fallbackUnitPrice: number;
  nowMs?: number;
  allowExpired?: boolean;
}): ReturnBillValidationResult {
  const {
    logs,
    variantId,
    sku,
    receiptInput,
    requestedQuantity,
    fallbackUnitPrice,
    nowMs = Date.now(),
    allowExpired = false,
  } = params;

  const normalizedBill = normalizeReceiptInput(receiptInput);
  if (!normalizedBill) {
    return { valid: false, reason: 'BILL_REQUIRED' };
  }

  // Find SALE log(s) matching this exact receipt number
  const getLogReceipt = (l: InventoryLog) =>
    (l.receipt_number ? normalizeReceiptInput(l.receipt_number) : null) ||
    extractReceiptNumber(l.notes);

  const saleLogsForBill = logs.filter(
    l => l.type === 'SALE' && getLogReceipt(l) === normalizedBill
  );

  if (saleLogsForBill.length === 0) {
    return { valid: false, reason: 'BILL_NOT_FOUND', receiptNumber: normalizedBill };
  }

  // Match exact variantId or SKU
  const normalizedSku = sku.trim().toUpperCase();
  const matchingSale = saleLogsForBill.find(
    l => l.variant_id === variantId || (l.sku && l.sku.trim().toUpperCase() === normalizedSku)
  );

  if (!matchingSale) {
    return { valid: false, reason: 'SKU_MISMATCH', receiptNumber: normalizedBill };
  }

  const saleTimeMs = new Date(matchingSale.created_at).getTime();
  const elapsedMs = Math.max(0, nowMs - saleTimeMs);
  const daysSinceSale = Math.floor(elapsedMs / (24 * 60 * 60 * 1000));
  const isExpiredBill = elapsedMs > RETURN_WINDOW_DAYS * 24 * 60 * 60 * 1000;

  if (!allowExpired && isExpiredBill) {
    return {
      valid: false,
      reason: 'BILL_EXPIRED',
      receiptNumber: normalizedBill,
      daysSinceSale,
      saleCreatedAt: matchingSale.created_at,
      isExpiredBill: true,
    };
  }

  const soldQuantity = Math.max(0.01, roundStockQuantity(Math.abs(matchingSale.change_amount || 1), true));

  // Count how many pieces/gauges of this variant were already returned against this bill
  // (includes BOTH resellable returns and defected returns where change_amount === 0)
  const rawAlreadyReturned = logs
    .filter(
      l =>
        (l.is_return === true ||
          (l.type === 'RESTOCK' && /return|রিটার্ন/i.test(l.notes || ''))) &&
        (l.variant_id === variantId || (l.sku && l.sku.trim().toUpperCase() === normalizedSku)) &&
        getLogReceipt(l) === normalizedBill
    )
    .reduce((sum, l) => {
      if (typeof l.return_quantity === 'number' && l.return_quantity > 0) {
        return sum + roundStockQuantity(l.return_quantity, true);
      }
      const absDelta = roundStockQuantity(Math.abs(l.change_amount || 0), true);
      if (absDelta > 0) return sum + absDelta;
      const parsed = parseQuantityFromNote(l.notes);
      return sum + (parsed > 0 ? parsed : 0);
    }, 0);

  const alreadyReturnedQuantity = roundStockQuantity(rawAlreadyReturned, true);
  const remainingReturnableQuantity = Math.max(
    0,
    roundStockQuantity(soldQuantity - alreadyReturnedQuantity, true)
  );

  if (remainingReturnableQuantity <= 0.0001) {
    return {
      valid: false,
      reason: 'ALREADY_RETURNED',
      receiptNumber: normalizedBill,
      soldQuantity,
      alreadyReturnedQuantity,
      remainingReturnableQuantity: 0,
      daysSinceSale,
      saleCreatedAt: matchingSale.created_at,
      isExpiredBill,
    };
  }

  const grossUnit = matchingSale.retail_price && matchingSale.retail_price > 0
    ? matchingSale.retail_price
    : fallbackUnitPrice;
  const totalDiscount = Math.max(0, matchingSale.discount_amount || 0);
  const netBillTotal = Math.max(0, Math.round(grossUnit * soldQuantity - totalDiscount));
  const unitPaidBDT = Math.round(netBillTotal / soldQuantity);

  if (requestedQuantity > remainingReturnableQuantity + 0.0001) {
    return {
      valid: false,
      reason: 'QTY_EXCEEDS_REMAINING',
      receiptNumber: normalizedBill,
      soldQuantity,
      alreadyReturnedQuantity,
      remainingReturnableQuantity,
      unitPaidBDT,
      daysSinceSale,
      saleCreatedAt: matchingSale.created_at,
      isExpiredBill,
    };
  }

  return {
    valid: true,
    receiptNumber: normalizedBill,
    soldQuantity,
    alreadyReturnedQuantity,
    remainingReturnableQuantity,
    unitPaidBDT,
    daysSinceSale,
    saleCreatedAt: matchingSale.created_at,
    isExpiredBill,
  };
}

export function findEligibleReturnBillsForVariant(
  logs: InventoryLog[],
  variantId: string,
  sku: string,
  fallbackUnitPrice: number,
  nowMs: number = Date.now()
): EligibleReturnBill[] {
  const normalizedSku = sku.trim().toUpperCase();
  const seenBills = new Set<string>();
  const results: EligibleReturnBill[] = [];

  for (const log of logs) {
    if (log.type !== 'SALE') continue;
    if (log.variant_id !== variantId && (log.sku || '').trim().toUpperCase() !== normalizedSku) {
      continue;
    }
    const receiptNumber =
      (log.receipt_number ? normalizeReceiptInput(log.receipt_number) : null) ||
      extractReceiptNumber(log.notes);
    if (!receiptNumber || seenBills.has(receiptNumber)) continue;
    seenBills.add(receiptNumber);

    const check = validateReturnAgainstBill({
      logs,
      variantId,
      sku,
      receiptInput: receiptNumber,
      requestedQuantity: 0.01,
      fallbackUnitPrice,
      nowMs,
    });

    if (check.valid && check.remainingReturnableQuantity && check.remainingReturnableQuantity > 0) {
      results.push({
        receiptNumber,
        saleLog: log,
        soldQuantity: check.soldQuantity || 1,
        alreadyReturnedQuantity: check.alreadyReturnedQuantity || 0,
        remainingReturnableQuantity: check.remainingReturnableQuantity,
        unitPaidBDT: check.unitPaidBDT ?? fallbackUnitPrice,
        daysSinceSale: check.daysSinceSale || 0,
      });
    }
    if (results.length >= 5) break;
  }

  return results;
}

export interface CashDrawerValidationResult {
  valid: boolean;
  errorCode?:
    | 'INVALID_AMOUNT'
    | 'CATEGORY_REQUIRED'
    | 'DUE_COLLECTION_NOT_ALLOWED';
}

export function validateCashDrawerEntry(params: {
  isOwnerAdmin: boolean;
  type: 'EXPENSE' | 'INCOME';
  amountBDT: number;
  category?: string;
  notes?: string;
}): CashDrawerValidationResult {
  const amount = Math.round(Number(params.amountBDT) || 0);
  if (amount <= 0) {
    return { valid: false, errorCode: 'INVALID_AMOUNT' };
  }

  const normalizedCat = (params.category || '').trim().replace(/\s+/g, ' ').toLowerCase();
  if (
    normalizedCat === 'due collection' ||
    normalizedCat === 'বাকি আদায়' ||
    normalizedCat === 'বকেয়া আদায়'
  ) {
    return { valid: false, errorCode: 'DUE_COLLECTION_NOT_ALLOWED' };
  }

  if (!params.isOwnerAdmin) {
    if (!params.category || params.category.trim().length === 0) {
      return { valid: false, errorCode: 'CATEGORY_REQUIRED' };
    }
  }

  return { valid: true };
}
