import { DueRecord, PaymentMethod, StockUnit } from '../types/inventory';
import { computeReturnRefundBounds } from './ledger';
import { getMaxAllowedDiscountBDT } from './securityGuards';
import { formatStockQuantity, formatUnitQuantity, roundStockQuantity } from './units';

export interface ExchangeFinancialInput {
  returnedUnitCreditBDT: number;
  returnQuantity: number;
  returnedUnit?: StockUnit;
  replacementUnitPriceBDT: number;
  replacementQuantity: number;
  replacementUnit?: StockUnit;
  discountInputBDT: number;
  dueInputBDT: number;
  refundSurplusFromDrawer: boolean;
  isOwnerAdmin: boolean;
  linkedDue?: Pick<DueRecord, 'paid_amount_bdt' | 'due_amount_bdt'> | null;
  priorExchangeCreditBDT?: number;
}

export interface ExchangeFinancialResult {
  returnQuantity: number;
  replacementQuantity: number;
  returnedCreditBDT: number;
  replacementGrossBDT: number;
  maxAllowedDiscountBDT: number;
  discountExceedsStaffCap: boolean;
  safeDiscountBDT: number;
  replacementNetBDT: number;
  /** Signed difference: >0 customer pays more, 0 even swap, <0 customer has surplus credit */
  netDifferenceBDT: number;
  /** Exchange credit applied directly against the new replacement item */
  appliedExchangeCreditBDT: number;
  /** Positive payable balance customer owes after applying returned item credit (0 for even/downgrade) */
  payableDifferenceBDT: number;
  /** Due amount placed on the payable difference (only when payableDifferenceBDT > 0) */
  safeDueBDT: number;
  /** Immediate cash/MFS/card collected at exchange counter */
  paidNowBDT: number;
  /** Positive surplus credit when replacement is cheaper than returned item */
  surplusCreditBDT: number;
  /** Portion of surplus credit that offsets an open due on the original bill */
  surplusDueWaivedBDT: number;
  /** Maximum safe cash refund allowed for the surplus credit */
  maxSafeCashRefundBDT: number;
  /** Actual cash refund disbursed from shop Cash Drawer for downgrade surplus */
  actualCashRefundBDT: number;
  /** Outcome mode for clear UI & audit reporting */
  outcome: 'UPGRADE' | 'EVEN' | 'DOWNGRADE';
}

/**
 * Pure, deterministic financial calculator for One-Step Garment Exchange.
 * Guarantees:
 * - Discounts up to 100% of replacement gross are supported for all operators
 * - Exchange credit offsets replacement net value first
 * - Upgrade difference supports partial/full Due + immediate Paid Now
 * - Downgrade surplus waives open original-bill due first before capping Cash Drawer refund
 */
export function calculateExchangeFinancials(
  input: ExchangeFinancialInput
): ExchangeFinancialResult {
  const retIsGauge = input.returnedUnit === 'GAUGE' || !Number.isInteger(Number(input.returnQuantity));
  const repIsGauge = input.replacementUnit === 'GAUGE' || !Number.isInteger(Number(input.replacementQuantity));
  const returnQuantity = Math.max(
    retIsGauge ? 0.01 : 1,
    roundStockQuantity(Number(input.returnQuantity) || 1, retIsGauge)
  );
  const replacementQuantity = Math.max(
    repIsGauge ? 0.01 : 1,
    roundStockQuantity(Number(input.replacementQuantity) || 1, repIsGauge)
  );
  const returnedUnitCredit = Math.max(0, Math.round(Number(input.returnedUnitCreditBDT) || 0));
  const replacementUnitPrice = Math.max(0, Math.round(Number(input.replacementUnitPriceBDT) || 0));

  const returnedCreditBDT = Math.round(returnedUnitCredit * returnQuantity);
  const replacementGrossBDT = Math.round(replacementUnitPrice * replacementQuantity);

  const rawDiscount = Math.max(0, Math.round(Number(input.discountInputBDT) || 0));
  const maxAllowedDiscountBDT = getMaxAllowedDiscountBDT(replacementGrossBDT, input.isOwnerAdmin);
  const discountExceedsStaffCap = false;
  const safeDiscountBDT = Math.min(rawDiscount, maxAllowedDiscountBDT, replacementGrossBDT);

  const replacementNetBDT = Math.max(0, replacementGrossBDT - safeDiscountBDT);
  const netDifferenceBDT = replacementNetBDT - returnedCreditBDT;
  const appliedExchangeCreditBDT = Math.min(replacementNetBDT, returnedCreditBDT);

  if (netDifferenceBDT > 0) {
    const payableDifferenceBDT = netDifferenceBDT;
    const rawDue = Math.max(0, Math.round(Number(input.dueInputBDT) || 0));
    const safeDueBDT = Math.min(payableDifferenceBDT, rawDue);
    const paidNowBDT = Math.max(0, payableDifferenceBDT - safeDueBDT);

    return {
      returnQuantity,
      replacementQuantity,
      returnedCreditBDT,
      replacementGrossBDT,
      maxAllowedDiscountBDT,
      discountExceedsStaffCap,
      safeDiscountBDT,
      replacementNetBDT,
      netDifferenceBDT,
      appliedExchangeCreditBDT,
      payableDifferenceBDT,
      safeDueBDT,
      paidNowBDT,
      surplusCreditBDT: 0,
      surplusDueWaivedBDT: 0,
      maxSafeCashRefundBDT: 0,
      actualCashRefundBDT: 0,
      outcome: 'UPGRADE',
    };
  }

  if (netDifferenceBDT < 0) {
    const surplusCreditBDT = Math.abs(netDifferenceBDT);
    const priorCredit = Math.max(0, Math.round(input.priorExchangeCreditBDT || 0));
    const refundBounds = computeReturnRefundBounds({
      returnedValueBDT: surplusCreditBDT,
      linkedDue: input.linkedDue,
      exchangeCreditBDT: priorCredit,
    });

    const maxSafeCashRefundBDT = input.linkedDue
      ? Math.min(
          refundBounds.maxCashRefundBDT,
          Math.max(0, Math.round(input.linkedDue.paid_amount_bdt || 0)) + priorCredit
        )
      : surplusCreditBDT;

    const actualCashRefundBDT = input.refundSurplusFromDrawer
      ? Math.min(maxSafeCashRefundBDT, refundBounds.recommendedCashRefundBDT)
      : 0;

    const openDueBDT = input.linkedDue
      ? Math.max(0, Math.round(input.linkedDue.due_amount_bdt || 0))
      : 0;
    const surplusDueWaivedBDT = Math.min(
      openDueBDT,
      Math.max(0, surplusCreditBDT - actualCashRefundBDT)
    );

    return {
      returnQuantity,
      replacementQuantity,
      returnedCreditBDT,
      replacementGrossBDT,
      maxAllowedDiscountBDT,
      discountExceedsStaffCap,
      safeDiscountBDT,
      replacementNetBDT,
      netDifferenceBDT,
      appliedExchangeCreditBDT,
      payableDifferenceBDT: 0,
      safeDueBDT: 0,
      paidNowBDT: 0,
      surplusCreditBDT,
      surplusDueWaivedBDT,
      maxSafeCashRefundBDT,
      actualCashRefundBDT,
      outcome: 'DOWNGRADE',
    };
  }

  return {
    returnQuantity,
    replacementQuantity,
    returnedCreditBDT,
    replacementGrossBDT,
    maxAllowedDiscountBDT,
    discountExceedsStaffCap,
    safeDiscountBDT,
    replacementNetBDT,
    netDifferenceBDT: 0,
    appliedExchangeCreditBDT,
    payableDifferenceBDT: 0,
    safeDueBDT: 0,
    paidNowBDT: 0,
    surplusCreditBDT: 0,
    surplusDueWaivedBDT: 0,
    maxSafeCashRefundBDT: 0,
    actualCashRefundBDT: 0,
    outcome: 'EVEN',
  };
}

export interface ExchangeNoteDescriptor {
  originalReceiptNo: string;
  exchangeReceiptNo: string;
  returnedProductName: string;
  returnedUnit?: StockUnit;
  returnedSize?: string;
  returnedColor?: string;
  returnedSku: string;
  replacementProductName: string;
  replacementUnit?: StockUnit;
  replacementSize?: string;
  replacementColor?: string;
  replacementSku: string;
  financials: ExchangeFinancialResult;
  paymentMethod: PaymentMethod;
  customerRef?: string;
  optionalNotes?: string;
  operatorLabel?: string;
}

const MAX_FIRESTORE_LOG_NOTE_LENGTH = 580;

function formatCompactItemTag(
  name: string,
  size?: string,
  color?: string,
  sku?: string
): string {
  const spec = [size, color].filter(Boolean).join('/');
  const base = spec ? `${name} (${spec})` : name;
  return sku ? `${base} [${sku}]` : base;
}

function clampNoteLength(text: string): string {
  if (text.length <= MAX_FIRESTORE_LOG_NOTE_LENGTH) return text;
  return `${text.slice(0, MAX_FIRESTORE_LOG_NOTE_LENGTH - 1)}…`;
}

/**
 * Builds rich, clear, Firestore-safe (<= 580 chars) Stock Movement History descriptions
 * for BOTH rows of a One-Step Exchange:
 * - restockNote: logged on the returned/restocked old garment (+qty)
 * - saleNote: logged on the issued replacement garment (-qty)
 */
export function buildExchangeAuditNotes(desc: ExchangeNoteDescriptor): {
  restockNote: string;
  saleNote: string;
} {
  const { financials } = desc;
  const oldTag = formatCompactItemTag(
    desc.returnedProductName,
    desc.returnedSize,
    desc.returnedColor,
    desc.returnedSku
  );
  const newTag = formatCompactItemTag(
    desc.replacementProductName,
    desc.replacementSize,
    desc.replacementColor,
    desc.replacementSku
  );

  const paymentLabel =
    desc.paymentMethod === 'BKASH'
      ? 'বিকাশ/নগদ'
      : desc.paymentMethod === 'CARD'
        ? 'কার্ড/অনলাইন'
        : 'নগদ';

  const billLink = desc.originalReceiptNo
    ? `মূল বিল #${desc.originalReceiptNo} → #${desc.exchangeReceiptNo}`
    : `বিল #${desc.exchangeReceiptNo}`;

  const financialSegments: string[] = [];
  if (financials.safeDiscountBDT > 0) {
    financialSegments.push(`ছাড়: -৳${financials.safeDiscountBDT.toLocaleString()}`);
  }
  if (financials.outcome === 'UPGRADE') {
    financialSegments.push(`অতিরিক্ত: ৳${financials.payableDifferenceBDT.toLocaleString()}`);
    if (financials.paidNowBDT > 0) {
      financialSegments.push(`জমা: ৳${financials.paidNowBDT.toLocaleString()} (${paymentLabel})`);
    }
    if (financials.safeDueBDT > 0) {
      financialSegments.push(`বাকি: ৳${financials.safeDueBDT.toLocaleString()}`);
    }
  } else if (financials.outcome === 'EVEN') {
    financialSegments.push('সমান বিনিময় (অতিরিক্ত টাকা নেই)');
  } else {
    if (financials.actualCashRefundBDT > 0) {
      financialSegments.push(
        `ক্যাশ ড্রয়ার থেকে ফেরত -৳${financials.actualCashRefundBDT.toLocaleString()}`
      );
    }
    if (financials.surplusDueWaivedBDT > 0) {
      financialSegments.push(`বাকি মওকুফ -৳${financials.surplusDueWaivedBDT.toLocaleString()}`);
    }
    if (financials.actualCashRefundBDT === 0 && financials.surplusDueWaivedBDT === 0) {
      financialSegments.push('নগদ ফেরত নেই');
    }
  }

  const custPart = desc.customerRef?.trim() ? ` · ক্রেতা: ${desc.customerRef.trim()}` : '';
  const notePart = desc.optionalNotes?.trim() ? ` · নোট: ${desc.optionalNotes.trim()}` : '';
  const opPart = desc.operatorLabel?.trim() ? ` · এন্ট্রি: ${desc.operatorLabel.trim()}` : '';
  const tail = `${financialSegments.length > 0 ? ` · ${financialSegments.join(' · ')}` : ''}${custPart}${notePart}${opPart}`;

  const retQtyLabel =
    desc.returnedUnit === 'GAUGE'
      ? formatUnitQuantity(financials.returnQuantity, 'GAUGE', 'bn')
      : `${formatStockQuantity(financials.returnQuantity, 'en', false)} পিস`;
  const repQtyLabel =
    desc.replacementUnit === 'GAUGE'
      ? formatUnitQuantity(financials.replacementQuantity, 'GAUGE', 'bn')
      : `${formatStockQuantity(financials.replacementQuantity, 'en', false)} পিস`;

  const restockNote = clampNoteLength(
    `পণ্য এক্সচেঞ্জ — ফেরত ও রিস্টক (${billLink}) · ফেরত: ${oldTag} (+${retQtyLabel}, ক্রেডিট ৳${financials.returnedCreditBDT.toLocaleString()}) ⇄ নতুন: ${newTag} (-${repQtyLabel}, ৳${financials.replacementNetBDT.toLocaleString()})${tail}`
  );

  const saleNote = clampNoteLength(
    `পণ্য এক্সচেঞ্জ — নতুন পণ্য ইস্যু (${billLink}) · পুরনো ফেরত ও রিস্টক: ${oldTag} (+${retQtyLabel}, ক্রেডিট ৳${financials.returnedCreditBDT.toLocaleString()}) → নতুন: ${newTag} (-${repQtyLabel}, মূল্য ৳${financials.replacementGrossBDT.toLocaleString()})${tail}`
  );

  return { restockNote, saleNote };
}

export interface OriginalSaleExchangePatch {
  notes: string;
  exchanged_to_receipt: string;
  exchanged_to_sku: string;
  exchanged_to_product_name: string;
  exchanged_at: string;
}

/**
 * Builds the non-destructive metadata + description patch stamped onto the original SALE log
 * in Stock Movement History when its sold garment is exchanged for #REC-NEW.
 *
 * Intentionally avoids 'পণ্য এক্সচেঞ্জ' / 'product exchange' / 'ফেরত' keywords so the original
 * SALE row keeps its exact SALE accounting, revenue, and Stock Movement type classification.
 */
export function buildOriginalSaleExchangePatch(params: {
  existingNotes?: string;
  exchangeReceiptNo: string;
  replacementProductName: string;
  replacementSize?: string;
  replacementColor?: string;
  replacementSku: string;
  returnQuantity: number;
  replacementQuantity: number;
  returnedUnit?: StockUnit;
  replacementUnit?: StockUnit;
  exchangedAtIso: string;
}): OriginalSaleExchangePatch {
  const cleanReceipt = params.exchangeReceiptNo.trim().toUpperCase().replace(/^#/, '');
  const spec = [params.replacementSize, params.replacementColor].filter(Boolean).join('/');
  const productDisplay = spec
    ? `${params.replacementProductName} (${spec})`
    : params.replacementProductName;
  const clampedProductDisplay =
    productDisplay.length > 155 ? `${productDisplay.slice(0, 154)}…` : productDisplay;
  const clampedSku =
    params.replacementSku.length > 80 ? params.replacementSku.slice(0, 80) : params.replacementSku;

  const retUnitLbl = params.returnedUnit === 'GAUGE' ? 'গজ' : 'পিস';
  const repUnitLbl = params.replacementUnit === 'GAUGE' ? 'গজ' : 'পিস';
  const retLabel =
    params.returnedUnit === 'GAUGE'
      ? formatUnitQuantity(params.returnQuantity, 'GAUGE', 'bn')
      : `${formatStockQuantity(params.returnQuantity, 'en', false)} পিস`;
  const repLabel =
    params.replacementUnit === 'GAUGE'
      ? formatUnitQuantity(params.replacementQuantity, 'GAUGE', 'bn')
      : `${formatStockQuantity(params.replacementQuantity, 'en', false)} পিস`;
  const qtyText =
    params.returnQuantity === params.replacementQuantity && retUnitLbl === repUnitLbl
      ? retLabel
      : `${retLabel}→${repLabel}`;

  const suffix = `বিনিময়কৃত → নতুন বিল #${cleanReceipt}: ${clampedProductDisplay} [${clampedSku}] (${qtyText})`;
  const baseNotes = (params.existingNotes || '').trim();

  let combinedNotes: string;
  if (!baseNotes) {
    combinedNotes = clampNoteLength(suffix);
  } else if (baseNotes.includes(`#${cleanReceipt}`)) {
    combinedNotes = clampNoteLength(baseNotes);
  } else {
    const separator = ' · ';
    const candidate = `${baseNotes}${separator}${suffix}`;
    if (candidate.length <= MAX_FIRESTORE_LOG_NOTE_LENGTH) {
      combinedNotes = candidate;
    } else if (suffix.length + 12 <= MAX_FIRESTORE_LOG_NOTE_LENGTH) {
      const budgetForOrig = MAX_FIRESTORE_LOG_NOTE_LENGTH - suffix.length - separator.length - 1;
      combinedNotes = `${baseNotes.slice(0, Math.max(0, budgetForOrig))}…${separator}${suffix}`;
    } else {
      combinedNotes = clampNoteLength(suffix);
    }
  }

  return {
    notes: combinedNotes,
    exchanged_to_receipt: cleanReceipt.slice(0, 40),
    exchanged_to_sku: clampedSku,
    exchanged_to_product_name: clampedProductDisplay,
    exchanged_at: params.exchangedAtIso.slice(0, 64),
  };
}
