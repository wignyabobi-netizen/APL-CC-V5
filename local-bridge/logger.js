const fs = require('fs');
const path = require('path');
const os = require('os');

const MAX_MEMORY_ENTRIES = 400;
const MAX_LOG_FILE_BYTES = 2 * 1024 * 1024;
const MAX_ROTATED_FILES = 3;

function maskToken(token) {
  const str = String(token || '').trim();
  if (!str) return '(empty)';
  if (str.length <= 10) return '****';
  return `${str.slice(0, 4)}...${str.slice(-4)}`;
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function createRedactor(extraSecrets = []) {
  const knownSecrets = new Set(
    extraSecrets.filter((s) => typeof s === 'string' && s.trim().length >= 8).map((s) => s.trim())
  );

  function addSecret(secret) {
    if (typeof secret === 'string' && secret.trim().length >= 8) {
      knownSecrets.add(secret.trim());
    }
  }

  function redact(input) {
    let text = typeof input === 'string' ? input : JSON.stringify(input ?? '');
    if (!text) return '';

    for (const secret of knownSecrets) {
      text = text.replace(new RegExp(escapeRegExp(secret), 'g'), '[REDACTED_SECRET]');
    }

    // Common token / API key / auth header patterns
    text = text
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]')
      .replace(/(x-bridge-token|x-api-key|x-provider-api-key|authorization)\s*[:=]\s*["']?[^\s"',;}]+/gi, '$1: [REDACTED]')
      .replace(/([?&](?:token|ticket|api_key|apikey|key)=)[^&\s"']+/gi, '$1[REDACTED]')
      .replace(/\b(sk-ant-[A-Za-z0-9_-]{12,}|sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,})\b/g, '[REDACTED_KEY]')
      .replace(
        /("(?:providerApiKey|apiKey|bridgeToken|freeLlmApiKey|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_BRIDGE_TOKEN|token|ticket|password)"\s*:\s*)"[^"]*"/gi,
        '$1"[REDACTED]"'
      );

    // Mask local user home directory path segments
    const home = os.homedir();
    if (home && home.length > 1) {
      text = text.replace(new RegExp(escapeRegExp(home), 'g'), '~');
      const normalizedHome = home.replace(/\\/g, '/');
      if (normalizedHome !== home) {
        text = text.replace(new RegExp(escapeRegExp(normalizedHome), 'g'), '~');
      }
    }

    return text;
  }

  return { addSecret, redact };
}

function rotateLogFileIfNeeded(logFile) {
  try {
    if (!fs.existsSync(logFile)) return;
    const stat = fs.statSync(logFile);
    if (stat.size < MAX_LOG_FILE_BYTES) return;
    for (let i = MAX_ROTATED_FILES - 1; i >= 1; i -= 1) {
      const src = `${logFile}.${i}`;
      const dst = `${logFile}.${i + 1}`;
      if (fs.existsSync(src)) {
        fs.renameSync(src, dst);
      }
    }
    fs.renameSync(logFile, `${logFile}.1`);
  } catch {
    // Ignore rotation errors so bridge stays alive
  }
}

function createBridgeLogger({ logDir, secrets = [], silent = false } = {}) {
  const redactor = createRedactor(secrets);
  const entries = [];
  let resolvedLogFile = null;

  if (logDir && typeof logDir === 'string') {
    try {
      fs.mkdirSync(logDir, { recursive: true, mode: 0o700 });
      resolvedLogFile = path.join(logDir, 'bridge.log');
    } catch {
      resolvedLogFile = null;
    }
  }

  function write(level, message, meta) {
    const ts = new Date().toISOString();
    const safeMsg = redactor.redact(message);
    let safeMeta = '';
    if (meta !== undefined) {
      try {
        safeMeta = ` ${redactor.redact(JSON.stringify(meta))}`;
      } catch {
        safeMeta = '';
      }
    }
    const line = `[${ts}] [${level.toUpperCase()}] ${safeMsg}${safeMeta}`;
    entries.push(line);
    if (entries.length > MAX_MEMORY_ENTRIES) {
      entries.splice(0, entries.length - MAX_MEMORY_ENTRIES);
    }
    if (resolvedLogFile) {
      try {
        rotateLogFileIfNeeded(resolvedLogFile);
        fs.appendFileSync(resolvedLogFile, `${line}\n`, { encoding: 'utf8', mode: 0o600 });
      } catch {
        // Ignore disk write failure
      }
    }
    if (!silent) {
      if (level === 'error') {
        console.error(line);
      } else if (level === 'warn') {
        console.warn(line);
      } else {
        console.log(line);
      }
    }
    return line;
  }

  return {
    addSecret: redactor.addSecret,
    redact: redactor.redact,
    info: (msg, meta) => write('info', msg, meta),
    warn: (msg, meta) => write('warn', msg, meta),
    error: (msg, meta) => write('error', msg, meta),
    getEntries: (limit = 200) => {
      const n = Math.max(1, Math.min(MAX_MEMORY_ENTRIES, Number(limit) || 200));
      return entries.slice(-n);
    },
    logFilePath: resolvedLogFile,
  };
}

module.exports = {
  maskToken,
  createRedactor,
  createBridgeLogger,
};
