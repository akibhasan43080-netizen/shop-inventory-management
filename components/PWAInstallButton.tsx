import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Smartphone, Share, PlusSquare, X } from 'lucide-react';
import { usePWAInstall } from '../utils/usePWAInstall';
import { useLanguage } from '../context/LanguageContext';
import { useBranding } from '../context/BrandingContext';

interface PWAInstallButtonProps {
  compact?: boolean;
  className?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  className = '',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const { language } = useLanguage();
  const { branding } = useBranding();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  // Automatically hide once running in standalone installed PWA mode
  if (isInstalled) {
    return null;
  }

  // Chromium / Android / Desktop native install prompt
  if (isInstallable) {
    if (compact) {
      return (
        <button
          type="button"
          onClick={install}
          className={`w-10 h-10 rounded-xs flex items-center justify-center border border-[#D4AF37]/60 bg-[#2C241E] hover:bg-[#43372E] text-[#FAF8F5] shadow-2xs transition-colors cursor-pointer ${className}`}
          title={language === 'bn' ? 'অ্যাপ ইনস্টল করুন (Install App)' : 'Install App'}
          aria-label={language === 'bn' ? 'অ্যাপ ইনস্টল করুন' : 'Install App'}
        >
          <Download className="w-4 h-4 text-[#D4AF37]" />
        </button>
      );
    }

    return (
      <button
        type="button"
        onClick={install}
        className={`w-full px-2.5 py-2 rounded-xs border border-[#D4AF37]/50 bg-[#2C241E] hover:bg-[#43372E] text-[#FAF8F5] flex items-center justify-between gap-2 shadow-2xs transition-all cursor-pointer group ${className}`}
        title={language === 'bn' ? 'ডিভাইসে অ্যাপ ইনস্টল করুন' : `Install ${branding.storeName} on this device`}
        aria-label={language === 'bn' ? 'অ্যাপ ইনস্টল করুন' : 'Install App'}
      >
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-6 h-6 rounded-2xs bg-[#D4AF37]/20 border border-[#D4AF37]/40 flex items-center justify-center shrink-0">
            <Download className="w-3.5 h-3.5 text-[#D4AF37]" />
          </div>
          <span className="text-[11px] font-bold tracking-wide truncate">
            {language === 'bn' ? 'অ্যাপ ইনস্টল করুন' : 'Install App'}
          </span>
        </div>
        <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded-2xs bg-[#D4AF37]/20 text-[#E2D4C3] border border-[#D4AF37]/30 shrink-0">
          PWA
        </span>
      </button>
    );
  }

  // iOS Safari flow (beforeinstallprompt is not supported by WebKit)
  if (isIOS) {
    const guideModal = showIOSGuide ? (
      <div
        className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-fadeIn select-none"
        onClick={e => {
          if (e.target === e.currentTarget) setShowIOSGuide(false);
        }}
        role="dialog"
        aria-modal="true"
      >
        <div className="w-full max-w-sm rounded-sm bg-[#FAF8F5] border border-[#DDD3C4] p-5 shadow-2xl text-[#1F1914] space-y-4">
          <div className="flex items-center justify-between border-b border-[#E8E2D9] pb-3">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xs bg-[#2C241E] text-[#D4AF37] flex items-center justify-center shrink-0">
                <Smartphone className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-serif-luxury text-sm font-bold text-[#1F1914]">
                  {language === 'bn' ? 'আইফোন / আইপ্যাডে ইনস্টল করুন' : 'Install on iPhone / iPad'}
                </h3>
                <p className="text-[10.5px] text-[#8C7A6B]">
                  {language === 'bn'
                    ? `হোম স্ক্রিনে ${branding.storeName} যুক্ত করুন`
                    : `Add ${branding.storeName} to Home Screen`}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="p-1 text-[#8C7A6B] hover:text-[#1F1914] rounded-xs cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-2.5 text-xs text-[#43372E]">
            <div className="flex items-center gap-2.5 bg-white border border-[#E8E2D9] p-2.5 rounded-xs">
              <Share className="w-4 h-4 text-[#B45309] shrink-0" />
              <span>
                {language === 'bn'
                  ? '১. সাফারি ব্রাউজারের নিচে Share বাটনে ট্যাপ করুন।'
                  : '1. Tap the Share button in your Safari toolbar.'}
              </span>
            </div>
            <div className="flex items-center gap-2.5 bg-white border border-[#E8E2D9] p-2.5 rounded-xs">
              <PlusSquare className="w-4 h-4 text-[#15803D] shrink-0" />
              <span>
                {language === 'bn'
                  ? '২. নিচে স্ক্রল করে "Add to Home Screen" সিলেক্ট করুন।'
                  : '2. Scroll down and tap "Add to Home Screen".'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowIOSGuide(false)}
            className="w-full py-2 rounded-xs bg-[#2C241E] hover:bg-[#43372E] text-[#FAF8F5] text-xs font-semibold transition-colors cursor-pointer"
          >
            {language === 'bn' ? 'ঠিক আছে' : 'Got It'}
          </button>
        </div>
      </div>
    ) : null;

    return (
      <>
        {compact ? (
          <button
            type="button"
            onClick={() => setShowIOSGuide(true)}
            className={`w-10 h-10 rounded-xs flex items-center justify-center border border-[#DDD3C4] bg-[#FFFFFF] hover:bg-[#FAF8F5] text-[#1F1914] shadow-2xs transition-colors cursor-pointer ${className}`}
            title={language === 'bn' ? 'আইওএস-এ ইনস্টল করুন' : 'Install on iOS'}
            aria-label={language === 'bn' ? 'আইওএস-এ ইনস্টল করুন' : 'Install on iOS'}
          >
            <Download className="w-4 h-4 text-[#644A32]" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setShowIOSGuide(true)}
            className={`w-full px-2.5 py-2 rounded-xs border border-[#DDD3C4] bg-[#FFFFFF] hover:bg-[#FAF8F5] text-[#1F1914] flex items-center justify-between gap-2 shadow-2xs transition-colors cursor-pointer ${className}`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Download className="w-3.5 h-3.5 text-[#644A32] shrink-0" />
              <span className="text-[11px] font-semibold truncate">
                {language === 'bn' ? 'আইফোনে ইনস্টল করুন' : 'Install on iOS'}
              </span>
            </div>
            <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded-2xs bg-[#FAF8F5] text-[#8C7A6B] border border-[#E8E2D9] shrink-0">
              iOS
            </span>
          </button>
        )}
        {guideModal && (typeof document !== 'undefined' ? createPortal(guideModal, document.body) : guideModal)}
      </>
    );
  }

  return null;
};
