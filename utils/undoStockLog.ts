import {
  DefectedItemRecord,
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
import {
  getReturnLogQuantity,
  isDueCollectionDrawerTransaction,
  isExchangeInventoryLog,
  isReturnCreditPaymentEntry,
  isReturnInventoryLog,
  normalizeReceiptCode,
} from './ledger';
import { mintStockPieces } from './pieceUid';
import { extractReceiptNumber } from './securityGuards';
import { formatUnitQuantity, isGaugeParentCategory, roundStockQuantity } from './units';

export type UndoStockLogKind =
  | 'RESTOCK'
  | 'RETURN_RESELLABLE'
  | 'RETURN_DEFECTED'
  | 'ADJUSTMENT_INCREASE'
  | 'ADJUSTMENT_DECREASE'
  | 'ADJUSTMENT_ZERO'
  | 'LEGACY_SALE_NO_RECEIPT';

export type UndoStockLogBlockReason =
  | 'OWNER_ONLY'
  | 'LOG_NOT_FOUND'
  | 'USE_CANCEL_BILL_FOR_SALE'
  | 'USE_CANCEL_BILL_FOR_EXCHANGE'
  | 'VARIANT_NOT_FOUND'
  | 'INSUFFICIENT_STOCK_TO_UNDO'
  | 'PIECES_ALREADY_SOLD';

export interface PlanUndoStockLogInput {
  log: InventoryLog | null | undefined;
  isOwnerAdmin: boolean;
  variants: Variant[];
  products: Product[];
  stockPieces: StockPiece[];
  drawerTransactions: DrawerTransaction[];
  defectedItems: DefectedItemRecord[];
  dues: DueRecord[];
  specialCustomers: SpecialCustomer[];
  generalCustomerSales: GeneralCustomerSaleRecord[];
  usedUids?: Set<string>;
  nowIso?: string;
}

export interface UndoStockLogPlan {
  valid: boolean;
  reason?: UndoStockLogBlockReason;
  errorMessageEn?: string;
  errorMessageBn?: string;
  logId: string;
  kind: UndoStockLogKind;
  exchangeRefReceipt?: string;
  receiptNumber?: string;
  summary: {
    variantId: string;
    sku: string;
    productName: string;
    unit?: StockUnit;
    size: string;
    color: string;
    originalChangeAmount: number;
    stockDelta: number;
    previousStock: number;
    newStock: number;
    removedPieceUids: string[];
    restoredPieceUids: string[];
    mintedPieceUids: string[];
    removedDrawerAmountBDT: number;
    removedDrawerCount: number;
    removedDefectedCount: number;
    removedDefectedUnits: number;
    restoredDueAmountBDT: number;
    restoredDuePaidBDT: number;
    updatedCustomerLedgersCount: number;
  };
  updatedVariants: Variant[];
  variantDelta?: { variantId: string; delta: number; newStock: number; updatedAt: string };
  nextPieces: StockPiece[];
  restoredPieces: StockPiece[];
  mintedPieces: StockPiece[];
  removedPieces: StockPiece[];
  addedPieceUids: string[];
  removedLogIds: string[];
  removedDrawerTransactionIds: string[];
  removedDefectedItemIds: string[];
  updatedDue?: DueRecord;
  changedSpecialCustomers: SpecialCustomer[];
  updatedSpecialCustomers: SpecialCustomer[];
  changedGeneralSales: GeneralCustomerSaleRecord[];
  updatedGeneralCustomerSales: GeneralCustomerSaleRecord[];
}

const escapeRegExp = (str: string): string => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const restorePieceToInStock = (piece: StockPiece): StockPiece => ({
  uid: piece.uid,
  variant_id: piece.variant_id,
  product_id: piece.product_id,
  sku: piece.sku,
  status: 'IN_STOCK',
  source: piece.source,
  batch_id: piece.batch_id,
  created_at: piece.created_at,
});

const stripMatchingReturnLedgerTag = (
  notes: string | undefined,
  qty: number,
  cashRefundBDT: number,
  waivedDueBDT: number
): string | undefined => {
  if (!notes) return notes;
  const parts: string[] = [];
  if (cashRefundBDT > 0) parts.push(`Refund -৳${cashRefundBDT}`);
  if (waivedDueBDT > 0) parts.push(`Due Credit -৳${waivedDueBDT}`);
  const qtyStr = Number.isInteger(qty) ? String(qty) : qty.toFixed(4).replace(/\.?0+$/, '');
  const gaugeEnLabel = formatUnitQuantity(qty, 'GAUGE', 'en');
  const exactTag = `[Returned ${qty} pc${qty > 1 ? 's' : ''}${parts.length > 0 ? ` · ${parts.join(' · ')}` : ''}]`;
  let cleaned = notes.replace(
    new RegExp(`\\s*·?\\s*${escapeRegExp(exactTag)}`, 'gi'),
    ''
  );
  if (cleaned === notes) {
    cleaned = notes.replace(
      new RegExp(
        `\\s*·?\\s*\\[Returned (?:${escapeRegExp(gaugeEnLabel)}|${escapeRegExp(qtyStr)}\\s*(?:pcs?|gauge|gaj|gira|গজ|গিরা))[^\\]]*\\]`,
        'gi'
      ),
      ''
    );
  }
  const trimmed = cleaned.replace(/\s*·\s*$/, '').trim();
  return trimmed || undefined;
};

const parseDrawerPaidAmountFromNotes = (notes?: string): number => {
  if (!notes) return 0;
  const match = notes.match(
    /(?:ক্যাশ ড্রয়ার থেকে পরিশোধ|paid from cash drawer|ক্যাশ ড্রয়ার থেকে ফেরত|নগদ ফেরত|refunded[^:]*)\s*:?\s*\(?-?৳?([\d,]+)\)?/i
  );
  if (!match) return 0;
  return Math.max(0, Math.round(Number(match[1].replace(/,/g, '')) || 0));
};

const parseWaivedDueFromNotes = (notes?: string): number => {
  if (!notes) return 0;
  const match = notes.match(/(?:বাকি মওকুফ|due credit)\s*-?৳?([\d,]+)/i);
  if (!match) return 0;
  return Math.max(0, Math.round(Number(match[1].replace(/,/g, '')) || 0));
};

const buildBlockedPlan = (
  reason: UndoStockLogBlockReason,
  log: InventoryLog | null | undefined,
  errorMessageEn: string,
  errorMessageBn: string,
  extra?: Partial<Pick<UndoStockLogPlan, 'exchangeRefReceipt' | 'receiptNumber' | 'kind'>>
): UndoStockLogPlan => ({
  valid: false,
  reason,
  errorMessageEn,
  errorMessageBn,
  logId: log?.id || '',
  kind: extra?.kind || 'ADJUSTMENT_ZERO',
  exchangeRefReceipt: extra?.exchangeRefReceipt,
  receiptNumber: extra?.receiptNumber,
  summary: {
    variantId: log?.variant_id || '',
    sku: log?.sku || '',
    productName: log?.product_name || log?.sku || '',
    size: log?.size || '—',
    color: log?.color || '—',
    originalChangeAmount: log?.change_amount || 0,
    stockDelta: 0,
    previousStock: 0,
    newStock: 0,
    removedPieceUids: [],
    restoredPieceUids: [],
    mintedPieceUids: [],
    removedDrawerAmountBDT: 0,
    removedDrawerCount: 0,
    removedDefectedCount: 0,
    removedDefectedUnits: 0,
    restoredDueAmountBDT: 0,
    restoredDuePaidBDT: 0,
    updatedCustomerLedgersCount: 0,
  },
  updatedVariants: [],
  nextPieces: [],
  restoredPieces: [],
  mintedPieces: [],
  removedPieces: [],
  addedPieceUids: [],
  removedLogIds: [],
  removedDrawerTransactionIds: [],
  removedDefectedItemIds: [],
  changedSpecialCustomers: [],
  updatedSpecialCustomers: [],
  changedGeneralSales: [],
  updatedGeneralCustomerSales: [],
});

/**
 * Pure planner for Owner-Only Undo of any stock change log (Restock, Return, Manual Adjustment, Legacy un-receipted Sale).
 * Sale bills with receipt numbers and One-Step Exchange bills are routed to `planVoidSaleBill` for atomic bill voiding.
 */
export function planUndoStockLog(input: PlanUndoStockLogInput): UndoStockLogPlan {
  const nowIso = input.nowIso || new Date().toISOString();
  const log = input.log;

  if (!input.isOwnerAdmin) {
    return buildBlockedPlan(
      'OWNER_ONLY',
      log,
      'Only Store Owner can undo stock changes.',
      'শুধুমাত্র স্টোর মালিক (Owner) স্টক পরিবর্তন বাতিল করতে পারবেন।'
    );
  }

  if (!log || !log.id) {
    return buildBlockedPlan(
      'LOG_NOT_FOUND',
      log,
      'Stock change record not found.',
      'স্টক পরিবর্তনের তথ্য পাওয়া যায়নি।'
    );
  }

  const receiptNumber =
    normalizeReceiptCode(log.receipt_number || extractReceiptNumber(log.notes)) || undefined;
  const isReturn = isReturnInventoryLog(log);
  const isExchange = isExchangeInventoryLog(log);

  if (log.type === 'SALE' && receiptNumber) {
    return buildBlockedPlan(
      'USE_CANCEL_BILL_FOR_SALE',
      log,
      `Use "Cancel Bill" to void sale bill #${receiptNumber}.`,
      `বিক্রয় বিল #${receiptNumber} বাতিল করতে "বিল বাতিল" ব্যবহার করুন।`,
      { receiptNumber }
    );
  }

  if (isExchange && isReturn) {
    const exRec = normalizeReceiptCode(log.exchange_ref_receipt) || undefined;
    return buildBlockedPlan(
      'USE_CANCEL_BILL_FOR_EXCHANGE',
      log,
      exRec
        ? `This return is part of exchange #${exRec}. Cancel exchange #${exRec} to reverse both sides together.`
        : 'Exchange returns must be cancelled from the linked exchange bill.',
      exRec
        ? `এই রিটার্নটি এক্সচেঞ্জ বিল #${exRec}-এর অংশ। উভয় দিক একসাথে বাতিল করতে #${exRec} বিল বাতিল করুন।`
        : 'এক্সচেঞ্জ রিটার্ন বাতিল করতে মূল এক্সচেঞ্জ বিল বাতিল করুন।',
      { exchangeRefReceipt: exRec, receiptNumber }
    );
  }

  const variant = input.variants.find(
    v => v.id === log.variant_id || (log.sku && v.sku.trim().toUpperCase() === log.sku.trim().toUpperCase())
  );
  const prod = variant
    ? input.products.find(p => p.id === variant.product_id)
    : input.products.find(p => p.id === log.product_id);

  const isGauge = isGaugeParentCategory(prod?.parent_category) || log.unit === 'GAUGE';
  const unit: StockUnit = isGauge ? 'GAUGE' : 'PIECE';
  const isDefectedReturn = isReturn && log.is_defected === true;
  const changeAmount = roundStockQuantity(Number(log.change_amount) || 0, isGauge);

  let kind: UndoStockLogKind = 'ADJUSTMENT_ZERO';
  let stockDelta = 0;

  if (isDefectedReturn) {
    kind = 'RETURN_DEFECTED';
    stockDelta = 0;
  } else if (isReturn) {
    kind = 'RETURN_RESELLABLE';
    stockDelta = roundStockQuantity(-Math.max(0, changeAmount), isGauge);
  } else if (log.type === 'RESTOCK') {
    kind = 'RESTOCK';
    stockDelta = roundStockQuantity(-Math.max(0, changeAmount), isGauge);
  } else if (log.type === 'SALE') {
    kind = 'LEGACY_SALE_NO_RECEIPT';
    stockDelta = roundStockQuantity(Math.abs(changeAmount), isGauge);
  } else if (changeAmount > 0) {
    kind = 'ADJUSTMENT_INCREASE';
    stockDelta = roundStockQuantity(-changeAmount, isGauge);
  } else if (changeAmount < 0) {
    kind = 'ADJUSTMENT_DECREASE';
    stockDelta = roundStockQuantity(Math.abs(changeAmount), isGauge);
  } else {
    kind = 'ADJUSTMENT_ZERO';
    stockDelta = 0;
  }

  // Non-defected logs must still have their variant present to reverse stock safely
  if (!isDefectedReturn && !variant) {
    return buildBlockedPlan(
      'VARIANT_NOT_FOUND',
      log,
      `Variant ${log.sku} no longer exists in catalog, so this stock change cannot be reversed.`,
      `ভ্যারিয়েন্ট ${log.sku} ক্যাটালগ থেকে মুছে ফেলা হয়েছে, তাই এই স্টক পরিবর্তন পূর্বাবস্থায় ফেরানো সম্ভব নয়।`,
      { kind, receiptNumber }
    );
  }

  const currentStock = variant ? Math.max(0, roundStockQuantity(variant.stock_quantity || 0, isGauge)) : 0;

  // Verify sufficient stock if undoing an increase (restock / resellable return / +adjustment)
  if (stockDelta < 0) {
    const neededToRemove = Math.abs(stockDelta);
    if (currentStock + 0.0001 < neededToRemove) {
      return buildBlockedPlan(
        'INSUFFICIENT_STOCK_TO_UNDO',
        log,
        `Cannot undo: ${variant!.sku} only has ${formatUnitQuantity(currentStock, unit, 'en')} in stock, but ${formatUnitQuantity(neededToRemove, unit, 'en')} must be removed.`,
        `বাতিল করা যাবে না: ${variant!.sku}-এর বর্তমান স্টক ${formatUnitQuantity(currentStock, unit, 'bn')}, কিন্তু ${formatUnitQuantity(neededToRemove, unit, 'bn')} কমাতে হবে।`,
        { kind, receiptNumber }
      );
    }
  }

  // Clone working pieces & used UIDs
  const workingPieces: StockPiece[] = input.stockPieces.map(p => ({ ...p }));
  const nextUsedUids = new Set<string>(input.usedUids ? Array.from(input.usedUids) : []);
  workingPieces.forEach(p => {
    if (p.uid) nextUsedUids.add(p.uid.trim().toUpperCase());
  });

  const explicitLogUids = !isGauge && Array.isArray(log.piece_uids)
    ? Array.from(new Set(log.piece_uids.map(u => (u || '').trim().toUpperCase()).filter(Boolean)))
    : [];
  const explicitUidSet = new Set(explicitLogUids);

  // If undoing a stock-adding event, check that none of its minted/returned pieces were already SOLD
  if (!isGauge && stockDelta < 0 && explicitUidSet.size > 0) {
    const soldFromBatch = workingPieces.filter(
      p => explicitUidSet.has((p.uid || '').trim().toUpperCase()) && p.status === 'SOLD'
    );
    if (soldFromBatch.length > 0) {
      const sampleUids = soldFromBatch.slice(0, 3).map(p => p.uid).join(', ');
      return buildBlockedPlan(
        'PIECES_ALREADY_SOLD',
        log,
        `Cannot undo: ${soldFromBatch.length} piece(s) from this batch (${sampleUids}) have already been sold. Cancel their sale bill first.`,
        `বাতিল করা যাবে না: এই ব্যাচের ${soldFromBatch.length}টি পিস (${sampleUids}) ইতিমধ্যেই বিক্রি হয়ে গেছে। আগে বিক্রয় বিল বাতিল করুন।`,
        { kind, receiptNumber }
      );
    }
  }

  const nextStock = variant ? Math.max(0, roundStockQuantity(currentStock + stockDelta, isGauge)) : 0;
  const restoredPieces: StockPiece[] = [];
  const mintedPieces: StockPiece[] = [];
  const removedPieces: StockPiece[] = [];
  const addedPieceUids: string[] = [];

  if (variant && !isGauge && stockDelta < 0) {
    const removeCount = Math.round(Math.abs(stockDelta));
    const activeForVariant = workingPieces
      .map((p, idx) => ({ p, idx }))
      .filter(({ p }) => p.variant_id === variant.id && p.status === 'IN_STOCK');

    const priorityA = activeForVariant.filter(({ p }) =>
      explicitUidSet.has((p.uid || '').trim().toUpperCase())
    );
    const seenIdx = new Set(priorityA.map(c => c.idx));
    const priorityB = activeForVariant
      .filter(({ idx }) => !seenIdx.has(idx))
      .sort((a, b) => (b.p.created_at || '').localeCompare(a.p.created_at || ''));

    const chosenToRemove = [...priorityA, ...priorityB].slice(0, removeCount);
    for (const { p, idx } of chosenToRemove) {
      const removedPiece: StockPiece = {
        ...p,
        status: 'REMOVED',
        sold_at: nowIso,
      };
      workingPieces[idx] = removedPiece;
      removedPieces.push(removedPiece);
    }
  } else if (variant && !isGauge && stockDelta > 0) {
    const existingInStockCount = workingPieces.filter(
      p => p.variant_id === variant.id && p.status === 'IN_STOCK'
    ).length;
    const roomToRestore = Math.min(Math.round(stockDelta), Math.max(0, Math.round(nextStock) - existingInStockCount));

    const priorityA = workingPieces
      .map((p, idx) => ({ p, idx }))
      .filter(
        ({ p }) =>
          p.status !== 'IN_STOCK' &&
          explicitUidSet.has((p.uid || '').trim().toUpperCase())
      );
    const seenIdx = new Set(priorityA.map(c => c.idx));
    const priorityB = workingPieces
      .map((p, idx) => ({ p, idx }))
      .filter(
        ({ p, idx }) =>
          !seenIdx.has(idx) &&
          p.variant_id === variant.id &&
          p.status === 'REMOVED'
      )
      .sort((a, b) => (b.p.sold_at || b.p.created_at || '').localeCompare(a.p.sold_at || a.p.created_at || ''));

    const chosenToRestore = [...priorityA, ...priorityB].slice(0, roomToRestore);
    for (const { p, idx } of chosenToRestore) {
      const cleanRestored = restorePieceToInStock(p);
      workingPieces[idx] = cleanRestored;
      restoredPieces.push(cleanRestored);
    }

    const afterRestoreInStock = existingInStockCount + restoredPieces.length;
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
        addedPieceUids.push(mp.uid);
      });
    }
  }

  const updatedVariants = variant
    ? input.variants.map(v =>
        v.id === variant.id
          ? { ...v, stock_quantity: nextStock, updated_at: nowIso }
          : v
      )
    : input.variants;

  const variantDelta =
    variant && stockDelta !== 0
      ? {
          variantId: variant.id,
          delta: stockDelta,
          newStock: nextStock,
          updatedAt: nowIso,
        }
      : undefined;

  // Match any linked Cash Drawer expense (Restock "Paid from Cash Drawer" OR Return "Customer Refund")
  const logTime = new Date(log.created_at).getTime();
  const isPaidRestockDrawer =
    kind === 'RESTOCK' && /paid from cash drawer|ক্যাশ ড্রয়ার থেকে পরিশোধ/i.test(log.notes || '');
  const expectedRefundAmount = Math.max(0, Math.round(Number(log.refund_amount_bdt) || 0));
  const expectedNoteAmount = parseDrawerPaidAmountFromNotes(log.notes);

  let matchedDrawerTx: DrawerTransaction | undefined;
  if (isPaidRestockDrawer || (isReturn && (expectedRefundAmount > 0 || expectedNoteAmount > 0))) {
    const candidates = input.drawerTransactions
      .filter(dt => {
        if (!dt || dt.type !== 'EXPENSE') return false;
        if (isDueCollectionDrawerTransaction(dt)) return false;
        const dtTime = new Date(dt.created_at).getTime();
        if (isNaN(logTime) || isNaN(dtTime) || Math.abs(logTime - dtTime) > 120_000) return false;

        const dtNotesUpper = (dt.notes || '').toUpperCase();
        const skuUpper = (log.sku || '').trim().toUpperCase();

        if (isPaidRestockDrawer) {
          const isRestockCat =
            dt.category === 'Stock Purchase' ||
            /মাল রিসিভ|stock intake/i.test(`${dt.notes || ''} ${dt.recorded_by || ''}`);
          if (!isRestockCat) return false;
          if (skuUpper && !dtNotesUpper.includes(skuUpper)) return false;
          if (expectedNoteAmount > 0 && Math.round(dt.amount_bdt || 0) !== expectedNoteAmount) return false;
          return true;
        }

        // Customer return refund drawer expense
        const isRefundCat =
          dt.category === 'Customer Refund' ||
          /product return refund|customer return/i.test(`${dt.notes || ''} ${dt.recorded_by || ''}`);
        if (!isRefundCat) return false;
        if (receiptNumber && !dtNotesUpper.includes(receiptNumber)) return false;
        if (skuUpper && !dtNotesUpper.includes(skuUpper)) return false;
        const targetAmt = expectedRefundAmount || expectedNoteAmount;
        if (targetAmt > 0 && Math.round(dt.amount_bdt || 0) !== targetAmt) return false;
        return true;
      })
      .sort(
        (a, b) =>
          Math.abs(new Date(a.created_at).getTime() - logTime) -
          Math.abs(new Date(b.created_at).getTime() - logTime)
      );
    matchedDrawerTx = candidates[0];
  }

  const removedDrawerTransactionIds = matchedDrawerTx ? [matchedDrawerTx.id] : [];
  const removedDrawerAmountBDT = matchedDrawerTx ? Math.max(0, Math.round(matchedDrawerTx.amount_bdt || 0)) : 0;

  // Match any linked DefectedItemRecord for defected returns
  let matchedDefectedItem: DefectedItemRecord | undefined;
  const returnQty = isReturn ? getReturnLogQuantity(log) : 0;
  if (isDefectedReturn && returnQty > 0) {
    const defCandidates = input.defectedItems
      .filter(item => {
        if (!item) return false;
        const sameVariant =
          item.variant_id === log.variant_id ||
          (log.sku && item.sku.trim().toUpperCase() === log.sku.trim().toUpperCase());
        if (!sameVariant) return false;
        if (Math.abs(roundStockQuantity(item.quantity || 0, true) - roundStockQuantity(returnQty, true)) > 0.005) return false;
        if (receiptNumber && item.notes && !item.notes.toUpperCase().includes(receiptNumber)) {
          return false;
        }
        const itemTime = new Date(item.created_at).getTime();
        return !isNaN(logTime) && !isNaN(itemTime) && Math.abs(logTime - itemTime) <= 120_000;
      })
      .sort(
        (a, b) =>
          Math.abs(new Date(a.created_at).getTime() - logTime) -
          Math.abs(new Date(b.created_at).getTime() - logTime)
      );
    matchedDefectedItem = defCandidates[0];
  }
  const removedDefectedItemIds = matchedDefectedItem ? [matchedDefectedItem.id] : [];
  const removedDefectedUnits = matchedDefectedItem ? Math.max(0, roundStockQuantity(matchedDefectedItem.quantity || 0, isGauge)) : 0;

  // Reverse any linked DueRecord & customer ledger impact if undoing a customer return with a receipt
  const cashRefundBDT = isReturn ? Math.max(expectedRefundAmount, removedDrawerAmountBDT) : 0;
  const matchedDue =
    isReturn && receiptNumber
      ? input.dues.find(d => normalizeReceiptCode(d.receipt_number) === receiptNumber)
      : undefined;

  let matchedReturnCreditPayment =
    matchedDue && Array.isArray(matchedDue.payments)
      ? matchedDue.payments
          .filter(p => isReturnCreditPaymentEntry(p))
          .sort((a, b) => {
            const ta = new Date(a.paid_at || 0).getTime();
            const tb = new Date(b.paid_at || 0).getTime();
            if (isNaN(logTime)) return 0;
            return Math.abs(ta - logTime) - Math.abs(tb - logTime);
          })
          .find(p => {
            const pt = new Date(p.paid_at || 0).getTime();
            if (isNaN(logTime) || isNaN(pt)) return true;
            const unitQtyEn = formatUnitQuantity(returnQty, unit, 'en');
            return (
              Math.abs(pt - logTime) <= 120_000 ||
              (p.notes || '').includes(`(-${returnQty} pc`) ||
              (p.notes || '').includes(`(-${returnQty} gauge`) ||
              (p.notes || '').includes(`(-${unitQtyEn})`)
            );
          })
      : undefined;

  // Fallback: if single return credit entry exists on due record & note says বাকি মওকুফ
  const parsedNoteWaived = isReturn ? parseWaivedDueFromNotes(log.notes) : 0;
  if (!matchedReturnCreditPayment && matchedDue && parsedNoteWaived > 0 && Array.isArray(matchedDue.payments)) {
    matchedReturnCreditPayment = matchedDue.payments.find(
      p => isReturnCreditPaymentEntry(p) && Math.round(p.amount || 0) === parsedNoteWaived
    );
  }

  const waivedDueBDT = matchedReturnCreditPayment
    ? Math.max(0, Math.round(matchedReturnCreditPayment.amount || 0))
    : parsedNoteWaived;

  let updatedDue: DueRecord | undefined;
  let restoredDueAmountBDT = 0;
  let restoredDuePaidBDT = 0;

  if (matchedDue && (waivedDueBDT > 0 || cashRefundBDT > 0 || matchedReturnCreditPayment)) {
    const nextPayments = matchedReturnCreditPayment
      ? (matchedDue.payments || []).filter(p => p.id !== matchedReturnCreditPayment!.id)
      : matchedDue.payments || [];
    const nextPaid = Math.max(0, Math.round((matchedDue.paid_amount_bdt || 0) + cashRefundBDT));
    const nextDue = Math.max(0, Math.round((matchedDue.due_amount_bdt || 0) + waivedDueBDT));
    const nextInitialDue = Math.max(
      nextDue,
      Math.round((matchedDue.initial_due_bdt ?? matchedDue.due_amount_bdt ?? 0) + waivedDueBDT)
    );
    const nextTotalBill = Math.max(
      nextPaid + nextDue,
      Math.round((matchedDue.total_bill_bdt || 0) + cashRefundBDT + waivedDueBDT)
    );
    const nextStatus: DueRecord['status'] =
      nextDue === 0 ? 'PAID' : nextPaid > 0 ? 'PARTIAL' : 'PENDING';

    updatedDue = {
      ...matchedDue,
      total_bill_bdt: nextTotalBill,
      paid_amount_bdt: nextPaid,
      due_amount_bdt: nextDue,
      initial_due_bdt: nextInitialDue,
      status: nextStatus,
      payments: nextPayments,
      updated_at: nowIso,
    };
    restoredDueAmountBDT = Math.max(0, nextDue - Math.round(matchedDue.due_amount_bdt || 0));
    restoredDuePaidBDT = Math.max(0, nextPaid - Math.round(matchedDue.paid_amount_bdt || 0));
  }

  const changedSpecialCustomers: SpecialCustomer[] = [];
  const updatedSpecialCustomers = input.specialCustomers.map(sc => {
    if (!isReturn || !receiptNumber || (cashRefundBDT <= 0 && waivedDueBDT <= 0)) return sc;
    let modified = false;
    const nextTxs = sc.transactions.map(tx => {
      if (normalizeReceiptCode(tx.receipt_number) !== receiptNumber) return tx;
      modified = true;
      const nextPaid = updatedDue
        ? updatedDue.paid_amount_bdt
        : Math.max(0, Math.round((tx.paid_amount_bdt || 0) + cashRefundBDT));
      const nextDue = updatedDue
        ? updatedDue.due_amount_bdt
        : Math.max(0, Math.round((tx.due_amount_bdt || 0) + waivedDueBDT));
      const nextBill = updatedDue
        ? updatedDue.total_bill_bdt
        : Math.max(nextPaid + nextDue, Math.round((tx.total_bill_bdt || 0) + cashRefundBDT + waivedDueBDT));
      return {
        ...tx,
        total_bill_bdt: nextBill,
        paid_amount_bdt: nextPaid,
        due_amount_bdt: nextDue,
        notes: stripMatchingReturnLedgerTag(tx.notes, returnQty, cashRefundBDT, waivedDueBDT),
      };
    });
    if (!modified) return sc;
    const nextCustomer: SpecialCustomer = {
      ...sc,
      transactions: nextTxs,
      updated_at: nowIso,
    };
    changedSpecialCustomers.push(nextCustomer);
    return nextCustomer;
  });

  const changedGeneralSales: GeneralCustomerSaleRecord[] = [];
  const updatedGeneralCustomerSales = input.generalCustomerSales.map(g => {
    if (!isReturn || !receiptNumber || (cashRefundBDT <= 0 && waivedDueBDT <= 0)) return g;
    if (normalizeReceiptCode(g.receipt_number) !== receiptNumber) return g;
    const nextPaid = updatedDue
      ? updatedDue.paid_amount_bdt
      : Math.max(0, Math.round((g.paid_amount_bdt || 0) + cashRefundBDT));
    const nextDue = updatedDue
      ? updatedDue.due_amount_bdt
      : Math.max(0, Math.round((g.due_amount_bdt || 0) + waivedDueBDT));
    const nextBill = updatedDue
      ? updatedDue.total_bill_bdt
      : Math.max(nextPaid + nextDue, Math.round((g.total_bill_bdt || 0) + cashRefundBDT + waivedDueBDT));
    const nextG: GeneralCustomerSaleRecord = {
      ...g,
      total_bill_bdt: nextBill,
      paid_amount_bdt: nextPaid,
      due_amount_bdt: nextDue,
    };
    changedGeneralSales.push(nextG);
    return nextG;
  });

  return {
    valid: true,
    logId: log.id,
    kind,
    receiptNumber,
    summary: {
      variantId: variant?.id || log.variant_id,
      sku: variant?.sku || log.sku,
      productName: prod?.name || log.product_name || variant?.sku || log.sku,
      unit,
      size: variant?.size || log.size || '—',
      color: variant?.color || log.color || '—',
      originalChangeAmount: changeAmount,
      stockDelta,
      previousStock: currentStock,
      newStock: nextStock,
      removedPieceUids: removedPieces.map(p => p.uid),
      restoredPieceUids: restoredPieces.map(p => p.uid),
      mintedPieceUids: mintedPieces.map(p => p.uid),
      removedDrawerAmountBDT,
      removedDrawerCount: removedDrawerTransactionIds.length,
      removedDefectedCount: removedDefectedItemIds.length,
      removedDefectedUnits,
      restoredDueAmountBDT,
      restoredDuePaidBDT,
      updatedCustomerLedgersCount: changedSpecialCustomers.length + changedGeneralSales.length,
    },
    updatedVariants,
    variantDelta,
    nextPieces: workingPieces,
    restoredPieces,
    mintedPieces,
    removedPieces,
    addedPieceUids,
    removedLogIds: [log.id],
    removedDrawerTransactionIds,
    removedDefectedItemIds,
    updatedDue,
    changedSpecialCustomers,
    updatedSpecialCustomers,
    changedGeneralSales,
    updatedGeneralCustomerSales,
  };
}
