import {
  DueRecord,
  GeneralCustomerSaleRecord,
  SpecialCustomer,
} from '../types/inventory';
import { banglaToEnglishDigits } from './banglaInput';
import { getActiveBranding } from '../config/branding';
import {
  computeSpecialCustomerLedger,
  normalizePhoneDigits,
  normalizeReceiptCode,
  parseCustomerReference,
} from './ledger';

export type SmsLedgerSource = 'dues' | 'customers';

export interface SmsRecipient {
  key: string;
  displayName: string;
  savedPhone: string;
  normalizedPhone: string;
  hasSavedPhone: boolean;
  sourceType: 'DUE' | 'SPECIAL' | 'GENERAL';
  badges: Array<'DUE' | 'SPECIAL' | 'GENERAL'>;
  dueAmountBDT: number;
  totalIncomeBDT: number;
  receiptNumbers: string[];
  dueIds: string[];
  specialCustomerIds: string[];
  generalSaleIds: string[];
  latestTimestamp: number;
}

export interface SmsTemplatePreset {
  id: 'due_reminder' | 'eid_campaign' | 'ramadan_campaign' | 'custom';
  labelEn: string;
  labelBn: string;
  bodyEn: string;
  bodyBn: string;
}

/**
 * Normalizes a mobile phone input:
 * - Converts Bangla digits (০-৯) to ASCII (0-9)
 * - Strips spaces, hyphens, parentheses, and dots
 * - Normalizes +8801XXXXXXXXX or 8801XXXXXXXXX to 01XXXXXXXXX for clean BD SMS dialing
 * - Preserves international leading '+' for non-BD numbers
 */
export function normalizeSmsPhoneInput(raw?: string | null): string {
  const en = banglaToEnglishDigits(raw || '').trim();
  if (!en) return '';

  const hasLeadingPlus = en.startsWith('+');
  const digitsOnly = en.replace(/\D/g, '');
  if (!digitsOnly) return '';

  // Bangladesh country code normalization: +8801XXXXXXXXX or 8801XXXXXXXXX -> 01XXXXXXXXX
  if (digitsOnly.startsWith('8801') && digitsOnly.length === 13) {
    return digitsOnly.slice(2);
  }
  if (digitsOnly.startsWith('008801') && digitsOnly.length === 15) {
    return digitsOnly.slice(4);
  }

  if (hasLeadingPlus) {
    return `+${digitsOnly}`;
  }
  return digitsOnly;
}

/**
 * Validates that a phone input is a valid dialable mobile number
 * (11-digit BD mobile 01[3-9]XXXXXXXX, international +..., or 10-15 digit local).
 */
export function isValidSmsMobileNumber(raw?: string | null): boolean {
  const normalized = normalizeSmsPhoneInput(raw);
  if (!normalized) return false;

  if (normalized.startsWith('+')) {
    return /^\+[1-9]\d{7,14}$/.test(normalized);
  }
  if (normalized.startsWith('01')) {
    return /^01[3-9]\d{8}$/.test(normalized);
  }
  return /^\d{10,15}$/.test(normalized);
}

export function formatSmsPhoneDisplay(raw?: string | null): string {
  const norm = normalizeSmsPhoneInput(raw);
  if (/^01[3-9]\d{8}$/.test(norm)) {
    return `${norm.slice(0, 5)}-${norm.slice(5)}`;
  }
  return norm || (raw || '').trim();
}

function addUnique<T>(arr: T[], value?: T | null): void {
  if (value === undefined || value === null || value === '') return;
  if (!arr.includes(value)) arr.push(value);
}

/**
 * Builds deduplicated customer recipients from Due Tracker records (`dues`).
 * Preserves customers who do not yet have a saved phone number (`hasSavedPhone: false`)
 * so the Send SMS modal can prompt for & retain their number.
 */
export function buildDueSmsRecipients(dues: DueRecord[]): SmsRecipient[] {
  const map = new Map<string, SmsRecipient>();

  for (const due of dues || []) {
    const cleanName = (due.customer_name || '').trim() || 'Customer';
    const rawPhone = banglaToEnglishDigits((due.customer_phone || '').trim());
    const norm11 = normalizePhoneDigits(rawPhone);
    const hasPhone = isValidSmsMobileNumber(rawPhone);
    const normPhone = hasPhone ? normalizeSmsPhoneInput(rawPhone) : '';

    const key =
      norm11.length >= 10
        ? `due:phone:${norm11}`
        : `due:name:${cleanName.toLowerCase()}`;

    const ts = new Date(due.updated_at || due.created_at || 0).getTime() || 0;
    const existing = map.get(key);

    if (!existing) {
      map.set(key, {
        key,
        displayName: cleanName,
        savedPhone: hasPhone ? rawPhone : '',
        normalizedPhone: normPhone,
        hasSavedPhone: hasPhone,
        sourceType: 'DUE',
        badges: ['DUE'],
        dueAmountBDT: Math.max(0, Math.round(due.due_amount_bdt || 0)),
        totalIncomeBDT: Math.max(0, Math.round(due.paid_amount_bdt || 0)),
        receiptNumbers: due.receipt_number ? [due.receipt_number] : [],
        dueIds: [due.id],
        specialCustomerIds: [],
        generalSaleIds: [],
        latestTimestamp: ts,
      });
    } else {
      existing.dueAmountBDT += Math.max(0, Math.round(due.due_amount_bdt || 0));
      existing.totalIncomeBDT += Math.max(0, Math.round(due.paid_amount_bdt || 0));
      addUnique(existing.dueIds, due.id);
      addUnique(existing.receiptNumbers, due.receipt_number);
      if (!existing.hasSavedPhone && hasPhone) {
        existing.hasSavedPhone = true;
        existing.savedPhone = rawPhone;
        existing.normalizedPhone = normPhone;
      }
      if (ts > existing.latestTimestamp) {
        existing.latestTimestamp = ts;
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    // Unpaid dues first (highest balance first), then most recent
    if (a.dueAmountBDT > 0 && b.dueAmountBDT <= 0) return -1;
    if (b.dueAmountBDT > 0 && a.dueAmountBDT <= 0) return 1;
    if (a.dueAmountBDT !== b.dueAmountBDT) return b.dueAmountBDT - a.dueAmountBDT;
    return b.latestTimestamp - a.latestTimestamp;
  });
}

/**
 * Builds deduplicated customer recipients from Customer Ledger
 * (`specialCustomers` + `generalCustomerSales`, enriched with live due balances from `dues`).
 * Preserves customers/memo entries without a saved phone number (`hasSavedPhone: false`)
 * so the user can enter & retain a mobile number before SMS handoff.
 */
export function buildCustomerLedgerSmsRecipients(
  specialCustomers: SpecialCustomer[],
  generalCustomerSales: GeneralCustomerSaleRecord[],
  dues: DueRecord[] = []
): SmsRecipient[] {
  const recipients: SmsRecipient[] = [];
  const byPhoneIndex = new Map<string, SmsRecipient>();
  const byNameIndex = new Map<string, SmsRecipient>();
  const dueByReceipt = new Map<string, DueRecord>();

  for (const d of dues || []) {
    const rec = normalizeReceiptCode(d.receipt_number);
    if (rec) dueByReceipt.set(rec, d);
  }

  // 1. Add all Special (VIP) Customers
  for (const sc of specialCustomers || []) {
    const ledger = computeSpecialCustomerLedger(sc, dues || []);
    const rawPhone = banglaToEnglishDigits((sc.phone || '').trim());
    const hasPhone = isValidSmsMobileNumber(rawPhone);
    const normPhone = hasPhone ? normalizeSmsPhoneInput(rawPhone) : '';
    const norm11 = normalizePhoneDigits(rawPhone);
    const cleanName = (sc.name || '').trim() || 'Special Customer';
    const ts = new Date(sc.updated_at || sc.created_at || 0).getTime() || 0;

    const item: SmsRecipient = {
      key: `cust:special:${sc.id}`,
      displayName: cleanName,
      savedPhone: hasPhone ? rawPhone : '',
      normalizedPhone: normPhone,
      hasSavedPhone: hasPhone,
      sourceType: 'SPECIAL',
      badges: ['SPECIAL'],
      dueAmountBDT: Math.max(0, Math.round(ledger.totalDueBDT || 0)),
      totalIncomeBDT: Math.max(0, Math.round(ledger.totalIncomeBDT || 0)),
      receiptNumbers: ledger.transactions.map(t => t.receipt_number).filter(Boolean),
      dueIds: ledger.matchingDues.map(d => d.id),
      specialCustomerIds: [sc.id],
      generalSaleIds: [],
      latestTimestamp: ts,
    };

    recipients.push(item);
    if (norm11.length >= 10) {
      byPhoneIndex.set(norm11, item);
    }
    byNameIndex.set(cleanName.toLowerCase(), item);
  }

  // 2. Add General Customer History entries (merging into Special Customer or same general customer if matched)
  const generalMap = new Map<string, SmsRecipient>();

  for (const sale of generalCustomerSales || []) {
    const parsed = parseCustomerReference(
      sale.customer_ref,
      sale.customer_name,
      sale.customer_phone
    );
    const rawPhone = banglaToEnglishDigits((parsed.customerPhone || '').trim());
    const hasPhone = isValidSmsMobileNumber(rawPhone);
    const normPhone = hasPhone ? normalizeSmsPhoneInput(rawPhone) : '';
    const norm11 = normalizePhoneDigits(rawPhone);
    const cleanName = (parsed.customerName || sale.customer_ref || '').trim() || 'General Customer';
    const cleanNameKey = cleanName.toLowerCase();
    const ts = new Date(sale.created_at || 0).getTime() || 0;
    const linkedDue = dueByReceipt.get(normalizeReceiptCode(sale.receipt_number));

    const matchedSpecial =
      (norm11.length >= 10 ? byPhoneIndex.get(norm11) : undefined) ||
      byNameIndex.get(cleanNameKey);

    if (matchedSpecial) {
      addUnique(matchedSpecial.generalSaleIds, sale.id);
      addUnique(matchedSpecial.badges, 'GENERAL');
      addUnique(matchedSpecial.receiptNumbers, sale.receipt_number);
      if (linkedDue) addUnique(matchedSpecial.dueIds, linkedDue.id);
      if (!matchedSpecial.hasSavedPhone && hasPhone) {
        matchedSpecial.hasSavedPhone = true;
        matchedSpecial.savedPhone = rawPhone;
        matchedSpecial.normalizedPhone = normPhone;
      }
      if (ts > matchedSpecial.latestTimestamp) {
        matchedSpecial.latestTimestamp = ts;
      }
      continue;
    }

    const genKey =
      norm11.length >= 10
        ? `cust:gen:phone:${norm11}`
        : `cust:gen:name:${cleanNameKey}`;

    const existingGen = generalMap.get(genKey);
    if (!existingGen) {
      const genItem: SmsRecipient = {
        key: genKey,
        displayName: cleanName,
        savedPhone: hasPhone ? rawPhone : '',
        normalizedPhone: normPhone,
        hasSavedPhone: hasPhone,
        sourceType: 'GENERAL',
        badges: ['GENERAL'],
        dueAmountBDT: Math.max(0, Math.round(linkedDue ? linkedDue.due_amount_bdt : sale.due_amount_bdt || 0)),
        totalIncomeBDT: Math.max(0, Math.round(sale.paid_amount_bdt || 0)),
        receiptNumbers: sale.receipt_number ? [sale.receipt_number] : [],
        dueIds: linkedDue ? [linkedDue.id] : [],
        specialCustomerIds: [],
        generalSaleIds: [sale.id],
        latestTimestamp: ts,
      };
      generalMap.set(genKey, genItem);
    } else {
      existingGen.totalIncomeBDT += Math.max(0, Math.round(sale.paid_amount_bdt || 0));
      existingGen.dueAmountBDT += Math.max(0, Math.round(linkedDue ? linkedDue.due_amount_bdt : sale.due_amount_bdt || 0));
      addUnique(existingGen.generalSaleIds, sale.id);
      addUnique(existingGen.receiptNumbers, sale.receipt_number);
      if (linkedDue) addUnique(existingGen.dueIds, linkedDue.id);
      if (!existingGen.hasSavedPhone && hasPhone) {
        existingGen.hasSavedPhone = true;
        existingGen.savedPhone = rawPhone;
        existingGen.normalizedPhone = normPhone;
      }
      if (ts > existingGen.latestTimestamp) {
        existingGen.latestTimestamp = ts;
      }
    }
  }

  return [...recipients, ...Array.from(generalMap.values())].sort((a, b) => {
    if (a.sourceType === 'SPECIAL' && b.sourceType !== 'SPECIAL') return -1;
    if (b.sourceType === 'SPECIAL' && a.sourceType !== 'SPECIAL') return 1;
    return b.latestTimestamp - a.latestTimestamp;
  });
}

/**
 * Counts characters and SMS segments cleanly (handling GSM-7 vs Bangla/Unicode UCS-2).
 */
export function countSmsSegments(text: string): {
  length: number;
  isUnicode: boolean;
  segments: number;
  charsPerSegment: number;
} {
  const safeText = text || '';
  const length = safeText.length;
  // Detect non-ASCII characters (Bangla, emojis, smart quotes, etc.)
  const isUnicode = /[^\x00-\x7F]/.test(safeText);
  if (length === 0) {
    return {
      length: 0,
      isUnicode,
      segments: 0,
      charsPerSegment: isUnicode ? 70 : 160,
    };
  }
  const singleLimit = isUnicode ? 70 : 160;
  const concatLimit = isUnicode ? 67 : 153;
  const segments = length <= singleLimit ? 1 : Math.ceil(length / concatLimit);
  return {
    length,
    isUnicode,
    segments,
    charsPerSegment: length <= singleLimit ? singleLimit : concatLimit,
  };
}

/**
 * Builds a cross-platform `sms:` URI for launching the native device SMS app
 * with pre-filled recipient(s) and message body.
 */
export function buildSmsUri(params: {
  phones: string[];
  body: string;
  isAppleDevice?: boolean;
}): string {
  const seen = new Set<string>();
  const cleanPhones: string[] = [];

  for (const raw of params.phones || []) {
    const norm = normalizeSmsPhoneInput(raw);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      cleanPhones.push(norm);
    }
  }

  if (cleanPhones.length === 0) return '';

  const trimmedBody = (params.body || '').trim();
  const joined = cleanPhones.join(',');

  if (!trimmedBody) {
    if (params.isAppleDevice && cleanPhones.length > 1) {
      return `sms:/open?addresses=${joined}`;
    }
    return `sms:${joined}`;
  }

  const encodedBody = encodeURIComponent(trimmedBody);

  if (params.isAppleDevice) {
    if (cleanPhones.length > 1) {
      return `sms:/open?addresses=${joined}&body=${encodedBody}`;
    }
    return `sms:${joined}&body=${encodedBody}`;
  }

  return `sms:${joined}?body=${encodedBody}`;
}

export function detectIsAppleMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/i.test(navigator.userAgent || '');
}

export const SMS_TEMPLATE_PRESETS: SmsTemplatePreset[] = [
  {
    id: 'due_reminder',
    labelEn: 'Due Reminder',
    labelBn: 'বকেয়া তাগাদা',
    bodyEn:
      'Assalamu Alaikum {name}, gentle reminder from {storeName} regarding your pending balance of BDT {due}. Thank you for shopping with us.',
    bodyBn:
      'আসসালামু আলাইকুম {name}, {storeName} থেকে আপনার বকেয়া {due} টাকা পরিশোধের জন্য বিনীত অনুরোধ জানানো হচ্ছে। আমাদের সাথে থাকার জন্য ধন্যবাদ।',
  },
  {
    id: 'eid_campaign',
    labelEn: 'Eid Collection',
    labelBn: 'ঈদ কালেকশন',
    bodyEn:
      'Eid Mubarak {name}! Discover our new Festive Panjabi, Jamdani Sharee & Kurti collection at {storeName}. Visit our showroom today for special patron offers.',
    bodyBn:
      'ঈদ মোবারক {name}! {storeName}-এর নতুন ঈদ কালেকশনে এসেছে এক্সক্লুসিভ পাঞ্জাবি, ঢাকাই মসলিন ও কুর্তি। বিশেষ অফারের জন্য আজই শোরুমে আসুন।',
  },
  {
    id: 'ramadan_campaign',
    labelEn: 'Ramadan Offer',
    labelBn: 'রমজান অফার',
    bodyEn:
      'Ramadan Mubarak {name}! Prepare early for Eid with {storeName}. Enjoy exclusive early-bird festive arrivals at our showroom.',
    bodyBn:
      'রমজানুল মোবারক {name}! {storeName}-এ রমজান উপলক্ষে শুরু হয়েছে আগাম ঈদ শপিং উৎসব। নতুন ডিজাইন দেখতে আমাদের শোরুমে আমন্ত্রণ রইল।',
  },
];

/**
 * Formats a starter SMS message, inserting customer name & due balance when messaging
 * a single recipient, or clean plural wording when sending to multiple recipients.
 */
export function formatSmsPresetText(params: {
  presetId: SmsTemplatePreset['id'];
  language: 'bn' | 'en';
  singleRecipient?: Pick<SmsRecipient, 'displayName' | 'dueAmountBDT'> | null;
}): string {
  const preset = SMS_TEMPLATE_PRESETS.find(p => p.id === params.presetId);
  if (!preset) return '';

  const storeName = getActiveBranding(params.language).storeName;
  const template = (params.language === 'bn' ? preset.bodyBn : preset.bodyEn).replace(
    /\{storeName\}/g,
    storeName
  );
  const single = params.singleRecipient;

  if (single) {
    const dueFormatted =
      single.dueAmountBDT > 0 ? single.dueAmountBDT.toLocaleString('en-US') : '0';
    return template
      .replace('{name}', single.displayName)
      .replace('{due}', dueFormatted);
  }

  // Multi-recipient clean fallback without unresolved placeholders
  if (params.presetId === 'due_reminder') {
    return params.language === 'bn'
      ? `আসসালামু আলাইকুম, ${storeName} থেকে আপনার বকেয়া টাকা সুবিধামতো পরিশোধ করার জন্য বিনীত অনুরোধ জানানো হচ্ছে। ধন্যবাদ।`
      : `Assalamu Alaikum, gentle reminder from ${storeName} regarding your pending balance. Thank you for shopping with us.`;
  }

  return template.replace(/\s*\{name\}/g, '').replace(/\s*\{due\}/g, '');
}
