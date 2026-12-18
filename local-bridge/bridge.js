const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const express = require('express');
const cors = require('cors');
const { WebSocketServer, WebSocket } = require('ws');
const {
  resolveClaudeCli,
  sanitizeChildEnv,
  execResolvedCli,
  spawnResolvedCli,
  terminateProcessTree,
  terminateProcessTreeAsync,
} = require('./cliResolver');
const {
  inspectPtySupport,
  spawnInteractivePtyCli,
  stripAnsiSequences,
} = require('./ptyRunner');
const { maskToken, createBridgeLogger } = require('./logger');

const HOST = '127.0.0.1';
const PORT = Number(process.env.CLAUDE_BRIDGE_PORT || 47120);
const DEFAULT_RUN_TIMEOUT_MS = 15 * 60 * 1000;
const STREAM_TICKET_TTL_MS = 15 * 1000;
const MAX_BACKUPS_PER_FILE = 20;

const ALLOWED_PERMISSION_MODES = new Set([
  'default',
  'acceptEdits',
  'plan',
  'auto',
  'dontAsk',
  'bypassPermissions',
]);

const ALLOWED_EFFORT_LEVELS = new Set(['low', 'medium', 'high', 'max']);
const SAFE_SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const SAFE_CONV_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const SAFE_MODEL_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:@/-]{0,127}$/;
const SAFE_BACKUP_NAME_RE = /^agent-map\.json\.[0-9T-]{10,40}Z\.bak$/;
const DANGEROUS_SHELL_RE = /[;&|`$<>()\\]/;
const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  '100.100.100.200',
  '::ffff:169.254.169.254',
]);

function getTokenFilePath() {
  if (process.env.CLAUDE_BRIDGE_TOKEN_FILE && process.env.CLAUDE_BRIDGE_TOKEN_FILE.trim()) {
    return path.resolve(process.env.CLAUDE_BRIDGE_TOKEN_FILE.trim());
  }
  return path.join(os.homedir(), '.claude-studio', 'bridge-token');
}

function loadOrCreateBridgeToken() {
  if (process.env.CLAUDE_BRIDGE_TOKEN && process.env.CLAUDE_BRIDGE_TOKEN.trim()) {
    return process.env.CLAUDE_BRIDGE_TOKEN.trim();
  }
  const tokenFile = getTokenFilePath();
  const studioDir = path.dirname(tokenFile);
  try {
    if (fs.existsSync(tokenFile)) {
      const saved = fs.readFileSync(tokenFile, 'utf8').trim();
      if (saved.length >= 32) return saved;
    }
    fs.mkdirSync(studioDir, { recursive: true, mode: 0o700 });
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(tokenFile, `${generated}\n`, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const BRIDGE_TOKEN = loadOrCreateBridgeToken();
const BRIDGE_SESSION_TOKEN =
  typeof process.env.CLAUDE_BRIDGE_SESSION_TOKEN === 'string' &&
  process.env.CLAUDE_BRIDGE_SESSION_TOKEN.trim().length >= 16
    ? process.env.CLAUDE_BRIDGE_SESSION_TOKEN.trim()
    : '';

const bridgeLogger = createBridgeLogger({
  logDir: process.env.CLAUDE_BRIDGE_LOG_DIR || '',
  secrets: [BRIDGE_TOKEN, ...(BRIDGE_SESSION_TOKEN ? [BRIDGE_SESSION_TOKEN] : [])],
  silent: process.env.CLAUDE_BRIDGE_SILENT === '1' || require.main !== module,
});

function constantTimeTokenEquals(provided, expected = BRIDGE_TOKEN) {
  if (typeof provided !== 'string' || !provided) return false;
  if (typeof expected !== 'string' || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isAuthorizedToken(provided, expectedTokens = [BRIDGE_TOKEN]) {
  if (typeof provided !== 'string' || !provided) return false;
  let matched = false;
  for (const candidate of expectedTokens) {
    if (constantTimeTokenEquals(provided, candidate)) {
      matched = true;
    }
  }
  return matched;
}

function isAllowedOrigin(origin) {
  if (typeof origin !== 'string' || !origin || origin === 'null') return false;
  if (process.env.ALLOWED_ORIGINS) {
    const custom = process.env.ALLOWED_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (custom.includes(origin)) return true;
  }
  if (process.env.APP_URL) {
    try {
      const appOrigin = new URL(process.env.APP_URL.trim()).origin;
      if (origin === appOrigin) return true;
    } catch {
      // Ignore invalid APP_URL
    }
  }
  try {
    const u = new URL(origin);
    if (u.protocol === 'app:' && u.hostname === 'apl-cc') {
      return true;
    }
    if (
      (u.hostname === 'localhost' || u.hostname === '127.0.0.1') &&
      (u.protocol === 'http:' || u.protocol === 'https:')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function resolveSafeSubpath(baseDir, untrustedName, trustedExtension = '') {
  if (typeof untrustedName !== 'string' || !SAFE_SLUG_RE.test(untrustedName)) {
    throw new Error('Nama pengenal tidak valid. Gunakan 1-64 karakter huruf, angka, tanda hubung, atau garis bawah.');
  }
  const safeFile = trustedExtension ? `${untrustedName}${trustedExtension}` : untrustedName;
  const baseResolved = path.resolve(baseDir);
  const targetResolved = path.resolve(baseResolved, safeFile);
  if (!targetResolved.startsWith(baseResolved + path.sep)) {
    throw new Error('Akses jalur di luar direktori diblokir.');
  }
  return targetResolved;
}

function isFilesystemRoot(dirPath) {
  const parsed = path.parse(dirPath);
  return parsed.root === dirPath;
}

function validateWorkspaceDir(rawDir) {
  if (rawDir === undefined || rawDir === null || (typeof rawDir === 'string' && (!rawDir.trim() || rawDir.trim() === '.'))) {
    return { valid: true, resolved: fs.realpathSync(process.cwd()) };
  }
  if (typeof rawDir !== 'string' || /[\0\r\n]/.test(rawDir)) {
    return { valid: false, error: 'Jalur workspace mengandung karakter yang tidak valid.' };
  }
  const candidate = path.resolve(rawDir.trim());
  let resolved;
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isDirectory()) {
      return { valid: false, error: `Jalur workspace bukan direktori: ${candidate}` };
    }
    resolved = fs.realpathSync(candidate);
  } catch {
    return { valid: false, error: `Direktori workspace tidak ditemukan di disk: ${candidate}` };
  }

  if (isFilesystemRoot(resolved)) {
    return { valid: false, error: 'Root filesystem tidak diizinkan sebagai workspace. Pilih folder proyek.' };
  }

  if (process.env.ALLOWED_WORKSPACE_ROOTS && process.env.ALLOWED_WORKSPACE_ROOTS.trim()) {
    const roots = process.env.ALLOWED_WORKSPACE_ROOTS.split(path.delimiter)
      .map((r) => r.trim())
      .filter(Boolean)
      .map((r) => {
        try {
          return fs.realpathSync(path.resolve(r));
        } catch {
          return path.resolve(r);
        }
      });
    const insideAllowed = roots.some((root) => resolved === root || resolved.startsWith(root + path.sep));
    if (!insideAllowed) {
      return { valid: false, error: 'Direktori workspace berada di luar daftar ALLOWED_WORKSPACE_ROOTS.' };
    }
  }

  return { valid: true, resolved };
}

function checkWorkspaceAccess(dirPath) {
  if (!dirPath) return { readable: false, writable: false };
  let readable = false;
  let writable = false;
  try {
    fs.accessSync(dirPath, fs.constants.R_OK);
    readable = true;
  } catch {
    readable = false;
  }
  try {
    fs.accessSync(dirPath, fs.constants.W_OK);
    writable = true;
  } catch {
    writable = false;
  }
  return { readable, writable };
}

function backupFileBeforeWrite(workspaceDir, targetPath) {
  if (!fs.existsSync(targetPath)) return null;
  const backupRoot = path.resolve(workspaceDir, '.claude', '.backups');
  fs.mkdirSync(backupRoot, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeBase = path.basename(targetPath).replace(/[^a-zA-Z0-9._-]/g, '_');
  const backupPath = path.join(backupRoot, `${safeBase}.${stamp}.bak`);
  fs.copyFileSync(targetPath, backupPath);

  // Retain only the newest MAX_BACKUPS_PER_FILE backups for this base filename
  try {
    const prefix = `${safeBase}.`;
    const matching = fs
      .readdirSync(backupRoot)
      .filter((name) => name.startsWith(prefix) && name.endsWith('.bak'))
      .sort()
      .reverse();
    for (const stale of matching.slice(MAX_BACKUPS_PER_FILE)) {
      fs.rmSync(path.join(backupRoot, stale), { force: true });
    }
  } catch {
    // Ignore rotation cleanup errors
  }

  return backupPath;
}

function atomicWriteFileSync(targetPath, content) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

function normalizeHttpUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (BLOCKED_METADATA_HOSTS.has(host)) return null;
    if (/^169\.254\.\d+\.\d+$/.test(host)) return null;
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function parseFrontmatterMarkdown(markdown) {
  const normalized = String(markdown || '').replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return { frontmatter: {}, body: normalized.trim() };
  }
  const endIdx = normalized.indexOf('\n---\n', 4);
  if (endIdx === -1) {
    return { frontmatter: {}, body: normalized.trim() };
  }
  const rawYaml = normalized.slice(4, endIdx);
  const body = normalized.slice(endIdx + 5).trim();
  const frontmatter = {};
  let listKey = null;

  for (const line of rawYaml.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (trimmed.startsWith('- ') && listKey) {
      frontmatter[listKey] = Array.isArray(frontmatter[listKey]) ? frontmatter[listKey] : [];
      frontmatter[listKey].push(trimmed.slice(2).trim().replace(/^["']|["']$/g, ''));
      continue;
    }
    const colon = trimmed.indexOf(':');
    if (colon > 0) {
      const k = trimmed.slice(0, colon).trim();
      const v = trimmed.slice(colon + 1).trim();
      if (!v) {
        listKey = k;
        frontmatter[k] = [];
      } else {
        listKey = null;
        if (v.startsWith('[') && v.endsWith(']')) {
          frontmatter[k] = v
            .slice(1, -1)
            .split(',')
            .map((s) => s.trim().replace(/^["']|["']$/g, ''))
            .filter(Boolean);
        } else {
          frontmatter[k] = v.replace(/^["']|["']$/g, '');
        }
      }
    }
  }
  return { frontmatter, body };
}

function serializeAgentMarkdown(agent) {
  const lines = ['---', `name: ${agent.name}`, `description: ${JSON.stringify(agent.description || '')}`];
  if (Array.isArray(agent.tools) && agent.tools.length > 0) {
    lines.push(`tools: [${agent.tools.join(', ')}]`);
  }
  if (Array.isArray(agent.disallowedTools) && agent.disallowedTools.length > 0) {
    lines.push(`disallowedTools: [${agent.disallowedTools.join(', ')}]`);
  }
  if (agent.model && typeof agent.model === 'string') {
    lines.push(`model: ${agent.model.trim()}`);
  }
  if (agent.permissionMode && ALLOWED_PERMISSION_MODES.has(agent.permissionMode)) {
    lines.push(`permissionMode: ${agent.permissionMode}`);
  }
  if (Number.isFinite(Number(agent.maxTurns)) && Number(agent.maxTurns) > 0) {
    lines.push(`maxTurns: ${Number(agent.maxTurns)}`);
  }
  lines.push('---', '', String(agent.instructions || '').trim(), '');
  return lines.join('\n');
}

function validateMcpServerConfig(server) {
  if (!server || typeof server !== 'object') {
    return { valid: false, error: 'Payload server MCP wajib diisi.' };
  }
  if (!SAFE_SLUG_RE.test(server.name || '')) {
    return { valid: false, error: 'Nama server harus 1-64 karakter huruf, angka, tanda hubung, atau garis bawah.' };
  }

  const transport = server.transport || (server.url ? 'http' : 'stdio');
  if (transport === 'http' || transport === 'sse') {
    const cleanUrl = normalizeHttpUrl(server.url);
    if (!cleanUrl) {
      return { valid: false, error: 'URL http:// atau https:// yang valid diperlukan untuk transpor MCP HTTP/SSE.' };
    }
    return { valid: true, normalized: { type: transport, url: cleanUrl, headers: sanitizeHeadersMap(server.headers) } };
  }

  const command = String(server.command || '').trim();
  if (!command || DANGEROUS_SHELL_RE.test(command) || /\s/.test(command)) {
    return { valid: false, error: 'Perintah stdio harus berupa satu nama eksekutabel yang valid tanpa operator shell atau spasi.' };
  }
  const args = Array.isArray(server.args)
    ? server.args.map((a) => String(a))
    : [];
  for (const a of args) {
    if (DANGEROUS_SHELL_RE.test(a)) {
      return { valid: false, error: `Argumen "${a}" mengandung metakarakter shell yang dilarang.` };
    }
  }
  const env = {};
  if (server.env && typeof server.env === 'object') {
    for (const [k, v] of Object.entries(server.env)) {
      if (/^[A-Z0-9_]{1,64}$/i.test(k)) {
        env[k] = String(v ?? '');
      }
    }
  }
  return {
    valid: true,
    normalized: {
      command,
      args,
      ...(Object.keys(env).length > 0 ? { env } : {}),
    },
  };
}

function sanitizeHeadersMap(headersObj) {
  if (!headersObj || typeof headersObj !== 'object') return undefined;
  const out = {};
  for (const [k, v] of Object.entries(headersObj)) {
    if (/^[a-zA-Z0-9_-]{1,64}$/.test(k) && typeof v === 'string') {
      out[k] = v;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

let cachedCapabilities = null;
let cachedCliCacheKey = null;

function parseClaudeSemver(versionStr) {
  if (typeof versionStr !== 'string') return null;
  const match = versionStr.match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

function isAgentTeamsVersionSupported(versionStr) {
  const parsed = parseClaudeSemver(versionStr);
  if (!parsed) return false;
  if (parsed.major > 2) return true;
  if (parsed.major < 2) return false;
  if (parsed.minor > 1) return true;
  if (parsed.minor < 1) return false;
  return parsed.patch >= 32;
}

async function inspectClaudeCapabilities(forceRefresh = false) {
  const cacheKey = `${process.env.CLAUDE_CLI_PATH || ''}::${process.env.PATH || ''}`;
  if (cachedCapabilities && !forceRefresh && cachedCliCacheKey === cacheKey) {
    return cachedCapabilities;
  }

  const ptyProbe = inspectPtySupport();
  const resolved = resolveClaudeCli();
  const emptyFlags = {
    printFlag: false,
    outputStreamJson: false,
    inputStreamJson: false,
    includePartialMessages: false,
    verbose: false,
    resume: false,
    permissionMode: false,
    effortFlag: false,
    modelFlag: false,
    bareFlag: false,
    agentFlag: false,
    teammateModeFlag: false,
    pluginSubcommand: false,
    mcpSubcommand: false,
    interactivePtySupported: ptyProbe.supported,
    ptyBackend: ptyProbe.backend,
    agentTeamsSupported: false,
    agentTeamsReason: 'Claude Code CLI tidak ditemukan.',
  };

  if (!resolved.found) {
    cachedCapabilities = {
      available: false,
      version: null,
      executablePath: null,
      cliKind: resolved.kind,
      checkedLocations: resolved.checkedLocations,
      error: resolved.error,
      resolved,
      flags: emptyFlags,
    };
    cachedCliCacheKey = cacheKey;
    return cachedCapabilities;
  }

  const verRes = await execResolvedCli(resolved, ['--version'], { timeout: 4000 });
  if (!verRes.ok) {
    cachedCapabilities = {
      available: false,
      version: null,
      executablePath: resolved.executablePath,
      cliKind: resolved.kind,
      checkedLocations: resolved.checkedLocations,
      error: verRes.stderr.trim() || `Gagal memeriksa versi Claude Code CLI di ${resolved.executablePath}.`,
      resolved,
      flags: {
        ...emptyFlags,
        agentTeamsReason: 'Gagal memeriksa versi Claude Code CLI.',
      },
    };
    cachedCliCacheKey = cacheKey;
    return cachedCapabilities;
  }

  const version = (verRes.stdout || verRes.stderr || '').trim() || 'installed';
  const helpRes = await execResolvedCli(resolved, ['--help'], { timeout: 4000 });
  const helpText = `${helpRes.stdout || ''}\n${helpRes.stderr || ''}`;
  const teammateModeFlag = /--teammate-mode\b/.test(helpText);
  const versionSupportsTeams = isAgentTeamsVersionSupported(version);
  const agentTeamsSupported = Boolean(
    ptyProbe.supported && (teammateModeFlag || versionSupportsTeams)
  );
  const agentTeamsReason = agentTeamsSupported
    ? null
    : !ptyProbe.supported
      ? ptyProbe.reason || 'Backend PTY interaktif tidak tersedia di sistem ini.'
      : `Claude Code CLI versi ${version} belum mendukung Agent Teams (butuh >= 2.1.32 atau flag --teammate-mode).`;

  cachedCapabilities = {
    available: true,
    version,
    executablePath: resolved.executablePath,
    cliKind: resolved.kind,
    checkedLocations: resolved.checkedLocations,
    error: helpRes.ok ? null : helpRes.stderr.trim() || null,
    resolved,
    flags: {
      printFlag: /(?:-p\b|--print\b)/.test(helpText),
      outputStreamJson: /--output-format/.test(helpText),
      inputStreamJson: /--input-format/.test(helpText),
      includePartialMessages: /--include-partial-messages/.test(helpText),
      verbose: /--verbose/.test(helpText),
      resume: /--resume/.test(helpText),
      permissionMode: /--permission-mode/.test(helpText),
      effortFlag: /--effort\b/.test(helpText),
      modelFlag: /--model\b/.test(helpText),
      bareFlag: /--bare\b/.test(helpText),
      agentFlag: /--agent\b/.test(helpText),
      teammateModeFlag,
      pluginSubcommand: /\bplugin\b/.test(helpText),
      mcpSubcommand: /\bmcp\b/.test(helpText),
      interactivePtySupported: ptyProbe.supported,
      ptyBackend: ptyProbe.backend,
      agentTeamsSupported,
      agentTeamsReason,
    },
  };
  cachedCliCacheKey = cacheKey;
  return cachedCapabilities;
}

function checkCliAuthStatus() {
  if (process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_API_KEY.trim()) {
    return { configured: true, method: 'env-api-key' };
  }
  if (process.env.ANTHROPIC_AUTH_TOKEN && process.env.ANTHROPIC_AUTH_TOKEN.trim()) {
    return { configured: true, method: 'env-auth-token' };
  }
  try {
    const credPath = path.join(os.homedir(), '.claude', '.credentials.json');
    if (fs.existsSync(credPath) && fs.statSync(credPath).size > 2) {
      return { configured: true, method: 'credentials-file' };
    }
  } catch {
    // ignore
  }
  try {
    const claudeJson = path.join(os.homedir(), '.claude.json');
    if (fs.existsSync(claudeJson)) {
      const parsed = JSON.parse(fs.readFileSync(claudeJson, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.oauthAccount) {
        return { configured: true, method: 'oauth-account' };
      }
    }
  } catch {
    // ignore
  }
  return { configured: false, method: 'unknown' };
}

function buildClaudeCliArgs({
  prompt,
  claudeSessionId,
  permissionMode,
  effortLevel,
  model,
  bareMode,
  agentName,
  capabilities,
}) {
  const flags = capabilities?.flags || {};
  const useInputStreamJson = Boolean(flags.inputStreamJson);
  // Always include -p (non-interactive print mode) including when using --input-format stream-json
  const args = useInputStreamJson ? ['-p'] : ['-p', String(prompt || '')];

  if (flags.outputStreamJson !== false) {
    args.push('--output-format', 'stream-json');
  }
  if (useInputStreamJson) {
    args.push('--input-format', 'stream-json');
  }
  if (flags.includePartialMessages) {
    args.push('--include-partial-messages');
  }
  if (flags.verbose !== false) {
    args.push('--verbose');
  }

  if (
    claudeSessionId &&
    typeof claudeSessionId === 'string' &&
    SAFE_CONV_ID_RE.test(claudeSessionId) &&
    flags.resume !== false
  ) {
    args.push('--resume', claudeSessionId);
  }

  if (ALLOWED_PERMISSION_MODES.has(permissionMode) && flags.permissionMode !== false) {
    args.push('--permission-mode', permissionMode);
  }

  if (ALLOWED_EFFORT_LEVELS.has(effortLevel) && flags.effortFlag !== false) {
    args.push('--effort', effortLevel);
  }

  if (typeof model === 'string' && model.trim() && flags.modelFlag !== false) {
    const cleanModel = model.replace(/\s*\(.*?\)/g, '').trim();
    if (cleanModel && SAFE_MODEL_RE.test(cleanModel)) {
      args.push('--model', cleanModel);
    }
  }

  if (agentName && typeof agentName === 'string' && SAFE_SLUG_RE.test(agentName) && flags.agentFlag) {
    args.push('--agent', agentName);
  }

  if (bareMode === true && flags.bareFlag !== false) {
    args.push('--bare');
  }

  return { args, useInputStreamJson };
}

const ALLOWED_TEAMMATE_MODES = new Set(['auto', 'in-process', 'tmux']);

function buildInteractiveClaudeCliArgs({
  prompt,
  claudeSessionId,
  permissionMode,
  effortLevel,
  model,
  bareMode,
  agentName,
  teammateMode,
  capabilities,
}) {
  const flags = capabilities?.flags || {};
  // Strictly interactive mode (NO -p / --print) required for native Claude Code Agent Teams
  const args = [];

  if (flags.teammateModeFlag) {
    const cleanTeammateMode = ALLOWED_TEAMMATE_MODES.has(teammateMode)
      ? teammateMode
      : 'in-process';
    args.push('--teammate-mode', cleanTeammateMode);
  }

  if (
    claudeSessionId &&
    typeof claudeSessionId === 'string' &&
    SAFE_CONV_ID_RE.test(claudeSessionId) &&
    flags.resume !== false
  ) {
    args.push('--resume', claudeSessionId);
  }

  if (ALLOWED_PERMISSION_MODES.has(permissionMode) && flags.permissionMode !== false) {
    args.push('--permission-mode', permissionMode);
  }

  if (ALLOWED_EFFORT_LEVELS.has(effortLevel) && flags.effortFlag !== false) {
    args.push('--effort', effortLevel);
  }

  if (typeof model === 'string' && model.trim() && flags.modelFlag !== false) {
    const cleanModel = model.replace(/\s*\(.*?\)/g, '').trim();
    if (cleanModel && SAFE_MODEL_RE.test(cleanModel)) {
      args.push('--model', cleanModel);
    }
  }

  if (agentName && typeof agentName === 'string' && SAFE_SLUG_RE.test(agentName) && flags.agentFlag) {
    args.push('--agent', agentName);
  }

  if (bareMode === true && flags.bareFlag !== false) {
    args.push('--bare');
  }

  // Note: Never pass long or multi-line coordinator prompts as Windows CLI argv;
  // /session/interactive/start delivers the initial prompt safely via PTY stdin.
  return { args };
}

function buildClaudeEnv({ providerUrl, providerApiKey, providerCompatible, effortLevel, agentTeams }) {
  const env = sanitizeChildEnv(process.env);
  // Always apply the selected effort level (defaulting to max) so inherited parent env
  // variables like medium/high never silently downgrade UltraCode / CLAUDE_CODE_EFFORT_LEVEL=max.
  const cleanEffort = ALLOWED_EFFORT_LEVELS.has(effortLevel) ? effortLevel : null;
  if (cleanEffort) {
    env.CLAUDE_CODE_EFFORT_LEVEL = cleanEffort;
  } else if (!env.CLAUDE_CODE_EFFORT_LEVEL) {
    env.CLAUDE_CODE_EFFORT_LEVEL = 'max';
  }
  if (agentTeams) {
    env.CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS = '1';
  }
  if (providerCompatible && providerUrl && providerApiKey) {
    const base = normalizeHttpUrl(providerUrl);
    if (base) {
      env.ANTHROPIC_BASE_URL = base.replace(/\/v1$/i, '');
      env.ANTHROPIC_AUTH_TOKEN = providerApiKey;
      env.ANTHROPIC_API_KEY = providerApiKey;
    }
  }
  return env;
}

function readJsonFileSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function stripSensitiveAgentMapFields(node) {
  if (!node || typeof node !== 'object') return null;
  const kind =
    node.kind === 'session' ||
    node.kind === 'subagent' ||
    node.kind === 'teammate' ||
    node.kind === 'agent'
      ? node.kind
      : null;
  const nodeId = typeof node.nodeId === 'string' && node.nodeId.trim() ? node.nodeId.trim().slice(0, 128) : '';
  const refId = typeof node.refId === 'string' && node.refId.trim() ? node.refId.trim().slice(0, 128) : '';
  const x = Number(node.x);
  const y = Number(node.y);
  const width = Number(node.width);
  const height = Number(node.height);
  if (!kind || !nodeId || !refId || !Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }
  return {
    nodeId,
    kind,
    refId,
    x: Math.round(x),
    y: Math.round(y),
    width: Number.isFinite(width) && width >= 120 ? Math.round(width) : 256,
    height: Number.isFinite(height) && height >= 72 ? Math.round(height) : 112,
    ...(typeof node.hidden === 'boolean' ? { hidden: node.hidden } : {}),
    ...(typeof node.label === 'string' && node.label.trim() ? { label: node.label.trim().slice(0, 120) } : {}),
    ...(typeof node.reviewGate === 'boolean' ? { reviewGate: node.reviewGate } : {}),
    ...(typeof node.stepPrompt === 'string' && node.stepPrompt.trim()
      ? { stepPrompt: node.stepPrompt.trim().slice(0, 2000) }
      : {}),
    ...(node.failurePolicy === 'halt' || node.failurePolicy === 'continue'
      ? { failurePolicy: node.failurePolicy }
      : {}),
  };
}

function sanitizeViewport(rawVp) {
  if (!rawVp || typeof rawVp !== 'object') return undefined;
  const x = Number(rawVp.x);
  const y = Number(rawVp.y);
  const zoom = Number(rawVp.zoom);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(zoom)) return undefined;
  return {
    x: Math.round(x),
    y: Math.round(y),
    zoom: Math.max(0.2, Math.min(3.0, Number(zoom.toFixed(3)))),
  };
}

function sanitizeConnectionList(rawConns) {
  const connectionsOut = [];
  const seenPairs = new Set();
  if (!Array.isArray(rawConns)) return connectionsOut;
  for (const rawConn of rawConns) {
    if (!rawConn || typeof rawConn !== 'object') continue;
    const sourceNodeId = typeof rawConn.sourceNodeId === 'string' ? rawConn.sourceNodeId.trim() : '';
    const targetNodeId = typeof rawConn.targetNodeId === 'string' ? rawConn.targetNodeId.trim() : '';
    if (!sourceNodeId || !targetNodeId || sourceNodeId === targetNodeId) continue;
    const pairKey = `${sourceNodeId}-->${targetNodeId}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);
    connectionsOut.push({
      id:
        typeof rawConn.id === 'string' && rawConn.id.trim()
          ? rawConn.id.trim().slice(0, 128)
          : `conn-${connectionsOut.length + 1}`,
      sourceNodeId,
      targetNodeId,
      type:
        rawConn.type === 'dependency' || rawConn.type === 'handoff' || rawConn.type === 'workflow'
          ? rawConn.type
          : 'dependency',
      label: typeof rawConn.label === 'string' ? rawConn.label.trim().slice(0, 120) : '',
      ...(typeof rawConn.reviewGate === 'boolean' ? { reviewGate: rawConn.reviewGate } : {}),
      ...(typeof rawConn.handoffTemplate === 'string' && rawConn.handoffTemplate.trim()
        ? { handoffTemplate: rawConn.handoffTemplate.trim().slice(0, 1000) }
        : {}),
      createdBy: rawConn.createdBy === 'claude-code' ? 'claude-code' : 'user',
      createdAt:
        typeof rawConn.createdAt === 'string' && rawConn.createdAt
          ? rawConn.createdAt
          : new Date().toISOString(),
    });
  }
  return connectionsOut;
}

function sanitizeNodesRecord(rawNodes) {
  const nodesOut = {};
  if (rawNodes && typeof rawNodes === 'object' && !Array.isArray(rawNodes)) {
    for (const [key, val] of Object.entries(rawNodes)) {
      const clean = stripSensitiveAgentMapFields({ ...(val || {}), nodeId: val?.nodeId || key });
      if (clean) {
        nodesOut[clean.nodeId] = clean;
      }
    }
  }
  return nodesOut;
}

function sanitizeAgentMapDocument(rawDoc) {
  if (!rawDoc || typeof rawDoc !== 'object') {
    return { valid: false, error: 'Dokumen Peta Agen harus berupa objek.' };
  }
  const nodesOut = sanitizeNodesRecord(rawDoc.nodes);
  const connectionsOut = sanitizeConnectionList(rawDoc.connections);
  const viewportOut = sanitizeViewport(rawDoc.viewport);
  const overviewViewportOut = sanitizeViewport(rawDoc.overviewViewport);

  const workspacesOut = {};
  if (rawDoc.workspaces && typeof rawDoc.workspaces === 'object' && !Array.isArray(rawDoc.workspaces)) {
    for (const [convId, rawWs] of Object.entries(rawDoc.workspaces)) {
      if (typeof convId !== 'string' || !convId.trim() || !rawWs || typeof rawWs !== 'object') continue;
      const cleanId = convId.trim().slice(0, 128);
      const attachedSet = new Set();
      if (Array.isArray(rawWs.attachedAgentIds)) {
        for (const aid of rawWs.attachedAgentIds) {
          if (typeof aid === 'string' && aid.trim()) {
            attachedSet.add(aid.trim().slice(0, 160));
          }
        }
      }
      const wsViewport = sanitizeViewport(rawWs.viewport);
      workspacesOut[cleanId] = {
        attachedAgentIds: Array.from(attachedSet),
        nodes: sanitizeNodesRecord(rawWs.nodes),
        connections: sanitizeConnectionList(rawWs.connections),
        ...(wsViewport ? { viewport: wsViewport } : {}),
      };
    }
  }

  return {
    valid: true,
    document: {
      schemaVersion: 1,
      version: Number.isFinite(Number(rawDoc.version)) && Number(rawDoc.version) >= 0 ? Math.floor(Number(rawDoc.version)) : 0,
      updatedAt: typeof rawDoc.updatedAt === 'string' && rawDoc.updatedAt ? rawDoc.updatedAt : new Date().toISOString(),
      updatedBy:
        rawDoc.updatedBy === 'claude-code' || rawDoc.updatedBy === 'init'
          ? rawDoc.updatedBy
          : 'ui',
      ...(viewportOut ? { viewport: viewportOut } : {}),
      ...(overviewViewportOut ? { overviewViewport: overviewViewportOut } : {}),
      nodes: nodesOut,
      connections: connectionsOut,
      ...(Object.keys(workspacesOut).length > 0 ? { workspaces: workspacesOut } : {}),
    },
  };
}

function getManagedSettingsPath() {
  if (process.platform === 'win32') {
    return path.join(process.env.ProgramData || 'C:\\ProgramData', 'ClaudeCode', 'managed-settings.json');
  }
  if (process.platform === 'darwin') {
    return '/Library/Application Support/ClaudeCode/managed-settings.json';
  }
  return '/etc/claude-code/managed-settings.json';
}

async function inspectClaudeModels({ cwd, providerUrl, providerApiKey, providerCompatible }) {
  const capabilities = await inspectClaudeCapabilities(false);
  const ws = validateWorkspaceDir(cwd).resolved || process.cwd();
  const home = os.homedir();

  const userSettings = readJsonFileSafe(path.join(home, '.claude', 'settings.json'));
  const projectSettings = readJsonFileSafe(path.join(ws, '.claude', 'settings.json'));
  const projectLocalSettings = readJsonFileSafe(path.join(ws, '.claude', 'settings.local.json'));
  const managedSettings = readJsonFileSafe(getManagedSettingsPath());

  const verifiedMap = new Map();
  const registerModel = (id, source, label) => {
    if (typeof id !== 'string') return;
    const clean = id.trim();
    if (!clean) return;
    if (!verifiedMap.has(clean)) {
      verifiedMap.set(clean, {
        id: clean,
        label: label || clean,
        source,
        verified: true,
      });
    }
  };

  // Official precedence order for active Claude Code CLI model (never writing or inventing entries)
  const sources = [
    {
      source: 'env-anthropic-model',
      model: process.env.ANTHROPIC_MODEL,
      effort: process.env.CLAUDE_CODE_EFFORT_LEVEL,
      alwaysThinking: undefined,
    },
    {
      source: 'managed-settings',
      model: managedSettings?.model,
      effort: managedSettings?.effortLevel,
      alwaysThinking: managedSettings?.alwaysThinkingEnabled,
    },
    {
      source: 'project-settings-local',
      model: projectLocalSettings?.model,
      effort: projectLocalSettings?.effortLevel,
      alwaysThinking: projectLocalSettings?.alwaysThinkingEnabled,
    },
    {
      source: 'project-settings',
      model: projectSettings?.model,
      effort: projectSettings?.effortLevel,
      alwaysThinking: projectSettings?.alwaysThinkingEnabled,
    },
    {
      source: 'user-settings',
      model: userSettings?.model,
      effort: userSettings?.effortLevel,
      alwaysThinking: userSettings?.alwaysThinkingEnabled,
    },
  ];

  let activeModel = null;
  let activeModelSource = null;
  let effortLevelEnv = process.env.CLAUDE_CODE_EFFORT_LEVEL || null;
  let ultraCodeActive = false;

  for (const src of sources) {
    if (src.model && typeof src.model === 'string' && src.model.trim()) {
      const m = src.model.trim();
      registerModel(m, src.source, m);
      if (!activeModel) {
        activeModel = m;
        activeModelSource = src.source;
      }
    }
    if (src.effort === 'max' || src.alwaysThinking === true) {
      ultraCodeActive = true;
    }
  }

  // Also check env keys inside Claude settings.json `env` object
  for (const [cfg, srcName] of [
    [projectLocalSettings, 'project-settings-local'],
    [projectSettings, 'project-settings'],
    [userSettings, 'user-settings'],
  ]) {
    const cfgEnv = cfg?.env;
    if (cfgEnv && typeof cfgEnv === 'object') {
      if (typeof cfgEnv.ANTHROPIC_MODEL === 'string' && cfgEnv.ANTHROPIC_MODEL.trim()) {
        const m = cfgEnv.ANTHROPIC_MODEL.trim();
        registerModel(m, srcName, m);
        if (!activeModel) {
          activeModel = m;
          activeModelSource = srcName;
        }
      }
      if (cfgEnv.CLAUDE_CODE_EFFORT_LEVEL === 'max') {
        ultraCodeActive = true;
        if (!effortLevelEnv) effortLevelEnv = 'max';
      }
    }
  }

  // Check optional compatible FreeLLMAPI /v1/models endpoint only when explicitly configured and compatible
  let catalogReadable = false;
  let limitationReason = null;

  const cleanGatewayUrl = normalizeHttpUrl(providerUrl);
  const cleanGatewayKey = typeof providerApiKey === 'string' ? providerApiKey.trim() : '';
  if (providerCompatible && cleanGatewayUrl && cleanGatewayKey) {
    try {
      const rootBase = cleanGatewayUrl.replace(/\/v1$/i, '');
      const res = await fetch(`${rootBase}/v1/models`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${cleanGatewayKey}` },
        signal: AbortSignal.timeout(3500),
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        const list = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
        for (const item of list) {
          const mid = typeof item === 'string' ? item : item?.id || item?.name;
          if (typeof mid === 'string' && mid.trim()) {
            registerModel(mid.trim(), 'freellmapi-gateway', mid.trim());
            catalogReadable = true;
          }
        }
      }
    } catch {
      // Gateway /v1/models unreachable; remain honest
    }
  }

  if (!catalogReadable) {
    limitationReason = capabilities.available
      ? 'Claude Code CLI tidak menyediakan perintah daftar model non-interaktif tanpa TTY interaktif atau gateway /v1/models.'
      : capabilities.error || 'Claude Code CLI tidak ditemukan di PATH.';
  }

  return {
    available: capabilities.available,
    version: capabilities.version,
    activeModel,
    activeModelSource,
    activeModelVerified: Boolean(activeModel),
    verifiedModels: Array.from(verifiedMap.values()),
    catalogReadable,
    limitationReason,
    effortLevelEnv,
    ultraCodeActive,
    checkedAt: new Date().toISOString(),
  };
}

function validateWindowsExePath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return null;
  const trimmed = rawPath.trim().replace(/^["']|["']$/g, '');
  if (DANGEROUS_SHELL_RE.test(trimmed)) return null;
  if (!/\.exe$/i.test(trimmed)) return null;
  const resolved = path.resolve(trimmed);
  try {
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      return resolved;
    }
  } catch {
    // ignore
  }
  return null;
}

function detectFreeLlmWindowsApp(customAppPath) {
  if (process.platform !== 'win32') {
    return { platform: process.platform, detectedAppPath: null };
  }

  const customResolved = validateWindowsExePath(customAppPath);
  if (customResolved) {
    return { platform: process.platform, detectedAppPath: customResolved };
  }

  const candidates = [];
  const localAppData = process.env.LOCALAPPDATA;
  const programFiles = process.env.ProgramFiles;
  const programFilesX86 = process.env['ProgramFiles(x86)'];
  const appData = process.env.APPDATA;

  for (const base of [localAppData, programFiles, programFilesX86, appData]) {
    if (!base) continue;
    candidates.push(
      path.join(base, 'FreeLLMAPI', 'FreeLLMAPI.exe'),
      path.join(base, 'Programs', 'FreeLLMAPI', 'FreeLLMAPI.exe'),
      path.join(base, 'FreeLLMAPI Desktop', 'FreeLLMAPI.exe')
    );
  }

  for (const candidate of candidates) {
    const valid = validateWindowsExePath(candidate);
    if (valid) {
      return { platform: process.platform, detectedAppPath: valid };
    }
  }

  return { platform: process.platform, detectedAppPath: null };
}

async function checkFreeLlmGatewayStatus(rawUrl, rawApiKey) {
  const endpoint = normalizeHttpUrl(rawUrl) || 'http://127.0.0.1:31415/v1';
  const rootBase = endpoint.replace(/\/v1$/i, '');
  const headers = {};
  if (typeof rawApiKey === 'string' && rawApiKey.trim()) {
    headers.Authorization = `Bearer ${rawApiKey.trim()}`;
  }

  for (const target of [`${rootBase}/v1/models`, `${rootBase}/health`]) {
    try {
      const resp = await fetch(target, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(2500),
      });
      const contentType = String(resp.headers.get('content-type') || '').toLowerCase();
      const bodyText = await resp.text().catch(() => '');
      let looksLikeGateway = false;
      if (contentType.includes('application/json')) {
        try {
          const parsed = JSON.parse(bodyText);
          looksLikeGateway = Boolean(parsed && typeof parsed === 'object');
        } catch {
          looksLikeGateway = false;
        }
      } else if (resp.status === 401 || resp.status === 403) {
        looksLikeGateway = true;
      }

      if (looksLikeGateway && resp.status < 500) {
        return {
          gatewayConnected: true,
          endpoint,
          httpStatus: resp.status,
          protocolValid: true,
          error: null,
        };
      }
    } catch {
      // Try next probe URL
    }
  }

  return {
    gatewayConnected: false,
    endpoint,
    httpStatus: null,
    protocolValid: false,
    error: `Gateway ${endpoint} tidak memberikan respons HTTP API yang valid.`,
  };
}

function createBridgeApp(options = {}) {
  const app = express();
  const expectedToken = typeof options.token === 'string' && options.token.trim() ? options.token.trim() : BRIDGE_TOKEN;
  const sessionToken =
    typeof options.sessionToken === 'string' && options.sessionToken.trim()
      ? options.sessionToken.trim()
      : !options.token
        ? BRIDGE_SESSION_TOKEN
        : '';
  const acceptedTokens = Array.from(new Set([expectedToken, sessionToken].filter(Boolean)));
  const ticketTtlMs = Math.max(100, Math.min(60_000, Number(options.ticketTtlMs || STREAM_TICKET_TTL_MS)));
  const logger = options.logger || bridgeLogger;
  for (const tok of acceptedTokens) {
    logger.addSecret(tok);
  }

  let lastRuntimeObservation = {
    effort: null,
    model: null,
    observedAt: null,
  };

  const activeRuns = new Map();
  const sseClients = new Map();
  const streamTickets = new Map();

  function sweepExpiredTickets() {
    const now = Date.now();
    for (const [k, v] of streamTickets.entries()) {
      if (now > v.expiresAt) streamTickets.delete(k);
    }
  }

  function issueStreamTicket(scope, conversationId = null) {
    sweepExpiredTickets();
    if (streamTickets.size >= 256) {
      const oldest = streamTickets.keys().next().value;
      if (oldest) streamTickets.delete(oldest);
    }
    const ticket = crypto.randomBytes(24).toString('base64url');
    const expiresAt = Date.now() + ticketTtlMs;
    streamTickets.set(ticket, { scope, conversationId, expiresAt });
    return { ticket, expiresAt };
  }

  function consumeStreamTicket(ticket, expectedScope, expectedConversationId = null) {
    if (typeof ticket !== 'string' || ticket.length < 16 || ticket.length > 128) return false;
    const entry = streamTickets.get(ticket);
    if (!entry) return false;
    // Atomic single-use removal before verifying expiry/scope
    streamTickets.delete(ticket);
    if (Date.now() > entry.expiresAt) return false;
    if (entry.scope !== expectedScope) return false;
    if (expectedScope === 'sse' && entry.conversationId !== expectedConversationId) return false;
    return true;
  }

  // Strict CORS origin validation (rejects untrusted websites & wildcard subdomains)
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && !isAllowedOrigin(origin)) {
      return res.status(403).json({ error: 'Origin tidak diizinkan oleh kebijakan CORS Local Bridge.' });
    }
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.use(
    cors({
      origin(origin, cb) {
        if (!origin) return cb(null, true);
        return cb(null, isAllowedOrigin(origin));
      },
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Bridge-Token', 'X-Provider-Api-Key'],
      credentials: false,
    })
  );

  app.use(express.json({ limit: '256kb' }));

  const extractHeaderToken = (req) => {
    const authHeader = String(req.headers.authorization || '');
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const xToken = String(req.headers['x-bridge-token'] || '').trim();
    return bearer || xToken;
  };

  // Standard endpoints strictly require Authorization header or X-Bridge-Token (never query-string token)
  const requireAuth = (req, res, next) => {
    const provided = extractHeaderToken(req);
    if (!isAuthorizedToken(provided, acceptedTokens)) {
      return res.status(401).json({
        error: 'Tidak diizinkan: token Local Bridge yang valid diperlukan di header Authorization.',
        code: 'BRIDGE_AUTH_REQUIRED',
      });
    }
    next();
  };

  let wssRef = null;
  function broadcastToConversation(conversationId, event) {
    const payload = JSON.stringify({
      conversationId,
      timestamp: new Date().toISOString(),
      ...event,
    });
    const listeners = sseClients.get(conversationId);
    if (listeners) {
      for (const clientRes of listeners) {
        try {
          clientRes.write(`data: ${payload}\n\n`);
        } catch {
          // Ignore broken pipe
        }
      }
    }
    if (wssRef) {
      wssRef.clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(payload);
        }
      });
    }
  }

  function closeAllSseClients() {
    for (const listeners of sseClients.values()) {
      for (const clientRes of listeners) {
        try {
          clientRes.end();
        } catch {
          // ignore
        }
      }
    }
    sseClients.clear();
  }

  // Unauthenticated minimal liveness check (never exposes local paths, cwd, or CLI internals)
  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      authRequired: true,
      protocol: 'claude-cli-stream-json-v2',
    });
  });

  // Authenticated full diagnostic check + dynamic CLI capabilities
  app.get('/health/details', requireAuth, async (req, res) => {
    const cli = await inspectClaudeCapabilities(req.query.refresh === '1');
    const auth = checkCliAuthStatus();
    const envEffort = (process.env.CLAUDE_CODE_EFFORT_LEVEL || '').trim() || null;
    res.status(200).json({
      status: 'ok',
      message: cli.available
        ? `Bridge terautentikasi · Claude Code CLI (${cli.version})`
        : 'Bridge terautentikasi · Claude Code CLI tidak ditemukan',
      claudeAvailable: cli.available,
      claudeVersion: cli.version,
      claudeError: cli.error,
      claudeExecutablePath: cli.executablePath,
      claudeCliKind: cli.cliKind,
      claudeAuth: auth,
      capabilities: cli.flags,
      activeRuns: activeRuns.size,
      protocol: 'claude-cli-stream-json-v2',
      effortLevelEnv: envEffort,
      ultraCodeActive: (envEffort || '').toLowerCase() === 'max',
      observedModel: lastRuntimeObservation.model,
      observedEffort: lastRuntimeObservation.effort,
    });
  });

  // Comprehensive diagnostic check (for onboarding wizard & troubleshooting)
  app.get('/diagnostics', requireAuth, async (req, res) => {
    const cli = await inspectClaudeCapabilities(req.query.refresh === '1');
    const auth = checkCliAuthStatus();
    const dirCheck = validateWorkspaceDir(req.query.cwd || '.');
    const access = dirCheck.valid ? checkWorkspaceAccess(dirCheck.resolved) : { readable: false, writable: false };
    const modelsInfo = inspectClaudeModels(dirCheck.valid ? dirCheck.resolved : process.cwd());
    const models = await Promise.resolve(modelsInfo).catch(() => null);
    const envEffort = (process.env.CLAUDE_CODE_EFFORT_LEVEL || '').trim() || null;
    const detectedFromEnv = (envEffort || '').toLowerCase() === 'max';
    const detectedFromSettings = Boolean(models?.ultraCodeActive && !detectedFromEnv) || Boolean(models?.ultraCodeActive);
    const runtimeVerified = Boolean(lastRuntimeObservation.observedAt);
    res.status(200).json({
      timestamp: new Date().toISOString(),
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
      host: HOST,
      port: Number(req.socket?.localPort || PORT),
      tokenConfigured: true,
      tokenMask: maskToken(expectedToken),
      cli: {
        available: cli.available,
        version: cli.version,
        executablePath: cli.executablePath,
        kind: cli.cliKind,
        error: cli.error,
        checkedLocations: cli.checkedLocations || [],
        flags: cli.flags,
      },
      cliAuth: auth,
      workspace: {
        valid: dirCheck.valid,
        resolved: dirCheck.valid ? dirCheck.resolved : null,
        readable: access.readable,
        writable: access.writable,
        error: dirCheck.valid ? null : dirCheck.error,
      },
      effortLevel: envEffort,
      ultraCodeActive: Boolean(models?.ultraCodeActive || detectedFromEnv),
      ultraCode: {
        configured: detectedFromEnv || detectedFromSettings,
        detectedFromEnv,
        detectedFromSettings,
        runtimeVerified,
        observedEffort: lastRuntimeObservation.effort,
      },
      activeModel: lastRuntimeObservation.model || models?.activeModel || null,
      observedModel: lastRuntimeObservation.model,
      activeRuns: activeRuns.size,
    });
  });

  // Redacted bounded log export
  app.get('/diagnostics/logs', requireAuth, (req, res) => {
    const limit = Math.max(1, Math.min(400, Number(req.query.limit || 200)));
    res.status(200).json({
      entries: logger.getEntries(limit),
      redacted: true,
    });
  });

  // Single-use short-lived ticket for WebSocket authentication (avoids long-lived token in URL)
  app.post('/ws/ticket', requireAuth, (_req, res) => {
    const issued = issueStreamTicket('ws');
    res.status(200).json({
      ticket: issued.ticket,
      expiresAt: new Date(issued.expiresAt).toISOString(),
      ttlMs: ticketTtlMs,
    });
  });

  // Provider compatibility check (Anthropic /v1/messages vs OpenAI-only)
  app.post('/provider/evaluate', requireAuth, async (req, res) => {
    const { url, apiKey } = req.body || {};
    const cleanUrl = normalizeHttpUrl(url);
    const cleanKey = typeof apiKey === 'string' ? apiKey.trim() : '';

    if (!cleanKey) {
      return res.status(200).json({
        compatible: false,
        classification: 'unconfigured',
        message: 'Kunci API kosong. Konfigurasikan kunci gateway yang kompatibel dengan Anthropic untuk merutekan model Claude Code.',
      });
    }
    if (!cleanUrl) {
      return res.status(400).json({
        compatible: false,
        classification: 'unreachable',
        message: 'URL penyedia tidak valid. Gunakan http:// atau https:// tanpa kredensial tertanam.',
      });
    }

    const rootBase = cleanUrl.replace(/\/v1$/i, '');
    let hasOpenAiModels = false;

    try {
      const modelsRes = await fetch(`${rootBase}/v1/models`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${cleanKey}` },
        signal: AbortSignal.timeout(4000),
      });
      if (modelsRes.ok) hasOpenAiModels = true;
      else if (modelsRes.status === 401 || modelsRes.status === 403) {
        return res.status(200).json({
          compatible: false,
          classification: 'unreachable',
          message: `Kredensial ditolak oleh ${rootBase}/v1/models (HTTP ${modelsRes.status}).`,
        });
      }
    } catch (err) {
      return res.status(200).json({
        compatible: false,
        classification: 'unreachable',
        message: `Tidak dapat menjangkau penyedia di ${rootBase} (${err instanceof Error ? err.message : 'galat jaringan'}).`,
      });
    }

    try {
      const msgRes = await fetch(`${rootBase}/v1/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': cleanKey,
          Authorization: `Bearer ${cleanKey}`,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-5',
          max_tokens: 1,
          messages: [{ role: 'user', content: 'ping' }],
        }),
        signal: AbortSignal.timeout(5000),
      });

      if (msgRes.status === 200 || msgRes.status === 400 || msgRes.status === 422) {
        return res.status(200).json({
          compatible: true,
          classification: 'compatible',
          message: `Anthropic Messages API (/v1/messages) merespons (HTTP ${msgRes.status}). Kompatibel dengan Claude Code.`,
        });
      }
      if (msgRes.status === 404 || msgRes.status === 405 || msgRes.status === 501) {
        return res.status(200).json({
          compatible: false,
          classification: hasOpenAiModels ? 'openai-incompatible' : 'unreachable',
          message: hasOpenAiModels
            ? `Penyedia hanya menyediakan OpenAI /v1/models dan tidak memiliki Anthropic /v1/messages (HTTP ${msgRes.status}). Claude Code bawaan tidak dapat berjalan langsung di endpoint khusus OpenAI.`
            : `Penyedia mengembalikan HTTP ${msgRes.status} pada /v1/messages.`,
        });
      }
      return res.status(200).json({
        compatible: false,
        classification: hasOpenAiModels ? 'openai-incompatible' : 'unreachable',
        message: `Endpoint /v1/messages penyedia mengembalikan HTTP ${msgRes.status}.`,
      });
    } catch (err) {
      return res.status(200).json({
        compatible: false,
        classification: hasOpenAiModels ? 'openai-incompatible' : 'unreachable',
        message: `Pemeriksaan gagal (${err instanceof Error ? err.message : 'galat'}).`,
      });
    }
  });

  // =========================================================================
  // NATIVE CLAUDE CODE CLI MODEL SYNCHRONIZATION
  // =========================================================================
  app.get('/claude/models', requireAuth, async (req, res) => {
    const cwd = typeof req.query.cwd === 'string' ? req.query.cwd : '.';
    const providerUrl = typeof req.query.providerUrl === 'string' ? req.query.providerUrl : '';
    const providerCompatible = req.query.providerCompatible === '1';
    const providerApiKey = String(req.headers['x-provider-api-key'] || '');
    const result = await inspectClaudeModels({
      cwd,
      providerUrl,
      providerApiKey,
      providerCompatible,
    });
    return res.status(200).json(result);
  });

  app.post('/claude/model', requireAuth, async (req, res) => {
    const { model, cwd, providerUrl, providerApiKey, providerCompatible, allowCustomCliFlag } = req.body || {};
    const cleanModel = typeof model === 'string' ? model.trim() : '';
    if (!cleanModel) {
      return res.status(400).json({ error: 'Pengenal model wajib diisi.' });
    }
    const discovery = await inspectClaudeModels({
      cwd,
      providerUrl,
      providerApiKey,
      providerCompatible: Boolean(providerCompatible),
    });
    const matched = discovery.verifiedModels.find((m) => m.id === cleanModel);
    if (!matched && !allowCustomCliFlag) {
      return res.status(400).json({
        error: `Model "${cleanModel}" tidak ditemukan di sumber Claude CLI terverifikasi.`,
        code: 'MODEL_NOT_VERIFIED',
      });
    }
    return res.status(200).json({
      appliedModel: cleanModel,
      verified: Boolean(matched),
      source: matched ? matched.source : 'cli-flag-override',
      discovery,
    });
  });

  // =========================================================================
  // FREELMAPI GATEWAY STATUS & WINDOWS DESKTOP LAUNCHER
  // =========================================================================
  app.get('/freellmapi/status', requireAuth, async (req, res) => {
    const gatewayUrl = typeof req.query.url === 'string' ? req.query.url : 'http://127.0.0.1:31415/v1';
    const customAppPath = typeof req.query.appPath === 'string' ? req.query.appPath : '';
    const apiKey = String(req.headers['x-provider-api-key'] || '');

    const [gw, appInfo] = await Promise.all([
      checkFreeLlmGatewayStatus(gatewayUrl, apiKey),
      Promise.resolve(detectFreeLlmWindowsApp(customAppPath)),
    ]);

    return res.status(200).json({
      ...gw,
      detectedAppPath: appInfo.detectedAppPath,
      platform: appInfo.platform,
      lastCheckedAt: new Date().toISOString(),
    });
  });

  app.post('/freellmapi/open', requireAuth, (req, res) => {
    const { customAppPath } = req.body || {};
    if (process.platform !== 'win32') {
      return res.status(400).json({
        opened: false,
        unsupportedOs: true,
        platform: process.platform,
        error: `Peluncuran desktop FreeLLMAPI memerlukan Local Bridge Windows (OS saat ini: ${process.platform}).`,
      });
    }

    const appInfo = detectFreeLlmWindowsApp(customAppPath);
    if (appInfo.detectedAppPath) {
      try {
        const child = spawn(appInfo.detectedAppPath, [], {
          detached: true,
          stdio: 'ignore',
          shell: false,
          windowsHide: false,
        });
        child.unref();
        return res.status(200).json({
          opened: true,
          method: 'exe',
          detectedAppPath: appInfo.detectedAppPath,
        });
      } catch (err) {
        return res.status(500).json({
          opened: false,
          error: err instanceof Error ? err.message : 'Gagal menjalankan berkas eksekutabel FreeLLMAPI.',
        });
      }
    }

    // Fallback: locate Windows Store/AppX StartApps entry named FreeLLMAPI safely without CMD popup
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        "$app = Get-StartApps | Where-Object { $_.Name -like '*FreeLLMAPI*' } | Select-Object -First 1; if ($app) { Start-Process ('shell:AppsFolder\\' + $app.AppID); Write-Output $app.AppID } else { exit 2 }",
      ],
      { timeout: 5000, shell: false, windowsHide: true },
      (err, stdout) => {
        if (err) {
          return res.status(404).json({
            opened: false,
            error: 'FreeLLMAPI.exe tidak ditemukan di lokasi standar Windows. Atur jalurnya di Pengaturan.',
          });
        }
        return res.status(200).json({
          opened: true,
          method: 'appx',
          appId: String(stdout || '').trim(),
        });
      }
    );
  });

  // =========================================================================
  // SHARED AGENT MAP WORKSPACE STATE (.claude/agent-map.json)
  // =========================================================================
  app.get('/agent-map', requireAuth, (req, res) => {
    const dirCheck = validateWorkspaceDir(req.query.cwd || '.');
    if (!dirCheck.valid) return res.status(400).json({ error: dirCheck.error });

    const targetPath = resolveSafeSubpath(path.join(dirCheck.resolved, '.claude'), 'agent-map', '.json');
    if (!fs.existsSync(targetPath)) {
      return res.status(200).json({
        exists: false,
        path: targetPath,
        document: {
          schemaVersion: 1,
          version: 0,
          updatedAt: new Date().toISOString(),
          updatedBy: 'init',
          nodes: {},
          connections: [],
        },
      });
    }

    const parsed = readJsonFileSafe(targetPath);
    const sanitized = sanitizeAgentMapDocument(parsed);
    if (!sanitized.valid) {
      return res.status(422).json({ error: sanitized.error });
    }
    return res.status(200).json({
      exists: true,
      path: targetPath,
      document: sanitized.document,
    });
  });

  app.post('/agent-map', requireAuth, (req, res) => {
    const { cwd, expectedVersion, force, document: incomingDoc } = req.body || {};
    const dirCheck = validateWorkspaceDir(cwd || '.');
    if (!dirCheck.valid) return res.status(400).json({ error: dirCheck.error });

    const sanitized = sanitizeAgentMapDocument(incomingDoc);
    if (!sanitized.valid) {
      return res.status(400).json({ error: sanitized.error });
    }

    const targetPath = resolveSafeSubpath(path.join(dirCheck.resolved, '.claude'), 'agent-map', '.json');
    let diskDoc = null;
    if (fs.existsSync(targetPath)) {
      const parsedDisk = readJsonFileSafe(targetPath);
      const diskSanitized = sanitizeAgentMapDocument(parsedDisk);
      if (diskSanitized.valid) {
        diskDoc = diskSanitized.document;
      }
    }

    const currentDiskVersion = diskDoc ? diskDoc.version : 0;
    if (
      expectedVersion !== undefined &&
      expectedVersion !== null &&
      !force &&
      Number(expectedVersion) !== currentDiskVersion
    ) {
      return res.status(409).json({
        error: 'Peta Agen berubah dari luar di disk.',
        code: 'AGENT_MAP_CONFLICT',
        diskDocument: diskDoc,
      });
    }

    const nextDoc = {
      ...sanitized.document,
      schemaVersion: 1,
      version: currentDiskVersion + 1,
      updatedAt: new Date().toISOString(),
      updatedBy: 'ui',
    };

    try {
      backupFileBeforeWrite(dirCheck.resolved, targetPath);
      atomicWriteFileSync(targetPath, `${JSON.stringify(nextDoc, null, 2)}\n`);
      return res.status(200).json({
        saved: true,
        path: targetPath,
        document: nextDoc,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal menyimpan .claude/agent-map.json',
      });
    }
  });

  app.get('/agent-map/backups', requireAuth, (req, res) => {
    const dirCheck = validateWorkspaceDir(req.query.cwd || '.');
    if (!dirCheck.valid) return res.status(400).json({ error: dirCheck.error });
    const backupRoot = path.resolve(dirCheck.resolved, '.claude', '.backups');
    if (!fs.existsSync(backupRoot)) {
      return res.status(200).json({ backups: [] });
    }
    try {
      const files = fs
        .readdirSync(backupRoot)
        .filter((name) => SAFE_BACKUP_NAME_RE.test(name))
        .sort()
        .reverse()
        .slice(0, MAX_BACKUPS_PER_FILE)
        .map((name) => {
          const stat = fs.statSync(path.join(backupRoot, name));
          return { name, size: stat.size, modifiedAt: stat.mtime.toISOString() };
        });
      return res.status(200).json({ backups: files });
    } catch {
      return res.status(200).json({ backups: [] });
    }
  });

  app.post('/agent-map/restore', requireAuth, (req, res) => {
    const { cwd, backupName } = req.body || {};
    const dirCheck = validateWorkspaceDir(cwd || '.');
    if (!dirCheck.valid) return res.status(400).json({ error: dirCheck.error });
    if (typeof backupName !== 'string' || !SAFE_BACKUP_NAME_RE.test(backupName)) {
      return res.status(400).json({ error: 'Nama file backup tidak valid.' });
    }
    const backupRoot = path.resolve(dirCheck.resolved, '.claude', '.backups');
    const sourcePath = path.resolve(backupRoot, backupName);
    if (!sourcePath.startsWith(backupRoot + path.sep) || !fs.existsSync(sourcePath)) {
      return res.status(404).json({ error: 'File backup tidak ditemukan.' });
    }
    const parsed = readJsonFileSafe(sourcePath);
    const sanitized = sanitizeAgentMapDocument(parsed);
    if (!sanitized.valid) {
      return res.status(422).json({ error: 'File backup tidak valid.' });
    }
    const targetPath = resolveSafeSubpath(path.join(dirCheck.resolved, '.claude'), 'agent-map', '.json');
    const current = fs.existsSync(targetPath) ? readJsonFileSafe(targetPath) : null;
    const nextVersion = (Number(current?.version) || 0) + 1;
    const restoredDoc = {
      ...sanitized.document,
      schemaVersion: 1,
      version: nextVersion,
      updatedAt: new Date().toISOString(),
      updatedBy: 'ui',
    };
    try {
      backupFileBeforeWrite(dirCheck.resolved, targetPath);
      atomicWriteFileSync(targetPath, `${JSON.stringify(restoredDoc, null, 2)}\n`);
      return res.status(200).json({ restored: true, document: restoredDoc });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memulihkan backup Agent Map.' });
    }
  });

  // =========================================================================
  // NATIVE CUSTOM AGENTS (.claude/agents/*.md & ~/.claude/agents/*.md)
  // =========================================================================
  function readAgentsFromDir(dirPath, scope, enabled) {
    const list = [];
    if (!fs.existsSync(dirPath)) return list;
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      const slug = entry.name.slice(0, -3);
      if (!SAFE_SLUG_RE.test(slug)) continue;
      const fullPath = path.join(dirPath, entry.name);
      try {
        const raw = fs.readFileSync(fullPath, 'utf8');
        const { frontmatter, body } = parseFrontmatterMarkdown(raw);
        list.push({
          id: `${scope}:${slug}`,
          name: typeof frontmatter.name === 'string' && frontmatter.name ? frontmatter.name : slug,
          description: typeof frontmatter.description === 'string' ? frontmatter.description : '',
          instructions: body,
          tools: Array.isArray(frontmatter.tools)
            ? frontmatter.tools
            : typeof frontmatter.tools === 'string'
              ? frontmatter.tools.split(',').map((s) => s.trim()).filter(Boolean)
              : [],
          disallowedTools: Array.isArray(frontmatter.disallowedTools)
            ? frontmatter.disallowedTools
            : typeof frontmatter.disallowedTools === 'string'
              ? frontmatter.disallowedTools.split(',').map((s) => s.trim()).filter(Boolean)
              : [],
          model: typeof frontmatter.model === 'string' ? frontmatter.model : '',
          permissionMode: typeof frontmatter.permissionMode === 'string' ? frontmatter.permissionMode : 'default',
          maxTurns: frontmatter.maxTurns ? Number(frontmatter.maxTurns) : undefined,
          scope,
          enabled,
          filePath: fullPath,
        });
      } catch {
        // Skip unreadable file
      }
    }
    return list;
  }

  app.get('/agents', requireAuth, (req, res) => {
    const dirCheck = validateWorkspaceDir(req.query.cwd);
    if (!dirCheck.valid) return res.status(400).json({ error: dirCheck.error });
    const ws = dirCheck.resolved;
    const homeAgents = path.join(os.homedir(), '.claude', 'agents');
    const projAgents = path.join(ws, '.claude', 'agents');
    const agents = [
      ...readAgentsFromDir(projAgents, 'project', true),
      ...readAgentsFromDir(path.join(projAgents, '.disabled'), 'project', false),
      ...readAgentsFromDir(homeAgents, 'user', true),
      ...readAgentsFromDir(path.join(homeAgents, '.disabled'), 'user', false),
    ];
    res.json({ workspaceDir: ws, agents });
  });

  app.post('/agents', requireAuth, (req, res) => {
    const { cwd, scope = 'project', agent } = req.body || {};
    const dirCheck = validateWorkspaceDir(cwd);
    if (!dirCheck.valid) return res.status(400).json({ error: dirCheck.error });
    if (!agent || typeof agent.name !== 'string') {
      return res.status(400).json({ error: 'agent.name wajib diisi.' });
    }
    const baseRoot =
      scope === 'user'
        ? path.join(os.homedir(), '.claude', 'agents')
        : path.join(dirCheck.resolved, '.claude', 'agents');
    const targetDir = agent.enabled === false ? path.join(baseRoot, '.disabled') : baseRoot;

    try {
      const targetFile = resolveSafeSubpath(targetDir, agent.name, '.md');
      const alternateFile = resolveSafeSubpath(
        agent.enabled === false ? baseRoot : path.join(baseRoot, '.disabled'),
        agent.name,
        '.md'
      );
      if (fs.existsSync(alternateFile)) {
        backupFileBeforeWrite(dirCheck.resolved, alternateFile);
        fs.unlinkSync(alternateFile);
      }
      backupFileBeforeWrite(dirCheck.resolved, targetFile);
      atomicWriteFileSync(targetFile, serializeAgentMarkdown(agent));
      return res.json({ saved: true, filePath: targetFile });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menyimpan agen.' });
    }
  });

  app.delete('/agents/:name', requireAuth, (req, res) => {
    const dirCheck = validateWorkspaceDir(req.query.cwd);
    if (!dirCheck.valid) return res.status(400).json({ error: dirCheck.error });
    const scope = req.query.scope === 'user' ? 'user' : 'project';
    const baseRoot =
      scope === 'user'
        ? path.join(os.homedir(), '.claude', 'agents')
        : path.join(dirCheck.resolved, '.claude', 'agents');
    try {
      const activeFile = resolveSafeSubpath(baseRoot, req.params.name, '.md');
      const disabledFile = resolveSafeSubpath(path.join(baseRoot, '.disabled'), req.params.name, '.md');
      let deleted = false;
      for (const f of [activeFile, disabledFile]) {
        if (fs.existsSync(f)) {
          backupFileBeforeWrite(dirCheck.resolved, f);
          fs.unlinkSync(f);
          deleted = true;
        }
      }
      return res.json({ deleted });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Nama agen tidak valid.' });
    }
  });

  // =========================================================================
  // NATIVE SKILLS (.claude/skills/*/SKILL.md & ~/.claude/skills/*/SKILL.md)
  // =========================================================================
  function scanSkillsDir(dirPath, scope, enabled) {
    const items = [];
    if (!fs.existsSync(dirPath)) return items;
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (!entry.isDirectory() || !SAFE_SLUG_RE.test(entry.name)) continue;
      const skillMd = path.join(dirPath, entry.name, 'SKILL.md');
      if (!fs.existsSync(skillMd)) continue;
      try {
        const content = fs.readFileSync(skillMd, 'utf8');
        const { frontmatter, body } = parseFrontmatterMarkdown(content);
        const validFrontmatter =
          typeof frontmatter.name === 'string' && typeof frontmatter.description === 'string';
        items.push({
          id: `${scope}:${entry.name}`,
          slug: entry.name,
          name: typeof frontmatter.name === 'string' ? frontmatter.name : entry.name,
          description: typeof frontmatter.description === 'string' ? frontmatter.description : '',
          scope,
          enabled,
          valid: validFrontmatter && body.length > 0,
          path: skillMd,
          preview: body.slice(0, 600),
        });
      } catch {
        // Ignore unreadable skill
      }
    }
    return items;
  }

  app.get('/skills', requireAuth, (req, res) => {
    const dirCheck = validateWorkspaceDir(req.query.cwd);
    if (!dirCheck.valid) return res.status(400).json({ error: dirCheck.error });
    const ws = dirCheck.resolved;
    const homeSkills = path.join(os.homedir(), '.claude', 'skills');
    const projSkills = path.join(ws, '.claude', 'skills');
    res.json({
      workspaceDir: ws,
      skills: [
        ...scanSkillsDir(projSkills, 'project', true),
        ...scanSkillsDir(path.join(projSkills, '.disabled'), 'project', false),
        ...scanSkillsDir(homeSkills, 'user', true),
        ...scanSkillsDir(path.join(homeSkills, '.disabled'), 'user', false),
      ],
    });
  });

  app.post('/skills/install', requireAuth, async (req, res) => {
    const { cwd, slug, rawSkillUrl, scope = 'project', approved } = req.body || {};
    if (!approved) {
      return res.status(400).json({ error: 'Persetujuan eksplisit pengguna diperlukan sebelum memasang Skill eksternal.' });
    }
    const dirCheck = validateWorkspaceDir(cwd);
    if (!dirCheck.valid) return res.status(400).json({ error: dirCheck.error });

    let parsedUrl;
    try {
      parsedUrl = new URL(String(rawSkillUrl || ''));
      if (parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== 'raw.githubusercontent.com') {
        return res.status(400).json({ error: 'Hanya URL SKILL.md HTTPS dari raw.githubusercontent.com yang dapat dipasang.' });
      }
    } catch {
      return res.status(400).json({ error: 'rawSkillUrl tidak valid.' });
    }

    const baseDir =
      scope === 'user'
        ? path.join(os.homedir(), '.claude', 'skills')
        : path.join(dirCheck.resolved, '.claude', 'skills');

    let skillDir;
    try {
      skillDir = resolveSafeSubpath(baseDir, slug);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Slug skill tidak valid.' });
    }

    try {
      const resp = await fetch(parsedUrl.toString(), {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
      });
      if (!resp.ok) {
        return res.status(502).json({ error: `Pengambilan SKILL.md jarak jauh mengembalikan HTTP ${resp.status}.` });
      }
      const content = await resp.text();
      if (Buffer.byteLength(content, 'utf8') > 256 * 1024) {
        return res.status(400).json({ error: 'SKILL.md melebihi batas 256 KB.' });
      }

      const { frontmatter, body } = parseFrontmatterMarkdown(content);
      if (typeof frontmatter.name !== 'string' || typeof frontmatter.description !== 'string' || !body) {
        return res.status(400).json({
          error: 'Validasi gagal: SKILL.md harus berisi frontmatter YAML (name & description) dan instruksi markdown.',
        });
      }

      const targetSkillMd = path.join(skillDir, 'SKILL.md');
      backupFileBeforeWrite(dirCheck.resolved, targetSkillMd);
      atomicWriteFileSync(targetSkillMd, content);
      return res.json({ installed: true, path: targetSkillMd, name: frontmatter.name });
    } catch (err) {
      return res.status(502).json({ error: err instanceof Error ? err.message : 'Pemasangan skill gagal.' });
    }
  });

  app.post('/skills/:slug/toggle', requireAuth, (req, res) => {
    const dirCheck = validateWorkspaceDir(req.body?.cwd);
    if (!dirCheck.valid) return res.status(400).json({ error: dirCheck.error });
    const scope = req.body?.scope === 'user' ? 'user' : 'project';
    const baseDir =
      scope === 'user'
        ? path.join(os.homedir(), '.claude', 'skills')
        : path.join(dirCheck.resolved, '.claude', 'skills');
    try {
      const activeDir = resolveSafeSubpath(baseDir, req.params.slug);
      const disabledDir = resolveSafeSubpath(path.join(baseDir, '.disabled'), req.params.slug);
      if (fs.existsSync(activeDir)) {
        fs.mkdirSync(path.dirname(disabledDir), { recursive: true });
        fs.renameSync(activeDir, disabledDir);
        return res.json({ enabled: false });
      }
      if (fs.existsSync(disabledDir)) {
        fs.mkdirSync(path.dirname(activeDir), { recursive: true });
        fs.renameSync(disabledDir, activeDir);
        return res.json({ enabled: true });
      }
      return res.status(404).json({ error: 'Direktori skill tidak ditemukan.' });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal mengubah status skill.' });
    }
  });

  app.delete('/skills/:slug', requireAuth, (req, res) => {
    const dirCheck = validateWorkspaceDir(req.query.cwd);
    if (!dirCheck.valid) return res.status(400).json({ error: dirCheck.error });
    const scope = req.query.scope === 'user' ? 'user' : 'project';
    const baseDir =
      scope === 'user'
        ? path.join(os.homedir(), '.claude', 'skills')
        : path.join(dirCheck.resolved, '.claude', 'skills');
    try {
      const activeDir = resolveSafeSubpath(baseDir, req.params.slug);
      const disabledDir = resolveSafeSubpath(path.join(baseDir, '.disabled'), req.params.slug);
      let deleted = false;
      for (const d of [activeDir, disabledDir]) {
        if (fs.existsSync(d)) {
          fs.rmSync(d, { recursive: true, force: true });
          deleted = true;
        }
      }
      return res.json({ deleted });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menghapus skill.' });
    }
  });

  // =========================================================================
  // NATIVE PLUGINS (claude plugin CLI + ~/.claude/plugins)
  // =========================================================================
  async function runClaudeCliCommand(args, cwd) {
    const cli = await inspectClaudeCapabilities();
    if (!cli.available || !cli.resolved) {
      return {
        ok: false,
        code: 'ENOENT',
        stdout: '',
        stderr: cli.error || 'Claude Code CLI tidak ditemukan.',
      };
    }
    const res = await execResolvedCli(cli.resolved, args, { cwd, timeout: 15000 });
    return {
      ok: res.ok,
      code: res.code,
      stdout: res.stdout.trim(),
      stderr: res.stderr.trim(),
    };
  }

  app.get('/plugins', requireAuth, async (req, res) => {
    const dirCheck = validateWorkspaceDir(req.query.cwd);
    if (!dirCheck.valid) return res.status(400).json({ error: dirCheck.error });
    const homePlugins = path.join(os.homedir(), '.claude', 'plugins', 'installed_plugins.json');
    const plugins = [];
    if (fs.existsSync(homePlugins)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(homePlugins, 'utf8'));
        const list = parsed.plugins || parsed;
        if (list && typeof list === 'object') {
          for (const [key, val] of Object.entries(list)) {
            const first = Array.isArray(val) ? val[0] : val;
            plugins.push({
              id: key,
              name: key,
              version: first?.version || 'installed',
              enabled: first?.enabled !== false,
              source: homePlugins,
              status: first?.enabled === false ? 'installed' : 'active',
            });
          }
        }
      } catch {
        // Ignore malformed registry
      }
    }

    const cli = await inspectClaudeCapabilities();
    let cliListOutput = '';
    if (cli.available && cli.flags.pluginSubcommand) {
      const result = await runClaudeCliCommand(['plugin', 'list'], dirCheck.resolved);
      cliListOutput = result.stdout || result.stderr;
    }
    res.json({
      plugins,
      cliSupported: Boolean(cli.available && cli.flags.pluginSubcommand),
      cliListOutput,
    });
  });

  app.post('/plugins/action', requireAuth, async (req, res) => {
    const { cwd, action, target, approvedMarketplace } = req.body || {};
    const dirCheck = validateWorkspaceDir(cwd);
    if (!dirCheck.valid) return res.status(400).json({ error: dirCheck.error });
    if (!target || typeof target !== 'string' || DANGEROUS_SHELL_RE.test(target) || /\s/.test(target)) {
      return res.status(400).json({ error: 'Pengenal plugin atau marketplace tidak valid.' });
    }

    const cli = await inspectClaudeCapabilities();
    if (!cli.available) {
      return res.status(503).json({ error: cli.error || 'Claude Code CLI tidak ditemukan.' });
    }
    if (!cli.flags.pluginSubcommand) {
      return res.status(400).json({ error: 'Versi Claude Code CLI terpasang tidak menyediakan subperintah `claude plugin`.' });
    }

    const allowedActions = new Set(['install', 'uninstall', 'update', 'enable', 'disable', 'marketplace-add']);
    if (!allowedActions.has(action)) {
      return res.status(400).json({ error: 'Tindakan plugin tidak didukung.' });
    }

    if (action === 'marketplace-add' && !approvedMarketplace) {
      return res.status(400).json({ error: 'Persetujuan sumber marketplace diperlukan.' });
    }

    const cliArgs =
      action === 'marketplace-add'
        ? ['plugin', 'marketplace', 'add', target]
        : ['plugin', action, target];

    const result = await runClaudeCliCommand(cliArgs, dirCheck.resolved);
    if (!result.ok) {
      return res.status(502).json({
        ok: false,
        error: result.stderr || result.stdout || `claude ${cliArgs.join(' ')} gagal`,
      });
    }
    return res.json({ ok: true, output: result.stdout || 'Selesai' });
  });

  // =========================================================================
  // NATIVE MCP SERVERS (.mcp.json + claude mcp + live initialize/tools/list test)
  // =========================================================================
  function readWorkspaceMcpConfig(ws) {
    const mcpPath = path.join(ws, '.mcp.json');
    const disabledPath = path.join(ws, '.claude', '.mcp.disabled.json');
    let activeServers = {};
    let disabledServers = {};
    if (fs.existsSync(mcpPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(mcpPath, 'utf8'));
        activeServers = parsed.mcpServers || {};
      } catch {
        activeServers = {};
      }
    }
    if (fs.existsSync(disabledPath)) {
      try {
        disabledServers = JSON.parse(fs.readFileSync(disabledPath, 'utf8')) || {};
      } catch {
        disabledServers = {};
      }
    }
    return { mcpPath, disabledPath, activeServers, disabledServers };
  }

  app.get('/mcp', requireAuth, async (req, res) => {
    const dirCheck = validateWorkspaceDir(req.query.cwd);
    if (!dirCheck.valid) return res.status(400).json({ error: dirCheck.error });
    const ws = dirCheck.resolved;
    const { mcpPath, activeServers, disabledServers } = readWorkspaceMcpConfig(ws);

    const servers = [];
    for (const [name, cfg] of Object.entries(activeServers)) {
      const c = cfg || {};
      servers.push({
        name,
        enabled: true,
        transport: c.type === 'sse' ? 'sse' : c.url ? 'http' : 'stdio',
        url: c.url || '',
        command: c.command || '',
        args: Array.isArray(c.args) ? c.args : [],
        envKeys: c.env && typeof c.env === 'object' ? Object.keys(c.env) : [],
        source: mcpPath,
      });
    }
    for (const [name, cfg] of Object.entries(disabledServers)) {
      const c = cfg || {};
      servers.push({
        name,
        enabled: false,
        transport: c.type === 'sse' ? 'sse' : c.url ? 'http' : 'stdio',
        url: c.url || '',
        command: c.command || '',
        args: Array.isArray(c.args) ? c.args : [],
        envKeys: c.env && typeof c.env === 'object' ? Object.keys(c.env) : [],
        source: '.claude/.mcp.disabled.json',
      });
    }

    const cli = await inspectClaudeCapabilities();
    let cliListOutput = '';
    if (cli.available && cli.flags.mcpSubcommand) {
      const result = await runClaudeCliCommand(['mcp', 'list'], ws);
      cliListOutput = result.stdout || result.stderr;
    }

    res.json({ workspaceDir: ws, servers, cliListOutput });
  });

  app.post('/mcp/save', requireAuth, (req, res) => {
    const { cwd, server, approved } = req.body || {};
    if (!approved) {
      return res.status(400).json({ error: 'Persetujuan eksplisit diperlukan sebelum menyimpan konfigurasi MCP.' });
    }
    const dirCheck = validateWorkspaceDir(cwd);
    if (!dirCheck.valid) return res.status(400).json({ error: dirCheck.error });

    const validation = validateMcpServerConfig(server);
    if (!validation.valid) {
      return res.status(400).json({ error: validation.error });
    }

    const ws = dirCheck.resolved;
    const { mcpPath, activeServers } = readWorkspaceMcpConfig(ws);
    backupFileBeforeWrite(ws, mcpPath);

    let fullJson = {};
    if (fs.existsSync(mcpPath)) {
      try {
        fullJson = JSON.parse(fs.readFileSync(mcpPath, 'utf8'));
      } catch {
        fullJson = {};
      }
    }
    fullJson.mcpServers = {
      ...activeServers,
      [server.name]: validation.normalized,
    };

    atomicWriteFileSync(mcpPath, `${JSON.stringify(fullJson, null, 2)}\n`);
    return res.json({ saved: true, path: mcpPath, name: server.name });
  });

  app.post('/mcp/:name/toggle', requireAuth, (req, res) => {
    const dirCheck = validateWorkspaceDir(req.body?.cwd);
    if (!dirCheck.valid) return res.status(400).json({ error: dirCheck.error });
    const name = req.params.name;
    if (!SAFE_SLUG_RE.test(name)) return res.status(400).json({ error: 'Nama server tidak valid.' });

    const ws = dirCheck.resolved;
    const { mcpPath, disabledPath, activeServers, disabledServers } = readWorkspaceMcpConfig(ws);

    if (activeServers[name]) {
      backupFileBeforeWrite(ws, mcpPath);
      const nextDisabled = { ...disabledServers, [name]: activeServers[name] };
      delete activeServers[name];
      atomicWriteFileSync(disabledPath, `${JSON.stringify(nextDisabled, null, 2)}\n`);
      atomicWriteFileSync(mcpPath, `${JSON.stringify({ mcpServers: activeServers }, null, 2)}\n`);
      return res.json({ enabled: false });
    }
    if (disabledServers[name]) {
      backupFileBeforeWrite(ws, mcpPath);
      const nextActive = { ...activeServers, [name]: disabledServers[name] };
      delete disabledServers[name];
      atomicWriteFileSync(disabledPath, `${JSON.stringify(disabledServers, null, 2)}\n`);
      atomicWriteFileSync(mcpPath, `${JSON.stringify({ mcpServers: nextActive }, null, 2)}\n`);
      return res.json({ enabled: true });
    }
    return res.status(404).json({ error: 'Server MCP tidak ditemukan.' });
  });

  app.delete('/mcp/:name', requireAuth, (req, res) => {
    const dirCheck = validateWorkspaceDir(req.query.cwd);
    if (!dirCheck.valid) return res.status(400).json({ error: dirCheck.error });
    const name = req.params.name;
    if (!SAFE_SLUG_RE.test(name)) return res.status(400).json({ error: 'Nama server tidak valid.' });

    const ws = dirCheck.resolved;
    const { mcpPath, disabledPath, activeServers, disabledServers } = readWorkspaceMcpConfig(ws);
    let removed = false;
    if (activeServers[name]) {
      backupFileBeforeWrite(ws, mcpPath);
      delete activeServers[name];
      atomicWriteFileSync(mcpPath, `${JSON.stringify({ mcpServers: activeServers }, null, 2)}\n`);
      removed = true;
    }
    if (disabledServers[name]) {
      delete disabledServers[name];
      atomicWriteFileSync(disabledPath, `${JSON.stringify(disabledServers, null, 2)}\n`);
      removed = true;
    }
    return res.json({ deleted: removed });
  });

  // Live MCP handshake test (`initialize` + `tools/list`)
  app.post('/mcp/test', requireAuth, async (req, res) => {
    const { cwd, name } = req.body || {};
    const dirCheck = validateWorkspaceDir(cwd);
    if (!dirCheck.valid) return res.status(400).json({ error: dirCheck.error });
    const ws = dirCheck.resolved;
    const { activeServers } = readWorkspaceMcpConfig(ws);
    const cfg = activeServers[name];
    if (!cfg) {
      return res.status(404).json({ connected: false, error: `Server MCP aktif "${name}" tidak ditemukan di .mcp.json.` });
    }

    if (cfg.url) {
      const cleanUrl = normalizeHttpUrl(cfg.url);
      if (!cleanUrl) return res.status(400).json({ connected: false, error: 'URL MCP tidak valid.' });
      try {
        const initRes = await fetch(cleanUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion: '2024-11-05',
              capabilities: {},
              clientInfo: { name: 'apl-cc-bridge', version: '1.0.0' },
            },
          }),
          signal: AbortSignal.timeout(6000),
        });
        const initText = await initRes.text();
        if (!initRes.ok) {
          return res.status(200).json({
            connected: false,
            error: `HTTP ${initRes.status} dari ${cleanUrl}: ${initText.slice(0, 200)}`,
          });
        }

        const toolsRes = await fetch(cleanUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
          signal: AbortSignal.timeout(6000),
        });
        let tools = [];
        if (toolsRes.ok) {
          const toolsJson = await toolsRes.json().catch(() => ({}));
          if (Array.isArray(toolsJson?.result?.tools)) {
            tools = toolsJson.result.tools.map((t) => ({
              name: t.name,
              description: t.description || '',
            }));
          }
        }
        return res.json({ connected: true, transport: cfg.type || 'http', tools });
      } catch (err) {
        return res.status(200).json({
          connected: false,
          error: `Koneksi HTTP MCP gagal: ${err instanceof Error ? err.message : 'galat jaringan'}`,
        });
      }
    }

    // Stdio real JSON-RPC handshake
    if (!cfg.command || DANGEROUS_SHELL_RE.test(cfg.command)) {
      return res.status(400).json({ connected: false, error: 'Perintah stdio tidak valid.' });
    }

    return await new Promise((resolve) => {
      let settled = false;
      let child;
      let stdoutBuf = '';
      let stderrBuf = '';
      const tools = [];
      let initialized = false;

      const finish = (payload) => {
        if (settled) return;
        settled = true;
        try {
          if (child && !child.killed) terminateProcessTree(child);
        } catch {
          // ignore
        }
        resolve(res.json(payload));
      };

      const timer = setTimeout(() => {
        finish({
          connected: initialized,
          tools,
          error: initialized
            ? undefined
            : `Server stdio MCP kehabisan waktu sebelum merespons initialize.${stderrBuf ? ` Stderr: ${stderrBuf.slice(0, 200)}` : ''}`,
        });
      }, 6000);

      try {
        child = spawn(cfg.command, Array.isArray(cfg.args) ? cfg.args : [], {
          cwd: ws,
          env: sanitizeChildEnv({ ...process.env, ...(cfg.env || {}) }),
          shell: false,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } catch (err) {
        clearTimeout(timer);
        finish({
          connected: false,
          tools: [],
          error: `Gagal menjalankan "${cfg.command}": ${err instanceof Error ? err.message : 'galat'}`,
        });
        return;
      }

      child.stderr.on('data', (chunk) => {
        stderrBuf += chunk.toString('utf8').slice(0, 400);
      });

      child.on('error', (err) => {
        clearTimeout(timer);
        finish({
          connected: false,
          tools: [],
          error: err.code === 'ENOENT' ? `Eksekutabel "${cfg.command}" tidak ditemukan di PATH.` : err.message,
        });
      });

      child.stdout.on('data', (chunk) => {
        stdoutBuf += chunk.toString('utf8');
        const lines = stdoutBuf.split('\n');
        stdoutBuf = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('{')) continue;
          try {
            const msg = JSON.parse(trimmed);
            if (msg.id === 1 && msg.result) {
              initialized = true;
              child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
              child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })}\n`);
            } else if (msg.id === 2) {
              clearTimeout(timer);
              if (Array.isArray(msg.result?.tools)) {
                for (const t of msg.result.tools) {
                  tools.push({ name: t.name, description: t.description || '' });
                }
              }
              finish({ connected: true, transport: 'stdio', tools });
            }
          } catch {
            // Ignore non-JSON lines
          }
        }
      });

      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'apl-cc-bridge', version: '1.0.0' },
          },
        })}\n`
      );
    });
  });

  // =========================================================================
  // REAL-TIME CLAUDE CODE CLI EXECUTION & SSE STREAMING
  // =========================================================================
  app.post('/session/:conversationId/stream-ticket', requireAuth, (req, res) => {
    const { conversationId } = req.params;
    if (!SAFE_CONV_ID_RE.test(conversationId || '')) {
      return res.status(400).json({ error: 'conversationId tidak valid.' });
    }
    const issued = issueStreamTicket('sse', conversationId);
    return res.status(200).json({
      ticket: issued.ticket,
      expiresAt: new Date(issued.expiresAt).toISOString(),
      ttlMs: ticketTtlMs,
    });
  });

  app.get('/session/:conversationId/events', (req, res) => {
    const { conversationId } = req.params;
    if (!SAFE_CONV_ID_RE.test(conversationId || '')) {
      return res.status(400).json({ error: 'conversationId tidak valid.' });
    }
    const headerToken = extractHeaderToken(req);
    const ticket = typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';
    const authorized =
      isAuthorizedToken(headerToken, acceptedTokens) ||
      consumeStreamTicket(ticket, 'sse', conversationId);

    if (!authorized) {
      return res.status(401).json({
        error: 'Tidak diizinkan: tiket stream sekali pakai atau header Authorization diperlukan.',
        code: 'BRIDGE_AUTH_REQUIRED',
      });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    if (!sseClients.has(conversationId)) {
      sseClients.set(conversationId, new Set());
    }
    sseClients.get(conversationId).add(res);

    res.write(
      `data: ${JSON.stringify({
        type: 'bridge:subscribed',
        conversationId,
        active: activeRuns.has(conversationId),
      })}\n\n`
    );

    req.on('close', () => {
      const set = sseClients.get(conversationId);
      if (set) {
        set.delete(res);
        if (set.size === 0) sseClients.delete(conversationId);
      }
    });
  });

  app.post('/session/send', requireAuth, async (req, res) => {
    const {
      conversationId,
      prompt,
      cwd,
      claudeSessionId,
      permissionMode,
      effortLevel,
      model,
      bareMode,
      agentName,
      providerUrl,
      providerApiKey,
      providerCompatible,
    } = req.body || {};

    if (typeof conversationId !== 'string' || !SAFE_CONV_ID_RE.test(conversationId)) {
      return res.status(400).json({ error: 'conversationId tidak valid.' });
    }
    if (typeof prompt !== 'string' || !prompt.trim()) {
      return res.status(400).json({ error: 'prompt tidak boleh kosong.' });
    }
    if (activeRuns.has(conversationId)) {
      return res.status(409).json({ error: 'Sesi Claude Code ini sudah memiliki proses yang sedang berjalan.' });
    }

    if (typeof providerApiKey === 'string' && providerApiKey.trim()) {
      logger.addSecret(providerApiKey.trim());
    }

    const capabilities = await inspectClaudeCapabilities();
    if (!capabilities.available || !capabilities.resolved) {
      return res.status(503).json({
        error: capabilities.error || 'Claude Code CLI tidak tersedia.',
        code: 'CLAUDE_CLI_NOT_FOUND',
      });
    }

    const dirCheck = validateWorkspaceDir(cwd);
    if (!dirCheck.valid) {
      return res.status(400).json({ error: dirCheck.error, code: 'INVALID_WORKSPACE_DIR' });
    }

    const { args, useInputStreamJson } = buildClaudeCliArgs({
      prompt: prompt.trim(),
      claudeSessionId,
      permissionMode,
      effortLevel,
      model,
      bareMode,
      agentName,
      capabilities,
    });

    const env = buildClaudeEnv({
      providerUrl,
      providerApiKey,
      providerCompatible: Boolean(providerCompatible),
      effortLevel,
    });

    let child;
    try {
      child = spawnResolvedCli(capabilities.resolved, args, {
        cwd: dirCheck.resolved,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      const msg = logger.redact(err instanceof Error ? err.message : 'error tidak diketahui');
      logger.error('Gagal menjalankan Claude Code CLI', { conversationId, error: msg });
      return res.status(500).json({
        error: `Gagal menjalankan CLI claude: ${msg}`,
      });
    }

    const runTimeoutMs = Math.max(
      1000,
      Math.min(60 * 60 * 1000, Number(process.env.CLAUDE_RUN_TIMEOUT_MS || DEFAULT_RUN_TIMEOUT_MS))
    );
    const timeoutTimer = setTimeout(() => {
      const active = activeRuns.get(conversationId);
      if (active && active.child === child) {
        logger.warn('Sesi Claude Code melewati batas waktu, menghentikan proses', { conversationId, runTimeoutMs });
        broadcastToConversation(conversationId, {
          type: 'session:error',
          message: `Proses Claude Code dihentikan karena melewati batas waktu (${Math.round(runTimeoutMs / 1000)} detik).`,
        });
        terminateProcessTree(child);
      }
    }, runTimeoutMs);
    if (typeof timeoutTimer.unref === 'function') timeoutTimer.unref();

    const closePromise = new Promise((resolveClose) => {
      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        resolveClose();
      };
      child.once('close', settle);
      child.once('error', settle);
    });

    activeRuns.set(conversationId, { child, startedAt: Date.now(), timeoutTimer, closePromise });
    logger.info('Menjalankan sesi Claude Code', { conversationId, cliKind: capabilities.cliKind });

    if (useInputStreamJson && child.stdin && !child.stdin.destroyed) {
      const initialTurn = JSON.stringify({
        type: 'user',
        message: { role: 'user', content: [{ type: 'text', text: prompt.trim() }] },
      });
      child.stdin.write(`${initialTurn}\n`);
    }

    broadcastToConversation(conversationId, {
      type: 'session:started',
      cwd: dirCheck.resolved,
      resumedSessionId: claudeSessionId || null,
    });

    let stdoutBuffer = '';
    let capturedSessionId = claudeSessionId || null;

    child.stdout.on('data', (chunk) => {
      stdoutBuffer += chunk.toString('utf8');
      const lines = stdoutBuffer.split('\n');
      stdoutBuffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed);
          if (parsed.session_id) capturedSessionId = parsed.session_id;
          if (parsed.type === 'system' || parsed.model || parsed.effort) {
            lastRuntimeObservation = {
              effort: typeof parsed.effort === 'string' ? parsed.effort : lastRuntimeObservation.effort || env.CLAUDE_CODE_EFFORT_LEVEL || null,
              model: typeof parsed.model === 'string' ? parsed.model : lastRuntimeObservation.model,
              observedAt: new Date().toISOString(),
            };
          }
          broadcastToConversation(conversationId, { type: 'claude:event', event: parsed });
          if (
            useInputStreamJson &&
            parsed.type === 'result' &&
            child.stdin &&
            !child.stdin.destroyed &&
            !child.stdin.writableEnded
          ) {
            child.stdin.end();
          }
        } catch {
          broadcastToConversation(conversationId, { type: 'claude:stdout', text: trimmed });
        }
      }
    });

    child.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8').trim();
      if (text) {
        let safeText = logger.redact(text);
        for (const tok of acceptedTokens) {
          if (tok) safeText = safeText.split(tok).join('[REDACTED]');
        }
        logger.warn('Claude Code stderr', { conversationId, stderr: safeText.slice(0, 400) });
        broadcastToConversation(conversationId, { type: 'claude:stderr', text: safeText });
      }
    });

    const cleanupRun = () => {
      const active = activeRuns.get(conversationId);
      if (active && active.child === child) {
        clearTimeout(active.timeoutTimer);
        activeRuns.delete(conversationId);
      } else {
        clearTimeout(timeoutTimer);
      }
    };

    child.on('close', (code, signal) => {
      cleanupRun();
      if (stdoutBuffer.trim()) {
        try {
          const parsed = JSON.parse(stdoutBuffer.trim());
          if (parsed.session_id) capturedSessionId = parsed.session_id;
          broadcastToConversation(conversationId, { type: 'claude:event', event: parsed });
        } catch {
          broadcastToConversation(conversationId, { type: 'claude:stdout', text: stdoutBuffer.trim() });
        }
      }
      broadcastToConversation(conversationId, {
        type: 'session:completed',
        exitCode: code,
        signal,
        sessionId: capturedSessionId,
      });
    });

    child.on('error', (err) => {
      cleanupRun();
      const safeErr = logger.redact(err.message);
      logger.error('Error proses Claude Code', { conversationId, error: safeErr });
      broadcastToConversation(conversationId, { type: 'session:error', message: safeErr });
    });

    res.status(202).json({
      accepted: true,
      conversationId,
      cwd: dirCheck.resolved,
      claudeVersion: capabilities.version,
      capabilities: capabilities.flags,
    });
  });

  app.post('/session/:conversationId/stop', requireAuth, async (req, res) => {
    const { conversationId } = req.params;
    if (!SAFE_CONV_ID_RE.test(conversationId || '')) {
      return res.status(400).json({ error: 'conversationId tidak valid.' });
    }
    const run = activeRuns.get(conversationId);
    if (!run) {
      return res.status(404).json({ error: 'Tidak ada proses Claude Code aktif untuk percakapan ini.' });
    }
    clearTimeout(run.timeoutTimer);
    if (run.teamsWatchTimer) clearInterval(run.teamsWatchTimer);
    if (run.initialPromptTimer) clearTimeout(run.initialPromptTimer);
    broadcastToConversation(conversationId, {
      type: 'session:stopped',
      message: 'Eksekusi dihentikan oleh pengguna.',
    });
    if (run.mode === 'interactive' && run.pty) {
      try {
        run.pty.writeInput('\x03');
      } catch {
        // ignore
      }
      await (typeof run.pty.terminateAsync === 'function'
        ? run.pty.terminateAsync()
        : terminateProcessTreeAsync(run.child));
    } else {
      await terminateProcessTreeAsync(run.child);
    }
    if (run.closePromise) {
      await Promise.race([
        run.closePromise,
        new Promise((resolve) => setTimeout(resolve, 400)),
      ]);
    }
    if (activeRuns.get(conversationId) === run) {
      activeRuns.delete(conversationId);
    }
    return res.status(200).json({ stopped: true });
  });

  app.post('/session/:conversationId/permission', requireAuth, (req, res) => {
    const { conversationId } = req.params;
    if (!SAFE_CONV_ID_RE.test(conversationId || '')) {
      return res.status(400).json({ error: 'conversationId tidak valid.' });
    }
    const { requestId, allow, reason } = req.body || {};
    if (typeof requestId !== 'string' || !requestId.trim() || requestId.length > 128) {
      return res.status(400).json({ error: 'requestId wajib berupa string yang valid.' });
    }
    const run = activeRuns.get(conversationId);
    if (!run) {
      return res.status(404).json({ error: 'Tidak ada proses Claude Code aktif yang menunggu respons izin.' });
    }
    if (run.mode === 'interactive' && run.pty) {
      const answer = allow ? 'y\r' : 'n\r';
      const delivered = run.pty.writeInput(answer);
      if (!delivered) {
        return res.status(409).json({ error: 'PTY interaktif sudah tertutup.' });
      }
      broadcastToConversation(conversationId, {
        type: 'session:permission_resolved',
        requestId: requestId.trim(),
        allow: Boolean(allow),
      });
      return res.status(200).json({ delivered: true, interactive: true });
    }

    if (!run.child.stdin || run.child.stdin.destroyed) {
      return res.status(404).json({ error: 'Tidak ada proses Claude Code aktif yang menunggu respons izin.' });
    }
    const responsePayload = JSON.stringify({
      type: 'control_response',
      request_id: requestId.trim(),
      behavior: allow ? 'allow' : 'deny',
      message: typeof reason === 'string' && reason.trim()
        ? reason.trim().slice(0, 500)
        : allow
          ? 'Disetujui oleh pengguna'
          : 'Ditolak oleh pengguna',
    });
    run.child.stdin.write(`${responsePayload}\n`);
    broadcastToConversation(conversationId, {
      type: 'session:permission_resolved',
      requestId: requestId.trim(),
      allow: Boolean(allow),
    });
    return res.status(200).json({ delivered: true });
  });

  // =========================================================================
  // INTERACTIVE PTY & NATIVE CLAUDE CODE AGENT TEAMS SESSION PATH
  // =========================================================================
  function readTeamTasksByOwner(teamName, workspaceDir) {
    const byOwner = new Map();
    const taskRoots = [
      path.join(workspaceDir, '.claude', 'tasks', teamName),
      path.join(os.homedir(), '.claude', 'tasks', teamName),
    ];
    for (const dir of taskRoots) {
      if (!fs.existsSync(dir)) continue;
      let files;
      try {
        files = fs.readdirSync(dir);
      } catch {
        continue;
      }
      for (const file of files) {
        if (!file.endsWith('.json')) continue;
        try {
          const t = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
          if (!t || typeof t !== 'object') continue;
          const owner = String(t.owner || '').trim();
          if (!owner) continue;
          const list = byOwner.get(owner) || [];
          list.push({
            id: String(t.id || file),
            status: String(t.status || 'pending'),
            subject: String(t.activeForm || t.subject || t.description || '').trim(),
          });
          byOwner.set(owner, list);
        } catch {
          // Ignore transient partial task JSON
        }
      }
    }
    return byOwner;
  }

  function scanTeamDiskArtifacts(workspaceDir, startedAtMs, knownTeammatesMap) {
    const teamRoots = [
      path.join(workspaceDir, '.claude', 'teams'),
      path.join(os.homedir(), '.claude', 'teams'),
    ];
    const updates = [];
    for (const rootDir of teamRoots) {
      if (!fs.existsSync(rootDir)) continue;
      let entries;
      try {
        entries = fs.readdirSync(rootDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const cfgPath = path.join(rootDir, entry.name, 'config.json');
        try {
          if (!fs.existsSync(cfgPath)) continue;
          const st = fs.statSync(cfgPath);
          if (st.mtimeMs + 1000 < startedAtMs) continue;
          const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
          const tasksByOwner = readTeamTasksByOwner(entry.name, workspaceDir);
          const members = Array.isArray(cfg?.members) ? cfg.members : [];
          for (const member of members) {
            if (!member || typeof member !== 'object') continue;
            const rawName = String(member.name || member.agentId || '').trim();
            if (!rawName || /^team-lead$/i.test(rawName)) continue;
            const id = `tm-${entry.name}-${rawName}`.replace(/[^a-zA-Z0-9_-]/g, '-');
            const ownerTasks = tasksByOwner.get(rawName) || [];
            const activeTask = ownerTasks.find((t) => t.status === 'in_progress');
            const completedTasks = ownerTasks.filter((t) => t.status === 'completed');
            const allTasksDone =
              ownerTasks.length > 0 && completedTasks.length === ownerTasks.length;

            let status =
              member.status === 'completed' || member.status === 'idle' || member.status === 'stopped'
                ? member.status
                : 'running';
            if (activeTask) status = 'running';
            else if (allTasksDone) status = 'completed';

            const task = String(
              activeTask?.subject ||
                completedTasks[completedTasks.length - 1]?.subject ||
                member.task ||
                member.description ||
                member.agentType ||
                'Teammate'
            ).slice(0, 240);
            const sig = `${status}::${task}`;
            if (knownTeammatesMap.get(id) === sig) continue;
            knownTeammatesMap.set(id, sig);
            updates.push({
              id,
              name: rawName,
              role: String(member.agentType || member.role || 'teammate'),
              task,
              status,
              teamName: String(cfg.name || entry.name),
              startedAt: new Date().toTimeString().slice(0, 8),
              source: 'claude-code-runtime',
            });
          }
        } catch {
          // Ignore unreadable or transient team config write
        }
      }
    }
    return updates;
  }

  function parseInteractiveTeamLine(cleanLine, knownTeammatesMap) {
    const trimmed = cleanLine.trim();
    if (!trimmed) return null;

    // 1. JSON telemetry if CLI emits structured event lines inside PTY
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed.session_id) {
          return { kind: 'session_id', sessionId: String(parsed.session_id) };
        }
        if (
          parsed.type === 'teammate' ||
          parsed.type === 'teammate_spawned' ||
          parsed.type === 'teammate_status' ||
          parsed.type === 'teammate_completed'
        ) {
          const name = String(parsed.name || parsed.teammate || parsed.id || 'teammate').trim();
          const id = `tm-${name}`.replace(/[^a-zA-Z0-9_-]/g, '-');
          const status =
            parsed.status === 'completed' || parsed.status === 'idle' || parsed.status === 'error' || parsed.status === 'stopped'
              ? parsed.status
              : parsed.type === 'teammate_completed'
                ? 'completed'
                : 'running';
          const task = String(parsed.task || parsed.summary || parsed.role || 'Active teammate').slice(0, 240);
          knownTeammatesMap.set(id, `${status}::${task}`);
          return {
            kind: 'teammate',
            teammate: {
              id,
              name,
              role: String(parsed.role || 'teammate'),
              task,
              status,
              teamName: typeof parsed.teamName === 'string' ? parsed.teamName : undefined,
              startedAt: new Date().toTimeString().slice(0, 8),
              source: 'claude-code-runtime',
            },
          };
        }
      } catch {
        // Fall through to plain line parsing
      }
    }

    // 2. Native interactive terminal output patterns emitted by Claude Code CLI Agent Teams
    const spawnMatch =
      trimmed.match(/^(?:Spawned teammate|Created teammate|Teammate spawned|Agent team member)\s+[:#@-]?([a-zA-Z0-9._-]{1,48})(?:\s*[-–:]\s*(.+))?$/i);
    if (spawnMatch) {
      const name = spawnMatch[1];
      const task = (spawnMatch[2] || 'Active teammate').trim().slice(0, 240);
      const id = `tm-${name}`.replace(/[^a-zA-Z0-9_-]/g, '-');
      knownTeammatesMap.set(id, `running::${task}`);
      return {
        kind: 'teammate',
        teammate: {
          id,
          name,
          role: 'teammate',
          task,
          status: 'running',
          startedAt: new Date().toTimeString().slice(0, 8),
          source: 'claude-code-runtime',
        },
      };
    }

    const doneMatch = trimmed.match(/^Teammate\s+@?([a-zA-Z0-9._-]{1,48})\s+(?:completed|finished|idle|stopped|failed|error)(?:\s*[-–:]\s*(.+))?$/i);
    if (doneMatch) {
      const name = doneMatch[1];
      const id = `tm-${name}`.replace(/[^a-zA-Z0-9_-]/g, '-');
      const status = /failed|error/i.test(trimmed)
        ? 'error'
        : /idle/i.test(trimmed)
          ? 'idle'
          : /stopped/i.test(trimmed)
            ? 'stopped'
            : 'completed';
      const task = (doneMatch[2] || (status === 'error' ? 'Failed task' : 'Completed task')).trim().slice(0, 240);
      knownTeammatesMap.set(id, `${status}::${task}`);
      return {
        kind: 'teammate',
        teammate: {
          id,
          name,
          role: 'teammate',
          task,
          status,
          startedAt: new Date().toTimeString().slice(0, 8),
          source: 'claude-code-runtime',
        },
      };
    }

    // 3. Interactive PTY permission prompt detection
    const permMatch =
      trimmed.match(/Allow\s+([A-Za-z0-9_-]+)\s*\(([^)]+)\)\s*\??\s*\[?(?:y\/n|Y\/n)\]?/i) ||
      trimmed.match(/Do you want to proceed\?\s*(?:\(([^)]+)\)|\[?(?:y\/n|Y\/n)\]?)?/i);
    if (permMatch) {
      return {
        kind: 'permission',
        permissionRequest: {
          requestId: `pty-perm-${Date.now()}`,
          toolName: permMatch[1] || 'InteractiveTool',
          description: trimmed.slice(0, 240),
          commandOrPath: permMatch[2] || trimmed.slice(0, 160),
          interactivePty: true,
        },
      };
    }

    return null;
  }

  app.post('/session/interactive/start', requireAuth, async (req, res) => {
    const {
      conversationId,
      prompt,
      cwd,
      claudeSessionId,
      permissionMode,
      effortLevel,
      model,
      bareMode,
      agentName,
      teammateMode,
      agentTeams = true,
      cols,
      rows,
      providerUrl,
      providerApiKey,
      providerCompatible,
    } = req.body || {};

    if (typeof conversationId !== 'string' || !SAFE_CONV_ID_RE.test(conversationId)) {
      return res.status(400).json({ error: 'conversationId tidak valid.' });
    }
    if (activeRuns.has(conversationId)) {
      return res.status(409).json({ error: 'Sesi Claude Code ini sudah memiliki proses yang sedang berjalan.' });
    }

    if (typeof providerApiKey === 'string' && providerApiKey.trim()) {
      logger.addSecret(providerApiKey.trim());
    }

    const capabilities = await inspectClaudeCapabilities(true);
    if (!capabilities.available || !capabilities.resolved) {
      return res.status(503).json({
        error: capabilities.error || 'Claude Code CLI tidak tersedia.',
        code: 'CLAUDE_CLI_NOT_FOUND',
      });
    }
    if (!capabilities.flags.interactivePtySupported) {
      return res.status(503).json({
        error: capabilities.flags.agentTeamsReason || 'Backend PTY interaktif tidak tersedia.',
        code: 'PTY_UNAVAILABLE',
      });
    }
    if (agentTeams && !capabilities.flags.agentTeamsSupported) {
      return res.status(400).json({
        error: capabilities.flags.agentTeamsReason || 'Versi Claude Code CLI belum mendukung Agent Teams native.',
        code: 'AGENT_TEAMS_UNSUPPORTED',
      });
    }

    const dirCheck = validateWorkspaceDir(cwd);
    if (!dirCheck.valid) {
      return res.status(400).json({ error: dirCheck.error, code: 'INVALID_WORKSPACE_DIR' });
    }

    const { args } = buildInteractiveClaudeCliArgs({
      prompt: typeof prompt === 'string' ? prompt : '',
      claudeSessionId,
      permissionMode,
      effortLevel,
      model,
      bareMode,
      agentName,
      teammateMode,
      capabilities,
    });

    const env = buildClaudeEnv({
      providerUrl,
      providerApiKey,
      providerCompatible: Boolean(providerCompatible),
      effortLevel,
      agentTeams: Boolean(agentTeams),
    });

    let ptyHandle;
    try {
      ptyHandle = spawnInteractivePtyCli(capabilities.resolved, args, {
        cwd: dirCheck.resolved,
        env,
        cols: Number(cols) || 120,
        rows: Number(rows) || 36,
      });
    } catch (err) {
      const msg = logger.redact(err instanceof Error ? err.message : 'error tidak diketahui');
      logger.error('Gagal memulai sesi PTY interaktif Claude Code', { conversationId, error: msg });
      return res.status(500).json({ error: `Gagal memulai sesi PTY interaktif: ${msg}` });
    }

    const startedAtMs = Date.now();
    const runTimeoutMs = Math.max(
      1000,
      Math.min(60 * 60 * 1000, Number(process.env.CLAUDE_INTERACTIVE_TIMEOUT_MS || DEFAULT_RUN_TIMEOUT_MS))
    );
    const timeoutTimer = setTimeout(() => {
      const active = activeRuns.get(conversationId);
      if (active && active.child === ptyHandle.child) {
        logger.warn('Sesi interaktif Claude Code melewati batas waktu', { conversationId, runTimeoutMs });
        broadcastToConversation(conversationId, {
          type: 'session:error',
          message: `Sesi interaktif dihentikan karena melewati batas waktu (${Math.round(runTimeoutMs / 1000)} detik).`,
        });
        ptyHandle.terminate();
      }
    }, runTimeoutMs);
    if (typeof timeoutTimer.unref === 'function') timeoutTimer.unref();

    const knownTeammatesMap = new Map();
    const teamsWatchTimer = setInterval(() => {
      const active = activeRuns.get(conversationId);
      if (!active) return;
      const diskUpdates = scanTeamDiskArtifacts(dirCheck.resolved, startedAtMs, knownTeammatesMap);
      for (const teammate of diskUpdates) {
        broadcastToConversation(conversationId, { type: 'claude:teammate', teammate });
      }
    }, 1000);
    if (typeof teamsWatchTimer.unref === 'function') teamsWatchTimer.unref();

    const closePromise = new Promise((resolveClose) => {
      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        resolveClose();
      };
      ptyHandle.child.once('close', settle);
      ptyHandle.child.once('error', settle);
    });

    const initialPromptText = typeof prompt === 'string' ? prompt.trim() : '';
    let initialPromptDispatched = !initialPromptText;
    const dispatchInitialPrompt = () => {
      if (initialPromptDispatched) return;
      initialPromptDispatched = true;
      const normalized = initialPromptText.replace(/\r\n/g, '\n');
      const payload = normalized.endsWith('\r') || normalized.endsWith('\n')
        ? normalized
        : `${normalized}\r`;
      ptyHandle.writeInput(payload);
    };

    const initialPromptTimer = initialPromptText
      ? setTimeout(() => {
          dispatchInitialPrompt();
        }, 350)
      : null;
    if (initialPromptTimer && typeof initialPromptTimer.unref === 'function') {
      initialPromptTimer.unref();
    }

    activeRuns.set(conversationId, {
      mode: 'interactive',
      pty: ptyHandle,
      child: ptyHandle.child,
      startedAt: startedAtMs,
      timeoutTimer,
      teamsWatchTimer,
      initialPromptTimer,
      closePromise,
      agentTeams: Boolean(agentTeams),
      cwd: dirCheck.resolved,
    });

    logger.info('Menjalankan sesi interaktif Agent Teams Claude Code', {
      conversationId,
      ptyBackend: ptyHandle.backend,
      agentTeams: Boolean(agentTeams),
    });

    broadcastToConversation(conversationId, {
      type: 'session:started',
      cwd: dirCheck.resolved,
      resumedSessionId: claudeSessionId || null,
      interactive: true,
      agentTeams: Boolean(agentTeams),
      ptyBackend: ptyHandle.backend,
    });

    let lineBuffer = '';
    let capturedSessionId = claudeSessionId || null;

    ptyHandle.child.stdout.on('data', (chunk) => {
      if (!initialPromptDispatched) {
        if (initialPromptTimer) clearTimeout(initialPromptTimer);
        dispatchInitialPrompt();
      }
      const rawText = chunk.toString('utf8');
      let safeRaw = rawText;
      for (const tok of acceptedTokens) {
        if (tok) safeRaw = safeRaw.split(tok).join('[REDACTED]');
      }
      const cleanText = stripAnsiSequences(safeRaw);
      broadcastToConversation(conversationId, {
        type: 'claude:pty_data',
        data: safeRaw,
        cleanText,
      });

      lineBuffer += cleanText;
      const lines = lineBuffer.split('\n');
      lineBuffer = lines.pop() || '';
      for (const line of lines) {
        const parsed = parseInteractiveTeamLine(line, knownTeammatesMap);
        if (!parsed) continue;
        if (parsed.kind === 'session_id') {
          capturedSessionId = parsed.sessionId;
        } else if (parsed.kind === 'teammate') {
          broadcastToConversation(conversationId, {
            type: 'claude:teammate',
            teammate: parsed.teammate,
          });
        } else if (parsed.kind === 'permission') {
          broadcastToConversation(conversationId, {
            type: 'claude:interactive_permission',
            permissionRequest: parsed.permissionRequest,
          });
        }
      }
    });

    ptyHandle.child.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8').trim();
      if (text) {
        let safeText = logger.redact(text);
        for (const tok of acceptedTokens) {
          if (tok) safeText = safeText.split(tok).join('[REDACTED]');
        }
        broadcastToConversation(conversationId, { type: 'claude:stderr', text: safeText });
      }
    });

    const cleanupInteractive = () => {
      const active = activeRuns.get(conversationId);
      if (initialPromptTimer) clearTimeout(initialPromptTimer);
      if (active && active.child === ptyHandle.child) {
        clearTimeout(active.timeoutTimer);
        if (active.teamsWatchTimer) clearInterval(active.teamsWatchTimer);
        activeRuns.delete(conversationId);
      } else {
        clearTimeout(timeoutTimer);
        clearInterval(teamsWatchTimer);
      }
    };

    ptyHandle.child.on('close', (code, signal) => {
      cleanupInteractive();
      const diskUpdates = scanTeamDiskArtifacts(dirCheck.resolved, startedAtMs, knownTeammatesMap);
      for (const teammate of diskUpdates) {
        broadcastToConversation(conversationId, { type: 'claude:teammate', teammate });
      }
      if (lineBuffer.trim()) {
        const parsed = parseInteractiveTeamLine(lineBuffer, knownTeammatesMap);
        if (parsed?.kind === 'teammate') {
          broadcastToConversation(conversationId, {
            type: 'claude:teammate',
            teammate: parsed.teammate,
          });
        }
      }
      broadcastToConversation(conversationId, {
        type: 'session:completed',
        exitCode: code,
        signal,
        sessionId: capturedSessionId,
        interactive: true,
      });
    });

    ptyHandle.child.on('error', (err) => {
      cleanupInteractive();
      const safeErr = logger.redact(err.message);
      broadcastToConversation(conversationId, { type: 'session:error', message: safeErr });
    });

    return res.status(202).json({
      accepted: true,
      conversationId,
      cwd: dirCheck.resolved,
      interactive: true,
      agentTeams: Boolean(agentTeams),
      ptyBackend: ptyHandle.backend,
      claudeVersion: capabilities.version,
      capabilities: capabilities.flags,
    });
  });

  app.post('/session/:conversationId/input', requireAuth, (req, res) => {
    const { conversationId } = req.params;
    if (!SAFE_CONV_ID_RE.test(conversationId || '')) {
      return res.status(400).json({ error: 'conversationId tidak valid.' });
    }
    const { input, appendEnter = true } = req.body || {};
    if (typeof input !== 'string' || input.length === 0 || input.length > 32_000) {
      return res.status(400).json({ error: 'input wajib berupa string 1-32000 karakter.' });
    }
    const run = activeRuns.get(conversationId);
    if (!run || run.mode !== 'interactive' || !run.pty) {
      return res.status(404).json({ error: 'Tidak ada sesi PTY interaktif aktif untuk percakapan ini.' });
    }
    const payload = appendEnter && !input.endsWith('\r') && !input.endsWith('\n')
      ? `${input}\r`
      : input;
    const delivered = run.pty.writeInput(payload);
    if (!delivered) {
      return res.status(409).json({ error: 'Sesi PTY tidak dapat menerima input lagi.' });
    }
    return res.status(200).json({ delivered: true });
  });

  app.post('/session/:conversationId/resize', requireAuth, (req, res) => {
    const { conversationId } = req.params;
    if (!SAFE_CONV_ID_RE.test(conversationId || '')) {
      return res.status(400).json({ error: 'conversationId tidak valid.' });
    }
    const { cols, rows } = req.body || {};
    const run = activeRuns.get(conversationId);
    if (!run || run.mode !== 'interactive' || !run.pty) {
      return res.status(404).json({ error: 'Tidak ada sesi PTY interaktif aktif untuk percakapan ini.' });
    }
    const resized = run.pty.resize(cols, rows);
    return res.status(200).json({ resized });
  });

  return {
    app,
    activeRuns,
    logger,
    expectedToken,
    acceptedTokens,
    consumeStreamTicket,
    closeAllSseClients,
    attachWebSocketServer(wss) {
      wssRef = wss;
    },
  };
}

function getDefaultLockFilePath(port = PORT) {
  if (process.env.CLAUDE_BRIDGE_LOCK_FILE && process.env.CLAUDE_BRIDGE_LOCK_FILE.trim()) {
    return path.resolve(process.env.CLAUDE_BRIDGE_LOCK_FILE.trim());
  }
  return path.join(os.homedir(), '.claude-studio', `bridge-${port}.lock`);
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

function acquireInstanceLock(lockFile, port) {
  if (!lockFile) return { acquired: true, lockFile: null };
  fs.mkdirSync(path.dirname(lockFile), { recursive: true, mode: 0o700 });
  const payload = JSON.stringify({ pid: process.pid, port, startedAt: new Date().toISOString() });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(lockFile, payload, { flag: 'wx', mode: 0o600 });
      return { acquired: true, lockFile };
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        try {
          const existing = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
          if (existing && isPidAlive(Number(existing.pid)) && Number(existing.pid) !== process.pid) {
            const busyErr = new Error(
              `Instance Local Bridge lain sudah berjalan (PID ${existing.pid}, port ${existing.port || port}).`
            );
            busyErr.code = 'BRIDGE_ALREADY_RUNNING';
            busyErr.existingPid = existing.pid;
            throw busyErr;
          }
          fs.rmSync(lockFile, { force: true });
        } catch (readErr) {
          if (readErr && readErr.code === 'BRIDGE_ALREADY_RUNNING') throw readErr;
          try {
            fs.rmSync(lockFile, { force: true });
          } catch {
            // ignore
          }
        }
      } else {
        throw err;
      }
    }
  }
  return { acquired: true, lockFile };
}

function releaseInstanceLock(lockFile) {
  if (!lockFile) return;
  try {
    if (!fs.existsSync(lockFile)) return;
    const existing = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    if (!existing || Number(existing.pid) === process.pid) {
      fs.rmSync(lockFile, { force: true });
    }
  } catch {
    // ignore
  }
}

async function startBridgeServer(options = {}) {
  const port = options.port !== undefined ? Number(options.port) : PORT;
  const host = HOST;
  const token = options.token || BRIDGE_TOKEN;
  const sessionToken =
    options.sessionToken !== undefined
      ? String(options.sessionToken || '').trim()
      : !options.token
        ? BRIDGE_SESSION_TOKEN
        : '';
  const lockFile = options.lockFile === false ? null : options.lockFile || getDefaultLockFilePath(port);
  const silent = options.silent !== undefined ? options.silent : process.env.CLAUDE_BRIDGE_SILENT === '1';

  const logger =
    options.logger ||
    createBridgeLogger({
      logDir: options.logDir || process.env.CLAUDE_BRIDGE_LOG_DIR || '',
      secrets: [token, ...(sessionToken ? [sessionToken] : [])],
      silent,
    });

  if (lockFile) {
    acquireInstanceLock(lockFile, port);
  }

  const bridge = createBridgeApp({
    token,
    sessionToken,
    logger,
    ticketTtlMs: options.ticketTtlMs,
  });
  const server = http.createServer(bridge.app);
  const wss = new WebSocketServer({ server });
  bridge.attachWebSocketServer(wss);

  wss.on('connection', (ws, req) => {
    const origin = req.headers.origin;
    if (origin && !isAllowedOrigin(origin)) {
      ws.close(4003, 'Origin Dilarang');
      return;
    }
    const authHeader = String(req.headers.authorization || '');
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const xToken = String(req.headers['x-bridge-token'] || '').trim();
    const urlObj = new URL(req.url || '/', `http://${host}:${port || 47120}`);
    const ticket = urlObj.searchParams.get('ticket') || '';

    const authorized =
      isAuthorizedToken(bearer || xToken, bridge.acceptedTokens || [bridge.expectedToken]) ||
      bridge.consumeStreamTicket(ticket, 'ws');

    if (!authorized) {
      ws.close(4001, 'Tidak Diizinkan');
      return;
    }
    ws.send(JSON.stringify({ type: 'bridge:connected', protocol: 'claude-cli-stream-json-v2' }));
    ws.on('message', (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString());
        if (msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', timestamp: new Date().toISOString() }));
        }
      } catch {
        ws.send(JSON.stringify({ type: 'error', message: 'JSON tidak valid' }));
      }
    });
  });

  const heartbeatInterval = setInterval(() => {
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) client.ping();
    });
  }, 30000);
  if (typeof heartbeatInterval.unref === 'function') heartbeatInterval.unref();

  wss.on('close', () => clearInterval(heartbeatInterval));

  let shuttingDownPromise = null;
  function stop() {
    if (shuttingDownPromise) return shuttingDownPromise;
    shuttingDownPromise = (async () => {
      clearInterval(heartbeatInterval);
      bridge.closeAllSseClients();

      const teardownTasks = [];
      for (const [, run] of bridge.activeRuns) {
        clearTimeout(run.timeoutTimer);
        if (run.teamsWatchTimer) clearInterval(run.teamsWatchTimer);
        if (run.initialPromptTimer) clearTimeout(run.initialPromptTimer);
        const termPromise =
          run.mode === 'interactive' && run.pty && typeof run.pty.terminateAsync === 'function'
            ? run.pty.terminateAsync()
            : terminateProcessTreeAsync(run.child);
        teardownTasks.push(termPromise);
        if (run.closePromise) {
          teardownTasks.push(run.closePromise);
        }
      }
      await Promise.allSettled(teardownTasks);
      bridge.activeRuns.clear();

      await new Promise((resolve) => {
        const forceTimer = setTimeout(() => {
          releaseInstanceLock(lockFile);
          resolve();
        }, 3000);
        if (typeof forceTimer.unref === 'function') forceTimer.unref();

        wss.clients.forEach((client) => {
          try {
            client.terminate();
          } catch {
            // ignore
          }
        });
        wss.close(() => {
          server.close(() => {
            clearTimeout(forceTimer);
            releaseInstanceLock(lockFile);
            resolve();
          });
        });
      });
    })();
    return shuttingDownPromise;
  }

  try {
    await new Promise((resolve, reject) => {
      const onError = (err) => {
        server.off('listening', onListen);
        reject(err);
      };
      const onListen = () => {
        server.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListen);
      server.listen(port, host);
    });
  } catch (err) {
    clearInterval(heartbeatInterval);
    releaseInstanceLock(lockFile);
    throw err;
  }

  const boundPort = server.address().port;
  if (!silent) {
    console.log('==========================================================');
    console.log(`APL-CC Local Bridge        : http://${host}:${boundPort}`);
    console.log(`File Token Autentikasi     : ${getTokenFilePath()}`);
    console.log(`Token (disamarkan)         : ${maskToken(token)}`);
    console.log('==========================================================');
  }
  logger.info('APL-CC Local Bridge aktif', { host, port: boundPort, tokenMask: maskToken(token) });

  return {
    host,
    port: boundPort,
    server,
    wss,
    bridge,
    stop,
  };
}

if (require.main === module) {
  startBridgeServer()
    .then((handle) => {
      if (process.parentPort) {
        process.parentPort.postMessage({ type: 'bridge:ready', host: handle.host, port: handle.port });
        process.parentPort.on('message', (event) => {
          const data = event && event.data ? event.data : event;
          if (data && data.type === 'bridge:shutdown') {
            handle.stop().finally(() => process.exit(0));
          }
        });
      }
      const onSignal = () => {
        handle.stop().finally(() => process.exit(0));
      };
      process.on('SIGINT', onSignal);
      process.on('SIGTERM', onSignal);
    })
    .catch((err) => {
      const msg =
        err && err.code === 'EADDRINUSE'
          ? `Port ${PORT} pada ${HOST} sudah digunakan proses lain.`
          : err instanceof Error
            ? err.message
            : 'Gagal memulai Local Bridge.';
      console.error(`[APL-CC Local Bridge] ${msg}`);
      if (process.parentPort) {
        process.parentPort.postMessage({ type: 'bridge:error', code: err?.code || 'ERR', message: msg });
      }
      process.exit(1);
    });
}

module.exports = {
  createBridgeApp,
  startBridgeServer,
  constantTimeTokenEquals,
  isAuthorizedToken,
  isAllowedOrigin,
  resolveSafeSubpath,
  validateWorkspaceDir,
  checkWorkspaceAccess,
  validateMcpServerConfig,
  parseFrontmatterMarkdown,
  serializeAgentMarkdown,
  sanitizeAgentMapDocument,
  inspectClaudeCapabilities,
  inspectClaudeModels,
  parseClaudeSemver,
  isAgentTeamsVersionSupported,
  buildClaudeCliArgs,
  buildInteractiveClaudeCliArgs,
  buildClaudeEnv,
  inspectPtySupport,
  stripAnsiSequences,
  checkCliAuthStatus,
  checkFreeLlmGatewayStatus,
  validateWindowsExePath,
  acquireInstanceLock,
  releaseInstanceLock,
  resolveClaudeCli,
  BRIDGE_TOKEN,
};
