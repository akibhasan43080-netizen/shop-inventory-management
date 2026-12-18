/**
 * Human-readable Audit Memo & Transaction Note Formatter
 * Converts technical / legacy English auto-generated memos (e.g. "Initial production batch intake",
 * "Stockroom replenishment intake") into clear, everyday shop-floor Bangla (or plain English),
 * while preserving receipt numbers, SKUs, customer names/phones, amounts, and custom staff notes.
 */

export function formatAuditNoteForDisplay(
  rawNote: string | null | undefined,
  language: 'en' | 'bn'
): string {
  const trimmed = (rawNote || '').trim();
  if (!trimmed) return '';

  let text = trimmed;

  if (language === 'bn') {
    const replacements: Array<[RegExp, string]> = [
      // Restock / Intake jargon -> simple everyday Bangla
      [/\bInitial production batch intake\b/gi, 'নতুন পোশাক যোগ (প্রাথমিক স্টক)'],
      [/\bStockroom replenishment intake\b/gi, 'নতুন মাল রিসিভ'],
      [/\bStockroom intake lot:\s*/gi, 'নতুন মাল রিসিভ · চালান: '],
      [/\bReplenishment received\b/gi, 'নতুন মাল রিসিভ'],
      [/\bRestock Paid from Drawer:\s*/gi, 'ক্যাশ ড্রয়ার থেকে মাল রিসিভ: '],
      [/\bPaid from Cash Drawer\b/gi, 'ক্যাশ ড্রয়ার থেকে পরিশোধ'],

      // Stock adjustments & deletions
      [/\bManual Catalog Stock Adjustment\b/gi, 'স্টক আপডেট (ক্যাটালগ)'],
      [/\bManual stock adjustment\b/gi, 'স্টক সমন্বয়'],
      [/\bProduct Deleted from Catalog\b/gi, 'পোশাক মুছে ফেলা হয়েছে'],
      [/\bVariant Deleted from Catalog\b/gi, 'সাইজ/ভ্যারিয়েন্ট মুছে ফেলা হয়েছে'],
      [/\bwritten off\b/gi, 'বাদ'],

      // Product Returns & Refunds
      [/\bProduct Return Refund:\s*Bill\b/gi, 'পণ্য রিটার্ন নগদ ফেরত · বিল'],
      [/\bProduct Return for Bill\b/gi, 'পণ্য রিটার্ন · বিল'],
      [/\bProduct Return\b/gi, 'পণ্য রিটার্ন'],
      [/\bDefected Item\s*\(ত্রুটিযুক্ত\s*·\s*Quarantined,\s*Not Restocked\)/gi, 'ত্রুটিযুক্ত পণ্য (স্টকে যোগ হয়নি)'],
      [/\bDefected Item\s*\(ত্রুটিযুক্ত\s*·\s*Not Restocked\)/gi, 'ত্রুটিযুক্ত পণ্য (স্টকে যোগ হয়নি)'],
      [/\bQuarantined\b/gi, 'স্টকে যোগ হয়নি'],
      [/\bQuarantine\b/gi, 'আলাদা রাখা'],
      [/\bDefected Item\b/gi, 'ত্রুটিযুক্ত পণ্য'],
      [/\bDefected Return\b/gi, 'ত্রুটিযুক্ত ফেরত'],
      [/\bResellable Return\b/gi, 'ভালো অবস্থায় ফেরত'],
      [/\bRefunded\s+(-?৳[\d,]+)\s+from Cash Drawer\b/gi, 'ক্যাশ ড্রয়ার থেকে ফেরত $1'],
      [/\bRefunded\s+(-?৳[\d,]+)/gi, 'নগদ ফেরত $1'],
      [/\bDue Reduced\s+(-?৳[\d,]+)/gi, 'বাকি মওকুফ $1'],
      [/\bNo Cash Refund\b/gi, 'নগদ ফেরত নেই'],
      [/\bReturn Credit Adjustment\b/gi, 'রিটার্নে বাকি মওকুফ'],
      [/\bReturn Cash Refund\b/gi, 'রিটার্নে নগদ ফেরত'],

      // Sales & Channels
      [/\bBoutique counter sale via barcode scan\b/gi, 'বারকোড স্ক্যান বিক্রয়'],
      [/\bPoint of Sale barcode scan\b/gi, 'বারকোড স্ক্যান বিক্রয়'],
      [/\bWalk-in (?:counter|customer) purchase\b/gi, 'কাউন্টার বিক্রয়'],
      [/\bPOS Scanner\b/gi, 'স্ক্যানার বিক্রয়'],
      [/\bCatalog POS\b/gi, 'ক্যাটালগ বিক্রয়'],
      [/\bPOS Sale\b/gi, 'বিক্রয়'],
      [/\bCredit Bill\b/gi, 'বাকি বিল'],
      [/\bDue Collection\b/gi, 'বকেয়া আদায়'],
      [/\bDirect Special Customer Ledger Entry\b/gi, 'নিয়মিত ক্রেতার সরাসরি এন্ট্রি'],
      [/\bSpecial Customer Ledger Sale\b/gi, 'নিয়মিত ক্রেতার বিক্রয়'],
      [/\bSynced from বাকি খাতা\b/gi, 'বাকি খাতা থেকে যুক্ত'],
      [/\bShop Expense\b/gi, 'দোকানের খরচ'],
      [/\bShop Cash Income\b/gi, 'দোকানের নগদ আয়'],

      // Field labels & payment terms
      [/\bWholesale:\s*/gi, 'পাইকারি দর: '],
      [/\bNet:\s*/gi, 'নিট বিল: '],
      [/\bDiscount:\s*/gi, 'ছাড়: '],
      [/\bPaid:\s*/gi, 'জমা: '],
      [/\bDue:\s*/gi, 'বাকি: '],
      [/\bCustomer(?:\s*Ref)?:\s*/gi, 'ক্রেতা: '],
      [/\bNote:\s*/gi, 'নোট: '],
      [/\bBy:\s*/gi, 'এন্ট্রি: '],
      [/\bBill\s+#/gi, 'বিল #'],
      [/·\s*bKash\/Nagad\b/gi, '· বিকাশ/নগদ'],
      [/·\s*Online\/Card\b/gi, '· কার্ড/অনলাইন'],
      [/·\s*Cash\b/gi, '· নগদ'],
      [/\(Cash\)/gi, '(নগদ)'],
      [/\(bKash\/Nagad\)/gi, '(বিকাশ/নগদ)'],
      [/\(Online\/Card\)/gi, '(কার্ড/অনলাইন)'],
      [/\/(?:pc|pcs)\b/gi, '/পিস'],
      [/\/(?:gauge|gaj|yd|yds)\b/gi, '/গজ'],
      [/(\d+(?:\.\d+)?)\s*(?:pcs?)\b/gi, '$1 পিস'],
      [/(\d+(?:\.\d+)?)\s*(?:gauge|gaj|yds?)\b/gi, '$1 গজ'],
      [/(\d+(?:\.\d+)?)\s*(?:gira)\b/gi, '$1 গিরা'],
    ];

    for (const [pattern, replacement] of replacements) {
      text = text.replace(pattern, replacement);
    }

    return text;
  }

  // English display mode: replace technical jargon and translate Bangla auto-generated prefixes cleanly
  const enReplacements: Array<[RegExp, string]> = [
    [/\bInitial production batch intake\b/gi, 'New Product Added (Opening Stock)'],
    [/\bStockroom replenishment intake\b/gi, 'New Stock Received'],
    [/\bStockroom intake lot:\s*/gi, 'New Stock Received · Ref: '],
    [/\bReplenishment received\b/gi, 'New Stock Received'],
    [/নতুন পোশাক যোগ \(প্রাথমিক স্টক\)/g, 'New Product Added (Opening Stock)'],
    [/নতুন মাল রিসিভ · চালান\/রেফারেন্স:\s*/g, 'New Stock Received · Ref: '],
    [/নতুন মাল রিসিভ/g, 'New Stock Received'],
    [/ক্যাশ ড্রয়ার থেকে মাল রিসিভ:\s*/g, 'Restock Paid from Cash Drawer: '],
    [/ক্যাশ ড্রয়ার থেকে পরিশোধ/g, 'Paid from Cash Drawer'],
    [/স্টক আপডেট \(ক্যাটালগ\)/g, 'Stock Updated (Catalog)'],
    [/স্টক আপডেট/g, 'Stock Updated'],
    [/স্টক সমন্বয়/g, 'Stock Adjustment'],
    [/পোশাক মুছে ফেলা হয়েছে/g, 'Product Deleted'],
    [/সাইজ\/ভ্যারিয়েন্ট মুছে ফেলা হয়েছে/g, 'Variant Deleted'],
    [/পণ্য এক্সচেঞ্জ — ফেরত ও রিস্টক/g, 'Product Exchange — Returned & Restocked'],
    [/পণ্য এক্সচেঞ্জ — নতুন পণ্য ইস্যু/g, 'Product Exchange — Replacement Issued'],
    [/বিনিময়কৃত → নতুন বিল #/g, 'Exchanged for New Bill #'],
    [/পণ্য এক্সচেঞ্জ/g, 'Product Exchange'],
    [/পুরনো ফেরত ও রিস্টক:\s*/g, 'Old Returned & Restocked: '],
    [/মূল বিল #/g, 'Original Bill #'],
    [/বিল #/g, 'Bill #'],
    [/ফেরত:\s*/g, 'Returned: '],
    [/নতুন:\s*/g, 'New: '],
    [/ক্রেডিট\s*/g, 'Credit '],
    [/মূল্য\s*/g, 'Price '],
    [/সমান বিনিময় \(অতিরিক্ত টাকা নেই\)/g, 'Even Swap (No Extra Charge)'],
    [/অতিরিক্ত:\s*/g, 'Difference: '],
    [/পণ্য রিটার্ন \(বিল #/g, 'Product Return (Bill #'],
    [/পণ্য রিটার্ন নগদ ফেরত · বিল/g, 'Product Return Refund · Bill'],
    [/পণ্য রিটার্ন/g, 'Product Return'],
    [/ত্রুটিযুক্ত পণ্য \(স্টকে যোগ হয়নি\)/g, 'Defected Item (Not Restocked)'],
    [/ক্যাশ ড্রয়ার থেকে ফেরত\s*/g, 'Refunded from Cash Drawer '],
    [/বাকি মওকুফ\s*/g, 'Due Waived '],
    [/নগদ ফেরত নেই/g, 'No Cash Refund'],
    [/স্ক্যানার বিক্রয়/g, 'Scanner Sale'],
    [/ক্যাটালগ বিক্রয়/g, 'Catalog Sale'],
    [/বারকোড স্ক্যান বিক্রয়/g, 'Barcode Scan Sale'],
    [/বাকি বিল/g, 'Credit Bill'],
    [/বিক্রয় #/g, 'Sale #'],
    [/পাইকারি দর:\s*/g, 'Wholesale: '],
    [/নিট বিল:\s*/g, 'Net: '],
    [/ছাড়:\s*/g, 'Discount: '],
    [/জমা:\s*/g, 'Paid: '],
    [/বাকি:\s*/g, 'Due: '],
    [/ক্রেতা:\s*/g, 'Customer: '],
    [/পিস কোড:\s*/g, 'UID: '],
    [/এন্ট্রি:\s*/g, 'By: '],
    [/নোট:\s*/g, 'Note: '],
    [/\/পিস/g, '/pc'],
    [/\/গজ/g, '/gauge'],
    [/·\s*বিকাশ\/নগদ/g, '· bKash/Nagad'],
    [/·\s*কার্ড\/অনলাইন/g, '· Online/Card'],
    [/·\s*নগদ/g, '· Cash'],
    [/\(নগদ\)/g, '(Cash)'],
    [/\(বিকাশ\/নগদ\)/g, '(bKash/Nagad)'],
    [/\(কার্ড\/অনলাইন\)/g, '(Online/Card)'],
    [/দোকানের খরচ/g, 'Shop Expense'],
    [/দোকানের নগদ আয়/g, 'Shop Cash Income'],
    [/নিয়মিত ক্রেতার বিক্রয়/g, 'Special Customer Sale'],
  ];

  for (const [pattern, replacement] of enReplacements) {
    text = text.replace(pattern, replacement);
  }

  text = text.replace(
    /([\d০-৯]+(?:\.[\d০-৯]+)?)\s*(পিস|গজ|গিরা)/g,
    (_m, num: string, unitWord: string) => {
      const asciiNum = num.replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
      const enUnit = unitWord === 'গজ' ? 'gauge' : unitWord === 'গিরা' ? 'gira' : 'pcs';
      return `${asciiNum} ${enUnit}`;
    }
  );

  return text;
}

const SYSTEM_DRAWER_CATEGORY_LABELS_BN: Record<string, string> = {
  'customer refund': 'ক্রেতাকে টাকা ফেরত',
  'due collection': 'বাকি আদায়',
  'stock purchase': 'মাল কেনা',
};

/**
 * Formats a Cash Drawer category / account head for display.
 * Keeps canonical stored values ('Customer Refund', 'Due Collection', 'Stock Purchase')
 * intact in the database/analytics while showing easy everyday Bangla for shop staff.
 */
export function formatDrawerCategoryLabel(
  rawCategory: string | null | undefined,
  language: 'en' | 'bn'
): string {
  const trimmed = (rawCategory || '').trim();
  if (!trimmed) return '';

  if (language === 'bn') {
    const mapped = SYSTEM_DRAWER_CATEGORY_LABELS_BN[trimmed.toLowerCase()];
    if (mapped) return mapped;
    return trimmed.replace(/\s*\([A-Za-z0-9 &/·+-]+\)/g, '').trim() || trimmed;
  }

  return trimmed;
}

