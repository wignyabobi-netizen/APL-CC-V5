import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
  type IpcMainInvokeEvent,
} from 'electron';
import { ManagedBridgeManager, resolveBridgeEntryPath } from './bridgeManager';
import { migrateWebDataToDesktop } from './migration';
import {
  APP_ORIGIN,
  APP_PROTOCOL_SCHEME,
  buildContentSecurityPolicy,
  getMimeType,
  isTrustedRendererUrl,
  resolveAppAssetPath,
} from './protocol';
import {
  DesktopSecretStore,
  isRendererSecretKeyAllowed,
  migrateLegacyPlaintextToken,
} from './secrets';
import { checkGithubReleaseUpdate } from './updater';
import { loadWindowState, saveWindowState } from './windowState';

type AppLang = 'id' | 'en';

const DEV_SERVER_URL = !app.isPackaged ? process.env.APL_CC_DEV_URL || '' : '';
const APP_VERSION = app.getVersion() || '3.0.0';
const rawBridgePort = process.env.CLAUDE_BRIDGE_PORT;
const BRIDGE_PORT =
  rawBridgePort !== undefined && rawBridgePort !== '' && Number.isFinite(Number(rawBridgePort))
    ? Number(rawBridgePort)
    : 47120;
const MAX_PICKED_FILE_BYTES = 2 * 1024 * 1024;
const MAX_INLINE_TEXT_CHARS = 32_000;
const TEXT_EXTENSIONS = new Set([
  '.txt', '.md', '.markdown', '.json', '.yaml', '.yml', '.toml', '.xml', '.csv',
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.java',
  '.kt', '.c', '.cpp', '.h', '.hpp', '.cs', '.rb', '.php', '.sh', '.ps1', '.bat',
  '.sql', '.html', '.css', '.scss', '.log', '.diff', '.patch',
]);

process.env.APL_CC_APP_VERSION = APP_VERSION;

if (!app.isPackaged && process.env.APL_CC_TEST_USER_DATA_DIR?.trim()) {
  app.setPath('userData', path.resolve(process.env.APL_CC_TEST_USER_DATA_DIR.trim()));
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_PROTOCOL_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let bridgeManager: ManagedBridgeManager | null = null;
let secretStore: DesktopSecretStore | null = null;
let safeStorageError: string | null = null;
let currentLanguage: AppLang = 'id';
let isQuitting = false;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
}

function assertTrustedSender(event: IpcMainInvokeEvent): void {
  if (mainWindow && !mainWindow.isDestroyed() && event.sender !== mainWindow.webContents) {
    throw new Error('Rejected IPC call from unexpected webContents.');
  }
  const frameUrl = event.senderFrame?.url;
  if (!isTrustedRendererUrl(frameUrl, DEV_SERVER_URL || undefined)) {
    throw new Error('Rejected IPC call from untrusted renderer frame.');
  }
}

function sendMenuAction(action: string): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('apl:menu:action', action);
  }
}

function buildNativeMenu(lang: AppLang = currentLanguage): void {
  const isMac = process.platform === 'darwin';
  const isEn = lang === 'en';
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              {
                label: isEn ? 'About APL-CC-V4' : 'Tentang APL-CC-V4',
                click: () => sendMenuAction('open-about'),
              },
              { type: 'separator' as const },
              { role: 'quit' as const, label: isEn ? 'Quit' : 'Keluar' },
            ],
          },
        ]
      : []),
    {
      label: isEn ? 'File' : 'File',
      submenu: [
        {
          label: isEn ? 'New Chat' : 'Chat Baru',
          accelerator: 'CmdOrCtrl+N',
          click: () => sendMenuAction('new-chat'),
        },
        {
          label: isEn ? 'Export Active Chat (Markdown)' : 'Ekspor Chat Aktif (Markdown)',
          click: () => sendMenuAction('export-markdown'),
        },
        { type: 'separator' },
        {
          label: isEn ? 'Settings' : 'Pengaturan',
          accelerator: 'CmdOrCtrl+,',
          click: () => sendMenuAction('open-settings'),
        },
        { type: 'separator' },
        isMac
          ? { role: 'close', label: isEn ? 'Close Window' : 'Tutup Jendela' }
          : { role: 'quit', label: isEn ? 'Exit' : 'Keluar' },
      ],
    },
    {
      label: isEn ? 'Edit' : 'Edit',
      submenu: [
        { role: 'undo', label: isEn ? 'Undo' : 'Urungkan' },
        { role: 'redo', label: isEn ? 'Redo' : 'Ulangi' },
        { type: 'separator' },
        { role: 'cut', label: isEn ? 'Cut' : 'Potong' },
        { role: 'copy', label: isEn ? 'Copy' : 'Salin' },
        { role: 'paste', label: isEn ? 'Paste' : 'Tempel' },
        { role: 'selectAll', label: isEn ? 'Select All' : 'Pilih Semua' },
      ],
    },
    {
      label: isEn ? 'View' : 'Tampilan',
      submenu: [
        {
          label: isEn ? 'Command Palette' : 'Palet Perintah',
          accelerator: 'CmdOrCtrl+K',
          click: () => sendMenuAction('command-palette'),
        },
        {
          label: isEn ? 'Toggle Sidebar' : 'Tampilkan / Sembunyikan Sidebar',
          click: () => sendMenuAction('toggle-sidebar'),
        },
        { type: 'separator' },
        { role: 'resetZoom', label: isEn ? 'Actual Size' : 'Ukuran Asli' },
        { role: 'zoomIn', label: isEn ? 'Zoom In' : 'Perbesar' },
        { role: 'zoomOut', label: isEn ? 'Zoom Out' : 'Perkecil' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: isEn ? 'Toggle Full Screen' : 'Layar Penuh' },
        ...(!app.isPackaged
          ? [{ type: 'separator' as const }, { role: 'toggleDevTools' as const }]
          : []),
      ],
    },
    {
      label: isEn ? 'Help' : 'Bantuan',
      submenu: [
        {
          label: isEn ? 'Connection Diagnostics' : 'Diagnostik Koneksi',
          click: () => sendMenuAction('open-diagnostics'),
        },
        {
          label: isEn ? 'Check for Updates...' : 'Periksa Pembaruan...',
          click: () => sendMenuAction('check-updates'),
        },
        { type: 'separator' },
        {
          label: isEn ? 'About APL-CC-V4' : 'Tentang APL-CC-V4',
          click: () => sendMenuAction('open-about'),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerAppProtocol(): void {
  const distDir = path.resolve(app.getAppPath(), 'dist');
  protocol.handle(APP_PROTOCOL_SCHEME, async (request) => {
    const resolved = resolveAppAssetPath(distDir, request.url);
    if (!resolved) {
      return new Response('Forbidden', { status: 403 });
    }
    try {
      const data = await fs.promises.readFile(resolved);
      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': getMimeType(resolved),
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch {
      return new Response('Not Found', { status: 404 });
    }
  });
}

function installSecurityHeaders(boundBridgePort: number): void {
  const bridgeOrigin = `http://127.0.0.1:${boundBridgePort}`;
  const csp = buildContentSecurityPolicy(bridgeOrigin, DEV_SERVER_URL || undefined);

  // Deny all browser-level permission requests (camera, microphone, geolocation, notifications)
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  session.defaultSession.setPermissionCheckHandler(() => false);

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const url = details.url || '';
    const isRendererResponse = isTrustedRendererUrl(url, DEV_SERVER_URL || undefined);
    if (!isRendererResponse) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }
    const headers = { ...(details.responseHeaders || {}) };
    headers['Content-Security-Policy'] = [csp];
    headers['X-Content-Type-Options'] = ['nosniff'];
    callback({ responseHeaders: headers });
  });
}

function redactText(raw: string, secrets: string[]): string {
  let out = raw;
  for (const secret of secrets) {
    if (secret && secret.length >= 8) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  return out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]');
}

function registerIpcHandlers(): void {
  ipcMain.handle('apl:app:setLanguage', (event, lang: unknown) => {
    assertTrustedSender(event);
    const normalized: AppLang = lang === 'en' ? 'en' : 'id';
    if (normalized !== currentLanguage) {
      currentLanguage = normalized;
      buildNativeMenu(currentLanguage);
    }
    return { ok: true, language: currentLanguage };
  });

  ipcMain.handle('apl:bridge:getInfo', (event) => {
    assertTrustedSender(event);
    return (
      bridgeManager?.getInfo() ?? {
        url: `http://127.0.0.1:${BRIDGE_PORT}`,
        managed: true,
        running: false,
        port: BRIDGE_PORT,
        safeStorageAvailable: secretStore?.isAvailable() ?? false,
        authError: safeStorageError || secretStore?.getLastError() || null,
      }
    );
  });

  // Returns ONLY the per-launch ephemeral session token, NEVER the permanent safeStorage token.
  ipcMain.handle('apl:bridge:getToken', (event) => {
    assertTrustedSender(event);
    return bridgeManager?.getSessionToken() ?? null;
  });

  ipcMain.handle('apl:bridge:restart', async (event) => {
    assertTrustedSender(event);
    if (!bridgeManager) return { ok: false, error: 'Bridge manager unavailable.' };
    return bridgeManager.restart();
  });

  ipcMain.handle('apl:secrets:isAvailable', async (event) => {
    assertTrustedSender(event);
    return (await secretStore?.isAvailableAsync()) ?? false;
  });

  ipcMain.handle('apl:secrets:status', async (event) => {
    assertTrustedSender(event);
    const available = (await secretStore?.isAvailableAsync()) ?? false;
    return {
      available,
      backend: secretStore?.getStorageBackend() ?? null,
      hasBridgeToken: available ? await secretStore?.has('bridgeToken') : false,
      hasFreeLlmApiKey: available ? await secretStore?.has('freeLlmApiKey') : false,
      error: safeStorageError || secretStore?.getLastError() || null,
    };
  });

  ipcMain.handle('apl:secrets:get', async (event, key: unknown) => {
    assertTrustedSender(event);
    if (typeof key !== 'string' || !secretStore) return null;
    // Never expose permanent bridgeToken to renderer process via IPC
    if (key === 'bridgeToken') return null;
    if (!isRendererSecretKeyAllowed(key)) return null;
    return secretStore.get(key);
  });

  ipcMain.handle('apl:secrets:set', async (event, key: unknown, value: unknown) => {
    assertTrustedSender(event);
    if (typeof key !== 'string' || typeof value !== 'string' || !secretStore) {
      return { ok: false, error: 'Invalid secret arguments.' };
    }
    if (key === 'bridgeToken' || !isRendererSecretKeyAllowed(key)) {
      return {
        ok: false,
        error: 'Kunci bridgeToken dikelola secara eksklusif oleh proses utama desktop.',
      };
    }
    return secretStore.set(key, value);
  });

  ipcMain.handle('apl:secrets:delete', async (event, key: unknown) => {
    assertTrustedSender(event);
    if (typeof key !== 'string' || !secretStore) return false;
    if (key === 'bridgeToken' || !isRendererSecretKeyAllowed(key)) {
      return false;
    }
    return secretStore.delete(key);
  });

  ipcMain.handle(
    'apl:dialog:pickLocalFiles',
    async (event, options: { multiple?: boolean; acceptExtensions?: string[] }) => {
      assertTrustedSender(event);
      if (!mainWindow) return [];
      const properties: Array<'openFile' | 'multiSelections'> = ['openFile'];
      if (options?.multiple) properties.push('multiSelections');
      const result = await dialog.showOpenDialog(mainWindow, { properties });
      if (result.canceled || result.filePaths.length === 0) return [];
      const picked = [];
      for (const filePath of result.filePaths.slice(0, 5)) {
        if (typeof filePath !== 'string' || filePath.includes('\0')) continue;
        try {
          const resolvedPath = await fs.promises.realpath(filePath);
          const stat = await fs.promises.stat(resolvedPath);
          if (!stat.isFile() || stat.size > MAX_PICKED_FILE_BYTES) continue;
          const name = path.basename(resolvedPath);
          const ext = path.extname(name).toLowerCase();
          const mimeType = getMimeType(name);
          let textContent: string | undefined;
          if (TEXT_EXTENSIONS.has(ext) || name.toLowerCase().endsWith('.env.example')) {
            const raw = await fs.promises.readFile(resolvedPath, 'utf8');
            textContent = raw.slice(0, MAX_INLINE_TEXT_CHARS);
          }
          picked.push({ name, path: resolvedPath, size: stat.size, mimeType, textContent });
        } catch {
          // Skip unreadable or broken symlink files
        }
      }
      return picked;
    }
  );

  ipcMain.handle('apl:logs:exportRedacted', async (event, extraLines: unknown) => {
    assertTrustedSender(event);
    if (!mainWindow) return { ok: false, error: 'Window unavailable.' };
    const saveRes = await dialog.showSaveDialog(mainWindow, {
      defaultPath: `apl-cc-v4-diagnostics-${new Date().toISOString().slice(0, 10)}.log`,
      filters: [{ name: 'Log files', extensions: ['log', 'txt'] }],
    });
    if (saveRes.canceled || !saveRes.filePath || saveRes.filePath.includes('\0')) {
      return { ok: false, error: 'Cancelled.' };
    }
    const secretsToMask = [
      bridgeManager?.getToken() || '',
      bridgeManager?.getSessionToken() || '',
    ];
    const apiKey = await secretStore?.get('freeLlmApiKey');
    if (apiKey) secretsToMask.push(apiKey);
    const chunks: string[] = [
      `APL-CC-V4 Desktop Diagnostics (${APP_VERSION})`,
      `Platform: ${process.platform} ${process.arch} · Electron ${process.versions.electron}`,
      `Exported: ${new Date().toISOString()}`,
      '',
    ];
    if (Array.isArray(extraLines)) {
      for (const line of extraLines) {
        if (typeof line === 'string') chunks.push(line);
      }
    }
    const logDir = bridgeManager?.getLogDir();
    if (logDir && fs.existsSync(logDir)) {
      const files = fs
        .readdirSync(logDir)
        .filter((f) => f.endsWith('.log'))
        .sort()
        .slice(-2);
      for (const file of files) {
        try {
          chunks.push('', `--- ${file} ---`);
          chunks.push(fs.readFileSync(path.join(logDir, file), 'utf8'));
        } catch {
          // Skip unreadable log
        }
      }
    }
    const safeOutput = redactText(chunks.join('\n'), secretsToMask);
    await fs.promises.writeFile(saveRes.filePath, safeOutput, 'utf8');
    return { ok: true, savedPath: saveRes.filePath };
  });

  ipcMain.handle('apl:migration:migrateFromWeb', (event, payload: unknown) => {
    assertTrustedSender(event);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { ok: false, error: 'Invalid migration payload.' };
    }
    return migrateWebDataToDesktop({
      userDataDir: app.getPath('userData'),
      payload: payload as Record<string, unknown>,
    });
  });

  ipcMain.handle('apl:updater:checkForUpdates', async (event) => {
    assertTrustedSender(event);
    return checkGithubReleaseUpdate({ currentVersion: APP_VERSION });
  });

  ipcMain.handle('apl:shell:openExternal', async (event, rawUrl: unknown) => {
    assertTrustedSender(event);
    if (typeof rawUrl !== 'string' || rawUrl.includes('\0')) return false;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
      await shell.openExternal(parsed.toString());
      return true;
    } catch {
      return false;
    }
  });
}

function createMainWindow(): void {
  const userDataDir = app.getPath('userData');
  const displays = screen.getAllDisplays().map((d) => d.workArea);
  const bounds = loadWindowState(userDataDir, displays);

  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 760,
    minHeight: 540,
    title: 'Claude Code Studio',
    backgroundColor: '#0B0B0D',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: !app.isPackaged,
    },
  });

  mainWindow = win;
  if (bounds.isMaximized) win.maximize();

  win.once('ready-to-show', () => {
    win.show();
  });

  const persistBounds = () => {
    if (win.isDestroyed()) return;
    const normal = win.isMaximized() ? win.getNormalBounds() : win.getBounds();
    saveWindowState(userDataDir, {
      x: normal.x,
      y: normal.y,
      width: normal.width,
      height: normal.height,
      isMaximized: win.isMaximized(),
    });
  };

  win.on('resize', persistBounds);
  win.on('move', persistBounds);
  win.on('close', persistBounds);

  win.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:') {
        void shell.openExternal(parsed.toString());
      }
    } catch {
      // Ignore malformed URL
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isTrustedRendererUrl(targetUrl, DEV_SERVER_URL || undefined)) {
      event.preventDefault();
    }
  });

  win.webContents.on('render-process-gone', async (_event, details) => {
    if (isQuitting || win.isDestroyed()) return;
    const isEn = currentLanguage === 'en';
    const choice = await dialog.showMessageBox(win, {
      type: 'error',
      title: isEn ? 'Renderer Stopped' : 'Renderer Berhenti',
      message: isEn
        ? `The application window stopped unexpectedly (${details.reason}).`
        : `Jendela aplikasi berhenti secara tak terduga (${details.reason}).`,
      buttons: isEn ? ['Reload', 'Quit'] : ['Muat Ulang', 'Keluar'],
      defaultId: 0,
    });
    if (choice.response === 0) {
      void win.loadURL(DEV_SERVER_URL || `${APP_ORIGIN}/`);
    } else {
      app.quit();
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  const startUrl = DEV_SERVER_URL || `${APP_ORIGIN}/`;
  void win.loadURL(startUrl);
}

app.whenReady().then(async () => {
  const userDataDir = app.getPath('userData');
  secretStore = new DesktopSecretStore(userDataDir, safeStorage);

  const migrationRes = await migrateLegacyPlaintextToken(userDataDir, secretStore);
  const safeAvailable = await secretStore.isAvailableAsync();
  let storedToken: string | null = null;

  if (safeAvailable) {
    const existingRes = await secretStore.getDetailed('bridgeToken');
    if (!existingRes.ok) {
      safeStorageError =
        existingRes.error || 'Gagal membaca penyimpanan rahasia terenkripsi OS (safeStorage).';
    } else if (existingRes.value) {
      storedToken = existingRes.value;
    } else {
      const generated = crypto.randomBytes(32).toString('hex');
      const saveRes = await secretStore.set('bridgeToken', generated);
      if (saveRes.ok) {
        const verifiedRes = await secretStore.getDetailed('bridgeToken');
        if (verifiedRes.ok && verifiedRes.value === generated) {
          storedToken = verifiedRes.value;
        } else {
          safeStorageError =
            verifiedRes.error || 'Verifikasi baca token safeStorage OS gagal setelah penulisan.';
        }
      } else {
        safeStorageError = saveRes.error || 'Gagal menyimpan token ke safeStorage OS.';
      }
    }
  } else {
    safeStorageError =
      migrationRes.error ||
      'Enkripsi OS (safeStorage) tidak tersedia; menggunakan token sesi sementara di memori tanpa fallback plaintext.';
  }

  bridgeManager = new ManagedBridgeManager({
    userDataDir,
    bridgeEntryPath: resolveBridgeEntryPath(),
    port: BRIDGE_PORT,
    devServerUrl: DEV_SERVER_URL || undefined,
    initialToken: storedToken,
    safeStorageAvailable: safeAvailable,
    authError: safeStorageError,
  });

  registerAppProtocol();
  await bridgeManager.start();
  const actualBridgePort = bridgeManager.getInfo().port || BRIDGE_PORT || 47120;
  installSecurityHeaders(actualBridgePort);
  registerIpcHandlers();
  buildNativeMenu(currentLanguage);
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('before-quit', async (event) => {
  if (isQuitting) return;
  isQuitting = true;
  if (bridgeManager) {
    event.preventDefault();
    await bridgeManager.stop();
    app.quit();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
