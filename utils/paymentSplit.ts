import { sanitizeDigitsOnly } from './banglaInput';

export interface PaymentSplitState {
  dueInput: string;
  paidInputOverride: string | null;
}

export interface ResolvedPaymentSplit {
  dueAmountBDT: number;
  paidAmountBDT: number;
  paidDisplayValue: string;
}

/**
 * Resolves the canonical Paid Now / Due split for a sale given netPayable.
 * Guarantee: paidAmountBDT + dueAmountBDT === netPayable (for any netPayable >= 0).
 */
export function resolvePaymentSplit(
  netPayable: number,
  state: PaymentSplitState
): ResolvedPaymentSplit {
  const safeNet = Math.max(0, Math.round(Number(netPayable) || 0));
  const rawDue = Math.max(0, Math.round(Number(state.dueInput) || 0));
  const dueAmountBDT = Math.min(rawDue, safeNet);
  const paidAmountBDT = Math.max(0, safeNet - dueAmountBDT);
  const paidDisplayValue =
    state.paidInputOverride !== null ? state.paidInputOverride : String(paidAmountBDT);

  return {
    dueAmountBDT,
    paidAmountBDT,
    paidDisplayValue,
  };
}

/**
 * Updates both Paid Now and Due end-to-end when the cashier edits the Paid Now input.
 * - Clearing Paid Now sets Due to full netPayable while keeping the input blank for smooth typing.
 * - Typing any numeric (EN or BN) value clamps to [0, netPayable] and sets Due = netPayable - paid.
 */
export function applyPaidNowInput(netPayable: number, rawValue: string): PaymentSplitState {
  const safeNet = Math.max(0, Math.round(Number(netPayable) || 0));
  const clean = sanitizeDigitsOnly(rawValue);
  if (clean === '') {
    return {
      dueInput: safeNet > 0 ? String(safeNet) : '',
      paidInputOverride: '',
    };
  }
  const parsed = Math.max(0, Math.round(Number(clean) || 0));
  const clampedPaid = Math.min(parsed, safeNet);
  const nextDue = Math.max(0, safeNet - clampedPaid);
  return {
    dueInput: nextDue > 0 ? String(nextDue) : '',
    paidInputOverride: String(clampedPaid),
  };
}

/**
 * Updates both Due and Paid Now end-to-end when the cashier edits the Due input.
 * Clears any manual paidInputOverride so Paid Now immediately mirrors (netPayable - due).
 */
export function applyDueInput(netPayable: number, rawValue: string): PaymentSplitState {
  const safeNet = Math.max(0, Math.round(Number(netPayable) || 0));
  const clean = sanitizeDigitsOnly(rawValue);
  if (clean === '') {
    return {
      dueInput: '',
      paidInputOverride: null,
    };
  }
  const parsed = Math.max(0, Math.round(Number(clean) || 0));
  const clampedDue = Math.min(parsed, safeNet);
  return {
    dueInput: clampedDue > 0 ? String(clampedDue) : '',
    paidInputOverride: null,
  };
}

/**
 * Re-clamps the split cleanly whenever gross/discount changes netPayable.
 */
export function clampSplitForNetPayable(
  nextNetPayable: number,
  currentState: PaymentSplitState
): PaymentSplitState {
  const safeNet = Math.max(0, Math.round(Number(nextNetPayable) || 0));
  const currentDue = Math.max(0, Math.round(Number(currentState.dueInput) || 0));
  const clampedDue = Math.min(currentDue, safeNet);
  return {
    dueInput: clampedDue > 0 ? String(clampedDue) : '',
    paidInputOverride: null,
  };
}
