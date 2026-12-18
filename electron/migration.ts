import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface MigrationResult {
  ok: boolean;
  alreadyMigrated?: boolean;
  backupPath?: string;
  migratedKeys?: number;
  checksum?: string;
  error?: string;
}

const ALLOWED_PAYLOAD_KEYS = ['language', 'settings', 'conversations', 'customAgents', 'agentMapDoc'] as const;

function stripSecretsDeep(payload: Record<string, unknown>): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const key of ALLOWED_PAYLOAD_KEYS) {
    if (!(key in payload) || payload[key] === undefined) continue;
    if (key === 'settings' && payload.settings && typeof payload.settings === 'object' && !Array.isArray(payload.settings)) {
      const copy = { ...(payload.settings as Record<string, unknown>) };
      copy.bridgeToken = '';
      copy.freeLlmApiKey = '';
      sanitized.settings = copy;
    } else {
      sanitized[key] = payload[key];
    }
  }
  return sanitized;
}

/**
 * Idempotent web-to-desktop data migration with pre-migration backup,
 * secret stripping, SHA-256 verification, and rollback on failure.
 */
export function migrateWebDataToDesktop(options: {
  userDataDir: string;
  payload: Record<string, unknown>;
  simulateWriteFailure?: boolean;
}): MigrationResult {
  const { userDataDir, payload, simulateWriteFailure } = options;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, error: 'Payload migrasi tidak valid.' };
  }

  const sanitized = stripSecretsDeep(payload);
  const migratedKeys = Object.keys(sanitized).length;
  if (migratedKeys === 0) {
    return { ok: false, error: 'Tidak ada data valid untuk dimigrasi.' };
  }

  const dataDir = path.join(userDataDir, 'studio-data');
  const backupsDir = path.join(userDataDir, 'migration-backups');
  const markerPath = path.join(dataDir, 'migration-marker.json');
  const bundlePath = path.join(dataDir, 'web-migrated-bundle.json');

  const serialized = JSON.stringify(
    {
      schemaVersion: 1,
      app: 'APL-CC-V4',
      secretsExcluded: true,
      migratedAt: new Date().toISOString(),
      ...sanitized,
    },
    null,
    2
  );
  const checksum = crypto.createHash('sha256').update(JSON.stringify(sanitized)).digest('hex');

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(backupsDir, { recursive: true });

  // Idempotency check: skip duplicate migration for identical payload checksum
  if (fs.existsSync(markerPath)) {
    try {
      const existingMarker = JSON.parse(fs.readFileSync(markerPath, 'utf8')) as {
        checksum?: string;
        migratedKeys?: number;
      };
      if (existingMarker.checksum === checksum && fs.existsSync(bundlePath)) {
        return {
          ok: true,
          alreadyMigrated: true,
          migratedKeys: existingMarker.migratedKeys ?? migratedKeys,
          checksum,
        };
      }
    } catch {
      // Proceed with fresh migration if marker is corrupted
    }
  }

  // Backup existing files before overwriting
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(backupsDir, `backup-${stamp}.json`);
  const previousBundle = fs.existsSync(bundlePath) ? fs.readFileSync(bundlePath, 'utf8') : null;
  const previousMarker = fs.existsSync(markerPath) ? fs.readFileSync(markerPath, 'utf8') : null;
  fs.writeFileSync(
    backupPath,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        hadPreviousBundle: previousBundle !== null,
        previousBundle,
        previousMarker,
      },
      null,
      2
    ),
    { encoding: 'utf8', mode: 0o600 }
  );

  try {
    const tmpBundle = `${bundlePath}.tmp`;
    fs.writeFileSync(tmpBundle, serialized, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpBundle, bundlePath);

    if (simulateWriteFailure) {
      throw new Error('Simulated migration write failure');
    }

    // Verify persisted JSON & key count
    const verified = JSON.parse(fs.readFileSync(bundlePath, 'utf8')) as Record<string, unknown>;
    const verifiedSanitized = stripSecretsDeep(verified);
    const verifiedChecksum = crypto
      .createHash('sha256')
      .update(JSON.stringify(verifiedSanitized))
      .digest('hex');
    if (verifiedChecksum !== checksum || Object.keys(verifiedSanitized).length !== migratedKeys) {
      throw new Error('Verifikasi checksum migrasi gagal.');
    }

    const tmpMarker = `${markerPath}.tmp`;
    fs.writeFileSync(
      tmpMarker,
      JSON.stringify(
        {
          schemaVersion: 1,
          checksum,
          migratedKeys,
          backupPath,
          migratedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      { encoding: 'utf8', mode: 0o600 }
    );
    fs.renameSync(tmpMarker, markerPath);

    return { ok: true, alreadyMigrated: false, backupPath, migratedKeys, checksum };
  } catch (err) {
    // Rollback to prior state
    try {
      if (previousBundle !== null) {
        fs.writeFileSync(bundlePath, previousBundle, 'utf8');
      } else if (fs.existsSync(bundlePath)) {
        fs.unlinkSync(bundlePath);
      }
      if (previousMarker !== null) {
        fs.writeFileSync(markerPath, previousMarker, 'utf8');
      } else if (fs.existsSync(markerPath)) {
        fs.unlinkSync(markerPath);
      }
    } catch {
      // Best-effort rollback
    }
    return {
      ok: false,
      backupPath,
      error: err instanceof Error ? err.message : 'Migrasi gagal dan dibatalkan.',
    };
  }
}
