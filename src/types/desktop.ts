export type DesktopSecretKey = 'bridgeToken' | 'freeLlmApiKey';

export type DesktopMenuAction =
  | 'new-chat'
  | 'command-palette'
  | 'open-settings'
  | 'open-diagnostics'
  | 'open-about'
  | 'export-markdown'
  | 'toggle-sidebar'
  | 'check-updates';

export interface DesktopPickedFile {
  name: string;
  path: string;
  size: number;
  mimeType: string;
  textContent?: string;
}

export interface DesktopUpdateCheckResult {
  ok: boolean;
  currentVersion: string;
  latestVersion?: string;
  updateAvailable?: boolean;
  isPrerelease?: boolean;
  prereleaseSkipped?: boolean;
  releaseUrl?: string;
  releaseNotes?: string;
  publishedAt?: string;
  error?: string;
}

export interface AplDesktopApi {
  readonly isDesktop: true;
  readonly platform: string;
  readonly appVersion: string;
  bridge: {
    getInfo: () => Promise<{
      url: string;
      managed: boolean;
      running: boolean;
      port: number;
      safeStorageAvailable?: boolean;
      authError?: string | null;
    }>;
    getToken: () => Promise<string | null>;
    restart: () => Promise<{ ok: boolean; error?: string }>;
  };
  secrets: {
    isAvailable: () => Promise<boolean>;
    getStatus: () => Promise<{ available: boolean; backend: string | null; error?: string | null }>;
    get: (key: DesktopSecretKey) => Promise<string | null>;
    set: (key: DesktopSecretKey, value: string) => Promise<{ ok: boolean; error?: string }>;
    delete: (key: DesktopSecretKey) => Promise<boolean>;
  };
  dialog: {
    pickLocalFiles: (options?: {
      multiple?: boolean;
      acceptExtensions?: string[];
    }) => Promise<DesktopPickedFile[]>;
  };
  logs: {
    exportRedacted: (extraLines?: string[]) => Promise<{ ok: boolean; savedPath?: string; error?: string }>;
  };
  migration: {
    migrateFromWeb: (payload: Record<string, unknown>) => Promise<{
      ok: boolean;
      backupPath?: string;
      migratedKeys?: number;
      error?: string;
    }>;
  };
  updater: {
    checkForUpdates: () => Promise<DesktopUpdateCheckResult>;
  };
  setLanguage: (lang: 'id' | 'en') => Promise<{ ok: boolean; language: 'id' | 'en' }>;
  onMenuAction: (listener: (action: DesktopMenuAction) => void) => () => void;
  openExternal: (url: string) => Promise<boolean>;
}

declare global {
  interface Window {
    aplDesktop?: AplDesktopApi;
  }
}

export function getDesktopApi(): AplDesktopApi | null {
  if (typeof window === 'undefined') return null;
  const api = window.aplDesktop;
  if (api && api.isDesktop === true) return api;
  return null;
}
