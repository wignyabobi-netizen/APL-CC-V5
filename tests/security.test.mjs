import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  composePromptWithAttachments,
  MAX_ATTACHMENT_BYTES,
  validateAttachmentCandidate,
} from '../src/utils/attachmentHelpers.ts';
import { parseMessageSegments } from '../src/utils/markdownBlocks.ts';

const ROOT = process.cwd();

function walkFiles(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'dist-electron') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, exts, out);
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

test('Electron main.ts enforces strict browser window isolation and navigation guards', () => {
  const src = fs.readFileSync(path.join(ROOT, 'electron', 'main.ts'), 'utf8');
  assert.match(src, /contextIsolation:\s*true/);
  assert.match(src, /nodeIntegration:\s*false/);
  assert.match(src, /sandbox:\s*true/);
  assert.match(src, /webSecurity:\s*true/);
  assert.match(src, /will-navigate/);
  assert.match(src, /will-attach-webview/);
  assert.match(src, /setWindowOpenHandler/);
  assert.match(src, /setPermissionRequestHandler/);
  assert.match(src, /setPermissionCheckHandler/);
  assert.match(src, /assertTrustedSender/);
  assert.match(src, /event\.sender !== mainWindow\.webContents/);
  assert.match(src, /Content-Security-Policy/);
  assert.match(src, /promises\.realpath\(/);
  assert.doesNotMatch(src, /loadFile\(/);
});

test('Electron bridgeManager and secrets enforce OS safeStorage without plaintext bridge-token fallback', () => {
  const mgrRaw = fs.readFileSync(path.join(ROOT, 'electron', 'bridgeManager.ts'), 'utf8');
  const mgrCodeOnly = mgrRaw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\r\n]*/g, '');
  const secSrc = fs.readFileSync(path.join(ROOT, 'electron', 'secrets.ts'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(ROOT, 'electron', 'main.ts'), 'utf8');
  assert.doesNotMatch(mgrCodeOnly, /loadOrCreateToken/);
  assert.doesNotMatch(mgrCodeOnly, /bridge-token/);
  assert.match(mgrCodeOnly, /getSessionToken/);
  assert.match(mgrCodeOnly, /CLAUDE_BRIDGE_SESSION_TOKEN/);
  assert.match(mgrCodeOnly, /CLAUDE_CODE_EFFORT_LEVEL:\s*'max'/);
  assert.match(secSrc, /migrateLegacyPlaintextToken/);
  assert.match(secSrc, /isAsyncEncryptionAvailable/);
  assert.match(mainSrc, /if \(key === 'bridgeToken'\) return null/);
  assert.match(mainSrc, /if \(key === 'bridgeToken' \|\| !isRendererSecretKeyAllowed\(key\)\)/);
  assert.match(mainSrc, /apl:app:setLanguage/);

  const lockJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  assert.ok(lockJson.packages['node_modules/@typescript/typescript-win32-x64']?.resolved);
  assert.ok(lockJson.packages['node_modules/@typescript/typescript-linux-x64']?.resolved);
  assert.equal(Boolean(lockJson.packages['node_modules/@google/genai']), false);
});

test('Electron preload.ts exposes only aplDesktop via contextBridge without raw Node APIs', () => {
  const src = fs.readFileSync(path.join(ROOT, 'electron', 'preload.ts'), 'utf8');
  assert.match(src, /contextBridge\.exposeInMainWorld\('aplDesktop'/);
  assert.doesNotMatch(src, /require\(['"]node:?(fs|child_process|os)['"]\)/);
  assert.doesNotMatch(src, /import\s+.*from\s+['"]node:?(fs|child_process|os)['"]/);
});

test('No shell: true in local-bridge or electron source files', () => {
  const files = [
    ...walkFiles(path.join(ROOT, 'local-bridge'), ['.js', '.mjs', '.cjs']),
    ...walkFiles(path.join(ROOT, 'electron'), ['.ts', '.js', '.mjs']),
  ].filter((f) => !f.endsWith('.test.js') && !f.endsWith('.test.ts'));
  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf8');
    const codeOnly = raw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\r\n]*/g, '');
    assert.doesNotMatch(codeOnly, /shell\s*:\s*true/, `Unexpected shell: true in ${file}`);
  }
});

test('No dangerouslySetInnerHTML or innerHTML in src/', () => {
  const files = walkFiles(path.join(ROOT, 'src'), ['.ts', '.tsx', '.js', '.jsx']).filter(
    (f) => !f.includes('.test.')
  );
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(content, /dangerouslySetInnerHTML/, `Found dangerouslySetInnerHTML in ${file}`);
    assert.doesNotMatch(content, /\.innerHTML\s*=/, `Found innerHTML assignment in ${file}`);
  }
});

test('StudioContext never passes long-lived ?token= in URLs or writes raw settings plaintext', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'context', 'StudioContext.tsx'), 'utf8');
  assert.doesNotMatch(src, /[?&]token=/);
  assert.doesNotMatch(src, /localStorage\.setItem\(STORAGE_KEY_SETTINGS,\s*JSON\.stringify\(settings\)\)/);
  assert.match(src, /stripSecretsFromSettings/);
});

test('Local Bridge never logs raw BRIDGE_TOKEN interpolation', () => {
  const src = fs.readFileSync(path.join(ROOT, 'local-bridge', 'bridge.js'), 'utf8');
  assert.doesNotMatch(src, /console\.(log|info|warn|error)\([^)]*\$\{BRIDGE_TOKEN\}/);
});

test('electron-builder.yml excludes tests and mock-claude-cli fixtures and preserves AppData', () => {
  const cfg = fs.readFileSync(path.join(ROOT, 'electron-builder.yml'), 'utf8');
  assert.match(cfg, /!tests\/\*\*\//);
  assert.match(cfg, /!.*mock-claude-cli/);
  assert.match(cfg, /deleteAppDataOnUninstall:\s*false/);
});

test('markdownBlocks splits fenced code safely without raw HTML', () => {
  const segments = parseMessageSegments('Hello <script>alert(1)</script>\n```ts\nconst x = 1;\n```\nBye');
  assert.equal(segments.length, 3);
  assert.equal(segments[0].type, 'text');
  assert.equal(segments[1].type, 'code');
  assert.equal(segments[1].language, 'ts');
  assert.equal(segments[1].code, 'const x = 1;');
  assert.equal(segments[2].type, 'text');
});

test('attachmentHelpers validates size/type limits and formats local prompt suffix', () => {
  assert.equal(
    validateAttachmentCandidate({ name: 'ok.ts', size: 120, mimeType: 'text/plain' }, []).ok,
    true
  );
  assert.equal(
    validateAttachmentCandidate(
      { name: 'huge.ts', size: MAX_ATTACHMENT_BYTES + 1, mimeType: 'text/plain' },
      []
    ).ok,
    false
  );
  assert.equal(
    validateAttachmentCandidate({ name: 'malware.exe', size: 500, mimeType: 'application/octet-stream' }, [])
      .ok,
    false
  );
  const composed = composePromptWithAttachments('Review this', [
    {
      id: '1',
      name: 'note.txt',
      size: 5,
      mimeType: 'text/plain',
      isText: true,
      textContent: 'hello',
    },
  ]);
  assert.match(composed, /Review this/);
  assert.match(composed, /\[Local file: note\.txt/);
  assert.match(composed, /hello/);
});
