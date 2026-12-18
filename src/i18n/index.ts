import { useSyncExternalStore } from 'react';
import { AppLanguage } from '../types/studio';
import { id } from './locales/id';
import { en, type TranslationDictionary } from './locales/en';

export type { TranslationDictionary };
export * from './glossary';

export const LANGUAGE_STORAGE_KEY = 'apl_cc_language_v1';

const LOCALES: Record<AppLanguage, TranslationDictionary> = {
  id: id as TranslationDictionary,
  en,
};

const languageListeners = new Set<() => void>();

function notifyLanguageListeners(): void {
  for (const listener of languageListeners) {
    listener();
  }
}

export function subscribeLanguageChange(listener: () => void): () => void {
  languageListeners.add(listener);
  if (typeof window === 'undefined') {
    return () => {
      languageListeners.delete(listener);
    };
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === LANGUAGE_STORAGE_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    languageListeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function loadSavedLanguage(): AppLanguage {
  if (typeof window === 'undefined') return 'id';
  try {
    const raw = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (raw === 'en' || raw === 'id') return raw;
  } catch {
    // ignore storage access errors
  }
  return 'id';
}

export function saveLanguagePreference(lang: AppLanguage): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
  } catch {
    // ignore
  }
  notifyLanguageListeners();
}

export function useAppLanguage(): AppLanguage {
  return useSyncExternalStore(
    subscribeLanguageChange,
    loadSavedLanguage,
    () => 'id'
  );
}

export function getDictionary(lang: AppLanguage): TranslationDictionary {
  return LOCALES[lang] || LOCALES.id;
}

export function formatTemplate(
  template: string,
  vars?: Record<string, string | number>
): string {
  if (!vars) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) =>
    vars[key] !== undefined ? String(vars[key]) : ''
  );
}

export function getDateLocale(lang: AppLanguage): string {
  return lang === 'en' ? 'en-US' : 'id-ID';
}

export function formatLocaleTime(
  lang: AppLanguage,
  dateInput?: string | number | Date
): string {
  try {
    const date = dateInput ? new Date(dateInput) : new Date();
    if (Number.isNaN(date.getTime())) return String(dateInput || '');
    return date.toLocaleTimeString(getDateLocale(lang), {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return String(dateInput || '');
  }
}

export function formatLocaleTimeWithSeconds(
  lang: AppLanguage,
  dateInput?: string | number | Date
): string {
  try {
    const date = dateInput ? new Date(dateInput) : new Date();
    if (Number.isNaN(date.getTime())) return String(dateInput || '');
    return date.toLocaleTimeString(getDateLocale(lang));
  } catch {
    return String(dateInput || '');
  }
}
