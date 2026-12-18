const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { buildSpawnSpec, sanitizeChildEnv, terminateProcessTree } = require('./cliResolver');

let cachedPtyProbe = null;

function inspectPtySupport(platform = process.platform) {
  if (cachedPtyProbe && cachedPtyProbe.platform === platform) {
    return cachedPtyProbe;
  }

  if (platform === 'win32') {
    const psExe = path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe'
    );
    const helperPath = path.join(__dirname, 'conpty-win.ps1');
    const supported = fs.existsSync(helperPath) && (fs.existsSync(psExe) || true);
    cachedPtyProbe = {
      platform,
      supported,
      backend: supported ? 'conpty-win' : null,
      reason: supported ? null : 'Helper ConPTY Windows tidak ditemukan.',
    };
    return cachedPtyProbe;
  }

  const helperPath = path.join(__dirname, 'pty-posix.py');
  if (!fs.existsSync(helperPath)) {
    cachedPtyProbe = {
      platform,
      supported: false,
      backend: null,
      reason: 'Helper PTY POSIX tidak ditemukan.',
    };
    return cachedPtyProbe;
  }

  for (const pyBin of ['python3', 'python']) {
    try {
      execFileSync(pyBin, ['-c', 'import pty, termios, fcntl; print("ok")'], {
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 2000,
        shell: false,
      });
      cachedPtyProbe = {
        platform,
        supported: true,
        backend: 'posix-pty',
        pythonBin: pyBin,
        reason: null,
      };
      return cachedPtyProbe;
    } catch {
      // Try next binary
    }
  }

  cachedPtyProbe = {
    platform,
    supported: false,
    backend: null,
    reason: 'Python 3 dengan modul pty/termios tidak tersedia untuk sesi interaktif POSIX.',
  };
  return cachedPtyProbe;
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
  const probe = inspectPtySupport(options.platform || process.platform);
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
    platform: options.platform || process.platform,
  });

  let hostCommand;
  let hostArgs;
  if ((options.platform || process.platform) === 'win32') {
    const psExe = path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe'
    );
    hostCommand = fs.existsSync(psExe) ? psExe : 'powershell.exe';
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
      terminateProcessTree(child);
    },
  };
}

module.exports = {
  inspectPtySupport,
  spawnInteractivePtyCli,
  stripAnsiSequences,
};
