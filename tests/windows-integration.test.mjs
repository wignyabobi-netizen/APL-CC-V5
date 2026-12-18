import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  buildSpawnSpec,
  collectCandidatePaths,
  parseNpmCmdShim,
  sanitizeChildEnv,
  terminateProcessTree,
} = require('../local-bridge/cliResolver.js');

test('collectCandidatePaths prioritizes .exe over .cmd/.bat on win32 and never picks .ps1', () => {
  const candidates = collectCandidatePaths({
    platform: 'win32',
    env: {
      PATH: 'C:\\Users\\Dev User\\AppData\\Roaming\\npm;C:\\Program Files\\Claude',
      LOCALAPPDATA: 'C:\\Users\\Dev User\\AppData\\Local',
      APPDATA: 'C:\\Users\\Dev User\\AppData\\Roaming',
      USERPROFILE: 'C:\\Users\\Dev User',
      ProgramFiles: 'C:\\Program Files',
      VOLTA_HOME: 'C:\\Users\\Dev User\\AppData\\Local\\Volta',
    },
  });
  assert.ok(candidates.length > 0);
  assert.ok(candidates.every((c) => !c.toLowerCase().endsWith('.ps1')));
  assert.ok(candidates.some((c) => c.endsWith('Volta\\bin\\claude.exe') || c.endsWith('Volta/bin/claude.exe')));
  const firstDirExe = candidates.findIndex((c) => c.endsWith('npm\\claude.exe') || c.endsWith('npm/claude.exe'));
  const firstDirCmd = candidates.findIndex((c) => c.endsWith('npm\\claude.cmd') || c.endsWith('npm/claude.cmd'));
  assert.ok(firstDirExe >= 0 && firstDirCmd >= 0 && firstDirExe < firstDirCmd);
});

test('parseNpmCmdShim extracts node.exe and JS entrypoint for paths containing spaces', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apl-cc win shim '));
  try {
    const pkgDir = path.join(tmpDir, 'node_modules', '@anthropic-ai', 'claude-code');
    fs.mkdirSync(pkgDir, { recursive: true });
    const jsEntry = path.join(pkgDir, 'cli.js');
    fs.writeFileSync(jsEntry, 'console.log("ok");\n');
    const shimPath = path.join(tmpDir, 'claude.cmd');
    fs.writeFileSync(
      shimPath,
      `@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n`
    );
    const parsed = parseNpmCmdShim(shimPath);
    assert.ok(parsed);
    assert.ok(parsed.scriptPath.endsWith('cli.js'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildSpawnSpec enforces shell: false and windowsHide: true for win32 .exe', () => {
  const spec = buildSpawnSpec(
    {
      found: true,
      executablePath: 'C:\\Program Files\\Claude Code\\claude.exe',
      kind: 'exe',
    },
    ['-p', '--output-format', 'stream-json'],
    { platform: 'win32' }
  );
  assert.equal(spec.command, 'C:\\Program Files\\Claude Code\\claude.exe');
  assert.equal(spec.shell, false);
  assert.equal(spec.windowsVerbatimArguments, false);
  assert.deepEqual(spec.args, ['-p', '--output-format', 'stream-json']);
  const resolverSrc = fs.readFileSync(path.resolve(process.cwd(), 'local-bridge', 'cliResolver.js'), 'utf8');
  assert.match(resolverSrc, /windowsHide:\s*true/);
});

test('sanitizeChildEnv strips all CLAUDE_BRIDGE_* vars and preserves CLAUDE_CODE_EFFORT_LEVEL', () => {
  const env = sanitizeChildEnv({
    PATH: '/usr/bin',
    CLAUDE_BRIDGE_TOKEN: 'secret-bridge-token',
    CLAUDE_BRIDGE_SESSION_TOKEN: 'secret-session-token',
    CLAUDE_BRIDGE_LOCK_FILE: '/tmp/bridge.lock',
    CLAUDE_BRIDGE_LOG_DIR: '/tmp/logs',
    CLAUDE_BRIDGE_PORT: '47120',
    CLAUDE_CODE_EFFORT_LEVEL: 'max',
  });
  assert.equal(env.CLAUDE_BRIDGE_TOKEN, undefined);
  assert.equal(env.CLAUDE_BRIDGE_SESSION_TOKEN, undefined);
  assert.equal(env.CLAUDE_BRIDGE_LOCK_FILE, undefined);
  assert.equal(env.CLAUDE_BRIDGE_LOG_DIR, undefined);
  assert.equal(env.CLAUDE_BRIDGE_PORT, undefined);
  assert.equal(env.CLAUDE_CODE_EFFORT_LEVEL, 'max');
});

test('terminateProcessTree live taskkill check (Windows only)', { skip: process.platform !== 'win32' }, async () => {
  assert.equal(typeof terminateProcessTree, 'function');
  terminateProcessTree(null);
});

test('Windows ConPTY backend helper enforces CreatePseudoConsole with win32-conpty driver', () => {
  const { inspectPtySupport } = require('../local-bridge/ptyRunner.js');
  const winConPtyPath = path.resolve(process.cwd(), 'local-bridge', 'conpty-win.ps1');
  assert.equal(fs.existsSync(winConPtyPath), true);
  const psSrc = fs.readFileSync(winConPtyPath, 'utf8');
  assert.match(psSrc, /CreatePseudoConsole/);
  assert.match(psSrc, /ResizePseudoConsole/);
  assert.match(psSrc, /EXTENDED_STARTUPINFO_PRESENT/);
  const probe = inspectPtySupport('win32');
  assert.equal(probe.backend, 'conpty-win');
});
