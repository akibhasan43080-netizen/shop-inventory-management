import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_BRANDING,
  ResolvedStoreBranding,
  StoreBrandingConfig,
  loadStoredBranding,
  normalizeBrandingConfig,
  resetStoredBranding,
  resolveBrandingForLanguage,
  saveStoredBranding,
} from '../config/branding';
import { useLanguage } from './LanguageContext';

interface BrandingContextType {
  brandingConfig: StoreBrandingConfig;
  branding: ResolvedStoreBranding;
  updateBranding: (updates: Partial<StoreBrandingConfig>) => StoreBrandingConfig;
  resetBranding: () => StoreBrandingConfig;
}

const BrandingContext = createContext<BrandingContextType | undefined>(undefined);

export const BrandingProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { language } = useLanguage();
  const [brandingConfig, setBrandingConfig] = useState<StoreBrandingConfig>(() =>
    loadStoredBranding()
  );

  const branding = useMemo(
    () => resolveBrandingForLanguage(brandingConfig, language),
    [brandingConfig, language]
  );

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = `${branding.storeName} - ${branding.tagline}`;
    }
  }, [branding.storeName, branding.tagline]);

  const updateBranding = (updates: Partial<StoreBrandingConfig>): StoreBrandingConfig => {
    const merged = normalizeBrandingConfig({ ...brandingConfig, ...updates });
    const saved = saveStoredBranding(merged);
    setBrandingConfig(saved);
    return saved;
  };

  const resetBranding = (): StoreBrandingConfig => {
    const defaults = resetStoredBranding();
    setBrandingConfig(defaults);
    return defaults;
  };

  return (
    <BrandingContext.Provider
      value={{
        brandingConfig,
        branding,
        updateBranding,
        resetBranding,
      }}
    >
      {children}
    </BrandingContext.Provider>
  );
};

export const useBranding = (): BrandingContextType => {
  const ctx = useContext(BrandingContext);
  if (!ctx) {
    return {
      brandingConfig: DEFAULT_BRANDING,
      branding: resolveBrandingForLanguage(DEFAULT_BRANDING, 'en'),
      updateBranding: () => DEFAULT_BRANDING,
      resetBranding: () => DEFAULT_BRANDING,
    };
  }
  return ctx;
};
