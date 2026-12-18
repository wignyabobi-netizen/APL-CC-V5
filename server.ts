import express from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  ALLOWED_DISCOVERY_HOSTS,
  safeFetchExternal,
  stripFrontmatter,
  validateSafeDiscoveryUrl,
} from './src/utils/webSecurity.ts';

const PORT = Number(process.env.PORT || 3000);
const CACHE_TTL_MS = 5 * 60 * 1000;

interface CacheEntry<T> {
  data: T;
  fetchedAt: string;
  expiresAt: number;
}

const MAX_CACHE_ENTRIES = 100;
const discoveryCache = new Map<string, CacheEntry<unknown>>();

function getCached<T>(key: string, forceRefresh: boolean): { hit: boolean; data?: T; fetchedAt?: string } {
  if (forceRefresh) return { hit: false };
  const entry = discoveryCache.get(key) as CacheEntry<T> | undefined;
  if (!entry || Date.now() > entry.expiresAt) {
    discoveryCache.delete(key);
    return { hit: false };
  }
  return { hit: true, data: entry.data, fetchedAt: entry.fetchedAt };
}

function setCached<T>(key: string, data: T): string {
  const fetchedAt = new Date().toISOString();
  if (discoveryCache.has(key)) {
    discoveryCache.delete(key);
  }
  while (discoveryCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = discoveryCache.keys().next().value;
    if (oldestKey === undefined) break;
    discoveryCache.delete(oldestKey);
  }
  discoveryCache.set(key, {
    data,
    fetchedAt,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
  return fetchedAt;
}

function githubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  return headers;
}

export function createDiscoveryRouter(): express.Router {
  const router = express.Router();

  // 1. Online Skills Discovery (Official anthropics/skills + GitHub search)
  router.get('/skills', async (req, res) => {
    const isEn = req.query.lang === 'en';
    const query = String(req.query.q || '').trim();
    const perPage = 20;
    const maxPages = 50; // GitHub Search REST API caps at 1,000 results (50 * 20)
    const page = Math.max(1, Math.min(maxPages, Number(req.query.page || 1) || 1));
    const refresh = req.query.refresh === '1';
    const cacheKey = `skills:${isEn ? 'en' : 'id'}:${query.toLowerCase()}:p${page}`;

    const cached = getCached<Record<string, unknown>>(cacheKey, refresh);
    if (cached.hit && cached.data) {
      return res.json({
        ...cached.data,
        cached: true,
        cachedAt: cached.fetchedAt,
      });
    }

    try {
      const items: Array<{
        id: string;
        name: string;
        slug: string;
        author: string;
        description: string;
        sourceName: string;
        sourceUrl: string;
        rawSkillUrl: string;
        repoFullName: string;
        skillPath: string;
        version: string;
        compatibility: string;
      }> = [];
      const seenIds = new Set<string>();

      // Official anthropics/skills catalog on page 1 or when query matches
      if (page === 1) {
        try {
          const officialRes = await safeFetchExternal(
            'https://api.github.com/repos/anthropics/skills/contents/skills',
            { headers: githubHeaders(), maxBytes: 384 * 1024 }
          );
          if (officialRes.status === 200) {
            const entries = JSON.parse(officialRes.text) as Array<{
              name: string;
              path: string;
              type: string;
              html_url: string;
            }>;
            const filtered = entries.filter(
              (e) =>
                e.type === 'dir' &&
                (!query || e.name.toLowerCase().includes(query.toLowerCase()))
            );
            for (const dir of filtered) {
              const id = `official:anthropics/skills:${dir.name}`;
              if (seenIds.has(id)) continue;
              seenIds.add(id);
              items.push({
                id,
                name: dir.name,
                slug: dir.name,
                author: isEn ? 'anthropics (Official)' : 'anthropics (Resmi)',
                description: isEn
                  ? `Official Claude Code Skill "${dir.name}" from anthropics/skills.`
                  : `Skill Claude Code resmi "${dir.name}" dari anthropics/skills.`,
                sourceName: 'GitHub · anthropics/skills',
                sourceUrl: dir.html_url,
                rawSkillUrl: `https://raw.githubusercontent.com/anthropics/skills/main/${dir.path}/SKILL.md`,
                repoFullName: 'anthropics/skills',
                skillPath: `${dir.path}/SKILL.md`,
                version: 'main',
                compatibility: isEn ? 'Native Claude Code SKILL.md' : 'SKILL.md bawaan Claude Code',
              });
            }
          }
        } catch {
          // Continue to GitHub search even if directory listing hits rate limit
        }
      }

      // GitHub repository search for SKILL.md / claude-code skills
      const searchQ = query
        ? `${query} claude code skill SKILL.md`
        : 'claude-code skill SKILL.md';
      const ghUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(
        searchQ
      )}&sort=stars&order=desc&page=${page}&per_page=${perPage}`;

      const ghRes = await safeFetchExternal(ghUrl, {
        headers: githubHeaders(),
        maxBytes: 512 * 1024,
      });

      let totalCount = items.length;
      let hasMore = false;

      if (ghRes.status === 200) {
        const parsed = JSON.parse(ghRes.text) as {
          total_count: number;
          items: Array<{
            full_name: string;
            name: string;
            owner: { login: string };
            description: string | null;
            html_url: string;
            default_branch: string;
            updated_at: string;
          }>;
        };
        const ghItems = parsed.items || [];
        totalCount = Math.max(items.length, parsed.total_count || 0);
        const maxAvailable = Math.min(parsed.total_count || 0, 1000);
        hasMore = ghItems.length > 0 && page < maxPages && page * perPage < maxAvailable;

        for (const repo of ghItems) {
          if (repo.full_name === 'anthropics/skills') continue;
          const id = `gh:${repo.full_name}`;
          if (seenIds.has(id)) continue;
          seenIds.add(id);
          const branch = repo.default_branch || 'main';
          items.push({
            id,
            name: repo.name,
            slug: repo.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-'),
            author: repo.owner?.login || 'GitHub',
            description:
              repo.description ||
              (isEn
                ? 'Community Claude Code Skill repository.'
                : 'Repositori Skill Claude Code komunitas.'),
            sourceName: `GitHub · ${repo.full_name}`,
            sourceUrl: repo.html_url,
            rawSkillUrl: `https://raw.githubusercontent.com/${repo.full_name}/${branch}/SKILL.md`,
            repoFullName: repo.full_name,
            skillPath: 'SKILL.md',
            version: repo.updated_at?.slice(0, 10) || branch,
            compatibility: isEn
              ? 'Inspect SKILL.md before installing'
              : 'Periksa SKILL.md sebelum memasang',
          });
        }
      } else if (ghRes.status === 403 || ghRes.status === 429) {
        if (items.length === 0) {
          return res.status(429).json({
            error: isEn
              ? 'GitHub API rate limit reached for unauthenticated search. Refresh shortly or narrow your search keyword.'
              : 'Batas permintaan GitHub API tercapai untuk pencarian tanpa autentikasi. Muat ulang beberapa saat lagi atau persempit kata kunci pencarian.',
          });
        }
      }

      const payload = {
        items,
        page,
        hasMore,
        totalCount,
        source: isEn
          ? 'GitHub API · anthropics/skills & repositories'
          : 'GitHub API · anthropics/skills & repositori',
        fetchedAt: '',
      };
      const fetchedAt = setCached(cacheKey, payload);
      return res.json({ ...payload, fetchedAt, cached: false });
    } catch (err) {
      return res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : isEn
              ? 'Failed to reach online Skills discovery sources.'
              : 'Gagal menjangkau sumber penemuan Skills online.',
      });
    }
  });

  // Fetch & validate a remote SKILL.md from an approved GitHub raw URL
  router.get('/skill-detail', async (req, res) => {
    const isEn = req.query.lang === 'en';
    const rawUrl = String(req.query.rawUrl || '').trim();
    const check = validateSafeDiscoveryUrl(
      rawUrl,
      new Set(['raw.githubusercontent.com'])
    );
    if (!check.valid) {
      return res.status(400).json({ error: check.error });
    }

    try {
      const resp = await safeFetchExternal(check.url.toString(), {
        allowedHosts: new Set(['raw.githubusercontent.com']),
        maxBytes: 256 * 1024,
      });

      if (resp.status !== 200) {
        return res.status(resp.status === 404 ? 404 : 502).json({
          error:
            resp.status === 404
              ? isEn
                ? 'SKILL.md was not found at the root path of this repository. Open the repository URL to inspect subpaths.'
                : 'SKILL.md tidak ditemukan di path root repositori ini. Buka URL repositori untuk memeriksa subpath.'
              : isEn
                ? `Remote source returned HTTP ${resp.status}.`
                : `Sumber jarak jauh mengembalikan HTTP ${resp.status}.`,
        });
      }

      const { frontmatter, body } = stripFrontmatter(resp.text);
      const validFrontmatter =
        typeof frontmatter.name === 'string' &&
        typeof frontmatter.description === 'string';

      return res.json({
        rawUrl: resp.finalUrl,
        content: resp.text,
        frontmatter,
        instructionsPreview: body.slice(0, 1200),
        validStructure: validFrontmatter && body.length > 0,
        validationNote: validFrontmatter
          ? isEn
            ? 'Valid YAML frontmatter (name + description) and markdown instructions detected.'
            : 'Frontmatter YAML valid (name + description) dan instruksi markdown terdeteksi.'
          : isEn
            ? 'Required YAML frontmatter fields are incomplete (name / description) — review before installing.'
            : 'Kolom frontmatter YAML yang diperlukan tidak lengkap (name / description) — tinjau sebelum memasang.',
      });
    } catch (err) {
      return res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : isEn
              ? 'Failed to inspect remote SKILL.md.'
              : 'Gagal memeriksa SKILL.md jarak jauh.',
      });
    }
  });

  // 2. Online Plugins Discovery (anthropics/claude-code plugins + GitHub)
  router.get('/plugins', async (req, res) => {
    const isEn = req.query.lang === 'en';
    const query = String(req.query.q || '').trim();
    const category = String(req.query.category || 'all').trim();
    const perPage = 20;
    const maxPages = 50; // GitHub Search REST API caps at 1,000 results (50 * 20)
    const page = Math.max(1, Math.min(maxPages, Number(req.query.page || 1) || 1));
    const refresh = req.query.refresh === '1';
    const cacheKey = `plugins:${isEn ? 'en' : 'id'}:${query.toLowerCase()}:${category}:p${page}`;

    const cached = getCached<Record<string, unknown>>(cacheKey, refresh);
    if (cached.hit && cached.data) {
      return res.json({
        ...cached.data,
        cached: true,
        cachedAt: cached.fetchedAt,
      });
    }

    try {
      const items: Array<{
        id: string;
        name: string;
        pluginRef: string;
        author: string;
        category: 'Official' | 'Community';
        description: string;
        sourceName: string;
        sourceUrl: string;
        docsUrl: string;
        version: string;
        compatibility: string;
        dependencies: string[];
        marketplaceRequired?: string;
        installCommand: string;
      }> = [];
      const seenIds = new Set<string>();

      if (page === 1 && (category === 'all' || category === 'Official')) {
        try {
          const officialRes = await safeFetchExternal(
            'https://api.github.com/repos/anthropics/claude-plugins-official/contents/plugins',
            { headers: githubHeaders(), maxBytes: 384 * 1024 }
          );
          if (officialRes.status === 200) {
            const entries = JSON.parse(officialRes.text) as Array<{
              name: string;
              type: string;
              html_url: string;
            }>;
            const dirs = entries.filter(
              (e) =>
                e.type === 'dir' &&
                (!query || e.name.toLowerCase().includes(query.toLowerCase()))
            );
            for (const dir of dirs) {
              const id = `official-plugin:${dir.name}`;
              if (seenIds.has(id)) continue;
              seenIds.add(id);
              items.push({
                id,
                name: dir.name,
                pluginRef: `${dir.name}@claude-plugins-official`,
                author: isEn ? 'Anthropic (Official)' : 'Anthropic (Resmi)',
                category: 'Official',
                description: isEn
                  ? `Official Claude Code Plugin "${dir.name}" from anthropics/claude-plugins-official.`
                  : `Plugin Claude Code resmi "${dir.name}" dari anthropics/claude-plugins-official.`,
                sourceName: 'GitHub · anthropics/claude-plugins-official',
                sourceUrl: dir.html_url,
                docsUrl: `${dir.html_url}/README.md`,
                version: 'main',
                compatibility: isEn ? 'Native Claude Code CLI plugin' : 'Plugin bawaan Claude Code CLI',
                dependencies: ['Claude Code CLI'],
                marketplaceRequired: 'anthropics/claude-plugins-official',
                installCommand: `claude plugin install ${dir.name}@claude-plugins-official`,
              });
            }
          }
        } catch {
          // Continue to GitHub search
        }
      }

      if (category === 'all' || category === 'Community') {
        const searchQ = query
          ? `${query} "claude-code" plugin`
          : 'claude-code-plugin OR ".claude-plugin"';
        const ghUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(
          searchQ
        )}&sort=stars&order=desc&page=${page}&per_page=${perPage}`;

        const ghRes = await safeFetchExternal(ghUrl, {
          headers: githubHeaders(),
          maxBytes: 512 * 1024,
        });

        if (ghRes.status === 200) {
          const parsed = JSON.parse(ghRes.text) as {
            total_count: number;
            items: Array<{
              full_name: string;
              name: string;
              owner: { login: string };
              description: string | null;
              html_url: string;
              updated_at: string;
            }>;
          };
          const ghItems = parsed.items || [];

          for (const repo of ghItems) {
            if (
              repo.full_name === 'anthropics/claude-code' ||
              repo.full_name === 'anthropics/claude-plugins-official'
            ) {
              continue;
            }
            const id = `community-plugin:${repo.full_name}`;
            if (seenIds.has(id)) continue;
            seenIds.add(id);
            items.push({
              id,
              name: repo.name,
              pluginRef: repo.full_name,
              author: repo.owner?.login || (isEn ? 'Community' : 'Komunitas'),
              category: 'Community',
              description:
                repo.description ||
                (isEn
                  ? 'Community Claude Code plugin repository. Review source & hooks before approving.'
                  : 'Repositori plugin Claude Code komunitas. Tinjau kode sumber & hook sebelum menyetujui.'),
              sourceName: `GitHub · ${repo.full_name}`,
              sourceUrl: repo.html_url,
              docsUrl: `${repo.html_url}#readme`,
              version: repo.updated_at?.slice(0, 10) || 'latest',
              compatibility: isEn
                ? 'Requires marketplace inspection'
                : 'Memerlukan inspeksi marketplace',
              dependencies: [isEn ? 'External Marketplace Review' : 'Tinjauan Marketplace Eksternal'],
              marketplaceRequired: repo.full_name,
              installCommand: `claude plugin marketplace add ${repo.full_name}`,
            });
          }

          const maxAvailable = Math.min(parsed.total_count || 0, 1000);
          const hasMore = ghItems.length > 0 && page < maxPages && page * perPage < maxAvailable;

          const payload = {
            items,
            page,
            hasMore,
            totalCount: Math.max(items.length, parsed.total_count || 0),
            source: isEn
              ? 'GitHub API · anthropics/claude-code & community plugins'
              : 'GitHub API · anthropics/claude-code & plugin komunitas',
            fetchedAt: '',
          };
          const fetchedAt = setCached(cacheKey, payload);
          return res.json({ ...payload, fetchedAt, cached: false });
        } else if ((ghRes.status === 403 || ghRes.status === 429) && items.length === 0) {
          return res.status(429).json({
            error: isEn
              ? 'GitHub API rate limit reached for unauthenticated search. Refresh shortly or narrow your search.'
              : 'Batas permintaan GitHub API tercapai untuk pencarian tanpa autentikasi. Muat ulang beberapa saat lagi atau persempit pencarian.',
          });
        }
      }

      const payload = {
        items,
        page,
        hasMore: false,
        totalCount: items.length,
        source: 'GitHub API · anthropics/claude-code',
        fetchedAt: '',
      };
      const fetchedAt = setCached(cacheKey, payload);
      return res.json({ ...payload, fetchedAt, cached: false });
    } catch (err) {
      return res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : isEn
              ? 'Failed to query online plugin catalog.'
              : 'Gagal memuat katalog plugin online.',
      });
    }
  });

  // 3. Online MCP Discovery (Official MCP Registry API v0)
  router.get('/mcp', async (req, res) => {
    const isEn = req.query.lang === 'en';
    const query = String(req.query.q || '').trim();
    const transportFilter = String(req.query.transport || 'all').trim();
    const cursor = String(req.query.cursor || '').trim();
    const refresh = req.query.refresh === '1';
    const cacheKey = `mcp:${isEn ? 'en' : 'id'}:${query.toLowerCase()}:${transportFilter}:${cursor}`;

    const cached = getCached<Record<string, unknown>>(cacheKey, refresh);
    if (cached.hit && cached.data) {
      return res.json({
        ...cached.data,
        cached: true,
        cachedAt: cached.fetchedAt,
      });
    }

    try {
      const params = new URLSearchParams({ limit: '24' });
      if (query) params.set('search', query);
      if (cursor) params.set('cursor', cursor);

      const registryUrl = `https://registry.modelcontextprotocol.io/v0/servers?${params.toString()}`;
      const regRes = await safeFetchExternal(registryUrl, { maxBytes: 512 * 1024 });

      if (regRes.status !== 200) {
        return res.status(502).json({
          error: isEn
            ? `Official MCP Registry responded with HTTP ${regRes.status}.`
            : `Registri MCP Resmi merespons dengan HTTP ${regRes.status}.`,
        });
      }

      const parsed = JSON.parse(regRes.text) as {
        servers?: Array<{
          server?: {
            name?: string;
            title?: string;
            description?: string;
            version?: string;
            websiteUrl?: string;
            repository?: { url?: string };
            remotes?: Array<{ type?: string; url?: string }>;
            packages?: Array<{
              registryType?: string;
              identifier?: string;
              transport?: { type?: string };
              environmentVariables?: Array<{ name?: string; isRequired?: boolean }>;
            }>;
          };
        }>;
        metadata?: { nextCursor?: string; count?: number };
      };

      const deduped = new Map<string, {
        id: string;
        name: string;
        title: string;
        description: string;
        version: string;
        transport: 'http' | 'stdio' | 'sse';
        remoteUrl: string;
        suggestedCommand: string;
        suggestedArgs: string[];
        requiredEnvVars: string[];
        repositoryUrl: string;
        docsUrl: string;
        sourceName: string;
        compatibility: string;
        isLatest: boolean;
      }>();

      for (const entry of parsed.servers || []) {
        const srv = entry.server;
        if (!srv?.name) continue;
        const remote = srv.remotes?.[0];
        const pkg = srv.packages?.[0];
        const transport: 'http' | 'stdio' | 'sse' =
          remote?.type === 'sse'
            ? 'sse'
            : remote?.url
              ? 'http'
              : 'stdio';

        if (transportFilter !== 'all' && transport !== transportFilter) {
          continue;
        }

        const suggestedCommand =
          pkg?.registryType === 'npm' && pkg.identifier
            ? 'npx'
            : pkg?.registryType === 'pypi' && pkg.identifier
              ? 'uvx'
              : '';

        const suggestedArgs =
          pkg?.registryType === 'npm' && pkg.identifier
            ? ['-y', pkg.identifier]
            : pkg?.registryType === 'pypi' && pkg.identifier
              ? [pkg.identifier]
              : [];

        const envNames = (pkg?.environmentVariables || [])
          .map((e) => e.name)
          .filter((n): n is string => Boolean(n));

        const version = srv.version || 'latest';
        const isLatest = Boolean(
          (entry as { _meta?: Record<string, { isLatest?: boolean }> })._meta?.[
            'io.modelcontextprotocol.registry/official'
          ]?.isLatest
        );

        const existing = deduped.get(srv.name);
        if (!existing || isLatest || (!existing.isLatest && version > existing.version)) {
          deduped.set(srv.name, {
            id: `${srv.name}@${version}`,
            name: srv.name,
            title: srv.title || srv.name,
            description:
              srv.description ||
              (isEn ? 'Verified MCP Registry server.' : 'Server Registri MCP terverifikasi.'),
            version,
            transport,
            remoteUrl: remote?.url || '',
            suggestedCommand,
            suggestedArgs,
            requiredEnvVars: envNames,
            repositoryUrl: srv.repository?.url || '',
            docsUrl:
              srv.websiteUrl ||
              srv.repository?.url ||
              'https://registry.modelcontextprotocol.io',
            sourceName: isEn ? 'Official MCP Registry' : 'Registri MCP Resmi',
            compatibility:
              transport === 'stdio' && suggestedCommand
                ? (isEn ? `Local stdio (${suggestedCommand})` : `stdio lokal (${suggestedCommand})`)
                : remote?.url
                  ? (isEn ? `Remote ${transport.toUpperCase()}` : `${transport.toUpperCase()} jarak jauh`)
                  : (isEn ? 'Inspect server docs' : 'Periksa dokumentasi server'),
            isLatest,
          });
        }
      }

      const items = Array.from(deduped.values()).map(({ isLatest: _unused, ...rest }) => rest);
      const rawNextCursor = parsed.metadata?.nextCursor ? String(parsed.metadata.nextCursor).trim() : '';
      const safeNextCursor =
        rawNextCursor && rawNextCursor !== cursor && (parsed.servers || []).length > 0
          ? rawNextCursor
          : null;

      const payload = {
        items,
        nextCursor: safeNextCursor,
        totalCount: parsed.metadata?.count || items.length,
        source: isEn
          ? 'Official MCP Registry (registry.modelcontextprotocol.io)'
          : 'Registri MCP Resmi (registry.modelcontextprotocol.io)',
        fetchedAt: '',
      };
      const fetchedAt = setCached(cacheKey, payload);
      return res.json({ ...payload, fetchedAt, cached: false });
    } catch (err) {
      return res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : isEn
              ? 'Failed to reach Official MCP Registry.'
              : 'Gagal menjangkau Registri MCP Resmi.',
      });
    }
  });

  // 4. Safe Documentation Fetcher (strictly allowlisted HTTPS hosts)
  router.get('/doc', async (req, res) => {
    const isEn = req.query.lang === 'en';
    const rawUrl = String(req.query.url || '').trim();
    const check = validateSafeDiscoveryUrl(rawUrl, ALLOWED_DISCOVERY_HOSTS);
    if (!check.valid) {
      return res.status(400).json({ error: check.error });
    }
    try {
      const resp = await safeFetchExternal(check.url.toString(), {
        maxBytes: 256 * 1024,
      });
      return res.json({
        url: resp.finalUrl,
        status: resp.status,
        contentType: resp.contentType,
        text: resp.text.slice(0, 12000),
      });
    } catch (err) {
      return res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : isEn
              ? 'Failed to load documentation.'
              : 'Gagal memuat dokumentasi.',
      });
    }
  });

  return router;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  app.use('/api/discovery', createDiscoveryRouter());

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`APL-CC Studio Server listening on http://0.0.0.0:${PORT}`);
  });
}

// Start HTTP server only when executed directly (allows unit testing createDiscoveryRouter cleanly)
if (process.argv[1] && process.argv[1].endsWith('server.ts')) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
