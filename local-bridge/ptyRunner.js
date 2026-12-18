const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const {
  buildSpawnSpec,
  sanitizeChildEnv,
  terminateProcessTree,
  terminateProcessTreeAsync,
} = require('./cliResolver');

let cachedPtyProbe = null;

function resetPtySupportCache() {
  cachedPtyProbe = null;
}

function findWindowsPowerShell({
  existsFn = fs.existsSync,
  env = process.env,
  execFileSyncFn = execFileSync,
} = {}) {
  const candidates = [];
  const sysRoot = env.SystemRoot || env.windir || 'C:\\Windows';
  candidates.push(
    path.win32.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  );

  const pathEnv = env.PATH || env.Path || '';
  for (const dir of pathEnv.split(';').map((s) => s.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean)) {
    candidates.push(path.win32.join(dir, 'powershell.exe'));
    candidates.push(path.win32.join(dir, 'pwsh.exe'));
  }

  const tried = new Set();
  for (const bin of candidates) {
    if (!bin || tried.has(bin)) continue;
    tried.add(bin);
    let exists = false;
    try {
      exists = Boolean(existsFn(bin));
    } catch {
      exists = false;
    }
    if (!exists) continue;
    try {
      const out = execFileSyncFn(
        bin,
        ['-NoProfile', '-NonInteractive', '-Command', 'Write-Output $PSVersionTable.PSVersion.Major'],
        {
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: 3000,
          shell: false,
          windowsHide: true,
        }
      );
      if (String(out || '').trim()) {
        return { found: true, bin };
      }
    } catch {
      // Try next PowerShell candidate
    }
  }
  return { found: false, bin: null };
}

function inspectPtySupport(platform = process.platform, deps = {}) {
  const hasCustomDeps = Boolean(deps && Object.keys(deps).length > 0);
  if (!hasCustomDeps && cachedPtyProbe && cachedPtyProbe.platform === platform) {
    return cachedPtyProbe;
  }

  const existsFn = deps.existsFn || fs.existsSync;
  const execFileSyncFn = deps.execFileSyncFn || execFileSync;
  const osReleaseFn = deps.osReleaseFn || os.release;
  const env = deps.env || process.env;

  const commitProbe = (probe) => {
    if (!hasCustomDeps) {
      cachedPtyProbe = probe;
    }
    return probe;
  };

  if (platform === 'win32') {
    const helperPath = path.join(__dirname, 'conpty-win.ps1');
    if (!existsFn(helperPath)) {
      return commitProbe({
        platform,
        supported: false,
        backend: null,
        powershellBin: null,
        reason: 'Helper ConPTY Windows (conpty-win.ps1) tidak ditemukan.',
      });
    }

    // Require Windows 10 1809+ (build 17763) for CreatePseudoConsole when running Win32 check
    const rel = typeof osReleaseFn === 'function' ? String(osReleaseFn() || '') : '';
    const buildMatch = rel.match(/^\d+\.\d+\.(\d+)/);
    if (process.platform === 'win32' || typeof deps.osReleaseFn === 'function') {
      if (buildMatch && Number(buildMatch[1]) < 17763) {
        return commitProbe({
          platform,
          supported: false,
          backend: null,
          powershellBin: null,
          reason: `Windows build ${buildMatch[1]} belum mendukung ConPTY (butuh Windows 10 build >= 17763).`,
        });
      }
    }

    const psCheck = findWindowsPowerShell({ existsFn, env, execFileSyncFn });
    if (!psCheck.found || !psCheck.bin) {
      return commitProbe({
        platform,
        supported: false,
        backend: null,
        powershellBin: null,
        reason: 'PowerShell untuk ConPTY Windows tidak ditemukan atau gagal dijalankan.',
      });
    }

    return commitProbe({
      platform,
      supported: true,
      backend: 'conpty-win',
      powershellBin: psCheck.bin,
      reason: null,
    });
  }

  const helperPath = path.join(__dirname, 'pty-posix.py');
  if (!existsFn(helperPath)) {
    return commitProbe({
      platform,
      supported: false,
      backend: null,
      reason: 'Helper PTY POSIX tidak ditemukan.',
    });
  }

  for (const pyBin of ['python3', 'python']) {
    try {
      execFileSyncFn(pyBin, ['-c', 'import pty, termios, fcntl; print("ok")'], {
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 2000,
        shell: false,
      });
      return commitProbe({
        platform,
        supported: true,
        backend: 'posix-pty',
        pythonBin: pyBin,
        reason: null,
      });
    } catch {
      // Try next binary
    }
  }

  return commitProbe({
    platform,
    supported: false,
    backend: null,
    reason: 'Python 3 dengan modul pty/termios tidak tersedia untuk sesi interaktif POSIX.',
  });
}

function stripAnsiSequences(input) {
  if (typeof input !== 'string' || !input) return '';
  return input
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '')
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\u001b[@-Z\\-_]/g, '')
    .replace(/\r/g, '');
}

/**
 * Spawns a Claude CLI process attached to a real OS pseudo-terminal (POSIX PTY or Windows ConPTY)
 * with shell: false and framed stdin/resize/terminate control channel.
 */
function spawnInteractivePtyCli(resolved, cliArgs = [], options = {}) {
  const targetPlatform = options.platform || process.platform;
  const probe = inspectPtySupport(targetPlatform);
  if (!probe.supported) {
    throw new Error(probe.reason || 'Backend PTY tidak tersedia.');
  }

  const cols = Math.max(40, Math.min(300, Number(options.cols) || 120));
  const rows = Math.max(10, Math.min(120, Number(options.rows) || 36));
  const childEnv = sanitizeChildEnv(options.env || process.env);
  if (!childEnv.TERM) childEnv.TERM = 'xterm-256color';
  if (!childEnv.COLORTERM) childEnv.COLORTERM = 'truecolor';

  const spec = buildSpawnSpec(resolved, cliArgs, {
    env: childEnv,
    platform: targetPlatform,
  });

  let hostCommand;
  let hostArgs;
  if (targetPlatform === 'win32') {
    hostCommand = probe.powershellBin || 'powershell.exe';
    hostArgs = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      path.join(__dirname, 'conpty-win.ps1'),
      String(cols),
      String(rows),
      spec.command,
      ...spec.args,
    ];
  } else {
    hostCommand = probe.pythonBin || 'python3';
    hostArgs = [
      path.join(__dirname, 'pty-posix.py'),
      String(cols),
      String(rows),
      spec.command,
      ...spec.args,
    ];
  }

  const child = spawn(hostCommand, hostArgs, {
    cwd: options.cwd,
    env: childEnv,
    shell: false,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const writeControlFrame = (frame) => {
    if (!child.stdin || child.stdin.destroyed || child.stdin.writableEnded) return false;
    try {
      child.stdin.write(`${JSON.stringify(frame)}\n`);
      return true;
    } catch {
      return false;
    }
  };

  let terminatePromise = null;
  const terminateAsync = (timeoutMs = 3000) => {
    if (terminatePromise) return terminatePromise;
    terminatePromise = (async () => {
      if (child.exitCode === null && child.signalCode === null) {
        writeControlFrame({ type: 'terminate' });
        try {
          if (child.stdin && !child.stdin.destroyed && !child.stdin.writableEnded) {
            child.stdin.end();
          }
        } catch {
          // ignore
        }
        // Give ConPTY / POSIX PTY a short grace window to run ClosePseudoConsole / job cleanup cleanly
        await new Promise((resolve) => {
          if (child.exitCode !== null || child.signalCode !== null) {
            resolve();
            return;
          }
          const grace = setTimeout(() => {
            child.off('close', onClose);
            resolve();
          }, 600);
          if (typeof grace.unref === 'function') grace.unref();
          function onClose() {
            clearTimeout(grace);
            resolve();
          }
          child.once('close', onClose);
        });
      }
      await terminateProcessTreeAsync(child, targetPlatform, timeoutMs);
    })();
    return terminatePromise;
  };

  return {
    child,
    backend: probe.backend,
    writeInput(text) {
      if (typeof text !== 'string' || !text.length) return false;
      const b64 = Buffer.from(text, 'utf8').toString('base64');
      return writeControlFrame({ type: 'input', b64 });
    },
    resize(nextCols, nextRows) {
      return writeControlFrame({
        type: 'resize',
        cols: Math.max(40, Math.min(300, Number(nextCols) || cols)),
        rows: Math.max(10, Math.min(120, Number(nextRows) || rows)),
      });
    },
    terminate() {
      writeControlFrame({ type: 'terminate' });
      terminateProcessTree(child, targetPlatform);
      void terminateAsync();
    },
    terminateAsync,
  };
}

module.exports = {
  inspectPtySupport,
  resetPtySupportCache,
  spawnInteractivePtyCli,
  stripAnsiSequences,
};
