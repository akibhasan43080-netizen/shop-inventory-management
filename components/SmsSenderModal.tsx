import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  MessageSquare,
  Phone,
  Search,
  Sparkles,
  UserCheck,
  AlertCircle,
  X,
} from 'lucide-react';
import { useInventory } from '../context/InventoryContext';
import { useLanguage } from '../context/LanguageContext';
import { banglaToEnglishDigits } from '../utils/banglaInput';
import {
  buildCustomerLedgerSmsRecipients,
  buildDueSmsRecipients,
  buildSmsUri,
  countSmsSegments,
  detectIsAppleMobileDevice,
  formatSmsPhoneDisplay,
  formatSmsPresetText,
  isValidSmsMobileNumber,
  normalizeSmsPhoneInput,
  SMS_TEMPLATE_PRESETS,
  SmsLedgerSource,
  SmsRecipient,
  SmsTemplatePreset,
} from '../utils/smsCampaign';

interface SmsSenderModalProps {
  isOpen: boolean;
  onClose: () => void;
  source: SmsLedgerSource;
  initialSelectedKey?: string | null;
  onPhonesRetained?: (savedCount: number) => void;
}

type RecipientFilter = 'ALL' | 'UNPAID' | 'SPECIAL' | 'GENERAL' | 'MISSING_PHONE';

export const SmsSenderModal: React.FC<SmsSenderModalProps> = ({
  isOpen,
  onClose,
  source,
  initialSelectedKey,
  onPhonesRetained,
}) => {
  const {
    dues,
    specialCustomers,
    generalCustomerSales,
    retainCustomerPhoneNumbers,
    ensureFullGeneralCustomerSalesLoaded,
  } = useInventory();
  const { language, formatNumber } = useLanguage();
  const isBn = language === 'bn';

  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<RecipientFilter>('ALL');
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [messageText, setMessageText] = useState('');
  const [phoneDrafts, setPhoneDrafts] = useState<Record<string, string>>({});
  const [validationError, setValidationError] = useState<string | null>(null);
  const [retainedBanner, setRetainedBanner] = useState<string | null>(null);
  const [handedOffKeys, setHandedOffKeys] = useState<Record<string, boolean>>({});
  const [copiedFeedback, setCopiedFeedback] = useState<'text' | 'phones' | null>(null);
  const [lastTriggeredUri, setLastTriggeredUri] = useState<string | null>(null);

  const hiddenSmsAnchorRef = useRef<HTMLAnchorElement | null>(null);
  const retainedTrackingRef = useRef<
    Map<string, { dueIds: string[]; specialCustomerIds: string[]; generalSaleIds: string[] }>
  >(new Map());
  const isAppleDevice = useMemo(() => detectIsAppleMobileDevice(), []);

  // Build ledger-specific deduplicated recipients
  const allRecipients = useMemo<SmsRecipient[]>(() => {
    if (source === 'dues') {
      return buildDueSmsRecipients(dues);
    }
    return buildCustomerLedgerSmsRecipients(specialCustomers, generalCustomerSales, dues);
  }, [source, dues, specialCustomers, generalCustomerSales]);

  // Reset modal state whenever opened
  useEffect(() => {
    if (!isOpen) return;
    if (source === 'customers') {
      void ensureFullGeneralCustomerSalesLoaded();
    }
    setSearchQuery('');
    setFilterMode('ALL');
    setPhoneDrafts({});
    setValidationError(null);
    setRetainedBanner(null);
    setHandedOffKeys({});
    setCopiedFeedback(null);
    setLastTriggeredUri(null);
    setMessageText('');
    retainedTrackingRef.current.clear();

    if (initialSelectedKey) {
      const matched = allRecipients.find(
        r =>
          r.key === initialSelectedKey ||
          r.specialCustomerIds.includes(initialSelectedKey) ||
          r.dueIds.includes(initialSelectedKey) ||
          r.generalSaleIds.includes(initialSelectedKey)
      );
      setSelectedKeys(matched ? [matched.key] : []);
    } else {
      setSelectedKeys([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialSelectedKey, source]);

  // Keep selectedKeys valid & seamlessly migrate key when a phone-less customer gets a retained phone number
  useEffect(() => {
    if (!isOpen) return;
    const validKeySet = new Set(allRecipients.map(r => r.key));
    const remapped = new Map<string, string>();

    setSelectedKeys(prev => {
      let changed = false;
      const next: string[] = [];
      for (const k of prev) {
        if (validKeySet.has(k)) {
          if (!next.includes(k)) next.push(k);
          continue;
        }
        const tracked = retainedTrackingRef.current.get(k);
        if (tracked) {
          const match = allRecipients.find(
            r =>
              tracked.dueIds.some(id => r.dueIds.includes(id)) ||
              tracked.specialCustomerIds.some(id => r.specialCustomerIds.includes(id)) ||
              tracked.generalSaleIds.some(id => r.generalSaleIds.includes(id))
          );
          if (match) {
            remapped.set(k, match.key);
            if (!next.includes(match.key)) next.push(match.key);
            retainedTrackingRef.current.delete(k);
            changed = true;
            continue;
          }
        }
        changed = true;
      }
      return changed ? next : prev;
    });

    if (remapped.size > 0) {
      setHandedOffKeys(prev => {
        const next = { ...prev };
        remapped.forEach((newKey, oldKey) => {
          if (prev[oldKey]) {
            next[newKey] = true;
            delete next[oldKey];
          }
        });
        return next;
      });
    }
  }, [isOpen, allRecipients]);

  const filteredRecipients = useMemo(() => {
    const q = banglaToEnglishDigits(searchQuery).trim().toLowerCase();
    return allRecipients.filter(r => {
      if (filterMode === 'UNPAID' && r.dueAmountBDT <= 0) return false;
      if (filterMode === 'SPECIAL' && r.sourceType !== 'SPECIAL') return false;
      if (filterMode === 'GENERAL' && r.sourceType !== 'GENERAL') return false;
      if (filterMode === 'MISSING_PHONE' && r.hasSavedPhone) return false;

      if (!q) return true;
      const nameMatch = banglaToEnglishDigits(r.displayName).toLowerCase().includes(q);
      const phoneMatch = banglaToEnglishDigits(r.savedPhone || r.normalizedPhone)
        .toLowerCase()
        .includes(q);
      const receiptMatch = r.receiptNumbers.some(rec =>
        banglaToEnglishDigits(rec).toLowerCase().includes(q)
      );
      return nameMatch || phoneMatch || receiptMatch;
    });
  }, [allRecipients, filterMode, searchQuery]);

  const selectedRecipients = useMemo(() => {
    const selectedSet = new Set(selectedKeys);
    return allRecipients.filter(r => selectedSet.has(r.key));
  }, [allRecipients, selectedKeys]);

  const missingPhoneRecipients = useMemo(
    () => selectedRecipients.filter(r => !r.hasSavedPhone),
    [selectedRecipients]
  );

  const segmentStats = useMemo(() => countSmsSegments(messageText), [messageText]);

  // Resolve final normalized phones for all selected customers (saved or valid draft)
  const resolvedRecipientPhones = useMemo(() => {
    return selectedRecipients.map(r => {
      const raw = r.hasSavedPhone ? r.normalizedPhone : phoneDrafts[r.key] || '';
      const norm = normalizeSmsPhoneInput(raw);
      const valid = r.hasSavedPhone ? Boolean(norm) : isValidSmsMobileNumber(raw);
      return {
        recipient: r,
        rawInput: raw,
        normalizedPhone: norm,
        isValid: valid,
      };
    });
  }, [selectedRecipients, phoneDrafts]);

  const allSelectedHaveValidPhones =
    selectedRecipients.length > 0 && resolvedRecipientPhones.every(item => item.isValid);

  const primarySmsUri = useMemo(() => {
    if (!allSelectedHaveValidPhones) return '';
    return buildSmsUri({
      phones: resolvedRecipientPhones.map(item => item.normalizedPhone),
      body: messageText.trim(),
      isAppleDevice,
    });
  }, [allSelectedHaveValidPhones, resolvedRecipientPhones, messageText, isAppleDevice]);

  if (!isOpen) return null;

  const toggleRecipient = (key: string) => {
    setValidationError(null);
    setSelectedKeys(prev =>
      prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
    );
  };

  const handleSelectAllFiltered = () => {
    setValidationError(null);
    const filteredKeys = filteredRecipients.map(r => r.key);
    setSelectedKeys(prev => Array.from(new Set([...prev, ...filteredKeys])));
  };

  const handleClearSelection = () => {
    setValidationError(null);
    setSelectedKeys([]);
  };

  const handleApplyPreset = (presetId: SmsTemplatePreset['id']) => {
    setValidationError(null);
    const single = selectedRecipients.length === 1 ? selectedRecipients[0] : null;
    const text = formatSmsPresetText({
      presetId,
      language,
      singleRecipient: single,
    });
    setMessageText(text);
  };

  const handlePhoneDraftChange = (key: string, value: string) => {
    setValidationError(null);
    const enVal = banglaToEnglishDigits(value);
    setPhoneDrafts(prev => ({ ...prev, [key]: enVal }));
  };

  const persistSingleMissingPhone = (recipient: SmsRecipient) => {
    const draft = phoneDrafts[recipient.key] || '';
    if (!isValidSmsMobileNumber(draft)) {
      setValidationError(
        isBn
          ? `${recipient.displayName}-এর জন্য একটি সঠিক মোবাইল নম্বর লিখুন (যেমন: 017XXXXXXXX)।`
          : `Please enter a valid mobile number for ${recipient.displayName} (e.g., 017XXXXXXXX).`
      );
      return;
    }

    const cleanPhone = normalizeSmsPhoneInput(draft);
    retainedTrackingRef.current.set(recipient.key, {
      dueIds: recipient.dueIds,
      specialCustomerIds: recipient.specialCustomerIds,
      generalSaleIds: recipient.generalSaleIds,
    });
    retainCustomerPhoneNumbers([
      {
        phone: cleanPhone,
        dueIds: recipient.dueIds,
        specialCustomerIds: recipient.specialCustomerIds,
        generalSaleIds: recipient.generalSaleIds,
      },
    ]);

    setPhoneDrafts(prev => {
      const next = { ...prev };
      delete next[recipient.key];
      return next;
    });
    setValidationError(null);
    setRetainedBanner(
      isBn
        ? `${recipient.displayName}-এর মোবাইল নম্বর (${formatSmsPhoneDisplay(cleanPhone)}) সংরক্ষণ করা হয়েছে।`
        : `Saved ${formatSmsPhoneDisplay(cleanPhone)} for ${recipient.displayName}.`
    );
    onPhonesRetained?.(1);
  };

  const triggerNativeSmsAnchor = (uri: string) => {
    if (!uri) return;
    setLastTriggeredUri(uri);
    try {
      window.location.assign(uri);
      return;
    } catch {
      // Fallback to visually-hidden (non-display:none) anchor click
    }
    if (hiddenSmsAnchorRef.current) {
      hiddenSmsAnchorRef.current.setAttribute('href', uri);
      hiddenSmsAnchorRef.current.click();
    }
  };

  const handleSaveMissingAndHandoff = () => {
    setValidationError(null);

    if (selectedRecipients.length === 0) {
      setValidationError(
        isBn
          ? 'অনুগ্রহ করে অন্তত একজন কাস্টমার নির্বাচন করুন।'
          : 'Please select at least one customer.'
      );
      return;
    }

    const entriesToRetain: Array<{
      phone: string;
      dueIds?: string[];
      specialCustomerIds?: string[];
      generalSaleIds?: string[];
    }> = [];

    for (const r of missingPhoneRecipients) {
      const draft = phoneDrafts[r.key] || '';
      if (!isValidSmsMobileNumber(draft)) {
        setValidationError(
          isBn
            ? `${r.displayName}-এর মোবাইল নম্বর দেওয়া নেই — এগোতে সঠিক ১১ ডিজিটের মোবাইল নম্বর লিখুন।`
            : `Mobile number missing for ${r.displayName} — enter a valid mobile number to proceed.`
        );
        return;
      }
      retainedTrackingRef.current.set(r.key, {
        dueIds: r.dueIds,
        specialCustomerIds: r.specialCustomerIds,
        generalSaleIds: r.generalSaleIds,
      });
      entriesToRetain.push({
        phone: normalizeSmsPhoneInput(draft),
        dueIds: r.dueIds,
        specialCustomerIds: r.specialCustomerIds,
        generalSaleIds: r.generalSaleIds,
      });
    }

    if (entriesToRetain.length > 0) {
      retainCustomerPhoneNumbers(entriesToRetain);
      setPhoneDrafts(prev => {
        const next = { ...prev };
        missingPhoneRecipients.forEach(r => {
          delete next[r.key];
        });
        return next;
      });
      setRetainedBanner(
        isBn
          ? `${formatNumber(entriesToRetain.length)} জন কাস্টমারের নতুন মোবাইল নম্বর স্থায়ীভাবে সংরক্ষণ করা হয়েছে।`
          : `Retained ${entriesToRetain.length} new mobile number${entriesToRetain.length > 1 ? 's' : ''} to the ledger.`
      );
      onPhonesRetained?.(entriesToRetain.length);
    }

    const finalPhones = resolvedRecipientPhones.map(item => item.normalizedPhone);
    const uri = buildSmsUri({
      phones: finalPhones,
      body: messageText.trim(),
      isAppleDevice,
    });

    if (uri) {
      const markMap: Record<string, boolean> = {};
      selectedRecipients.forEach(r => {
        markMap[r.key] = true;
      });
      setHandedOffKeys(prev => ({ ...prev, ...markMap }));
      triggerNativeSmsAnchor(uri);
    }
  };

  const handleCopyText = async () => {
    if (!messageText.trim() || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(messageText.trim());
      setCopiedFeedback('text');
      setTimeout(() => setCopiedFeedback(null), 2000);
    } catch {}
  };

  const handleCopyPhones = async () => {
    const phones = resolvedRecipientPhones
      .filter(i => i.isValid)
      .map(i => i.normalizedPhone)
      .join(', ');
    if (!phones || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(phones);
      setCopiedFeedback('phones');
      setTimeout(() => setCopiedFeedback(null), 2000);
    } catch {}
  };

  const ledgerTitle =
    source === 'dues'
      ? isBn
        ? 'বাকি খাতা থেকে এসএমএস পাঠান'
        : 'Send SMS · Due Tracker'
      : isBn
      ? 'কাস্টমার খাতা থেকে এসএমএস পাঠান'
      : 'Send SMS · Customer Ledger';

  const modalContent = (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-3 sm:p-4 animate-fadeIn"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sms-modal-title"
    >
      <div className="bg-[#FFFFFF] border border-[#DDD3C4] rounded-sm w-full max-w-2xl max-h-[92vh] flex flex-col shadow-xl overflow-hidden">
        {/* Visually-hidden fallback SMS anchor (avoids display:none blocking mobile clicks) */}
        <a ref={hiddenSmsAnchorRef} href="#sms-handoff" target="_top" className="sr-only" aria-hidden="true">
          SMS Handoff
        </a>

        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E8E2D9] bg-[#FAF8F5] flex items-start justify-between gap-3 shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-[#644A32]" />
              <h2
                id="sms-modal-title"
                className="font-serif-luxury text-lg sm:text-xl font-bold text-[#1F1914]"
              >
                {ledgerTitle}
              </h2>
            </div>
            <p className="text-xs text-[#8C7A6B] mt-0.5">
              {isBn
                ? 'সংরক্ষিত ক্রেতা নির্বাচন করুন, বার্তা লিখুন এবং ফোনের ডিফল্ট মেসেজ অ্যাপে সরাসরি পাঠান।'
                : 'Select saved ledger customer(s), compose your message, and hand off directly to your device SMS app.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isBn ? 'বন্ধ করুন' : 'Close SMS modal'}
            className="p-1.5 text-[#8C7A6B] hover:text-[#1F1914] hover:bg-[#EFE9DF] rounded-xs transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {/* Retained Confirmation Banner */}
          {retainedBanner && (
            <div className="p-2.5 bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] rounded-xs text-xs flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0" />
                <span className="font-medium">{retainedBanner}</span>
              </div>
              <button
                type="button"
                onClick={() => setRetainedBanner(null)}
                className="text-[11px] underline cursor-pointer"
              >
                {isBn ? 'বন্ধ' : 'Dismiss'}
              </button>
            </div>
          )}

          {/* 1. Customer Selection Section */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold uppercase tracking-wider text-[#43372E]">
                {isBn
                  ? `১. ক্রেতা নির্বাচন (${formatNumber(selectedRecipients.length)} জন নির্বাচিত)`
                  : `1. Select Customer(s) (${selectedRecipients.length} selected)`}
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSelectAllFiltered}
                  disabled={filteredRecipients.length === 0}
                  className="text-[11px] font-semibold text-[#644A32] hover:text-[#1F1914] disabled:opacity-40 hover:underline cursor-pointer"
                >
                  {isBn ? 'সব নির্বাচন' : 'Select All'}
                </button>
                <span className="text-[#DDD3C4]">·</span>
                <button
                  type="button"
                  onClick={handleClearSelection}
                  disabled={selectedKeys.length === 0}
                  className="text-[11px] font-semibold text-[#8C7A6B] hover:text-[#1F1914] disabled:opacity-40 hover:underline cursor-pointer"
                >
                  {isBn ? 'মুছুন' : 'Clear'}
                </button>
              </div>
            </div>

            {/* Search & Filters */}
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-[#8C7A6B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  aria-label={isBn ? 'ক্রেতা খুঁজুন' : 'Search ledger customers'}
                  placeholder={
                    isBn
                      ? 'নাম, মোবাইল বা রসিদ নম্বর খুঁজুন...'
                      : 'Search name, mobile, or receipt #...'
                  }
                  className="w-full pl-8 pr-3 py-2 text-xs bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                />
              </div>

              <div className="flex items-center gap-1 bg-[#FAF8F5] border border-[#DDD3C4] p-0.5 rounded-xs overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setFilterMode('ALL')}
                  className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-2xs whitespace-nowrap cursor-pointer ${
                    filterMode === 'ALL'
                      ? 'bg-[#2C241E] text-[#FAF8F5]'
                      : 'text-[#6B5E52] hover:text-[#1F1914]'
                  }`}
                >
                  {isBn ? 'সকল' : 'All'}
                </button>
                {source === 'dues' ? (
                  <button
                    type="button"
                    onClick={() => setFilterMode('UNPAID')}
                    className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-2xs whitespace-nowrap cursor-pointer ${
                      filterMode === 'UNPAID'
                        ? 'bg-[#2C241E] text-[#FAF8F5]'
                        : 'text-[#6B5E52] hover:text-[#1F1914]'
                    }`}
                  >
                    {isBn ? 'শুধু বকেয়া' : 'Unpaid Due'}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setFilterMode('SPECIAL')}
                      className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-2xs whitespace-nowrap cursor-pointer ${
                        filterMode === 'SPECIAL'
                          ? 'bg-[#2C241E] text-[#FAF8F5]'
                          : 'text-[#6B5E52] hover:text-[#1F1914]'
                      }`}
                    >
                      {isBn ? 'বিশেষ' : 'Special'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFilterMode('GENERAL')}
                      className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-2xs whitespace-nowrap cursor-pointer ${
                        filterMode === 'GENERAL'
                          ? 'bg-[#2C241E] text-[#FAF8F5]'
                          : 'text-[#6B5E52] hover:text-[#1F1914]'
                      }`}
                    >
                      {isBn ? 'সাধারণ' : 'General'}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setFilterMode('MISSING_PHONE')}
                  className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-2xs whitespace-nowrap cursor-pointer ${
                    filterMode === 'MISSING_PHONE'
                      ? 'bg-[#2C241E] text-[#FAF8F5]'
                      : 'text-[#6B5E52] hover:text-[#1F1914]'
                  }`}
                >
                  {isBn ? 'নম্বর নেই' : 'No Number'}
                </button>
              </div>
            </div>

            {/* Recipient List */}
            <div
              className="border border-[#E8E2D9] rounded-xs divide-y divide-[#F0EBE1] max-h-[210px] overflow-y-auto bg-[#FFFFFF]"
              data-testid="sms-recipient-list"
            >
              {filteredRecipients.length === 0 ? (
                <div className="py-8 px-4 text-center text-xs text-[#8C7A6B]">
                  {isBn
                    ? 'এই ফিল্টারে কোনো সংরক্ষিত ক্রেতা পাওয়া যায়নি।'
                    : 'No saved ledger customers match your current filter.'}
                </div>
              ) : (
                filteredRecipients.map(recipient => {
                  const isChecked = selectedKeys.includes(recipient.key);
                  return (
                    <label
                      key={recipient.key}
                      className={`flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer transition-colors ${
                        isChecked ? 'bg-[#FAF6F0]' : 'hover:bg-[#FAF8F5]'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleRecipient(recipient.key)}
                          className="w-4 h-4 accent-[#2C241E] rounded-2xs shrink-0 cursor-pointer"
                        />
                        <div className="min-w-0">
                          <div className="text-xs sm:text-sm font-semibold text-[#1F1914] truncate">
                            {recipient.displayName}
                          </div>
                          <div className="text-[11px] text-[#6B5E52] flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono">
                            {recipient.hasSavedPhone ? (
                              <span className="inline-flex items-center gap-1 text-[#2C241E] font-medium">
                                <Phone className="w-3 h-3 text-[#8C7A6B]" />
                                {formatSmsPhoneDisplay(recipient.normalizedPhone)}
                              </span>
                            ) : (
                              <span className="text-[#B45309] font-sans font-medium">
                                {isBn ? 'মোবাইল নম্বর সংরক্ষিত নেই' : 'No mobile saved'}
                              </span>
                            )}
                            {recipient.dueAmountBDT > 0 && (
                              <>
                                <span className="text-[#C8BCB0]">·</span>
                                <span className="text-[#C2410C] font-semibold">
                                  {isBn ? 'বাকি' : 'Due'} ৳{formatNumber(recipient.dueAmountBDT)}
                                </span>
                              </>
                            )}
                            {source === 'customers' && (
                              <>
                                <span className="text-[#C8BCB0]">·</span>
                                <span className="font-sans text-[#8C7A6B]">
                                  {recipient.sourceType === 'SPECIAL'
                                    ? isBn
                                      ? 'বিশেষ'
                                      : 'Special'
                                    : isBn
                                    ? 'সাধারণ'
                                    : 'General'}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      {handedOffKeys[recipient.key] && (
                        <span className="text-[11px] font-semibold text-[#15803D] inline-flex items-center gap-1 shrink-0">
                          <Check className="w-3.5 h-3.5" />
                          <span>{isBn ? 'প্রস্তুত' : 'Opened'}</span>
                        </span>
                      )}
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {/* 2. Dynamic Missing Mobile Number Prompt (Only shown if selected customer lacks a saved phone) */}
          {missingPhoneRecipients.length > 0 && (
            <div
              className="p-4 bg-[#FFFBEB] border border-[#FDE68A] rounded-xs space-y-3"
              data-testid="sms-missing-phones-box"
            >
              <div className="flex items-start gap-2">
                <Phone className="w-4 h-4 text-[#B45309] mt-0.5 shrink-0" />
                <div>
                  <h3 className="text-xs font-bold text-[#92400E]">
                    {isBn
                      ? 'মোবাইল নম্বর যোগ করুন (এটি স্থায়ীভাবে সংরক্ষিত হবে)'
                      : 'Mobile Number Required (Will Be Saved & Retained)'}
                  </h3>
                  <p className="text-[11px] text-[#B45309] mt-0.5">
                    {isBn
                      ? 'নির্বাচিত ক্রেতার মোবাইল নম্বর পূর্বে সংরক্ষিত ছিল না। নিচে নম্বর লিখলে তা লেজারে সংরক্ষণ করেই এসএমএস পাঠানো যাবে।'
                      : 'Selected customer(s) had no mobile number saved. Enter the number below to retain it in this ledger and proceed.'}
                  </p>
                </div>
              </div>

              <div className="space-y-2.5">
                {missingPhoneRecipients.map(recipient => {
                  const draftVal = phoneDrafts[recipient.key] || '';
                  const isValidDraft = isValidSmsMobileNumber(draftVal);
                  return (
                    <div
                      key={recipient.key}
                      className="flex flex-col sm:flex-row sm:items-center gap-2 bg-white border border-[#F3DFAD] p-2.5 rounded-xs"
                    >
                      <div className="min-w-0 sm:w-44">
                        <label
                          htmlFor={`sms-missing-phone-${recipient.key}`}
                          className="block text-xs font-semibold text-[#1F1914] truncate"
                        >
                          {recipient.displayName}
                        </label>
                        {recipient.receiptNumbers[0] && (
                          <span className="text-[10.5px] font-mono text-[#8C7A6B]">
                            #{recipient.receiptNumbers[0]}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 flex-1">
                        <input
                          id={`sms-missing-phone-${recipient.key}`}
                          type="tel"
                          inputMode="tel"
                          value={draftVal}
                          onChange={e => handlePhoneDraftChange(recipient.key, e.target.value)}
                          placeholder={
                            isBn ? 'যেমন: 01711-000000' : 'e.g. 01711-000000'
                          }
                          aria-label={
                            isBn
                              ? `${recipient.displayName}-এর মোবাইল নম্বর`
                              : `Mobile number for ${recipient.displayName}`
                          }
                          className="flex-1 px-3 py-2 text-xs font-mono bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                        />
                        <button
                          type="button"
                          onClick={() => persistSingleMissingPhone(recipient)}
                          disabled={!draftVal.trim()}
                          className={`px-3 py-2 text-[11px] font-semibold rounded-xs transition-colors cursor-pointer whitespace-nowrap ${
                            isValidDraft
                              ? 'bg-[#2C241E] text-[#FAF8F5] hover:bg-[#43372E]'
                              : 'bg-[#EFE9DF] text-[#6B5E52] hover:bg-[#E5DDD0] disabled:opacity-50'
                          }`}
                        >
                          {isBn ? 'নম্বর সংরক্ষণ' : 'Save Number'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 3. Custom Message Text & Starter Templates */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="sms-custom-message"
                className="text-xs font-bold uppercase tracking-wider text-[#43372E]"
              >
                {isBn ? '২. এসএমএস বার্তা লিখুন' : '2. Custom SMS Text'}
              </label>

              <div className="flex flex-wrap items-center gap-1.5">
                {SMS_TEMPLATE_PRESETS.map(preset => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleApplyPreset(preset.id)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[10.5px] font-semibold bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#43372E] border border-[#DDD3C4] rounded-2xs transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3 text-[#644A32]" />
                    <span>{isBn ? preset.labelBn : preset.labelEn}</span>
                  </button>
                ))}
              </div>
            </div>

            <textarea
              id="sms-custom-message"
              rows={3}
              value={messageText}
              onChange={e => {
                setValidationError(null);
                setMessageText(e.target.value);
              }}
              placeholder={
                isBn
                  ? 'ক্রেতাকে পাঠানোর জন্য আপনার কাস্টম মেসেজ এখানে লিখুন (বাংলা বা ইংরেজি)...'
                  : 'Type your custom SMS message here (English or Bangla)...'
              }
              className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-[#FFFFFF] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E] leading-relaxed"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8C7A6B]">
              <span className="font-mono tabular-nums">
                {isBn
                  ? `${formatNumber(segmentStats.length)} অক্ষর · ${formatNumber(segmentStats.segments)} এসএমএস${segmentStats.isUnicode ? ' (বাংলা/ইউনিকোড)' : ''}`
                  : `${segmentStats.length} chars · ${segmentStats.segments} SMS${segmentStats.isUnicode ? ' (Unicode)' : ' (GSM-7)'}`}
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyText}
                  disabled={!messageText.trim()}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#644A32] hover:text-[#1F1914] disabled:opacity-40 cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  <span>
                    {copiedFeedback === 'text'
                      ? isBn
                        ? 'কপি হয়েছে'
                        : 'Copied'
                      : isBn
                      ? 'টেক্সট কপি'
                      : 'Copy Text'}
                  </span>
                </button>
                <span className="text-[#DDD3C4]">·</span>
                <button
                  type="button"
                  onClick={handleCopyPhones}
                  disabled={!allSelectedHaveValidPhones}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#644A32] hover:text-[#1F1914] disabled:opacity-40 cursor-pointer"
                >
                  <UserCheck className="w-3 h-3" />
                  <span>
                    {copiedFeedback === 'phones'
                      ? isBn
                        ? 'নম্বর কপি হয়েছে'
                        : 'Copied Numbers'
                      : isBn
                      ? 'নম্বর কপি'
                      : 'Copy Numbers'}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* 4. Individual 1-to-1 Handoff List when multiple saved customers are selected */}
          {selectedRecipients.length > 1 && allSelectedHaveValidPhones && (
            <div className="p-3.5 bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs space-y-2">
              <div className="text-[11px] font-semibold text-[#43372E]">
                {isBn
                  ? 'অথবা আলাদাভাবে ১-জন করে পাঠান (গ্রুপ MMS এড়াতে সবচেয়ে নির্ভরযোগ্য):'
                  : 'Or send individually 1-to-1 (avoids group MMS threads on phones):'}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {resolvedRecipientPhones.map(({ recipient, normalizedPhone }) => {
                  const singleUri = buildSmsUri({
                    phones: [normalizedPhone],
                    body: messageText.trim(),
                    isAppleDevice,
                  });
                  return (
                    <a
                      key={recipient.key}
                      href={singleUri}
                      target="_top"
                      onClick={() =>
                        setHandedOffKeys(prev => ({ ...prev, [recipient.key]: true }))
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold bg-white hover:bg-[#EFE9DF] text-[#1F1914] border border-[#DDD3C4] rounded-xs transition-colors"
                    >
                      <span>{recipient.displayName}</span>
                      <span className="font-mono text-[#8C7A6B]">
                        ({formatSmsPhoneDisplay(normalizedPhone)})
                      </span>
                      <ExternalLink className="w-3 h-3 text-[#644A32]" />
                    </a>
                  );
                })}
              </div>
            </div>
          )}

          {/* Inline Validation Error */}
          {validationError && (
            <div
              className="p-2.5 bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] rounded-xs text-xs flex items-center gap-2"
              role="alert"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{validationError}</span>
            </div>
          )}

          {/* Last Triggered Direct Link Confirmation */}
          {lastTriggeredUri && (
            <div className="p-2.5 bg-[#FAF8F5] border border-[#E8E2D9] text-[#43372E] rounded-xs text-[11px] flex items-center justify-between gap-2">
              <span>
                {isBn
                  ? 'ডিভাইসের এসএমএস অ্যাপে হ্যান্ডঅফ পাঠানো হয়েছে।'
                  : 'Handoff triggered to your device SMS app.'}
              </span>
              <a
                href={lastTriggeredUri}
                target="_top"
                className="font-semibold text-[#644A32] underline inline-flex items-center gap-1 shrink-0"
              >
                <span>{isBn ? 'আবার খুলুন' : 'Open again'}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-[#E8E2D9] bg-[#FAF8F5] flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 sm:py-2 min-h-[42px] sm:min-h-[38px] text-xs font-semibold text-[#43372E] bg-white hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer"
          >
            {isBn ? 'বাতিল করুন' : 'Close'}
          </button>

          {/* If all selected customers already have saved numbers & message is non-empty, render direct semantic <a href="sms:..."> link */}
          {missingPhoneRecipients.length === 0 && primarySmsUri ? (
            <a
              href={primarySmsUri}
              target="_top"
              data-testid="sms-handoff-link"
              onClick={() => {
                const markMap: Record<string, boolean> = {};
                selectedRecipients.forEach(r => {
                  markMap[r.key] = true;
                });
                setHandedOffKeys(prev => ({ ...prev, ...markMap }));
                setLastTriggeredUri(primarySmsUri);
              }}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 sm:py-2 min-h-[42px] sm:min-h-[38px] text-xs font-semibold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-xs transition-colors shadow-xs"
            >
              <MessageSquare className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>
                {isBn
                  ? `ডিভাইস SMS অ্যাপে পাঠান (${formatNumber(selectedRecipients.length)} জন)`
                  : `Open Device SMS App (${selectedRecipients.length})`}
              </span>
              <ExternalLink className="w-3.5 h-3.5 text-[#E2D4C3]" />
            </a>
          ) : (
            <button
              type="button"
              data-testid="sms-save-and-handoff-btn"
              onClick={handleSaveMissingAndHandoff}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 sm:py-2 min-h-[42px] sm:min-h-[38px] text-xs font-semibold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-xs transition-colors shadow-xs cursor-pointer"
            >
              <MessageSquare className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>
                {missingPhoneRecipients.length > 0
                  ? isBn
                    ? 'নম্বর সংরক্ষণ ও SMS অ্যাপে পাঠান'
                    : 'Save Number & Open SMS App'
                  : isBn
                  ? 'ডিভাইস SMS অ্যাপে পাঠান'
                  : 'Open Device SMS App'}
              </span>
              <ExternalLink className="w-3.5 h-3.5 text-[#E2D4C3]" />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
};
