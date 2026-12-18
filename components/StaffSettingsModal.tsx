import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useAuth, DEFAULT_STAFF_PIN } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { sanitizeDigitsOnly } from '../utils/banglaInput';
import { 
  KeyRound, 
  ShieldCheck, 
  X, 
  CheckCircle2, 
  AlertCircle, 
  RefreshCcw, 
  Eye, 
  EyeOff,
  Check,
  Ban,
  Lock
} from 'lucide-react';

interface StaffSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const StaffSettingsModal: React.FC<StaffSettingsModalProps> = ({ isOpen, onClose }) => {
  const { staffPin, updateStaffPin, isOwnerAdmin } = useAuth();
  const { t, formatNumber } = useLanguage();

  const [newPin, setNewPin] = useState('');
  const [showCurrentPin, setShowCurrentPin] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleUpdatePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const clean = newPin.trim();
    if (!/^\d{4}$/.test(clean)) {
      setError(t.pinMustBe4Digits);
      return;
    }

    setLoading(true);
    const result = await updateStaffPin(clean);
    setLoading(false);

    if (result.success) {
      setSuccess(t.pinUpdatedSuccess);
      setNewPin('');
    } else {
      setError(result.error || 'Failed to update PIN.');
    }
  };

  const handleResetToDefault = async () => {
    setError(null);
    setSuccess(null);
    setLoading(true);
    const result = await updateStaffPin(DEFAULT_STAFF_PIN);
    setLoading(false);

    if (result.success) {
      setSuccess(`${t.pinUpdatedSuccess} (Reset to ${DEFAULT_STAFF_PIN})`);
      setNewPin('');
    } else {
      setError(result.error || 'Failed to reset PIN.');
    }
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 animate-fadeIn"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm max-w-2xl w-full p-4 sm:p-5 shadow-2xl space-y-3.5 text-[#1F1914] relative max-h-[95vh] overflow-y-auto md:overflow-visible">
        {/* Modal Header */}
        <div className="flex items-start justify-between border-b border-[#E8E2D9] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-sm bg-[#2C241E] text-[#FAF8F5] flex items-center justify-center shadow-xs">
              <KeyRound className="w-4 h-4 text-[#E2D4C3]" />
            </div>
            <div>
              <h2 className="font-serif-luxury text-lg font-bold text-[#1F1914] leading-tight">
                {t.staffSettingsTitle}
              </h2>
              <p className="text-[11px] text-[#8C7A6B]">
                {t.staffSettingsSub}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[#8C7A6B] hover:text-[#1F1914] p-1 rounded-xs transition-colors cursor-pointer"
            title="Close"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Feedback Notices */}
        {error && (
          <div className="p-2.5 bg-[#FEF2F2] border border-[#FCA5A5] text-[#991B1B] text-xs rounded-xs flex items-center gap-2 animate-fadeIn">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {success && (
          <div className="p-2.5 bg-[#F0FDF4] border border-[#BBF7D0] text-[#15803D] text-xs rounded-xs flex items-center gap-2 animate-fadeIn">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{success}</span>
          </div>
        )}

        {/* Side-by-side Current PIN + Change PIN */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="bg-[#FFFFFF] border border-[#E8E2D9] p-3.5 rounded-xs flex flex-col justify-between gap-2">
            <div>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[#8C7A6B] block">
                {t.currentPinLabel}
              </span>
              <span className="font-mono font-bold text-2xl text-[#1F1914] tracking-widest mt-0.5 block">
                {showCurrentPin ? staffPin : '••••'}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowCurrentPin(!showCurrentPin)}
                className="flex-1 py-1.5 px-2 text-[#6B5E52] hover:text-[#1F1914] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer text-xs flex items-center justify-center gap-1.5"
                title={showCurrentPin ? 'Hide PIN' : 'Reveal PIN'}
              >
                {showCurrentPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{showCurrentPin ? 'Hide' : 'Show'}</span>
              </button>

              <button
                type="button"
                onClick={handleResetToDefault}
                disabled={loading || staffPin === DEFAULT_STAFF_PIN}
                className="flex-1 py-1.5 px-2 text-[#8C7A6B] hover:text-[#2C241E] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer text-xs flex items-center justify-center gap-1.5 disabled:opacity-40"
                title="Reset PIN to default 1234"
              >
                <RefreshCcw className="w-3.5 h-3.5" />
                <span>Default (1234)</span>
              </button>
            </div>
          </div>

          <form onSubmit={handleUpdatePin} className="bg-[#FFFFFF] border border-[#E8E2D9] p-3.5 rounded-xs flex flex-col justify-between gap-2">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-[#43372E] mb-1.5">
                {t.newPinLabel}
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={4}
                  value={newPin}
                  onChange={(e) => setNewPin(sanitizeDigitsOnly(e.target.value, 4))}
                  placeholder={t.newPinPlaceholder}
                  className="w-full px-3 py-1.5 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-sm font-mono tracking-widest text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                  required
                />
                <button
                  type="submit"
                  disabled={loading || newPin.length !== 4}
                  className="shrink-0 px-3.5 py-2 bg-[#2C241E] text-[#FAF8F5] hover:bg-[#43372E] rounded-xs text-xs font-semibold uppercase tracking-wider transition-all shadow-xs disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  {t.updatePinBtn}
                </button>
              </div>
            </div>
            <p className="text-[10.5px] text-[#8C7A6B]">
              Shop floor devices use this PIN on the login screen to unlock counter operations.
            </p>
          </form>
        </div>

        {/* Dual-Tier Permission Matrix Checklist */}
        <div className="pt-2 border-t border-[#E8E2D9] space-y-2">
          <span className="block text-[11px] font-bold uppercase tracking-wider text-[#6B5E52]">
            {t.staffPermissionsTitle}
          </span>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
            <div className="flex items-center gap-2 text-[#15803D]">
              <Check className="w-3.5 h-3.5 shrink-0 text-[#16A34A]" />
              <span>{t.permCanScan}</span>
            </div>
            <div className="flex items-center gap-2 text-[#15803D]">
              <Check className="w-3.5 h-3.5 shrink-0 text-[#16A34A]" />
              <span>{t.permCanCatalog}</span>
            </div>
            <div className="flex items-center gap-2 text-[#15803D]">
              <Check className="w-3.5 h-3.5 shrink-0 text-[#16A34A]" />
              <span>{t.permCanTags}</span>
            </div>
            <div className="flex items-center gap-2 text-[#15803D]">
              <Check className="w-3.5 h-3.5 shrink-0 text-[#16A34A]" />
              <span>{t.permNoCreateProduct}</span>
            </div>
            <div className="flex items-center gap-2 text-[#C2410C]">
              <Lock className="w-3.5 h-3.5 shrink-0 text-[#DC2626]" />
              <span>{t.permNoAnalytics}</span>
            </div>
            <div className="flex items-center gap-2 text-[#C2410C]">
              <Ban className="w-3.5 h-3.5 shrink-0 text-[#DC2626]" />
              <span>{t.permNoDelete}</span>
            </div>
            <div className="flex items-center gap-2 text-[#C2410C]">
              <Lock className="w-3.5 h-3.5 shrink-0 text-[#DC2626]" />
              <span>{t.permNoValuation}</span>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="pt-2.5 border-t border-[#E8E2D9] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold text-[#5A4D41] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer"
          >
            {t.dismiss}
          </button>
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
};
