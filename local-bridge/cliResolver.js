const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFile } = require('child_process');

const UNSAFE_CMD_ARG_RE = /[\r\n\0]/;
const NODE_SCRIPT_EXTS = new Set(['.js', '.mjs', '.cjs']);
const CMD_LAUNCHER_EXTS = new Set(['.cmd', '.bat']);

function isExistingFile(filePath, existsFn = fs.existsSync, statFn = fs.statSync) {
  if (!filePath || typeof filePath !== 'string') return false;
  try {
    return existsFn(filePath) && statFn(filePath).isFile();
  } catch {
    return false;
  }
}

/**
 * Parses a standard npm/pnpm Windows `.cmd` shim to locate the underlying JS
 * entrypoint (and optional sibling `node.exe`) so we can invoke `node.exe`
 * directly with `shell: false` instead of spawning `cmd.exe`.
 */
function parseNpmCmdShim(cmdFilePath, readFileFn = (p) => fs.readFileSync(p, 'utf8'), existsFn = fs.existsSync) {
  try {
    const raw = readFileFn(cmdFilePath);
    const dir = path.win32.dirname(cmdFilePath.replace(/\//g, '\\'));
    const nativeDir = path.dirname(cmdFilePath);
    // Match patterns like "%dp0%\node_modules\@anthropic-ai\claude-code\cli.js" or "%~dp0\..."
    const match = raw.match(/["']%(?:~?dp0)%[\\/]([^"'\r\n]+?\.(?:m?c?js))["']/i);
    if (!match || !match[1]) return null;
    const rel = match[1].replace(/\\/g, path.sep);
    const candidateNative = path.resolve(nativeDir, rel);
    const candidateWin = path.win32.join(dir, match[1]);
    const siblingNode = path.resolve(nativeDir, 'node.exe');
    const resolvedScript = existsFn(candidateNative)
      ? candidateNative
      : existsFn(candidateWin)
        ? candidateWin
        : candidateNative;
    return {
      scriptPath: resolvedScript,
      nodePath: existsFn(siblingNode) ? siblingNode : null,
      exists: existsFn(resolvedScript),
    };
  } catch {
    return null;
  }
}

function classifyExecutable(filePath, platform = process.platform, readFileFn, existsFn = fs.existsSync) {
  const ext = path.extname(filePath).toLowerCase();
  if (NODE_SCRIPT_EXTS.has(ext)) {
    return {
      kind: 'script',
      executablePath: filePath,
      nodeExecutablePath: process.execPath,
      nodeScriptPath: filePath,
    };
  }
  if (platform === 'win32' && CMD_LAUNCHER_EXTS.has(ext)) {
    const shim = parseNpmCmdShim(filePath, readFileFn, existsFn);
    if (shim && shim.exists) {
      return {
        kind: 'cmd-shim-resolved',
        executablePath: filePath,
        nodeExecutablePath: shim.nodePath || 'node',
        nodeScriptPath: shim.scriptPath,
      };
    }
    return {
      kind: 'cmd-launcher',
      executablePath: filePath,
      nodeExecutablePath: null,
      nodeScriptPath: null,
    };
  }
  if (platform === 'win32' && ext === '.ps1') {
    return {
      kind: 'ps1-unsupported',
      executablePath: filePath,
      nodeExecutablePath: null,
      nodeScriptPath: null,
    };
  }
  return {
    kind: 'native',
    executablePath: filePath,
    nodeExecutablePath: null,
    nodeScriptPath: null,
  };
}

function collectCandidatePaths({ env = process.env, platform = process.platform, homeDir = os.homedir() } = {}) {
  const candidates = [];
  const pathLib = platform === 'win32' ? path.win32 : path.posix;
  const pathEnv = env.PATH || env.Path || '';
  const delimiter = platform === 'win32' ? ';' : ':';
  const pathDirs = pathEnv
    .split(delimiter)
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);

  if (platform === 'win32') {
    // Prefer native .exe before .cmd/.bat launchers; avoid .ps1 directly
    const names = ['claude.exe', 'claude.cmd', 'claude.bat'];
    for (const dir of pathDirs) {
      for (const name of names) {
        candidates.push(pathLib.join(dir, name));
      }
    }
    const appData = env.APPDATA || '';
    const localAppData = env.LOCALAPPDATA || '';
    const userProfile = env.USERPROFILE || homeDir || '';
    const programFiles = env.ProgramFiles || '';
    const programFilesX86 = env['ProgramFiles(x86)'] || '';
    const nvmSymlink = env.NVM_SYMLINK || '';
    const voltaHome = env.VOLTA_HOME || '';
    const fnmPath = env.FNM_MULTISHELL_PATH || '';
    const standard = [
      localAppData ? pathLib.join(localAppData, 'Programs', 'claude', 'claude.exe') : '',
      localAppData ? pathLib.join(localAppData, 'Programs', 'claude-code', 'claude.exe') : '',
      programFiles ? pathLib.join(programFiles, 'Claude', 'claude.exe') : '',
      programFiles ? pathLib.join(programFiles, 'Claude Code', 'claude.exe') : '',
      userProfile ? pathLib.join(userProfile, '.local', 'bin', 'claude.exe') : '',
      userProfile ? pathLib.join(userProfile, '.claude', 'local', 'claude.exe') : '',
      appData ? pathLib.join(appData, 'npm', 'claude.exe') : '',
      appData ? pathLib.join(appData, 'npm', 'claude.cmd') : '',
      appData ? pathLib.join(appData, 'npm', 'claude.bat') : '',
      localAppData ? pathLib.join(localAppData, 'pnpm', 'claude.cmd') : '',
      userProfile ? pathLib.join(userProfile, 'scoop', 'shims', 'claude.exe') : '',
      userProfile ? pathLib.join(userProfile, 'scoop', 'shims', 'claude.cmd') : '',
      voltaHome ? pathLib.join(voltaHome, 'bin', 'claude.exe') : '',
      voltaHome ? pathLib.join(voltaHome, 'bin', 'claude.cmd') : '',
      nvmSymlink ? pathLib.join(nvmSymlink, 'claude.cmd') : '',
      fnmPath ? pathLib.join(fnmPath, 'claude.cmd') : '',
      programFiles ? pathLib.join(programFiles, 'nodejs', 'claude.cmd') : '',
      programFilesX86 ? pathLib.join(programFilesX86, 'nodejs', 'claude.cmd') : '',
    ].filter(Boolean);
    candidates.push(...standard);
  } else {
    for (const dir of pathDirs) {
      candidates.push(pathLib.join(dir, 'claude'));
    }
    const standard = [
      homeDir ? pathLib.join(homeDir, '.local', 'bin', 'claude') : '',
      homeDir ? pathLib.join(homeDir, '.claude', 'local', 'claude') : '',
      homeDir ? pathLib.join(homeDir, '.npm-global', 'bin', 'claude') : '',
      '/usr/local/bin/claude',
      '/opt/homebrew/bin/claude',
      '/usr/bin/claude',
    ].filter(Boolean);
    candidates.push(...standard);
  }

  return Array.from(new Set(candidates));
}

function resolveClaudeCli({
  overridePath = process.env.CLAUDE_CLI_PATH,
  env = process.env,
  platform = process.platform,
  homeDir = os.homedir(),
  existsFn = fs.existsSync,
  statFn = fs.statSync,
  readFileFn,
} = {}) {
  const checked = [];
  const cleanOverride = typeof overridePath === 'string' ? overridePath.trim() : '';

  if (cleanOverride) {
    if (UNSAFE_CMD_ARG_RE.test(cleanOverride)) {
      return {
        found: false,
        kind: 'missing',
        executablePath: null,
        nodeExecutablePath: null,
        nodeScriptPath: null,
        checkedLocations: checked,
        error: 'CLAUDE_CLI_PATH mengandung karakter kontrol yang tidak valid.',
      };
    }
    const resolvedOverride = path.isAbsolute(cleanOverride)
      ? cleanOverride
      : path.resolve(cleanOverride);
    checked.push(resolvedOverride);
    if (!isExistingFile(resolvedOverride, existsFn, statFn)) {
      return {
        found: false,
        kind: 'missing',
        executablePath: null,
        nodeExecutablePath: null,
        nodeScriptPath: null,
        checkedLocations: checked,
        error: `CLAUDE_CLI_PATH tidak ditemukan: ${resolvedOverride}`,
      };
    }
    const classified = classifyExecutable(resolvedOverride, platform, readFileFn, existsFn);
    if (classified.kind === 'ps1-unsupported') {
      return {
        found: false,
        kind: 'ps1-unsupported',
        executablePath: resolvedOverride,
        nodeExecutablePath: null,
        nodeScriptPath: null,
        checkedLocations: checked,
        error: 'Launcher PowerShell (.ps1) tidak dijalankan langsung. Arahkan ke claude.exe atau claude.cmd.',
      };
    }
    return { found: true, ...classified, checkedLocations: checked, error: null };
  }

  const candidates = collectCandidatePaths({ env, platform, homeDir });
  for (const candidate of candidates) {
    checked.push(candidate);
    if (isExistingFile(candidate, existsFn, statFn)) {
      const classified = classifyExecutable(candidate, platform, readFileFn, existsFn);
      if (classified.kind === 'ps1-unsupported') continue;
      return { found: true, ...classified, checkedLocations: checked, error: null };
    }
  }

  const hint =
    platform === 'win32'
      ? 'Pasang Claude Code CLI (claude.exe atau claude.cmd) lalu pastikan ada di PATH atau atur CLAUDE_CLI_PATH.'
      : 'Pasang Claude Code CLI ("claude") lalu pastikan ada di PATH atau atur CLAUDE_CLI_PATH.';

  return {
    found: false,
    kind: 'missing',
    executablePath: null,
    nodeExecutablePath: null,
    nodeScriptPath: null,
    checkedLocations: checked.slice(0, 12),
    error: `Claude Code CLI tidak ditemukan. ${hint}`,
  };
}

function sanitizeChildEnv(baseEnv = process.env) {
  const env = { ...baseEnv };
  delete env.CLAUDE_BRIDGE_TOKEN;
  delete env.CLAUDE_BRIDGE_SESSION_TOKEN;
  delete env.CLAUDE_BRIDGE_LOCK_FILE;
  delete env.CLAUDE_BRIDGE_TOKEN_FILE;
  delete env.CLAUDE_BRIDGE_LOG_DIR;
  delete env.CLAUDE_BRIDGE_PORT;
  return env;
}

function quoteCmdToken(token) {
  const str = String(token);
  if (UNSAFE_CMD_ARG_RE.test(str)) {
    throw new Error('Argumen CLI mengandung karakter newline atau NUL yang tidak diizinkan.');
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function buildSpawnSpec(resolved, args = [], { env = process.env, platform = process.platform } = {}) {
  const safeArgs = Array.isArray(args) ? args.map((a) => String(a)) : [];
  if (resolved.kind === 'script' || resolved.kind === 'cmd-shim-resolved') {
    return {
      command: resolved.nodeExecutablePath || process.execPath,
      args: [resolved.nodeScriptPath, ...safeArgs],
      shell: false,
      windowsVerbatimArguments: false,
    };
  }
  if (resolved.kind === 'cmd-launcher' && platform === 'win32') {
    // Only reached for non-npm .cmd/.bat launchers; run via ComSpec with explicit quoting, never shell: true
    const comSpec = env.ComSpec || env.COMSPEC || 'cmd.exe';
    const cmdLine = [quoteCmdToken(resolved.executablePath), ...safeArgs.map(quoteCmdToken)].join(' ');
    return {
      command: comSpec,
      args: ['/d', '/s', '/c', `"${cmdLine}"`],
      shell: false,
      windowsVerbatimArguments: true,
    };
  }
  return {
    command: resolved.executablePath,
    args: safeArgs,
    shell: false,
    windowsVerbatimArguments: false,
  };
}

function execResolvedCli(resolved, args, options = {}) {
  return new Promise((resolve) => {
    if (!resolved || !resolved.found) {
      resolve({
        ok: false,
        code: 'ENOENT',
        stdout: '',
        stderr: resolved?.error || 'Claude Code CLI tidak ditemukan.',
      });
      return;
    }
    let spec;
    try {
      spec = buildSpawnSpec(resolved, args, { env: options.env || process.env });
    } catch (err) {
      resolve({
        ok: false,
        code: 'EINVAL',
        stdout: '',
        stderr: err instanceof Error ? err.message : 'Argumen CLI tidak valid.',
      });
      return;
    }
    execFile(
      spec.command,
      spec.args,
      {
        cwd: options.cwd,
        env: sanitizeChildEnv(options.env || process.env),
        timeout: options.timeout || 4000,
        maxBuffer: options.maxBuffer || 2 * 1024 * 1024,
        shell: false,
        windowsHide: true,
        windowsVerbatimArguments: spec.windowsVerbatimArguments,
      },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          code: err ? err.code || 1 : 0,
          stdout: String(stdout || ''),
          stderr: String(stderr || (err ? err.message : '')),
        });
      }
    );
  });
}

function spawnResolvedCli(resolved, args, options = {}) {
  if (!resolved || !resolved.found) {
    throw new Error(resolved?.error || 'Claude Code CLI tidak ditemukan.');
  }
  const spec = buildSpawnSpec(resolved, args, { env: options.env || process.env });
  return spawn(spec.command, spec.args, {
    cwd: options.cwd,
    env: sanitizeChildEnv(options.env || process.env),
    shell: false,
    windowsHide: true,
    windowsVerbatimArguments: spec.windowsVerbatimArguments,
    stdio: options.stdio || ['pipe', 'pipe', 'pipe'],
  });
}

function terminateProcessTree(child, platform = process.platform) {
  if (!child || typeof child.pid !== 'number') return;
  const pid = child.pid;
  if (platform === 'win32') {
    try {
      execFile(
        'taskkill',
        ['/PID', String(pid), '/T', '/F'],
        { shell: false, windowsHide: true, timeout: 4000 },
        () => {
          // Best-effort cleanup
        }
      );
    } catch {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    return;
  }
  try {
    child.kill('SIGTERM');
  } catch {
    // ignore
  }
  const timer = setTimeout(() => {
    try {
      process.kill(pid, 0);
      process.kill(pid, 'SIGKILL');
    } catch {
      // Already exited
    }
  }, 1500);
  if (typeof timer.unref === 'function') timer.unref();
}

function destroyChildStreams(child) {
  for (const stream of [child?.stdin, child?.stdout, child?.stderr]) {
    if (!stream) continue;
    try {
      if (typeof stream.end === 'function' && stream.writable && !stream.writableEnded) {
        stream.end();
      }
    } catch {
      // ignore
    }
    try {
      if (typeof stream.destroy === 'function' && !stream.destroyed) {
        stream.destroy();
      }
    } catch {
      // ignore
    }
  }
}

function terminateProcessTreeAsync(child, platform = process.platform, timeoutMs = 4000) {
  if (!child || typeof child.pid !== 'number') {
    destroyChildStreams(child);
    return Promise.resolve();
  }
  const alreadyClosed =
    child.exitCode !== null || child.signalCode !== null;
  if (alreadyClosed) {
    destroyChildStreams(child);
    return Promise.resolve();
  }

  const pid = child.pid;
  return new Promise((resolve) => {
    let settled = false;
    let killEscalationTimer = null;
    let finishTimer = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (killEscalationTimer) clearTimeout(killEscalationTimer);
      if (finishTimer) clearTimeout(finishTimer);
      destroyChildStreams(child);
      resolve();
    };

    child.once('close', finish);
    child.once('exit', () => {
      setImmediate(finish);
    });

    finishTimer = setTimeout(finish, Math.max(500, timeoutMs));
    if (typeof finishTimer.unref === 'function') finishTimer.unref();

    if (platform === 'win32') {
      try {
        execFile(
          'taskkill',
          ['/PID', String(pid), '/T', '/F'],
          { shell: false, windowsHide: true, timeout: Math.max(1000, timeoutMs) },
          () => {
            // Wait for close/exit or finishTimer
          }
        );
      } catch {
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
      }
      return;
    }

    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }

    killEscalationTimer = setTimeout(() => {
      if (settled) return;
      try {
        process.kill(pid, 0);
        process.kill(pid, 'SIGKILL');
      } catch {
        finish();
      }
    }, 900);
    if (typeof killEscalationTimer.unref === 'function') killEscalationTimer.unref();
  });
}

module.exports = {
  resolveClaudeCli,
  parseNpmCmdShim,
  collectCandidatePaths,
  buildSpawnSpec,
  sanitizeChildEnv,
  execResolvedCli,
  spawnResolvedCli,
  terminateProcessTree,
  terminateProcessTreeAsync,
};
