import React, { useState } from 'react';
import { ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { DesktopUpdateCheckResult, getDesktopApi } from '../../types/desktop';
import { ClaudeLogo } from '../ui/ClaudeLogo';
import { Modal } from '../ui/Modal';
import { MotionButton } from '../ui/MotionButton';

const APP_VERSION = '3.0.0';
const REPO_URL = 'https://github.com/wignyabobi-netizen/APL-CC-V4';
const RELEASES_API = 'https://api.github.com/repos/wignyabobi-netizen/APL-CC-V4/releases/latest';

function isNewerVersion(current: string, candidate: string): boolean {
  const clean = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const a = clean(current);
  const b = clean(candidate);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    if ((b[i] || 0) > (a[i] || 0)) return true;
    if ((b[i] || 0) < (a[i] || 0)) return false;
  }
  return false;
}

export const AboutModal: React.FC = () => {
  const { language, aboutModalOpen, setAboutModalOpen, secretStorageMode } = useStudio();
  const isEn = language === 'en';
  const desktop = getDesktopApi();
  const version = desktop?.appVersion || APP_VERSION;

  const [checking, setChecking] = useState(false);
  const [updateResult, setUpdateResult] = useState<DesktopUpdateCheckResult | null>(null);

  const handleCheckUpdates = async () => {
    setChecking(true);
    setUpdateResult(null);
    try {
      if (desktop) {
        const res = await desktop.updater.checkForUpdates();
        setUpdateResult(res);
      } else {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 6000);
        try {
          const resp = await fetch(RELEASES_API, {
            headers: { Accept: 'application/vnd.github+json' },
            signal: controller.signal,
          });
          if (!resp.ok) {
            setUpdateResult({
              ok: false,
              currentVersion: version,
              error: `HTTP ${resp.status}`,
            });
            return;
          }
          const data = (await resp.json()) as {
            tag_name?: string;
            html_url?: string;
            published_at?: string;
            prerelease?: boolean;
            draft?: boolean;
          };
          if (data.draft) {
            setUpdateResult({
              ok: false,
              currentVersion: version,
              error: isEn ? 'Latest release is a draft.' : 'Rilis terbaru masih berstatus draft.',
            });
            return;
          }
          const latest = String(data.tag_name || '').replace(/^v/i, '');
          const isPrerelease = Boolean(data.prerelease || /-/.test(latest));
          const prereleaseSkipped = isPrerelease;
          setUpdateResult({
            ok: true,
            currentVersion: version,
            latestVersion: latest || version,
            updateAvailable: Boolean(!prereleaseSkipped && latest && isNewerVersion(version, latest)),
            isPrerelease,
            prereleaseSkipped,
            releaseUrl: data.html_url || `${REPO_URL}/releases`,
            publishedAt: data.published_at,
          });
        } finally {
          window.clearTimeout(timer);
        }
      }
    } catch (err) {
      setUpdateResult({
        ok: false,
        currentVersion: version,
        error: err instanceof Error ? err.message : 'Request failed',
      });
    } finally {
      setChecking(false);
    }
  };

  const openLink = (url: string) => {
    if (desktop) {
      void desktop.openExternal(url);
    }
  };

  return (
    <Modal
      isOpen={aboutModalOpen}
      onClose={() => setAboutModalOpen(false)}
      maxWidthClass="max-w-md"
      title={
        <span className="inline-flex items-center gap-2">
          <ClaudeLogo size={16} />
          <span>Claude Code Studio · APL-CC-V4</span>
        </span>
      }
      subtitle={`v${version} · ${desktop ? `Desktop (${desktop.platform})` : 'Web Workspace'}`}
      footer={
        <div className="w-full flex items-center justify-between gap-2">
          <MotionButton
            type="button"
            variant="secondary"
            disabled={checking}
            onClick={() => void handleCheckUpdates()}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            <span>{isEn ? 'Check for Updates' : 'Periksa Pembaruan'}</span>
          </MotionButton>
          <MotionButton type="button" variant="primary" onClick={() => setAboutModalOpen(false)}>
            <span>{isEn ? 'Close' : 'Tutup'}</span>
          </MotionButton>
        </div>
      }
    >
      <div className="space-y-3 text-xs text-[#9C9CA8]">
        <p className="leading-relaxed">
          {isEn
            ? 'Desktop and web interface for one native Claude Code CLI. Local Bridge handles communication and process lifecycle only — no secondary AI runtime or fake sessions.'
            : 'Antarmuka desktop dan web untuk satu Claude Code CLI native. Local Bridge hanya menangani komunikasi dan siklus proses — tanpa runtime AI kedua atau sesi palsu.'}
        </p>

        <div className="rounded-md bg-[#0B0B0D] border border-[#262630] p-3 space-y-1.5 text-[11px]">
          <div className="flex items-center justify-between">
            <span>{isEn ? 'Secret Storage' : 'Penyimpanan Rahasia'}</span>
            <span className="font-mono text-[#5CE0D2] inline-flex items-center gap-1">
              <ShieldCheck className="w-3 h-3" />
              {secretStorageMode === 'desktop-safe-storage'
                ? 'OS safeStorage'
                : isEn
                  ? 'Memory only'
                  : 'Memori saja'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>{isEn ? 'Effort / UltraCode' : 'Tingkat Penalaran / UltraCode'}</span>
            <span className="font-mono text-[#F2F2F5]">CLAUDE_CODE_EFFORT_LEVEL=max</span>
          </div>
          <div className="flex items-center justify-between">
            <span>{isEn ? 'Windows Installer Signing' : 'Penandatanganan Installer Windows'}</span>
            <span className="font-mono text-[#FFB074]">
              {isEn ? 'Unsigned (not configured)' : 'Belum dikonfigurasi'}
            </span>
          </div>
        </div>

        <p className="text-[11px] text-[#6E6E7C] leading-relaxed">
          {isEn
            ? 'Update checks contact GitHub Releases only when you click the button above. Updates are never installed silently and never modify your Claude Code CLI installation.'
            : 'Pemeriksaan pembaruan hanya menghubungi GitHub Releases saat Anda menekan tombol di atas. Pembaruan tidak pernah dipasang otomatis dan tidak mengubah instalasi Claude Code CLI Anda.'}
        </p>

        {updateResult && (
          <div
            className={`rounded-md border p-2.5 text-[11px] ${
              !updateResult.ok
                ? 'bg-[#241313] border-[#6E2727] text-[#FCA5A5]'
                : updateResult.updateAvailable
                  ? 'bg-[#1A1614] border-[#FF7A1A]/50 text-[#FFB074]'
                  : 'bg-[#0F1E1C] border-[#20B8A8]/40 text-[#5CE0D2]'
            }`}
          >
            {!updateResult.ok ? (
              <span>
                {isEn
                  ? `Could not check updates: ${updateResult.error}`
                  : `Gagal memeriksa pembaruan: ${updateResult.error}`}
              </span>
            ) : updateResult.updateAvailable ? (
              <div className="flex items-center justify-between gap-2">
                <span>
                  {isEn
                    ? `Version ${updateResult.latestVersion} is available.`
                    : `Versi ${updateResult.latestVersion} tersedia.`}
                </span>
                {updateResult.releaseUrl &&
                  (desktop ? (
                    <button
                      type="button"
                      onClick={() => openLink(updateResult.releaseUrl!)}
                      className="underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>{isEn ? 'Open release' : 'Buka rilis'}</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  ) : (
                    <a
                      href={updateResult.releaseUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline inline-flex items-center gap-1"
                    >
                      <span>{isEn ? 'Open release' : 'Buka rilis'}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  ))}
              </div>
            ) : (
              <div className="space-y-1">
                <span>
                  {isEn
                    ? `You are on the latest stable version (${updateResult.currentVersion}).`
                    : `Anda sudah menggunakan versi stabil terbaru (${updateResult.currentVersion}).`}
                </span>
                {updateResult.prereleaseSkipped && updateResult.latestVersion && (
                  <div className="text-[10px] text-[#9C9CA8]">
                    {isEn
                      ? `Pre-release ${updateResult.latestVersion} was skipped.`
                      : `Pra-rilis ${updateResult.latestVersion} dilewati.`}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div className="pt-1">
          {desktop ? (
            <button
              type="button"
              onClick={() => openLink(REPO_URL)}
              className="inline-flex items-center gap-1 text-[11px] text-[#9C9CA8] hover:text-[#F2F2F5] underline cursor-pointer"
            >
              <span>{isEn ? 'GitHub Repository' : 'Repositori GitHub'}</span>
              <ExternalLink className="w-3 h-3" />
            </button>
          ) : (
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] text-[#9C9CA8] hover:text-[#F2F2F5] underline"
            >
              <span>{isEn ? 'GitHub Repository' : 'Repositori GitHub'}</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      </div>
    </Modal>
  );
};
