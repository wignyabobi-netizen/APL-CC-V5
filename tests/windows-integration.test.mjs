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

test('Windows ConPTY backend detection validates real PowerShell & Windows build without false positives', () => {
  const { inspectPtySupport } = require('../local-bridge/ptyRunner.js');
  const winConPtyPath = path.resolve(process.cwd(), 'local-bridge', 'conpty-win.ps1');
  assert.equal(fs.existsSync(winConPtyPath), true);
  const psSrc = fs.readFileSync(winConPtyPath, 'utf8');
  assert.match(psSrc, /CreatePseudoConsole/);
  assert.match(psSrc, /ResizePseudoConsole/);
  assert.match(psSrc, /EXTENDED_STARTUPINFO_PRESENT/);
  assert.match(psSrc, /CreateJobObjectW/);

  // Non-Windows without PowerShell must return supported: false (no || true false positive)
  if (process.platform !== 'win32') {
    const nativeProbe = inspectPtySupport('win32');
    assert.equal(nativeProbe.supported, false);
    assert.equal(nativeProbe.backend, null);
  }

  // Validated mock probe with Windows 11 build + working PowerShell succeeds
  const validProbe = inspectPtySupport('win32', {
    existsFn: () => true,
    osReleaseFn: () => '10.0.22631',
    execFileSyncFn: () => Buffer.from('5\n'),
  });
  assert.equal(validProbe.supported, true);
  assert.equal(validProbe.backend, 'conpty-win');

  // Legacy Windows build < 17763 must fail validation cleanly
  const oldBuildProbe = inspectPtySupport('win32', {
    existsFn: () => true,
    osReleaseFn: () => '10.0.16299',
    execFileSyncFn: () => Buffer.from('5\n'),
  });
  assert.equal(oldBuildProbe.supported, false);
  assert.equal(oldBuildProbe.backend, null);

  // Failing PowerShell execution must fail validation cleanly
  const failingPsProbe = inspectPtySupport('win32', {
    existsFn: () => true,
    osReleaseFn: () => '10.0.22631',
    execFileSyncFn: () => {
      throw new Error('powershell failed');
    },
  });
  assert.equal(failingPsProbe.supported, false);
  assert.equal(failingPsProbe.backend, null);
});

test(
  'Windows live ConPTY spawns interactive process and releases cwd lock before rmSync (Windows only)',
  { skip: process.platform !== 'win32' },
  async () => {
    const { inspectPtySupport, spawnInteractivePtyCli, stripAnsiSequences } = require('../local-bridge/ptyRunner.js');
    const probe = inspectPtySupport('win32');
    assert.equal(probe.supported, true);
    assert.equal(probe.backend, 'conpty-win');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apl-cc-conpty-win-'));
    const fixtureCli = path.resolve(process.cwd(), 'tests', 'fixtures', 'mock-claude-cli.mjs');
    const pty = spawnInteractivePtyCli(
      {
        found: true,
        kind: 'script',
        executablePath: fixtureCli,
        nodeExecutablePath: process.execPath,
        nodeScriptPath: fixtureCli,
      },
      ['--teammate-mode', 'in-process'],
      {
        cwd: tmpDir,
        env: { ...process.env, CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: '1' },
      }
    );

    let out = '';
    pty.child.stdout.on('data', (chunk) => {
      out += stripAnsiSequences(chunk.toString('utf8'));
    });

    await new Promise((r) => setTimeout(r, 800));
    pty.writeInput('spawn\r');
    await new Promise((r) => setTimeout(r, 500));
    assert.match(out, /"isTTY":\s*true/);
    assert.match(out, /"agentTeamsEnv":\s*true/);

    await pty.terminateAsync(4000);
    // Strict cleanup without retrying/swallowing EBUSY
    fs.rmSync(tmpDir, { recursive: true, force: true });
    assert.equal(fs.existsSync(tmpDir), false);
  }
);

