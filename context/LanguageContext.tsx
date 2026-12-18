import React, { createContext, useContext, useState, useEffect } from 'react';
import { Language, translations, toBanglaDigits } from '../i18n/translations';

interface LanguageContextType {
  language: Language;
  toggleLanguage: () => void;
  setLanguage: (lang: Language) => void;
  t: typeof translations.en;
  formatNumber: (val: number | string) => string;
}

const LanguageContext = createContext<LanguageContextType | null>(null);

const STORAGE_KEY_LANG = 'store_pos_lang_pref_v1';

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<Language>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_LANG);
      const initial: Language = stored === 'bn' || stored === 'en' ? stored : 'en';
      if (typeof document !== 'undefined') {
        document.documentElement.lang = initial;
      }
      return initial;
    } catch {
      return 'en';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_LANG, language);
      document.documentElement.lang = language;
    } catch (err) {
      console.warn('Could not save language preference:', err);
    }
  }, [language]);

  const toggleLanguage = () => {
    setLanguageState(prev => (prev === 'en' ? 'bn' : 'en'));
  };

  const setLanguage = (lang: Language) => {
    setLanguageState(lang);
  };

  const t = translations[language];

  const formatNumber = (val: number | string): string => {
    if (language === 'bn') {
      return toBanglaDigits(val);
    }
    return String(val);
  };

  return (
    <LanguageContext.Provider
      value={{
        language,
        toggleLanguage,
        setLanguage,
        t,
        formatNumber,
      }}
    >
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = () => {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return context;
};
