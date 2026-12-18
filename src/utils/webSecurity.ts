import net from 'node:net';
import dns from 'node:dns/promises';

export const ALLOWED_DISCOVERY_HOSTS = new Set([
  'api.github.com',
  'raw.githubusercontent.com',
  'github.com',
  'registry.modelcontextprotocol.io',
  'code.claude.com',
  'docs.anthropic.com',
  'modelcontextprotocol.io',
  'registry.npmjs.org',
]);

export function isPrivateOrLoopbackIp(ip: string): boolean {
  const cleaned = ip.replace(/^\[|\]$/g, '').toLowerCase();
  if (!cleaned) return true;

  if (cleaned === '::1' || cleaned === '::' || cleaned.startsWith('fe80:') || cleaned.startsWith('fc') || cleaned.startsWith('fd')) {
    return true;
  }

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  const v4Candidate = cleaned.startsWith('::ffff:') ? cleaned.slice(7) : cleaned;
  if (net.isIPv4(v4Candidate)) {
    const parts = v4Candidate.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }

  return net.isIPv6(cleaned) ? false : true;
}

export function validateSafeDiscoveryUrl(
  rawUrl: string,
  allowedHosts: Set<string> = ALLOWED_DISCOVERY_HOSTS
): { valid: true; url: URL } | { valid: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, error: 'Format URL tidak valid.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, error: 'Hanya URL HTTPS yang diizinkan untuk penemuan online.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Kredensial tertanam dalam URL dilarang.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    net.isIP(host) !== 0
  ) {
    return { valid: false, error: 'IP langsung, localhost, dan nama host internal diblokir.' };
  }

  if (!allowedHosts.has(host)) {
    return {
      valid: false,
      error: `Host "${host}" tidak ada dalam daftar putih penemuan terverifikasi.`,
    };
  }

  return { valid: true, url: parsed };
}

export async function assertHostnameResolvesPublic(hostname: string): Promise<void> {
  const records = await dns.lookup(hostname, { all: true });
  if (!records || records.length === 0) {
    throw new Error('Pencarian DNS tidak menghasilkan alamat apa pun.');
  }
  for (const rec of records) {
    if (isPrivateOrLoopbackIp(rec.address)) {
      throw new Error(`IP tujuan privat atau loopback diblokir untuk ${hostname}.`);
    }
  }
}

export async function safeFetchExternal(
  rawUrl: string,
  options: {
    headers?: Record<string, string>;
    maxBytes?: number;
    timeoutMs?: number;
    allowedHosts?: Set<string>;
  } = {}
): Promise<{ status: number; text: string; finalUrl: string; contentType: string }> {
  const maxBytes = options.maxBytes ?? 512 * 1024;
  const timeoutMs = options.timeoutMs ?? 7000;
  const allowedHosts = options.allowedHosts ?? ALLOWED_DISCOVERY_HOSTS;

  let currentUrl = rawUrl;
  let redirects = 0;

  while (redirects <= 3) {
    const check = validateSafeDiscoveryUrl(currentUrl, allowedHosts);
    if (!check.valid) {
      throw new Error(check.error);
    }

    await assertHostnameResolvesPublic(check.url.hostname);

    const res = await fetch(check.url.toString(), {
      method: 'GET',
      headers: {
        'User-Agent': 'APL-CC-Studio/1.0',
        Accept: 'application/json, text/plain, text/markdown',
        ...options.headers,
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) {
        throw new Error(`Pengalihan HTTP ${res.status} tidak memiliki header Location.`);
      }
      currentUrl = new URL(loc, check.url).toString();
      redirects += 1;
      continue;
    }

    const reader = res.body?.getReader();
    if (!reader) {
      const text = await res.text();
      if (Buffer.byteLength(text, 'utf8') > maxBytes) {
        throw new Error(`Respons jarak jauh melebihi batas aman ${maxBytes} byte.`);
      }
      return {
        status: res.status,
        text,
        finalUrl: check.url.toString(),
        contentType: res.headers.get('content-type') || 'text/plain',
      };
    }

    const chunks: Uint8Array[] = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        received += value.byteLength;
        if (received > maxBytes) {
          await reader.cancel();
          throw new Error(`Respons jarak jauh melebihi batas aman ${maxBytes} byte.`);
        }
        chunks.push(value);
      }
    }

    const combined = Buffer.concat(chunks.map((c) => Buffer.from(c)));
    return {
      status: res.status,
      text: combined.toString('utf8'),
      finalUrl: check.url.toString(),
      contentType: res.headers.get('content-type') || 'text/plain',
    };
  }

  throw new Error('Terlalu banyak pengalihan diblokir oleh penjaga penemuan.');
}

export function stripFrontmatter(markdown: string): {
  frontmatter: Record<string, string | string[]>;
  body: string;
} {
  const normalized = markdown.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return { frontmatter: {}, body: normalized };
  }
  const endIdx = normalized.indexOf('\n---\n', 4);
  if (endIdx === -1) {
    return { frontmatter: {}, body: normalized };
  }
  const rawYaml = normalized.slice(4, endIdx);
  const body = normalized.slice(endIdx + 5).trim();
  const frontmatter: Record<string, string | string[]> = {};
  let currentListKey: string | null = null;

  for (const line of rawYaml.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (trimmed.startsWith('- ') && currentListKey) {
      const arr = Array.isArray(frontmatter[currentListKey])
        ? (frontmatter[currentListKey] as string[])
        : [];
      arr.push(trimmed.slice(2).trim().replace(/^["']|["']$/g, ''));
      frontmatter[currentListKey] = arr;
      continue;
    }
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx > 0) {
      const key = trimmed.slice(0, colonIdx).trim();
      const val = trimmed.slice(colonIdx + 1).trim();
      if (!val) {
        currentListKey = key;
        frontmatter[key] = [];
      } else {
        currentListKey = null;
        if (val.startsWith('[') && val.endsWith(']')) {
          frontmatter[key] = val
            .slice(1, -1)
            .split(',')
            .map((s) => s.trim().replace(/^["']|["']$/g, ''))
            .filter(Boolean);
        } else {
          frontmatter[key] = val.replace(/^["']|["']$/g, '');
        }
      }
    }
  }

  return { frontmatter, body };
}
