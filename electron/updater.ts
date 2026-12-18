export interface UpdateCheckResult {
  ok: boolean;
  currentVersion: string;
  latestVersion?: string;
  updateAvailable?: boolean;
  isPrerelease?: boolean;
  prereleaseSkipped?: boolean;
  releaseUrl?: string;
  releaseNotes?: string;
  publishedAt?: string;
  error?: string;
}

export const DEFAULT_UPDATE_REPO = 'wignyabobi-netizen/APL-CC-V4';

export function compareSemver(a: string, b: string): number {
  const clean = (v: string) => {
    const raw = String(v || '0').trim().replace(/^v/i, '');
    const [core, pre] = raw.split('-', 2);
    const nums = core.split('.').map((n) => Number.parseInt(n, 10) || 0);
    return { nums, pre: pre || '' };
  };
  const pa = clean(a);
  const pb = clean(b);
  const len = Math.max(pa.nums.length, pb.nums.length, 3);
  for (let i = 0; i < len; i += 1) {
    const diff = (pa.nums[i] || 0) - (pb.nums[i] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && !pb.pre) return -1;
  if (pa.pre !== pb.pre) return pa.pre > pb.pre ? 1 : -1;
  return 0;
}

/**
 * Checks GitHub Releases over HTTPS only when explicitly requested by the user.
 * Never downloads installers silently or modifies the user's Claude Code CLI.
 */
export async function checkGithubReleaseUpdate(options: {
  currentVersion: string;
  repo?: string;
  includePrerelease?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<UpdateCheckResult> {
  const currentVersion = options.currentVersion || '3.0.0';
  const repo = options.repo || DEFAULT_UPDATE_REPO;
  const includePrerelease = Boolean(options.includePrerelease);
  const timeoutMs = options.timeoutMs ?? 6000;
  const fetchFn = options.fetchImpl ?? fetch;

  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    return { ok: false, currentVersion, error: 'Invalid repository slug.' };
  }

  const endpoint = `https://api.github.com/repos/${repo}/releases/latest`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchFn(endpoint, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `APL-CC-V4/${currentVersion}`,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, currentVersion, error: `GitHub API returned HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      tag_name?: string;
      html_url?: string;
      body?: string;
      published_at?: string;
      prerelease?: boolean;
      draft?: boolean;
    };
    if (data.draft) {
      return { ok: false, currentVersion, error: 'Latest release is a draft.' };
    }
    const latestVersion = String(data.tag_name || '').trim().replace(/^v/i, '');
    if (!latestVersion) {
      return { ok: false, currentVersion, error: 'Latest release tag missing.' };
    }
    const isPrerelease = Boolean(data.prerelease || /-/.test(latestVersion));
    const expectedRepoPrefix = `https://github.com/${repo}/`;
    const releaseUrl =
      typeof data.html_url === 'string' && data.html_url.startsWith(expectedRepoPrefix)
        ? data.html_url
        : `https://github.com/${repo}/releases`;

    const newer = compareSemver(latestVersion, currentVersion) > 0;
    const prereleaseSkipped = Boolean(isPrerelease && !includePrerelease);

    return {
      ok: true,
      currentVersion,
      latestVersion,
      updateAvailable: prereleaseSkipped ? false : newer,
      isPrerelease,
      prereleaseSkipped,
      releaseUrl,
      releaseNotes: typeof data.body === 'string' ? data.body.slice(0, 4000) : '',
      publishedAt: typeof data.published_at === 'string' ? data.published_at : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      currentVersion,
      error: err instanceof Error ? err.message : 'Update check failed.',
    };
  } finally {
    clearTimeout(timer);
  }
}
