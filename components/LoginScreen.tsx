import React, { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { banglaToEnglishDigits } from '../utils/banglaInput';
import { 
  Lock, 
  Mail, 
  ShieldCheck, 
  AlertCircle, 
  CheckCircle2, 
  Loader2, 
  Languages, 
  Eye, 
  EyeOff,
  KeyRound,
  Delete,
  ArrowRight
} from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

export const LoginScreen: React.FC = () => {
  const { signInAdmin, loginAsStaff, resetPassword, pinLockoutSeconds } = useAuth();
  const { language, toggleLanguage, t, formatNumber } = useLanguage();

  const [activeMode, setActiveMode] = useState<'staff' | 'admin'>('staff');
  
  // Staff PIN State
  const [pinDigits, setPinDigits] = useState<string>('');
  const [pinLoading, setPinLoading] = useState(false);

  // Owner Email/Password State (never prefill or expose any email on counter screens)
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [adminLoading, setAdminLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const isPinLocked = pinLockoutSeconds > 0;

  // Handle Staff PIN Input (functional updater prevents dropped taps on fast touch screens)
  const handlePinDigit = (digit: string) => {
    if (pinLoading || isPinLocked) return;
    setError(null);
    setSuccessMsg(null);
    setPinDigits(prev => (prev.length < 4 ? prev + digit : prev));
  };

  const handlePinBackspace = () => {
    if (pinLoading || isPinLocked) return;
    setError(null);
    setPinDigits(prev => prev.slice(0, -1));
  };

  const handlePinClear = () => {
    if (pinLoading || isPinLocked) return;
    setError(null);
    setPinDigits('');
  };

  const triggerStaffLogin = async (pinToTest: string) => {
    if (isPinLocked || pinLoading) return;
    setPinLoading(true);
    const result = await loginAsStaff(pinToTest);
    setPinLoading(false);

    if (!result.success) {
      setError(result.error || t.invalidPin);
      setPinDigits('');
    }
  };

  useEffect(() => {
    if (activeMode === 'staff' && pinDigits.length === 4 && !pinLoading && !isPinLocked) {
      triggerStaffLogin(pinDigits);
    }
  }, [pinDigits, activeMode, isPinLocked]);

  // Allow typing 4-digit Staff PIN from both English and Avro Bangla keyboards
  useEffect(() => {
    if (activeMode !== 'staff') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (pinLoading || isPinLocked) return;
      const activeEl = document.activeElement;
      if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) return;
      const normalized = banglaToEnglishDigits(e.key);
      if (normalized >= '0' && normalized <= '9') {
        e.preventDefault();
        handlePinDigit(normalized);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handlePinBackspace();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        handlePinClear();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeMode, pinLoading, isPinLocked]);

  // Handle Owner Email/Password Submit
  const handleAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!email.trim()) {
      setError('Please enter your owner email address.');
      return;
    }

    if (!password) {
      setError('Please enter your owner password.');
      return;
    }

    setAdminLoading(true);
    const result = await signInAdmin(email.trim(), password);
    setAdminLoading(false);

    if (!result.success) {
      setError(result.error || 'Authentication failed. Please verify your credentials.');
    }
  };

  const handleForgotPassword = async () => {
    setError(null);
    setSuccessMsg(null);
    if (!email.trim()) {
      setError('Please enter your owner email first to receive a password reset link.');
      return;
    }
    setAdminLoading(true);
    const result = await resetPassword(email.trim());
    setAdminLoading(false);

    if (result.success) {
      setSuccessMsg(result.message || 'Password reset email sent.');
    } else {
      setError(result.error || 'Failed to send reset email.');
    }
  };

  return (
    <div className="min-h-dvh w-full bg-[#FAF8F5] text-[#1F1914] flex flex-col justify-between px-4 py-3 sm:px-6 sm:py-4 relative select-none">
      {/* Top Header: Brand Logo + Language Switcher */}
      <div className="max-w-5xl w-full mx-auto flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-14 h-9 sm:w-16 sm:h-10 rounded-xs bg-white border border-[#E8E2D9] flex items-center justify-center shadow-2xs overflow-hidden shrink-0">
            <img
              src="/assets/aistudio/image_fa12c5a7.png"
              alt={t.brandName}
              className="w-full h-full object-cover object-center"
            />
          </div>
          <div className="min-w-0">
            <span className="font-serif-luxury text-base sm:text-xl font-bold tracking-tight text-[#1F1914] block leading-tight truncate">
              {t.brandName}
            </span>
            <span className="text-[10px] text-[#8C7A6B] tracking-wider uppercase font-medium block truncate">
              {t.brandTagline}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton />
          <button
            type="button"
            onClick={toggleLanguage}
            className="flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-semibold rounded-xs border border-[#DDD3C4] bg-[#FFFFFF] hover:bg-[#FAF8F5] text-[#1F1914] transition-all shadow-2xs whitespace-nowrap shrink-0 cursor-pointer"
            title={t.toggleLanguageTooltip}
          >
            <Languages className="w-3.5 h-3.5 text-[#644A32] shrink-0" />
            <span className="text-xs font-medium">
              {language === 'en' ? 'EN · বাংলা' : 'বাংলা · EN'}
            </span>
          </button>
        </div>
      </div>

      {/* Main Centered Login Card */}
      <div className="w-full max-w-md mx-auto my-auto py-2 sm:py-3">
        <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm shadow-xl p-4 sm:p-5 relative text-[#1F1914]">
          {/* Card Header & Logo */}
          <div className="text-center pb-3 border-b border-[#F0EBE1]">
            <div className="w-24 h-10 sm:w-28 sm:h-11 rounded-sm bg-white border border-[#E8E2D9] flex items-center justify-center mx-auto mb-2 shadow-xs overflow-hidden">
              <img
                src="/assets/aistudio/image_fa12c5a7.png"
                alt={t.brandName}
                className="w-full h-full object-cover object-center"
              />
            </div>
            <h1 className="font-serif-luxury text-lg sm:text-xl font-bold text-[#1F1914] leading-tight">
              {activeMode === 'staff' ? t.staffPinTitle : t.authOwnerTitle}
            </h1>
            <p className="text-[11.5px] text-[#8C7A6B] mt-1 max-w-xs mx-auto leading-snug">
              {activeMode === 'staff' ? t.staffPinSub : t.authOwnerSub}
            </p>
          </div>

          {/* Mode Switcher Tabs */}
          <div className="mt-3.5 grid grid-cols-2 gap-1.5 p-1 bg-[#F5EFE6] border border-[#E8E2D9] rounded-sm text-xs">
            <button
              type="button"
              onClick={() => {
                setActiveMode('staff');
                setError(null);
                setSuccessMsg(null);
              }}
              className={`flex items-center justify-center gap-1.5 min-h-[38px] py-1.5 px-3 rounded-xs font-semibold transition-all cursor-pointer ${
                activeMode === 'staff'
                  ? 'bg-[#2C241E] text-[#FAF8F5] shadow-xs'
                  : 'text-[#6B5E52] hover:text-[#1F1914]'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{t.tabStaffPin}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveMode('admin');
                setError(null);
                setSuccessMsg(null);
              }}
              className={`flex items-center justify-center gap-1.5 min-h-[38px] py-1.5 px-3 rounded-xs font-semibold transition-all cursor-pointer ${
                activeMode === 'admin'
                  ? 'bg-[#2C241E] text-[#FAF8F5] shadow-xs'
                  : 'text-[#6B5E52] hover:text-[#1F1914]'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{t.tabOwnerAdmin}</span>
            </button>
          </div>

          {/* Active Lockout Banner */}
          {isPinLocked && activeMode === 'staff' && (
            <div className="mt-4 p-3 rounded-xs bg-[#FFFBEB] border border-[#F59E0B] text-[#92400E] text-xs flex items-start gap-2 animate-fadeIn">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
              <span className="leading-snug font-medium">
                {language === 'bn'
                  ? `অতিরিক্ত ভুল পিনের কারণে কাউন্টার সাময়িকভাবে লক আছে। ${formatNumber(pinLockoutSeconds)} সেকেন্ড পর চেষ্টা করুন।`
                  : `Counter temporarily locked due to repeated invalid PINs. Try again in ${pinLockoutSeconds}s.`}
              </span>
            </div>
          )}

          {/* Error Banner */}
          {error && !isPinLocked && (
            <div className="mt-4 p-3 rounded-xs bg-[#FEF2F2] border border-[#FCA5A5] text-[#991B1B] text-xs flex items-start gap-2 animate-fadeIn">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="leading-snug">{error}</span>
            </div>
          )}

          {/* Success Banner */}
          {successMsg && (
            <div className="mt-4 p-3 rounded-xs bg-[#F0FDF4] border border-[#DCFCE7] text-[#15803D] text-xs flex items-start gap-2 animate-fadeIn">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="leading-snug">{successMsg}</span>
            </div>
          )}

          {/* TAB 1: STAFF QUICK PIN PAD */}
          {activeMode === 'staff' ? (
            <div className="mt-3.5 space-y-3 animate-fadeIn">
              {/* 4-Digit Indicator Bubbles */}
              <div className="flex items-center justify-center gap-3.5 py-1">
                {[0, 1, 2, 3].map((index) => {
                  const isFilled = pinDigits.length > index;
                  return (
                    <div
                      key={index}
                      className={`w-3.5 h-3.5 rounded-full transition-all duration-200 border-2 ${
                        isFilled
                          ? 'bg-[#2C241E] border-[#2C241E] scale-110 shadow-xs'
                          : 'bg-[#FAF8F5] border-[#DDD3C4]'
                      }`}
                    />
                  );
                })}
              </div>

              {/* Tactile Numeric Keypad (Optimized for Mobile/POS) */}
              <div className="grid grid-cols-3 gap-2 max-w-[264px] mx-auto">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                  <button
                    key={digit}
                    type="button"
                    onClick={() => handlePinDigit(digit)}
                    disabled={pinLoading || isPinLocked}
                    className="h-11 sm:h-12 rounded-sm bg-[#FAF8F5] hover:bg-[#EFE9DF] active:bg-[#E2D8C9] border border-[#DDD3C4] text-[#1F1914] font-serif-luxury font-bold text-lg sm:text-xl flex items-center justify-center transition-all cursor-pointer shadow-xs active:scale-95 disabled:opacity-40 disabled:pointer-events-none"
                  >
                    {formatNumber(digit)}
                  </button>
                ))}

                {/* Bottom Row: Clear, 0, Backspace */}
                <button
                  type="button"
                  onClick={handlePinClear}
                  disabled={pinLoading || isPinLocked || pinDigits.length === 0}
                  className="h-11 sm:h-12 rounded-sm bg-[#FAF8F5] hover:bg-[#EFE9DF] active:bg-[#E2D8C9] border border-[#DDD3C4] text-[#8C7A6B] text-xs font-semibold uppercase tracking-wider flex items-center justify-center transition-all cursor-pointer active:scale-95 disabled:opacity-30 disabled:pointer-events-none"
                >
                  {t.pinPadClear}
                </button>

                <button
                  type="button"
                  onClick={() => handlePinDigit('0')}
                  disabled={pinLoading || isPinLocked}
                  className="h-11 sm:h-12 rounded-sm bg-[#FAF8F5] hover:bg-[#EFE9DF] active:bg-[#E2D8C9] border border-[#DDD3C4] text-[#1F1914] font-serif-luxury font-bold text-lg sm:text-xl flex items-center justify-center transition-all cursor-pointer shadow-xs active:scale-95 disabled:opacity-40 disabled:pointer-events-none"
                >
                  {formatNumber('0')}
                </button>

                <button
                  type="button"
                  onClick={handlePinBackspace}
                  disabled={pinLoading || isPinLocked || pinDigits.length === 0}
                  className="h-11 sm:h-12 rounded-sm bg-[#FAF8F5] hover:bg-[#EFE9DF] active:bg-[#E2D8C9] border border-[#DDD3C4] text-[#43372E] flex items-center justify-center transition-all cursor-pointer active:scale-95 disabled:opacity-30 disabled:pointer-events-none"
                  title="Backspace"
                >
                  <Delete className="w-5 h-5" />
                </button>
              </div>

              {/* Submit or Loading status */}
              <div className="pt-0.5 text-center">
                <button
                  type="button"
                  onClick={() => triggerStaffLogin(pinDigits)}
                  disabled={pinDigits.length !== 4 || pinLoading || isPinLocked}
                  className="w-full min-h-[44px] flex items-center justify-center gap-2 py-2.5 px-4 bg-[#2C241E] text-[#FAF8F5] hover:bg-[#43372E] active:scale-[0.99] rounded-xs font-semibold text-xs tracking-wider uppercase transition-all shadow-xs disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                >
                  {pinLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-[#E2D4C3]" />
                      <span>Verifying PIN...</span>
                    </>
                  ) : (
                    <>
                      <span>{t.pinPadSubmit}</span>
                      <ArrowRight className="w-4 h-4 text-[#E2D4C3]" />
                    </>
                  )}
                </button>
              </div>
            </div>
          ) : (
            /* TAB 2: STORE OWNER LOGIN FORM */
            <form onSubmit={handleAdminSubmit} className="mt-4 space-y-3.5 animate-fadeIn">
                {/* Account Email Field */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-bold text-[#43372E] uppercase tracking-wider">
                      {t.authEmailLabel}
                    </label>
                  </div>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#8C7A6B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="email"
                      required
                      autoComplete="username"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="owner@gmail.com"
                      className="w-full pl-9 pr-3 py-2.5 min-h-[44px] text-xs bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] placeholder-[#A89A8D] focus:outline-none focus:border-[#2C241E] focus:ring-1 focus:ring-[#2C241E] transition-all font-mono"
                    />
                  </div>
                </div>

                {/* Password Field */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-bold text-[#43372E] uppercase tracking-wider">
                      {t.authPasswordLabel}
                    </label>
                    <button
                      type="button"
                      onClick={handleForgotPassword}
                      className="text-[11px] text-[#8C7A6B] hover:text-[#1F1914] underline transition-colors cursor-pointer"
                    >
                      {language === 'bn' ? 'পাসওয়ার্ড ভুলে গেছেন?' : 'Forgot password?'}
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#8C7A6B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full pl-9 pr-11 py-2.5 min-h-[44px] text-xs bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] placeholder-[#A89A8D] focus:outline-none focus:border-[#2C241E] focus:ring-1 focus:ring-[#2C241E] transition-all font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8C7A6B] hover:text-[#1F1914] p-2 cursor-pointer transition-colors"
                      title={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {/* Submit Button */}
                <button
                  type="submit"
                  disabled={adminLoading}
                  className="w-full min-h-[46px] flex items-center justify-center gap-2 py-2.5 px-4 bg-[#2C241E] text-[#FAF8F5] hover:bg-[#43372E] active:scale-[0.99] rounded-xs font-semibold text-xs tracking-wider uppercase transition-all shadow-xs disabled:opacity-50 disabled:pointer-events-none cursor-pointer mt-2"
                >
                  {adminLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-[#E2D4C3]" />
                      <span>{language === 'bn' ? 'যাচাই করা হচ্ছে...' : 'Verifying Owner Account...'}</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4 text-[#E2D4C3]" />
                      <span>{t.authSubmitSignIn}</span>
                    </>
                  )}
                </button>
              </form>
          )}
        </div>
      </div>

      {/* Boutique Location Footer */}
      <div className="max-w-md w-full mx-auto text-center text-xs text-[#8C7A6B]">
        <span>{t.brandLocation}</span>
      </div>
    </div>
  );
};
