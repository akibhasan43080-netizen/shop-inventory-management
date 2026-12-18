import {
  DrawerTransaction,
  DueRecord,
  GeneralCustomerSaleRecord,
  InventoryLog,
  Product,
  SpecialCustomer,
  StockPiece,
  StockUnit,
  Variant,
} from '../types/inventory';
import { isReturnInventoryLog, normalizeReceiptCode } from './ledger';
import { mintStockPieces } from './pieceUid';
import { extractReceiptNumber } from './securityGuards';
import { PopulatedThermalReceiptState } from './thermalPrint';
import { formatUnitQuantity, isGaugeParentCategory, roundStockQuantity } from './units';

export type VoidBillBlockReason =
  | 'OWNER_ONLY'
  | 'MISSING_RECEIPT'
  | 'BILL_NOT_FOUND'
  | 'HAS_SUBSEQUENT_RETURN'
  | 'HAS_SUBSEQUENT_EXCHANGE'
  | 'INSUFFICIENT_RETURN_STOCK_TO_REVERSE_EXCHANGE';

export interface VoidedBillItemSummary {
  variantId: string;
  sku: string;
  productName: string;
  unit?: StockUnit;
  size: string;
  color: string;
  quantity: number;
  previousStock: number;
  newStock: number;
  restoredPieceUids: string[];
  mintedPieceUids: string[];
}

export interface VoidedExchangeRestockReversal {
  variantId: string;
  sku: string;
  productName: string;
  unit?: StockUnit;
  quantity: number;
  previousStock: number;
  newStock: number;
  removedPieceUids: string[];
}

export interface PlanVoidSaleBillInput {
  receiptNumber?: string | null;
  clickedLog?: InventoryLog | null;
  isOwnerAdmin: boolean;
  logs: InventoryLog[];
  variants: Variant[];
  products: Product[];
  stockPieces: StockPiece[];
  dues: DueRecord[];
  specialCustomers: SpecialCustomer[];
  generalCustomerSales: GeneralCustomerSaleRecord[];
  drawerTransactions: DrawerTransaction[];
  retainedReceipts?: Record<string, PopulatedThermalReceiptState>;
  usedUids?: Set<string>;
  nowIso?: string;
}

export interface VoidSaleBillPlan {
  valid: boolean;
  reason?: VoidBillBlockReason;
  errorMessageEn?: string;
  errorMessageBn?: string;
  receiptNumber: string;
  isExchangeBill: boolean;
  reversedExchangeOrigReceipt?: string;
  summary: {
    lineCount: number;
    restoredUnits: number;
    billNetTotalBDT: number;
    billPaidBDT: number;
    billDueBDT: number;
    clearedDueCount: number;
    clearedDueAmountBDT: number;
    clearedDuePaidBDT: number;
    removedCustomerRecordsCount: number;
    removedDrawerCount: number;
    hasRetainedReceipt: boolean;
    restoredPieceUids: string[];
    mintedPieceUids: string[];
    affectedItems: VoidedBillItemSummary[];
    reversedExchangeRestock?: VoidedExchangeRestockReversal;
  };
  updatedVariants: Variant[];
  variantDeltas: Array<{ variantId: string; delta: number; newStock: number; updatedAt: string }>;
  nextPieces: StockPiece[];
  restoredPieces: StockPiece[];
  mintedPieces: StockPiece[];
  removedPieces: StockPiece[];
  addedPieceUids: string[];
  removedLogIds: string[];
  updatedOriginalSaleLogs: InventoryLog[];
  removedDueIds: string[];
  updatedSpecialCustomers: SpecialCustomer[];
  changedSpecialCustomers: SpecialCustomer[];
  removedGeneralSaleIds: string[];
  removedDrawerTransactionIds: string[];
  removedReceiptCode?: string;
}

const escapeRegExp = (str: string): string => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const getLogReceipt = (log?: Pick<InventoryLog, 'receipt_number' | 'notes'> | null): string => {
  if (!log) return '';
  return normalizeReceiptCode(log.receipt_number || extractReceiptNumber(log.notes));
};

const stripExchangeNoteTag = (notes: string | undefined, exchangeReceipt: string): string => {
  const raw = (notes || '').trim();
  if (!raw || !exchangeReceipt) return raw;
  const escaped = escapeRegExp(exchangeReceipt);
  const tagRegex = new RegExp(`\\s*·?\\s*\\[(?:এক্সচেঞ্জকৃত|Exchanged)\\s*→\\s*#${escaped}[^\\]]*\\]`, 'gi');
  return raw
    .replace(tagRegex, '')
    .replace(/\s*·\s*$/, '')
    .trim();
};

const restorePieceToInStock = (piece: StockPiece): StockPiece => {
  const restored: StockPiece = {
    uid: piece.uid,
    variant_id: piece.variant_id,
    product_id: piece.product_id,
    sku: piece.sku,
    status: 'IN_STOCK',
    source: piece.source,
    batch_id: piece.batch_id,
    created_at: piece.created_at,
  };
  return restored;
};

const buildEmptyPlan = (
  reason: VoidBillBlockReason,
  receiptNumber: string,
  errorMessageEn: string,
  errorMessageBn: string
): VoidSaleBillPlan => ({
  valid: false,
  reason,
  errorMessageEn,
  errorMessageBn,
  receiptNumber,
  isExchangeBill: false,
  summary: {
    lineCount: 0,
    restoredUnits: 0,
    billNetTotalBDT: 0,
    billPaidBDT: 0,
    billDueBDT: 0,
    clearedDueCount: 0,
    clearedDueAmountBDT: 0,
    clearedDuePaidBDT: 0,
    removedCustomerRecordsCount: 0,
    removedDrawerCount: 0,
    hasRetainedReceipt: false,
    restoredPieceUids: [],
    mintedPieceUids: [],
    affectedItems: [],
  },
  updatedVariants: [],
  variantDeltas: [],
  nextPieces: [],
  restoredPieces: [],
  mintedPieces: [],
  removedPieces: [],
  addedPieceUids: [],
  removedLogIds: [],
  updatedOriginalSaleLogs: [],
  removedDueIds: [],
  updatedSpecialCustomers: [],
  changedSpecialCustomers: [],
  removedGeneralSaleIds: [],
  removedDrawerTransactionIds: [],
});

/**
 * Pure, side-effect-free planner for Owner-Only Bill Void / Cancellation.
 * Computes exact variant stock reversals, restores the exact sold StockPiece UIDs back to IN_STOCK,
 * and identifies every linked DueRecord, Customer Ledger row, Cash Drawer entry, and retained receipt to clear.
 */
export function planVoidSaleBill(input: PlanVoidSaleBillInput): VoidSaleBillPlan {
  const nowIso = input.nowIso || new Date().toISOString();
  const targetRec = normalizeReceiptCode(
    input.receiptNumber || getLogReceipt(input.clickedLog)
  );

  if (!input.isOwnerAdmin) {
    return buildEmptyPlan(
      'OWNER_ONLY',
      targetRec,
      'Only Store Owner can void or cancel a bill.',
      'শুধুমাত্র স্টোর মালিক (Owner) বিল বাতিল করতে পারবেন।'
    );
  }

  if (!targetRec) {
    return buildEmptyPlan(
      'MISSING_RECEIPT',
      '',
      'Receipt number (#REC-XXXXXX) is missing for this transaction.',
      'এই লেনদেনের রসিদ নম্বর (#REC-XXXXXX) পাওয়া যায়নি।'
    );
  }

  // Merge clickedLog (in case it came from paginated Firestore rows outside initial 500-log window)
  const mergedLogs: InventoryLog[] = [...input.logs];
  if (input.clickedLog && !mergedLogs.some(l => l.id === input.clickedLog!.id)) {
    mergedLogs.unshift(input.clickedLog);
  }

  const saleLogs = mergedLogs.filter(
    l => l.type === 'SALE' && getLogReceipt(l) === targetRec
  );

  if (saleLogs.length === 0) {
    return buildEmptyPlan(
      'BILL_NOT_FOUND',
      targetRec,
      `No sale bill found for #${targetRec}.`,
      `#${targetRec} নম্বরের কোনো বিক্রয় বিল পাওয়া যায়নি।`
    );
  }

  // Block voiding a bill that has already had non-exchange customer returns recorded against it
  const subsequentReturns = mergedLogs.filter(
    l => isReturnInventoryLog(l) && !l.is_exchange && getLogReceipt(l) === targetRec
  );
  if (subsequentReturns.length > 0) {
    return buildEmptyPlan(
      'HAS_SUBSEQUENT_RETURN',
      targetRec,
      `Cannot void #${targetRec}: items from this bill already have product return records.`,
      `#${targetRec} বাতিল করা যাবে না: এই বিলের পণ্যে ইতিমধ্যেই রিটার্ন এন্ট্রি রয়েছে।`
    );
  }

  // Block voiding an original bill that was already exchanged into a newer #REC-NEW bill
  const subsequentExchangeRef = mergedLogs.find(l => {
    if (l.type === 'SALE' && getLogReceipt(l) === targetRec && l.exchanged_to_receipt) {
      return true;
    }
    if (
      l.is_exchange &&
      l.type === 'SALE' &&
      normalizeReceiptCode(l.exchange_ref_receipt) === targetRec
    ) {
      return true;
    }
    if (l.is_exchange && isReturnInventoryLog(l) && getLogReceipt(l) === targetRec) {
      return true;
    }
    return false;
  });

  if (subsequentExchangeRef) {
    const newExRec = normalizeReceiptCode(
      subsequentExchangeRef.exchanged_to_receipt ||
        subsequentExchangeRef.exchange_ref_receipt ||
        getLogReceipt(subsequentExchangeRef)
    );
    return buildEmptyPlan(
      'HAS_SUBSEQUENT_EXCHANGE',
      targetRec,
      `Cannot void #${targetRec}: this bill was exchanged into #${newExRec}. Void #${newExRec} first.`,
      `#${targetRec} বাতিল করা যাবে না: এই বিলটি পরবর্তীতে #${newExRec} বিলে এক্সচেঞ্জ হয়েছে। আগে #${newExRec} বাতিল করুন।`
    );
  }

  // Detect if targetRec itself is a One-Step Exchange replacement bill (has matching restock-in logs)
  const exchangeRestockLogs = mergedLogs.filter(
    l =>
      l.is_exchange === true &&
      isReturnInventoryLog(l) &&
      normalizeReceiptCode(l.exchange_ref_receipt) === targetRec
  );
  const isExchangeBill =
    saleLogs.some(l => l.is_exchange === true) || exchangeRestockLogs.length > 0;
  const reversedExchangeOrigReceipt = normalizeReceiptCode(
    saleLogs.find(l => l.exchange_ref_receipt)?.exchange_ref_receipt ||
      exchangeRestockLogs[0]?.receipt_number
  ) || undefined;

  const variantMap = new Map<string, Variant>();
  input.variants.forEach(v => variantMap.set(v.id, v));
  const productMap = new Map<string, Product>();
  input.products.forEach(p => productMap.set(p.id, p));

  const isVariantGauge = (variantId: string, logMeta?: Pick<InventoryLog, 'unit' | 'product_id'> | null): boolean => {
    const v = variantMap.get(variantId);
    const p = v ? productMap.get(v.product_id) : (logMeta?.product_id ? productMap.get(logMeta.product_id) : undefined);
    return isGaugeParentCategory(p?.parent_category) || logMeta?.unit === 'GAUGE';
  };

  // If reversing an exchange bill, verify returned variant has sufficient current stock to undo the restock-in
  const exchangeRestockDeltaByVariant = new Map<string, number>();
  const exchangeRestockUidsByVariant = new Map<string, string[]>();
  const exchangeMetaByVariant = new Map<string, InventoryLog>();
  for (const rLog of exchangeRestockLogs) {
    const isGauge = isVariantGauge(rLog.variant_id, rLog);
    const rQty = Math.max(0, roundStockQuantity(Number(rLog.change_amount) || 0, isGauge));
    if (rQty <= 0) continue;
    if (!exchangeMetaByVariant.has(rLog.variant_id)) {
      exchangeMetaByVariant.set(rLog.variant_id, rLog);
    }
    exchangeRestockDeltaByVariant.set(
      rLog.variant_id,
      roundStockQuantity((exchangeRestockDeltaByVariant.get(rLog.variant_id) || 0) + rQty, isGauge)
    );
    if (!isGauge && Array.isArray(rLog.piece_uids)) {
      const prev = exchangeRestockUidsByVariant.get(rLog.variant_id) || [];
      rLog.piece_uids.forEach(uid => {
        const clean = (uid || '').trim().toUpperCase();
        if (clean && !prev.includes(clean)) prev.push(clean);
      });
      exchangeRestockUidsByVariant.set(rLog.variant_id, prev);
    }
  }

  for (const [vId, undoQty] of exchangeRestockDeltaByVariant.entries()) {
    const v = variantMap.get(vId);
    const isGauge = isVariantGauge(vId, exchangeMetaByVariant.get(vId));
    const unit: StockUnit = isGauge ? 'GAUGE' : 'PIECE';
    const curStock = v ? roundStockQuantity(v.stock_quantity || 0, isGauge) : 0;
    if (v && curStock + 0.0001 < undoQty) {
      return buildEmptyPlan(
        'INSUFFICIENT_RETURN_STOCK_TO_REVERSE_EXCHANGE',
        targetRec,
        `Cannot void exchange #${targetRec}: returned SKU ${v.sku} only has ${formatUnitQuantity(curStock, unit, 'en')} left in stock (needs ${formatUnitQuantity(undoQty, unit, 'en')}).`,
        `এক্সচেঞ্জ #${targetRec} বাতিল করা যাবে না: ফেরত আসা ${v.sku} পণ্যের বর্তমান স্টক (${formatUnitQuantity(curStock, unit, 'bn')}) পর্যাপ্ত নয়।`
      );
    }
  }

  // Group sale lines by variant_id (preserving order)
  const restoreQtyByVariant = new Map<string, number>();
  const saleExplicitUidsByVariant = new Map<string, string[]>();
  const saleMetaByVariant = new Map<string, InventoryLog>();

  for (const sLog of saleLogs) {
    const isGauge = isVariantGauge(sLog.variant_id, sLog);
    const qty = Math.abs(roundStockQuantity(Number(sLog.change_amount) || 0, isGauge));
    if (qty > 0) {
      restoreQtyByVariant.set(
        sLog.variant_id,
        roundStockQuantity((restoreQtyByVariant.get(sLog.variant_id) || 0) + qty, isGauge)
      );
    }
    if (!saleMetaByVariant.has(sLog.variant_id)) {
      saleMetaByVariant.set(sLog.variant_id, sLog);
    }
    if (!isGauge && Array.isArray(sLog.piece_uids)) {
      const prev = saleExplicitUidsByVariant.get(sLog.variant_id) || [];
      sLog.piece_uids.forEach(uid => {
        const clean = (uid || '').trim().toUpperCase();
        if (clean && !prev.includes(clean)) prev.push(clean);
      });
      saleExplicitUidsByVariant.set(sLog.variant_id, prev);
    }
  }

  // Clone working pieces & usedUids set so planner remains 100% pure
  const workingPieces: StockPiece[] = input.stockPieces.map(p => ({ ...p }));
  const nextUsedUids = new Set<string>(input.usedUids ? Array.from(input.usedUids) : []);
  workingPieces.forEach(p => {
    if (p.uid) nextUsedUids.add(p.uid.trim().toUpperCase());
  });
  const addedPieceUids: string[] = [];

  const restoredPieces: StockPiece[] = [];
  const mintedPieces: StockPiece[] = [];
  const removedPieces: StockPiece[] = [];
  const variantDeltas: Array<{ variantId: string; delta: number; newStock: number; updatedAt: string }> = [];
  const updatedVariantMap = new Map<string, Variant>();
  const affectedItems: VoidedBillItemSummary[] = [];

  // 1. Restore sold units + exact sold piece UIDs (for PIECE items; FABRIC never uses StockPiece)
  for (const [variantId, restoreQty] of restoreQtyByVariant.entries()) {
    const variant = variantMap.get(variantId);
    const metaLog = saleMetaByVariant.get(variantId)!;
    const prod = variant ? productMap.get(variant.product_id) : undefined;
    const isGauge = isVariantGauge(variantId, metaLog);
    const unit: StockUnit = isGauge ? 'GAUGE' : 'PIECE';
    const prevStock = variant ? Math.max(0, roundStockQuantity(variant.stock_quantity || 0, isGauge)) : 0;
    const exchangeUndoOnSameVariant = exchangeRestockDeltaByVariant.get(variantId) || 0;
    const netDelta = roundStockQuantity(restoreQty - exchangeUndoOnSameVariant, isGauge);
    const nextStock = Math.max(0, roundStockQuantity(prevStock + netDelta, isGauge));

    if (variant) {
      updatedVariantMap.set(variant.id, {
        ...variant,
        stock_quantity: nextStock,
        updated_at: nowIso,
      });
      variantDeltas.push({
        variantId: variant.id,
        delta: netDelta,
        newStock: nextStock,
        updatedAt: nowIso,
      });
    }

    const explicitUidSet = new Set(saleExplicitUidsByVariant.get(variantId) || []);
    const restoredForVariant: StockPiece[] = [];
    const mintedForVariant: StockPiece[] = [];

    if (variant && !isGauge && restoreQty > 0) {
      const existingInStockCount = workingPieces.filter(
        p => p.variant_id === variantId && p.status === 'IN_STOCK'
      ).length;
      const roomToRestore = Math.min(Math.round(restoreQty), Math.max(0, Math.round(nextStock) - existingInStockCount));

      // Priority A: Exact piece UIDs stored on the SALE log
      const candidatesPriorityA = workingPieces
        .map((p, idx) => ({ p, idx }))
        .filter(
          ({ p }) =>
            p.status !== 'IN_STOCK' &&
            explicitUidSet.has((p.uid || '').trim().toUpperCase())
        );

      // Priority B: SOLD pieces tagged with this receipt number
      const seenCandidateIdx = new Set(candidatesPriorityA.map(c => c.idx));
      const candidatesPriorityB = workingPieces
        .map((p, idx) => ({ p, idx }))
        .filter(
          ({ p, idx }) =>
            !seenCandidateIdx.has(idx) &&
            p.variant_id === variantId &&
            p.status === 'SOLD' &&
            normalizeReceiptCode(p.receipt_number) === targetRec
        )
        .sort((a, b) => (b.p.sold_at || '').localeCompare(a.p.sold_at || ''));

      const chosen = [...candidatesPriorityA, ...candidatesPriorityB].slice(0, roomToRestore);
      for (const { p, idx } of chosen) {
        const cleanRestored = restorePieceToInStock(p);
        workingPieces[idx] = cleanRestored;
        restoredPieces.push(cleanRestored);
        restoredForVariant.push(cleanRestored);
      }

      // If historical sale lacked StockPiece records, mint remaining diff to preserve 1-to-1 invariant
      const afterRestoreInStock = existingInStockCount + restoredForVariant.length;
      const missingCount = Math.max(0, Math.round(nextStock) - afterRestoreInStock);
      if (missingCount > 0) {
        const newlyMinted = mintStockPieces({
          variantId: variant.id,
          productId: variant.product_id,
          sku: variant.sku,
          count: missingCount,
          source: 'ADJUSTMENT',
          usedUids: nextUsedUids,
          createdAt: nowIso,
        });
        newlyMinted.forEach(mp => {
          workingPieces.push(mp);
          mintedPieces.push(mp);
          mintedForVariant.push(mp);
          addedPieceUids.push(mp.uid);
        });
      }
    }

    affectedItems.push({
      variantId,
      sku: variant?.sku || metaLog.sku,
      productName: prod?.name || metaLog.product_name || variant?.sku || metaLog.sku,
      unit,
      size: variant?.size || metaLog.size || '—',
      color: variant?.color || metaLog.color || '—',
      quantity: restoreQty,
      previousStock: prevStock,
      newStock: nextStock,
      restoredPieceUids: restoredForVariant.map(p => p.uid),
      mintedPieceUids: mintedForVariant.map(p => p.uid),
    });
  }

  // 2. If voiding an Exchange bill, also reverse the returned garment/fabric restock-in
  let reversedExchangeRestock: VoidedExchangeRestockReversal | undefined;
  for (const [returnedVariantId, undoQty] of exchangeRestockDeltaByVariant.entries()) {
    const rLog = exchangeRestockLogs.find(l => l.variant_id === returnedVariantId);
    const variant = variantMap.get(returnedVariantId);
    const prod = variant ? productMap.get(variant.product_id) : undefined;
    const isGauge = isVariantGauge(returnedVariantId, rLog);
    const unit: StockUnit = isGauge ? 'GAUGE' : 'PIECE';
    if (!restoreQtyByVariant.has(returnedVariantId) && variant) {
      const prevStock = Math.max(0, roundStockQuantity(variant.stock_quantity || 0, isGauge));
      const nextStock = Math.max(0, roundStockQuantity(prevStock - undoQty, isGauge));
      updatedVariantMap.set(variant.id, {
        ...variant,
        stock_quantity: nextStock,
        updated_at: nowIso,
      });
      variantDeltas.push({
        variantId: variant.id,
        delta: roundStockQuantity(-undoQty, isGauge),
        newStock: nextStock,
        updatedAt: nowIso,
      });
    }

    const removedForThisVariant: StockPiece[] = [];
    if (!isGauge) {
      const explicitReturnUids = new Set(exchangeRestockUidsByVariant.get(returnedVariantId) || []);
      const activeForVariant = workingPieces
        .map((p, idx) => ({ p, idx }))
        .filter(({ p }) => p.variant_id === returnedVariantId && p.status === 'IN_STOCK');

      const toRemovePriorityA = activeForVariant.filter(({ p }) =>
        explicitReturnUids.has((p.uid || '').trim().toUpperCase())
      );
      const seenRemIdx = new Set(toRemovePriorityA.map(c => c.idx));
      const toRemovePriorityB = activeForVariant
        .filter(({ idx }) => !seenRemIdx.has(idx))
        .sort((a, b) => b.p.created_at.localeCompare(a.p.created_at));

      const chosenToRemove = [...toRemovePriorityA, ...toRemovePriorityB].slice(0, Math.round(undoQty));
      for (const { p, idx } of chosenToRemove) {
        const removedPiece: StockPiece = {
          ...p,
          status: 'REMOVED',
          sold_at: nowIso,
        };
        workingPieces[idx] = removedPiece;
        removedPieces.push(removedPiece);
        removedForThisVariant.push(removedPiece);
      }
    }

    const prevStock = variant ? Math.max(0, roundStockQuantity(variant.stock_quantity || 0, isGauge)) : 0;
    const updatedV = updatedVariantMap.get(returnedVariantId);
    reversedExchangeRestock = {
      variantId: returnedVariantId,
      sku: variant?.sku || rLog?.sku || '',
      productName: prod?.name || rLog?.product_name || variant?.sku || '',
      unit,
      quantity: undoQty,
      previousStock: prevStock,
      newStock: updatedV ? updatedV.stock_quantity : Math.max(0, roundStockQuantity(prevStock - undoQty, isGauge)),
      removedPieceUids: removedForThisVariant.map(p => p.uid),
    };
  }

  const updatedVariants = input.variants.map(v => updatedVariantMap.get(v.id) || v);

  // 3. Unlink exchanged_to_* metadata on original bill SALE logs when voiding an exchange bill
  const updatedOriginalSaleLogs: InventoryLog[] = [];
  if (isExchangeBill) {
    for (const l of mergedLogs) {
      if (
        l.type === 'SALE' &&
        normalizeReceiptCode(l.exchanged_to_receipt) === targetRec
      ) {
        const cleanedLog: InventoryLog = { ...l };
        delete cleanedLog.exchanged_to_receipt;
        delete cleanedLog.exchanged_to_sku;
        delete cleanedLog.exchanged_to_product_name;
        delete cleanedLog.exchanged_at;
        cleanedLog.notes = stripExchangeNoteTag(l.notes, targetRec);
        updatedOriginalSaleLogs.push(cleanedLog);
      }
    }
  }

  // 4. Identify linked DueRecords, SpecialCustomerTransactions, GeneralCustomerSaleRecords, DrawerTransactions, RetainedReceipt
  const matchedDues = input.dues.filter(d => normalizeReceiptCode(d.receipt_number) === targetRec);
  const removedDueIds = matchedDues.map(d => d.id);
  const clearedDueAmountBDT = matchedDues.reduce(
    (sum, d) => sum + Math.max(0, Math.round(d.due_amount_bdt || 0)),
    0
  );
  const clearedDuePaidBDT = matchedDues.reduce(
    (sum, d) => sum + Math.max(0, Math.round(d.paid_amount_bdt || 0)),
    0
  );

  const changedSpecialCustomers: SpecialCustomer[] = [];
  let removedSpecialTxCount = 0;
  const updatedSpecialCustomers = input.specialCustomers.map(sc => {
    const remainingTxs = sc.transactions.filter(
      tx => normalizeReceiptCode(tx.receipt_number) !== targetRec
    );
    if (remainingTxs.length === sc.transactions.length) return sc;
    removedSpecialTxCount += sc.transactions.length - remainingTxs.length;
    const updatedCustomer: SpecialCustomer = {
      ...sc,
      transactions: remainingTxs,
      updated_at: nowIso,
    };
    changedSpecialCustomers.push(updatedCustomer);
    return updatedCustomer;
  });

  const matchedGeneralSales = input.generalCustomerSales.filter(
    g => normalizeReceiptCode(g.receipt_number) === targetRec
  );
  const removedGeneralSaleIds = matchedGeneralSales.map(g => g.id);

  // Match automatic bill-linked drawer entries (Due collections & Exchange/Return cash refunds referencing #REC-XXXXXX)
  const receiptTokenRegex = new RegExp(
    `(^|[^A-Z0-9])${escapeRegExp(targetRec)}([^A-Z0-9]|$)`,
    'i'
  );
  const removedDrawerTransactionIds = input.drawerTransactions
    .filter(tx => {
      const notes = tx.notes || '';
      if (!receiptTokenRegex.test(notes)) return false;
      const category = tx.category || '';
      const recordedBy = tx.recorded_by || '';
      return /due collection|বাকি আদায়|customer refund|product exchange|রিটার্ন|এক্সচেঞ্জ/i.test(
        `${notes} ${category} ${recordedBy}`
      );
    })
    .map(tx => tx.id);

  const retainedMap = input.retainedReceipts || {};
  const retainedKeyMatch = Object.keys(retainedMap).find(
    k => normalizeReceiptCode(k) === targetRec
  );
  const removedReceiptCode = retainedKeyMatch || targetRec;

  // Summarize bill totals
  let billNetTotalBDT = 0;
  let billPaidBDT = 0;
  let billDueBDT = 0;
  let restoredUnits = 0;

  for (const sLog of saleLogs) {
    const isGauge = isVariantGauge(sLog.variant_id, sLog);
    const qty = Math.abs(roundStockQuantity(Number(sLog.change_amount) || 0, isGauge));
    restoredUnits = roundStockQuantity(restoredUnits + qty, isGauge || !Number.isInteger(restoredUnits));
    const v = variantMap.get(sLog.variant_id);
    const unitPrice = Math.max(0, Math.round(Number(sLog.retail_price ?? v?.price) || 0));
    const discount = Math.max(0, Math.round(Number(sLog.discount_amount) || 0));
    const exchangeCredit = Math.max(0, Math.round(Number(sLog.exchange_credit_bdt) || 0));
    const netBill = Math.max(0, Math.round(unitPrice * qty) - discount - exchangeCredit);
    billNetTotalBDT += netBill;
    const lineDue = Math.max(0, Math.round(Number(sLog.due_amount_bdt) || 0));
    const linePaid =
      typeof sLog.paid_amount_bdt === 'number'
        ? Math.max(0, Math.round(sLog.paid_amount_bdt))
        : Math.max(0, netBill - lineDue);
    billPaidBDT += linePaid;
    billDueBDT += lineDue;
  }

  const removedLogIds = [
    ...saleLogs.map(l => l.id),
    ...exchangeRestockLogs.map(l => l.id),
  ];

  return {
    valid: true,
    receiptNumber: targetRec,
    isExchangeBill,
    reversedExchangeOrigReceipt,
    summary: {
      lineCount: saleLogs.length,
      restoredUnits,
      billNetTotalBDT,
      billPaidBDT,
      billDueBDT,
      clearedDueCount: matchedDues.length,
      clearedDueAmountBDT,
      clearedDuePaidBDT,
      removedCustomerRecordsCount: removedSpecialTxCount + removedGeneralSaleIds.length,
      removedDrawerCount: removedDrawerTransactionIds.length,
      hasRetainedReceipt: Boolean(retainedKeyMatch),
      restoredPieceUids: restoredPieces.map(p => p.uid),
      mintedPieceUids: mintedPieces.map(p => p.uid),
      affectedItems,
      reversedExchangeRestock,
    },
    updatedVariants,
    variantDeltas,
    nextPieces: workingPieces,
    restoredPieces,
    mintedPieces,
    removedPieces,
    addedPieceUids,
    removedLogIds,
    updatedOriginalSaleLogs,
    removedDueIds,
    updatedSpecialCustomers,
    changedSpecialCustomers,
    removedGeneralSaleIds,
    removedDrawerTransactionIds,
    removedReceiptCode,
  };
}
