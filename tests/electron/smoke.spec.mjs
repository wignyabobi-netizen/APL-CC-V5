import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const hasDisplay = Boolean(process.env.DISPLAY || process.platform === 'win32' || process.platform === 'darwin');
const mainBundle = path.resolve(process.cwd(), 'dist-electron', 'main.cjs');

test('Electron built artifacts exist and expose no syntax errors', () => {
  assert.ok(fs.existsSync(mainBundle), 'dist-electron/main.cjs must be built first');
  assert.ok(
    fs.existsSync(path.resolve(process.cwd(), 'dist-electron', 'preload.cjs')),
    'dist-electron/preload.cjs must be built first'
  );
  const preload = fs.readFileSync(path.resolve(process.cwd(), 'dist-electron', 'preload.cjs'), 'utf8');
  assert.match(preload, /aplDesktop/);
  assert.match(preload, /setLanguage/);
});

test(
  'Electron desktop runtime E2E verifies preload isolation, managed Bridge, secret isolation, and clean exit',
  { skip: !hasDisplay || process.env.SKIP_ELECTRON_SMOKE === '1' },
  async () => {
    const { _electron: electron } = await import('@playwright/test');
    const tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'apl-cc-v4-electron-e2e-'));
    const electronApp = await electron.launch({
      args: [mainBundle],
      env: {
        ...process.env,
        APL_CC_TEST_USER_DATA_DIR: tempUserData,
        CLAUDE_BRIDGE_PORT: '0',
      },
    });
    try {
      const win = await electronApp.firstWindow();
      await win.waitForLoadState('domcontentloaded');
      await win.waitForFunction(
        () =>
          typeof document.title === 'string' &&
          document.title.trim().length > 0 &&
          Boolean(window.aplDesktop) &&
          document.readyState !== 'loading',
        undefined,
        { timeout: 15000 }
      );
      const title = await win.title();
      assert.ok(title.trim().length > 0, `Expected non-empty Electron window title, got: ${JSON.stringify(title)}`);

      const hasRequire = await win.evaluate(() => typeof window.require !== 'undefined');
      assert.equal(hasRequire, false);

      const desktopSummary = await win.evaluate(async () => {
        const api = window.aplDesktop;
        if (!api) return null;
        const info = await api.bridge.getInfo();
        const sessionToken = await api.bridge.getToken();
        const leakedBridgeToken = await api.secrets.get('bridgeToken');
        const setBlocked = await api.secrets.set('bridgeToken', 'override-attempt-123456');
        const langSwitch = await api.setLanguage('en');
        return {
          isDesktop: api.isDesktop,
          info,
          hasSessionToken: typeof sessionToken === 'string' && sessionToken.length >= 16,
          leakedBridgeToken,
          setBlocked,
          langSwitch,
          sessionToken,
        };
      });

      assert.ok(desktopSummary);
      assert.equal(desktopSummary.isDesktop, true);
      assert.equal(desktopSummary.info.running, true);
      assert.ok(desktopSummary.info.port > 0);
      assert.equal(desktopSummary.hasSessionToken, true);
      assert.equal(desktopSummary.leakedBridgeToken, null);
      assert.equal(desktopSummary.setBlocked.ok, false);
      assert.equal(desktopSummary.langSwitch.ok, true);
      assert.equal(desktopSummary.langSwitch.language, 'en');

      // Verify managed Local Bridge responds cleanly using ephemeral session token
      const healthRes = await fetch(`${desktopSummary.info.url}/health`);
      assert.equal(healthRes.status, 200);
      const detailsRes = await fetch(`${desktopSummary.info.url}/health/details`, {
        headers: { Authorization: `Bearer ${desktopSummary.sessionToken}` },
      });
      assert.equal(detailsRes.status, 200);
      const details = await detailsRes.json();
      assert.equal(details.effortLevelEnv, 'max');
      assert.equal(details.ultraCodeActive, true);
    } finally {
      await electronApp.close();
      const lockPath = path.join(tempUserData, 'bridge.lock');
      const deadline = Date.now() + 2500;
      while (fs.existsSync(lockPath) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.equal(fs.existsSync(lockPath), false, 'bridge.lock must be removed after Electron closes');
      fs.rmSync(tempUserData, { recursive: true, force: true });
    }
  }
);
