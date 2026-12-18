import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type AllowedSecretKey = 'bridgeToken' | 'freeLlmApiKey';

export interface DecryptStringAsyncResult {
  result: string;
  shouldReEncrypt: boolean;
}

export interface SafeStorageLike {
  isAsyncEncryptionAvailable?: () => Promise<boolean>;
  encryptStringAsync?: (plainText: string) => Promise<Buffer>;
  decryptStringAsync?: (encrypted: Buffer) => Promise<DecryptStringAsyncResult | string>;
  isEncryptionAvailable?: () => boolean;
  encryptString?: (plainText: string) => Buffer;
  decryptString?: (encrypted: Buffer) => string;
  getSelectedStorageBackend?: () => string;
}

export interface SecretReadResult {
  ok: boolean;
  value: string | null;
  reEncrypted?: boolean;
  error?: string;
}

export interface LegacyTokenMigrationResult {
  migrated: boolean;
  alreadyEncrypted?: boolean;
  alreadyClean?: boolean;
  verified?: boolean;
  legacyRemoved?: boolean;
  error?: string;
}

const ALLOWED_KEYS = new Set<string>(['bridgeToken', 'freeLlmApiKey']);
const RENDERER_ALLOWED_KEYS = new Set<string>(['freeLlmApiKey']);

export function isAllowedSecretKey(key: string): key is AllowedSecretKey {
  return ALLOWED_KEYS.has(key);
}

export function isRendererSecretKeyAllowed(key: string): boolean {
  return RENDERER_ALLOWED_KEYS.has(key);
}

/**
 * OS-encrypted secret store backed by Electron 45 safeStorage async API.
 * Refuses to fall back to plaintext disk storage when OS encryption is unavailable
 * and never silently overwrites a corrupted secrets store.
 */
export class DesktopSecretStore {
  private readonly filePath: string;
  private readonly safeStorage: SafeStorageLike;
  private queue: Promise<void> = Promise.resolve();
  private lastError: string | null = null;
  private cachedAvailable: boolean | null = null;

  constructor(userDataDir: string, safeStorage: SafeStorageLike) {
    this.filePath = path.join(userDataDir, 'secrets.enc.json');
    this.safeStorage = safeStorage;
  }

  getFilePath(): string {
    return this.filePath;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  private runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  async isAvailableAsync(): Promise<boolean> {
    try {
      if (!this.safeStorage) {
        this.cachedAvailable = false;
        return false;
      }
      if (typeof this.safeStorage.isAsyncEncryptionAvailable === 'function') {
        const avail = Boolean(await this.safeStorage.isAsyncEncryptionAvailable());
        this.cachedAvailable = avail;
        return avail;
      }
      if (typeof this.safeStorage.isEncryptionAvailable === 'function') {
        const avail = Boolean(this.safeStorage.isEncryptionAvailable());
        this.cachedAvailable = avail;
        return avail;
      }
      this.cachedAvailable = false;
      return false;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'Gagal memeriksa ketersediaan safeStorage.';
      this.cachedAvailable = false;
      return false;
    }
  }

  isAvailable(): boolean {
    if (this.cachedAvailable !== null) {
      return this.cachedAvailable;
    }
    try {
      if (typeof this.safeStorage?.isEncryptionAvailable === 'function') {
        return Boolean(this.safeStorage.isEncryptionAvailable());
      }
      return false;
    } catch {
      return false;
    }
  }

  getStorageBackend(): string | null {
    try {
      if (typeof this.safeStorage?.getSelectedStorageBackend === 'function') {
        return this.safeStorage.getSelectedStorageBackend() || null;
      }
    } catch {
      // ignore
    }
    return this.isAvailable() ? 'os-safe-storage' : null;
  }

  private async encryptAsync(plainText: string): Promise<Buffer> {
    if (typeof this.safeStorage.encryptStringAsync === 'function') {
      return this.safeStorage.encryptStringAsync(plainText);
    }
    if (typeof this.safeStorage.encryptString === 'function') {
      return this.safeStorage.encryptString(plainText);
    }
    throw new Error('Metode enkripsi safeStorage tidak tersedia.');
  }

  private async decryptAsync(cipherBuffer: Buffer): Promise<DecryptStringAsyncResult> {
    if (typeof this.safeStorage.decryptStringAsync === 'function') {
      const out = await this.safeStorage.decryptStringAsync(cipherBuffer);
      if (typeof out === 'string') {
        return { result: out, shouldReEncrypt: false };
      }
      return {
        result: typeof out?.result === 'string' ? out.result : '',
        shouldReEncrypt: Boolean(out?.shouldReEncrypt),
      };
    }
    if (typeof this.safeStorage.decryptString === 'function') {
      return {
        result: this.safeStorage.decryptString(cipherBuffer),
        shouldReEncrypt: false,
      };
    }
    throw new Error('Metode dekripsi safeStorage tidak tersedia.');
  }

  private async readMapStrict(): Promise<{
    ok: boolean;
    map: Record<string, string>;
    error?: string;
  }> {
    if (!fs.existsSync(this.filePath)) {
      return { ok: true, map: {} };
    }
    let raw = '';
    try {
      raw = await fs.promises.readFile(this.filePath, 'utf8');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membaca file secrets.enc.json.';
      this.lastError = msg;
      return { ok: false, map: {}, error: msg };
    }

    if (!raw.trim()) {
      const msg = 'File secrets.enc.json kosong atau rusak; menolak menimpa penyimpanan rahasia.';
      this.lastError = msg;
      return { ok: false, map: {}, error: msg };
    }

    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        const msg = 'Format secrets.enc.json tidak valid (bukan objek JSON); data lama dipertahankan.';
        this.lastError = msg;
        return { ok: false, map: {}, error: msg };
      }
      const clean: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === 'string') {
          clean[k] = v;
        }
      }
      return { ok: true, map: clean };
    } catch {
      const msg = 'File secrets.enc.json rusak (JSON tidak dapat diuraikan); data lama dipertahankan tanpa ditimpa.';
      this.lastError = msg;
      return { ok: false, map: {}, error: msg };
    }
  }

  private async writeMap(map: Record<string, string>): Promise<void> {
    await fs.promises.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    await fs.promises.writeFile(tmpPath, JSON.stringify(map, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    await fs.promises.rename(tmpPath, this.filePath);
    try {
      await fs.promises.chmod(this.filePath, 0o600);
    } catch {
      // Ignore chmod on Windows
    }
  }

  async getDetailed(key: string): Promise<SecretReadResult> {
    if (!isAllowedSecretKey(key)) {
      return { ok: false, value: null, error: 'Kunci rahasia tidak didukung.' };
    }
    if (!(await this.isAvailableAsync())) {
      return {
        ok: false,
        value: null,
        error: 'Enkripsi OS (safeStorage) tidak tersedia.',
      };
    }

    return this.runSerialized(async () => {
      const readRes = await this.readMapStrict();
      if (!readRes.ok) {
        return { ok: false, value: null, error: readRes.error };
      }
      const encoded = readRes.map[key];
      if (typeof encoded !== 'string' || !encoded) {
        return { ok: true, value: null };
      }

      let decrypted: DecryptStringAsyncResult;
      try {
        decrypted = await this.decryptAsync(Buffer.from(encoded, 'base64'));
      } catch (err) {
        const msg =
          err instanceof Error
            ? `Dekripsi safeStorage untuk "${key}" gagal: ${err.message}`
            : `Dekripsi safeStorage untuk "${key}" gagal.`;
        this.lastError = msg;
        return { ok: false, value: null, error: msg };
      }

      let reEncrypted = false;
      if (decrypted.shouldReEncrypt && decrypted.result) {
        try {
          const freshCipher = await this.encryptAsync(decrypted.result);
          readRes.map[key] = freshCipher.toString('base64');
          await this.writeMap(readRes.map);
          reEncrypted = true;
        } catch (err) {
          this.lastError =
            err instanceof Error
              ? `Re-enkripsi kunci safeStorage untuk "${key}" gagal: ${err.message}`
              : `Re-enkripsi kunci safeStorage untuk "${key}" gagal.`;
        }
      }

      this.lastError = null;
      return { ok: true, value: decrypted.result, reEncrypted };
    });
  }

  async get(key: string): Promise<string | null> {
    const res = await this.getDetailed(key);
    return res.ok ? res.value : null;
  }

  async set(key: string, value: string): Promise<{ ok: boolean; error?: string }> {
    if (!isAllowedSecretKey(key)) {
      return { ok: false, error: 'Unsupported secret key.' };
    }
    if (!(await this.isAvailableAsync())) {
      const msg = 'Enkripsi OS (safeStorage) tidak tersedia; penyimpanan plaintext ditolak.';
      this.lastError = msg;
      return { ok: false, error: msg };
    }

    return this.runSerialized(async () => {
      const readRes = await this.readMapStrict();
      if (!readRes.ok) {
        return {
          ok: false,
          error: readRes.error || 'File secrets.enc.json rusak dan tidak akan ditimpa.',
        };
      }
      const trimmed = typeof value === 'string' ? value.trim() : '';
      if (!trimmed) {
        if (!(key in readRes.map)) {
          this.lastError = null;
          return { ok: true };
        }
        delete readRes.map[key];
      } else {
        try {
          const encrypted = await this.encryptAsync(trimmed);
          readRes.map[key] = encrypted.toString('base64');
        } catch (err) {
          const msg =
            err instanceof Error
              ? `Enkripsi safeStorage untuk "${key}" gagal: ${err.message}`
              : `Enkripsi safeStorage untuk "${key}" gagal.`;
          this.lastError = msg;
          return { ok: false, error: msg };
        }
      }

      try {
        await this.writeMap(readRes.map);
        this.lastError = null;
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal menulis secrets.enc.json.';
        this.lastError = msg;
        return { ok: false, error: msg };
      }
    });
  }

  async has(key: string): Promise<boolean> {
    if (!isAllowedSecretKey(key)) return false;
    const res = await this.getDetailed(key);
    return Boolean(res.ok && res.value && res.value.length > 0);
  }

  async delete(key: string): Promise<boolean> {
    if (!isAllowedSecretKey(key)) return false;
    return this.runSerialized(async () => {
      const readRes = await this.readMapStrict();
      if (!readRes.ok) {
        return false;
      }
      if (!(key in readRes.map)) return true;
      delete readRes.map[key];
      try {
        await this.writeMap(readRes.map);
        return true;
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : 'Gagal menghapus kunci rahasia.';
        return false;
      }
    });
  }
}

/**
 * Migrates any legacy plaintext `userData/bridge-token` file into Electron safeStorage
 * idempotently. Verifies round-trip decryption before deleting the legacy plaintext file.
 * Never creates plaintext fallbacks if safeStorage is unavailable.
 */
export async function migrateLegacyPlaintextToken(
  userDataDir: string,
  store: DesktopSecretStore
): Promise<LegacyTokenMigrationResult> {
  const legacyPath = path.join(userDataDir, 'bridge-token');
  const legacyExists = fs.existsSync(legacyPath);

  if (!(await store.isAvailableAsync())) {
    if (legacyExists) {
      return {
        migrated: false,
        error:
          'Enkripsi OS (safeStorage) tidak tersedia; token legacy tidak dapat dimigrasikan secara aman dan file plaintext tidak dibuat.',
      };
    }
    return {
      migrated: false,
      error:
        'Enkripsi OS (safeStorage) tidak tersedia; token permanen tidak dapat disimpan secara aman.',
    };
  }

  const existingRes = await store.getDetailed('bridgeToken');
  if (!existingRes.ok) {
    return {
      migrated: false,
      error: existingRes.error || 'Gagal membaca token terenkripsi yang ada di safeStorage.',
    };
  }
  const existingEncrypted = existingRes.value;

  if (!legacyExists) {
    return existingEncrypted
      ? { migrated: false, alreadyEncrypted: true, verified: true }
      : { migrated: false, alreadyClean: true };
  }

  let legacyToken = '';
  try {
    legacyToken = (await fs.promises.readFile(legacyPath, 'utf8')).trim();
  } catch (err) {
    return {
      migrated: false,
      error: err instanceof Error ? err.message : 'Gagal membaca file token legacy.',
    };
  }

  if (legacyToken.length < 16) {
    // Invalid/corrupt legacy token: remove only if encrypted token already exists; otherwise leave error clear
    if (existingEncrypted) {
      try {
        await fs.promises.unlink(legacyPath);
      } catch {
        // ignore
      }
      return { migrated: false, alreadyEncrypted: true, verified: true, legacyRemoved: true };
    }
    return {
      migrated: false,
      error: 'File token legacy tidak valid; menolak menurunkan keamanan penyimpanan.',
    };
  }

  const targetToken = existingEncrypted || legacyToken;
  if (!existingEncrypted) {
    const saveRes = await store.set('bridgeToken', targetToken);
    if (!saveRes.ok) {
      return {
        migrated: false,
        error: saveRes.error || 'Gagal menyimpan token terenkripsi ke safeStorage.',
      };
    }
  }

  // Mandatory round-trip verification before deleting plaintext file
  const verifiedRes = await store.getDetailed('bridgeToken');
  if (!verifiedRes.ok || verifiedRes.value !== targetToken) {
    return {
      migrated: false,
      verified: false,
      error:
        verifiedRes.error ||
        'Verifikasi dekripsi safeStorage gagal; file legacy dipertahankan tanpa penurunan keamanan.',
    };
  }

  try {
    await fs.promises.unlink(legacyPath);
  } catch (err) {
    return {
      migrated: true,
      verified: true,
      legacyRemoved: false,
      error: err instanceof Error ? err.message : 'Gagal menghapus file token legacy setelah migrasi.',
    };
  }

  return {
    migrated: !existingEncrypted,
    alreadyEncrypted: Boolean(existingEncrypted),
    verified: true,
    legacyRemoved: true,
  };
}
