/**
 * Pure Cash Drawer Balance Engine
 * - Computes cumulative non-negative Cash Balance (মোট ড্রয়ার আয় - খরচ, never resets daily, clamped >= 0)
 */

import { DrawerTransaction } from '../types/inventory';
import { isDueCollectionDrawerTransaction } from './ledger';

export interface CashDrawerBalanceSummary {
  cumulativeIncomeBDT: number;
  cumulativeExpenseBDT: number;
  rawNetBDT: number;
  cashBalanceBDT: number;
  incomeCount: number;
  expenseCount: number;
}

/**
 * Computes cumulative Cash Drawer Balance (`মোট ড্রয়ার আয় - মোট ড্রয়ার খরচ`),
 * clamped at `>= 0` so physical drawer balance never displays negative,
 * and never resets to zero each new day.
 *
 * Excludes `Due Collection` rows matching `computePeriodFinancials`.
 * Optionally scopes up to `upToDate` (inclusive timestamp) and/or a specific category.
 */
export function computeCashDrawerBalance(params: {
  drawerTransactions: DrawerTransaction[];
  upToDate?: Date | null;
  categoryFilter?: string;
}): CashDrawerBalanceSummary {
  const { drawerTransactions, upToDate, categoryFilter } = params;
  const cutoffMs = upToDate ? upToDate.getTime() : null;
  const normalizedCategory =
    categoryFilter && categoryFilter !== 'ALL' ? categoryFilter.trim() : null;

  let cumulativeIncomeBDT = 0;
  let cumulativeExpenseBDT = 0;
  let incomeCount = 0;
  let expenseCount = 0;

  (drawerTransactions || []).forEach(tx => {
    if (!tx || isDueCollectionDrawerTransaction(tx)) return;

    if (cutoffMs !== null && !isNaN(cutoffMs)) {
      const ts = new Date(tx.created_at).getTime();
      if (isNaN(ts) || ts > cutoffMs) return;
    }

    if (normalizedCategory) {
      if (!tx.category || tx.category.trim() !== normalizedCategory) return;
    }

    const amt = Math.max(0, Math.round(Number(tx.amount_bdt) || 0));
    if (tx.type === 'INCOME') {
      cumulativeIncomeBDT += amt;
      incomeCount += 1;
    } else if (tx.type === 'EXPENSE') {
      cumulativeExpenseBDT += amt;
      expenseCount += 1;
    }
  });

  const rawNetBDT = cumulativeIncomeBDT - cumulativeExpenseBDT;
  const cashBalanceBDT = Math.max(0, rawNetBDT);

  return {
    cumulativeIncomeBDT,
    cumulativeExpenseBDT,
    rawNetBDT,
    cashBalanceBDT,
    incomeCount,
    expenseCount,
  };
}
