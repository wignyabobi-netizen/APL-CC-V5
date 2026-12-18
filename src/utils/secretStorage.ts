import type { StudioSettings } from '../types/studio';
import { getDesktopApi, type DesktopSecretKey } from '../types/desktop';

export type SecretStorageMode = 'desktop-safe-storage' | 'memory-only';

export const SECRET_SETTING_KEYS: readonly DesktopSecretKey[] = [
  'bridgeToken',
  'freeLlmApiKey',
] as const;

/**
 * Returns a copy of settings with all secret values removed so secrets are
 * never written plaintext into localStorage, sessionStorage, or export files.
 */
export function stripSecretsFromSettings(settings: StudioSettings): StudioSettings {
  return {
    ...settings,
    bridgeToken: '',
    freeLlmApiKey: '',
  };
}

/**
 * Extracts any legacy plaintext secrets from an older persisted settings object
 * so the caller can migrate them into memory / Electron safeStorage and scrub
 * them from localStorage immediately.
 */
export function extractLegacySecrets(raw: Partial<StudioSettings> | null | undefined): {
  bridgeToken: string;
  freeLlmApiKey: string;
  hadLegacySecrets: boolean;
} {
  const bridgeToken =
    raw && typeof raw.bridgeToken === 'string' ? raw.bridgeToken.trim() : '';
  const freeLlmApiKey =
    raw && typeof raw.freeLlmApiKey === 'string' ? raw.freeLlmApiKey.trim() : '';
  return {
    bridgeToken,
    freeLlmApiKey,
    hadLegacySecrets: bridgeToken.length > 0 || freeLlmApiKey.length > 0,
  };
}

export function maskSecretValue(value: string): string {
  const trimmed = String(value || '').trim();
  if (!trimmed) return '';
  if (trimmed.length <= 10) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function getSecretStorageMode(): SecretStorageMode {
  return getDesktopApi() ? 'desktop-safe-storage' : 'memory-only';
}

export async function loadPersistedSecret(key: DesktopSecretKey): Promise<string | null> {
  if (key === 'bridgeToken') return null;
  const desktop = getDesktopApi();
  if (!desktop) return null;
  try {
    return await desktop.secrets.get(key);
  } catch {
    return null;
  }
}

export async function savePersistedSecret(
  key: DesktopSecretKey,
  value: string
): Promise<{ ok: boolean; persisted: boolean; error?: string }> {
  if (key === 'bridgeToken') {
    return { ok: true, persisted: false };
  }
  const desktop = getDesktopApi();
  if (!desktop) {
    // Web preview: intentionally held in React memory only, never persisted to browser storage
    return { ok: true, persisted: false };
  }
  try {
    const trimmed = value.trim();
    if (!trimmed) {
      await desktop.secrets.delete(key);
      return { ok: true, persisted: true };
    }
    const res = await desktop.secrets.set(key, trimmed);
    return { ok: res.ok, persisted: res.ok, error: res.error };
  } catch (err) {
    return {
      ok: false,
      persisted: false,
      error: err instanceof Error ? err.message : 'Failed to store secret securely.',
    };
  }
}

export async function clearPersistedSecrets(): Promise<void> {
  const desktop = getDesktopApi();
  if (!desktop) return;
  try {
    await desktop.secrets.delete('freeLlmApiKey');
  } catch {
    // ignore
  }
}
