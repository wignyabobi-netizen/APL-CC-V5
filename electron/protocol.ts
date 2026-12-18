import fs from 'node:fs';
import path from 'node:path';

export const APP_PROTOCOL_SCHEME = 'app';
export const APP_PROTOCOL_HOST = 'apl-cc';
export const APP_ORIGIN = `${APP_PROTOCOL_SCHEME}://${APP_PROTOCOL_HOST}`;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
};

export function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] || 'application/octet-stream';
}

/**
 * Resolves an app://apl-cc/... request URL strictly inside `distDir`.
 * Returns null if the request targets a different host, contains null bytes,
 * or escapes `distDir` via traversal or symlinks.
 */
export function resolveAppAssetPath(distDir: string, requestUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(requestUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${APP_PROTOCOL_SCHEME}:` || parsed.host !== APP_PROTOCOL_HOST) {
    return null;
  }
  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
  if (decodedPathname.includes('\0') || decodedPathname.includes('\\')) {
    return null;
  }
  const normalizedRoot = path.resolve(distDir);
  const relPath = decodedPathname.replace(/^\/+/, '');
  const candidate = path.resolve(normalizedRoot, relPath || 'index.html');
  if (candidate !== normalizedRoot && !candidate.startsWith(normalizedRoot + path.sep)) {
    return null;
  }

  let rootReal = normalizedRoot;
  try {
    rootReal = fs.realpathSync(normalizedRoot);
  } catch {
    // Allow tests with non-existent root to fail below
  }

  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    const candidateReal = fs.realpathSync(candidate);
    if (candidateReal !== rootReal && !candidateReal.startsWith(rootReal + path.sep)) {
      return null;
    }
    return candidateReal;
  }

  // SPA fallback only for extensionless routes (never mask missing JS/CSS/assets)
  if (!path.extname(relPath)) {
    const fallback = path.join(normalizedRoot, 'index.html');
    if (fs.existsSync(fallback) && fs.statSync(fallback).isFile()) {
      return fs.realpathSync(fallback);
    }
  }

  return null;
}

export function isTrustedRendererUrl(url: string | undefined, devServerUrl?: string): boolean {
  if (!url) return false;
  if (url.startsWith(`${APP_ORIGIN}/`) || url === APP_ORIGIN) {
    return true;
  }
  if (devServerUrl) {
    try {
      const target = new URL(url);
      const dev = new URL(devServerUrl);
      return target.origin === dev.origin;
    } catch {
      return false;
    }
  }
  return false;
}

export function buildContentSecurityPolicy(bridgeOrigin: string, devServerUrl?: string): string {
  const connectSources = new Set<string>([
    "'self'",
    APP_ORIGIN,
    bridgeOrigin,
    bridgeOrigin.replace(/^http:/i, 'ws:'),
    'https://api.github.com',
  ]);
  const scriptSources = new Set<string>(["'self'"]);
  const styleSources = new Set<string>(["'self'", "'unsafe-inline'"]);
  if (devServerUrl) {
    try {
      const dev = new URL(devServerUrl);
      connectSources.add(dev.origin);
      connectSources.add(dev.origin.replace(/^http:/i, 'ws:'));
      scriptSources.add("'unsafe-inline'");
    } catch {
      // Ignore malformed dev URL
    }
  }
  return [
    "default-src 'self'",
    `script-src ${Array.from(scriptSources).join(' ')}`,
    `style-src ${Array.from(styleSources).join(' ')}`,
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${Array.from(connectSources).join(' ')}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}
