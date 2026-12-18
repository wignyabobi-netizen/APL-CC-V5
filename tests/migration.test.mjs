import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { migrateWebDataToDesktop } from '../electron/migration.ts';
import {
  buildContentSecurityPolicy,
  isTrustedRendererUrl,
  resolveAppAssetPath,
} from '../electron/protocol.ts';
import {
  DesktopSecretStore,
  isRendererSecretKeyAllowed,
  migrateLegacyPlaintextToken,
} from '../electron/secrets.ts';
import {
  checkGithubReleaseUpdate,
  compareSemver,
  DEFAULT_UPDATE_REPO,
} from '../electron/updater.ts';
import { clampWindowBounds } from '../electron/windowState.ts';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('migrateWebDataToDesktop migrates cleanly as APL-CC-V4, strips secrets, creates backup, and is idempotent', () => {
  const dir = makeTempDir('apl-cc-mig-');
  try {
    const payload = {
      language: 'id',
      settings: {
        localBridgeUrl: 'http://127.0.0.1:47120',
        bridgeToken: 'super-secret-token-12345',
        freeLlmApiKey: 'sk-ant-secret-999999',
      },
      conversations: [{ id: 'c1', title: 'Test', messages: [] }],
    };
    const first = migrateWebDataToDesktop({ userDataDir: dir, payload });
    assert.equal(first.ok, true);
    assert.equal(first.alreadyMigrated, false);
    assert.equal(first.migratedKeys, 3);
    assert.ok(first.backupPath && fs.existsSync(first.backupPath));

    const bundleRaw = fs.readFileSync(
      path.join(dir, 'studio-data', 'web-migrated-bundle.json'),
      'utf8'
    );
    assert.ok(!bundleRaw.includes('super-secret-token-12345'));
    assert.ok(!bundleRaw.includes('sk-ant-secret-999999'));
    const parsed = JSON.parse(bundleRaw);
    assert.equal(parsed.app, 'APL-CC-V4');
    assert.equal(parsed.settings.bridgeToken, '');
    assert.equal(parsed.settings.freeLlmApiKey, '');
    assert.equal(parsed.secretsExcluded, true);

    const second = migrateWebDataToDesktop({ userDataDir: dir, payload });
    assert.equal(second.ok, true);
    assert.equal(second.alreadyMigrated, true);
    assert.equal(second.checksum, first.checksum);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('migrateWebDataToDesktop rolls back prior bundle on write failure', () => {
  const dir = makeTempDir('apl-cc-mig-rb-');
  try {
    const initial = migrateWebDataToDesktop({
      userDataDir: dir,
      payload: { language: 'en', conversations: [] },
    });
    assert.equal(initial.ok, true);
    const bundlePath = path.join(dir, 'studio-data', 'web-migrated-bundle.json');
    const before = fs.readFileSync(bundlePath, 'utf8');

    const failed = migrateWebDataToDesktop({
      userDataDir: dir,
      payload: { language: 'id', conversations: [{ id: 'c2' }] },
      simulateWriteFailure: true,
    });
    assert.equal(failed.ok, false);
    const after = fs.readFileSync(bundlePath, 'utf8');
    assert.equal(after, before);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('protocol resolveAppAssetPath confines requests to distDir and rejects traversal/wrong host', () => {
  const distDir = makeTempDir('apl-cc-dist-');
  const outsideFile = path.join(os.tmpdir(), `apl-cc-outside-${Date.now()}.txt`);
  try {
    fs.writeFileSync(path.join(distDir, 'index.html'), '<h1>ok</h1>');
    fs.mkdirSync(path.join(distDir, 'assets'));
    fs.writeFileSync(path.join(distDir, 'assets', 'app.js'), 'console.log(1);');
    fs.writeFileSync(outsideFile, 'secret');

    const idx = resolveAppAssetPath(distDir, 'app://apl-cc/');
    assert.ok(idx && idx.endsWith('index.html'));

    const asset = resolveAppAssetPath(distDir, 'app://apl-cc/assets/app.js');
    assert.ok(asset && asset.endsWith('app.js'));

    // SPA route falls back to index.html
    const spa = resolveAppAssetPath(distDir, 'app://apl-cc/settings');
    assert.ok(spa && spa.endsWith('index.html'));

    // Missing asset with extension returns null
    assert.equal(resolveAppAssetPath(distDir, 'app://apl-cc/assets/missing.js'), null);

    // Wrong host / protocol / traversal rejected
    assert.equal(resolveAppAssetPath(distDir, 'app://evil.example/index.html'), null);
    assert.equal(resolveAppAssetPath(distDir, 'file:///etc/passwd'), null);
    assert.equal(resolveAppAssetPath(distDir, 'app://apl-cc/..%2F..%2Fetc%2Fpasswd'), null);
    assert.equal(resolveAppAssetPath(distDir, 'app://apl-cc/index.html%00.js'), null);
    assert.equal(isTrustedRendererUrl('app://apl-cc/'), true);
    assert.equal(isTrustedRendererUrl('https://evil.example/'), false);

    const csp = buildContentSecurityPolicy('http://127.0.0.1:47120');
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /http:\/\/127\.0\.0\.1:47120/);
  } finally {
    fs.rmSync(distDir, { recursive: true, force: true });
    fs.rmSync(outsideFile, { force: true });
  }
});

test('DesktopSecretStore safeStorage async API: unavailable, async init, encrypt/decrypt errors, key rotation, corruption, and zero plaintext fallback', async () => {
  const dirUnavailable = makeTempDir('apl-cc-sec-unavail-');
  const dirAsync = makeTempDir('apl-cc-sec-async-');
  const dirCorrupt = makeTempDir('apl-cc-sec-corrupt-');
  try {
    // 1 & 9: Unavailable safeStorage refuses writes & never creates plaintext files
    const unavailable = new DesktopSecretStore(dirUnavailable, {
      isAsyncEncryptionAvailable: async () => false,
      encryptStringAsync: async () => Buffer.from(''),
      decryptStringAsync: async () => ({ result: '', shouldReEncrypt: false }),
    });
    assert.equal(await unavailable.isAvailableAsync(), false);
    const denied = await unavailable.set('bridgeToken', 'abc1234567890123');
    assert.equal(denied.ok, false);
    assert.equal(fs.existsSync(path.join(dirUnavailable, 'secrets.enc.json')), false);
    assert.equal(fs.existsSync(path.join(dirUnavailable, 'bridge-token')), false);

    // 4 & 5: Async initialization + shouldReEncrypt key rotation preserving sibling keys
    let keyVersion = 'v1';
    const rotatingBackend = {
      isAsyncEncryptionAvailable: async () => {
        await new Promise((r) => setTimeout(r, 5));
        return true;
      },
      encryptStringAsync: async (plain) => Buffer.from(`${keyVersion}:${plain}`, 'utf8'),
      decryptStringAsync: async (buf) => {
        const raw = buf.toString('utf8');
        if (raw.startsWith('v1:')) {
          return { result: raw.slice(3), shouldReEncrypt: keyVersion !== 'v1' };
        }
        if (raw.startsWith('v2:')) {
          return { result: raw.slice(3), shouldReEncrypt: false };
        }
        throw new Error('Ciphertext version mismatch');
      },
      getSelectedStorageBackend: () => 'dpapi',
    };
    const store = new DesktopSecretStore(dirAsync, rotatingBackend);
    assert.equal(await store.isAvailableAsync(), true);
    assert.equal(store.getStorageBackend(), 'dpapi');
    assert.equal((await store.set('bridgeToken', 'tok-real-987654321')).ok, true);
    assert.equal((await store.set('freeLlmApiKey', 'sk-free-llm-123456')).ok, true);

    const rawBefore = fs.readFileSync(store.getFilePath(), 'utf8');
    assert.ok(!rawBefore.includes('tok-real-987654321'));
    assert.ok(!rawBefore.includes('sk-free-llm-123456'));

    // Trigger key rotation on bridgeToken read while preserving freeLlmApiKey
    keyVersion = 'v2';
    const rotatedRead = await store.getDetailed('bridgeToken');
    assert.equal(rotatedRead.ok, true);
    assert.equal(rotatedRead.value, 'tok-real-987654321');
    assert.equal(rotatedRead.reEncrypted, true);
    const decodedAfter = JSON.parse(fs.readFileSync(store.getFilePath(), 'utf8'));
    assert.ok(Buffer.from(decodedAfter.bridgeToken, 'base64').toString('utf8').startsWith('v2:'));
    assert.equal(await store.get('freeLlmApiKey'), 'sk-free-llm-123456');

    // 2: encryptStringAsync failure surfaces error without destroying existing store
    const failEncryptStore = new DesktopSecretStore(dirAsync, {
      isAsyncEncryptionAvailable: async () => true,
      encryptStringAsync: async () => {
        throw new Error('DPAPI encrypt unavailable');
      },
      decryptStringAsync: rotatingBackend.decryptStringAsync,
    });
    const encFail = await failEncryptStore.set('freeLlmApiKey', 'new-value-should-fail');
    assert.equal(encFail.ok, false);
    assert.match(encFail.error || '', /DPAPI encrypt unavailable/);
    assert.equal(await store.get('freeLlmApiKey'), 'sk-free-llm-123456');

    // 3 & 8b: decryptStringAsync failure returns error & null without deleting entry or breaking sibling keys
    const storedMap = JSON.parse(fs.readFileSync(store.getFilePath(), 'utf8'));
    storedMap.bridgeToken = Buffer.from('corrupted-cipher', 'utf8').toString('base64');
    fs.writeFileSync(store.getFilePath(), JSON.stringify(storedMap), 'utf8');
    const decFail = await store.getDetailed('bridgeToken');
    assert.equal(decFail.ok, false);
    assert.equal(decFail.value, null);
    assert.ok(store.getLastError());
    assert.equal(await store.get('freeLlmApiKey'), 'sk-free-llm-123456');

    // 8a: Corrupted secrets.enc.json must NEVER be silently overwritten by set() or delete()
    const corruptFile = path.join(dirCorrupt, 'secrets.enc.json');
    fs.writeFileSync(corruptFile, '{not-valid-json', 'utf8');
    const corruptStore = new DesktopSecretStore(dirCorrupt, rotatingBackend);
    assert.equal((await corruptStore.getDetailed('freeLlmApiKey')).ok, false);
    assert.equal((await corruptStore.set('freeLlmApiKey', 'attempt-overwrite')).ok, false);
    assert.equal(await corruptStore.delete('freeLlmApiKey'), false);
    assert.equal(fs.readFileSync(corruptFile, 'utf8'), '{not-valid-json');

    // 10: IPC isolation helper check
    assert.equal(isRendererSecretKeyAllowed('bridgeToken'), false);
    assert.equal(isRendererSecretKeyAllowed('freeLlmApiKey'), true);
  } finally {
    fs.rmSync(dirUnavailable, { recursive: true, force: true });
    fs.rmSync(dirAsync, { recursive: true, force: true });
    fs.rmSync(dirCorrupt, { recursive: true, force: true });
  }
});

test('migrateLegacyPlaintextToken verifies async safeStorage decryption before deleting legacy token and refuses fallback (6 & 7)', async () => {
  const dirA = makeTempDir('apl-cc-tok-ok-');
  const dirB = makeTempDir('apl-cc-tok-fail-');
  const dirC = makeTempDir('apl-cc-tok-roundtrip-');
  try {
    const legacyPathA = path.join(dirA, 'bridge-token');
    fs.writeFileSync(legacyPathA, 'legacy-plaintext-bridge-token-123456\n', 'utf8');
    const storeA = new DesktopSecretStore(dirA, {
      isAsyncEncryptionAvailable: async () => true,
      encryptStringAsync: async (s) => Buffer.from(`enc:${s}`, 'utf8'),
      decryptStringAsync: async (b) => ({
        result: b.toString('utf8').replace(/^enc:/, ''),
        shouldReEncrypt: false,
      }),
    });

    const first = await migrateLegacyPlaintextToken(dirA, storeA);
    assert.equal(first.migrated, true);
    assert.equal(first.verified, true);
    assert.equal(first.legacyRemoved, true);
    assert.equal(await storeA.get('bridgeToken'), 'legacy-plaintext-bridge-token-123456');
    assert.equal(fs.existsSync(legacyPathA), false);

    // Idempotent second call reads directly from encrypted safeStorage
    const second = await migrateLegacyPlaintextToken(dirA, storeA);
    assert.equal(second.migrated, false);
    assert.equal(second.alreadyEncrypted, true);
    assert.equal(second.verified, true);
    assert.equal(await storeA.get('bridgeToken'), 'legacy-plaintext-bridge-token-123456');

    // Refuses to delete legacy file or weaken security when OS encryption is unavailable
    const legacyPathB = path.join(dirB, 'bridge-token');
    fs.writeFileSync(legacyPathB, 'legacy-token-keep-safe-123456\n', 'utf8');
    const unavailable = new DesktopSecretStore(dirB, {
      isAsyncEncryptionAvailable: async () => false,
      encryptStringAsync: async () => Buffer.from(''),
      decryptStringAsync: async () => ({ result: '', shouldReEncrypt: false }),
    });
    const blocked = await migrateLegacyPlaintextToken(dirB, unavailable);
    assert.equal(blocked.migrated, false);
    assert.ok(blocked.error && blocked.error.length > 0);
    assert.equal(fs.existsSync(legacyPathB), true);

    // Round-trip verification failure retains legacy file
    const legacyPathC = path.join(dirC, 'bridge-token');
    fs.writeFileSync(legacyPathC, 'legacy-token-roundtrip-123456\n', 'utf8');
    const mismatchStore = new DesktopSecretStore(dirC, {
      isAsyncEncryptionAvailable: async () => true,
      encryptStringAsync: async (s) => Buffer.from(`enc:${s}`, 'utf8'),
      decryptStringAsync: async () => ({ result: 'wrong-token', shouldReEncrypt: false }),
    });
    const rtFailed = await migrateLegacyPlaintextToken(dirC, mismatchStore);
    assert.equal(rtFailed.migrated, false);
    assert.equal(fs.existsSync(legacyPathC), true);
  } finally {
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirB, { recursive: true, force: true });
    fs.rmSync(dirC, { recursive: true, force: true });
  }
});

test('compareSemver, checkGithubReleaseUpdate, and clampWindowBounds handle APL-CC-V4, prereleases, and drafts', async () => {
  assert.equal(DEFAULT_UPDATE_REPO, 'wignyabobi-netizen/APL-CC-V4');
  assert.equal(compareSemver('3.0.1', '3.0.0'), 1);
  assert.equal(compareSemver('3.0.0', '3.0.0-rc.1'), 1);
  assert.equal(compareSemver('v3.0.0', '3.0.0'), 0);
  assert.equal(compareSemver('2.9.9', '3.0.0'), -1);

  const res = await checkGithubReleaseUpdate({
    currentVersion: '3.0.0',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          tag_name: 'v3.1.0',
          html_url: 'https://github.com/wignyabobi-netizen/APL-CC-V4/releases/tag/v3.1.0',
          body: 'Release notes',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      ),
  });
  assert.equal(res.ok, true);
  assert.equal(res.updateAvailable, true);
  assert.equal(res.latestVersion, '3.1.0');

  const preRes = await checkGithubReleaseUpdate({
    currentVersion: '3.0.0',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          tag_name: 'v3.1.0-rc.1',
          prerelease: true,
          html_url: 'https://github.com/wignyabobi-netizen/APL-CC-V4/releases/tag/v3.1.0-rc.1',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      ),
  });
  assert.equal(preRes.ok, true);
  assert.equal(preRes.isPrerelease, true);
  assert.equal(preRes.prereleaseSkipped, true);
  assert.equal(preRes.updateAvailable, false);

  const draftRes = await checkGithubReleaseUpdate({
    currentVersion: '3.0.0',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ tag_name: 'v3.2.0', draft: true }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      ),
  });
  assert.equal(draftRes.ok, false);

  const displays = [{ x: 0, y: 0, width: 1920, height: 1080 }];
  const offscreen = clampWindowBounds({ x: 9999, y: 9999, width: 1000, height: 700 }, displays);
  assert.equal(offscreen.x, undefined);
  assert.equal(offscreen.width, 1000);
});
