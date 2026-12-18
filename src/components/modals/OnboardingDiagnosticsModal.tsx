import React, { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  CircleDashed,
  Download,
  HelpCircle,
  MinusCircle,
  RefreshCw,
  Settings,
  XCircle,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { getDesktopApi } from '../../types/desktop';
import type { DiagnosticCheckStatus } from '../../types/studio';
import { Modal } from '../ui/Modal';
import { MotionButton } from '../ui/MotionButton';

interface CheckRow {
  id: string;
  label: string;
  status: DiagnosticCheckStatus;
  detail: string;
}

const APP_VERSION_FALLBACK = '3.0.0';

function checkLocalStorageWritable(): boolean {
  try {
    const probeKey = '__apl_cc_diag_probe__';
    window.localStorage.setItem(probeKey, '1');
    const val = window.localStorage.getItem(probeKey);
    window.localStorage.removeItem(probeKey);
    return val === '1';
  } catch {
    return false;
  }
}

export const OnboardingDiagnosticsModal: React.FC = () => {
  const {
    language,
    diagnosticsModalOpen,
    setDiagnosticsModalOpen,
    dismissOnboarding,
    diagnosticsReport,
    diagnosticsLoading,
    refreshDiagnostics,
    downloadRedactedLogs,
    bridgeStatus,
    bridgeAuthError,
    bridgeError,
    claudeCliAvailable,
    claudeCliVersion,
    claudeCliPath,
    claudeCliAuthConfigured,
    settings,
    cliModelState,
    providerCompatibility,
    effectiveWorkspacePath,
    setActiveTab,
    testLocalBridge,
  } = useStudio();

  const isEn = language === 'en';
  const desktop = getDesktopApi();
  const [safeStorageStatus, setSafeStorageStatus] = useState<{
    available: boolean;
    backend: string | null;
    error?: string | null;
  } | null>(null);
  const [bridgeSafeStorageErr, setBridgeSafeStorageErr] = useState<string | null>(null);

  useEffect(() => {
    if (!diagnosticsModalOpen) return;
    void refreshDiagnostics();
    if (desktop) {
      void desktop.secrets
        .getStatus()
        .then((s) => setSafeStorageStatus(s))
        .catch(() => setSafeStorageStatus(null));
      void desktop.bridge
        .getInfo()
        .then((info) => setBridgeSafeStorageErr(info.authError || null))
        .catch(() => setBridgeSafeStorageErr(null));
    }
  }, [desktop, diagnosticsModalOpen, refreshDiagnostics]);

  const bridgeConnected = bridgeStatus === 'connected';
  const bridgeUntested = bridgeStatus === 'untested';
  const cliFound = diagnosticsReport?.cli.available ?? claudeCliAvailable;
  const cliPath = diagnosticsReport?.cli.executablePath ?? claudeCliPath;
  const cliVer = diagnosticsReport?.cli.version ?? claudeCliVersion;
  const cliAuth = diagnosticsReport?.cliAuth.configured ?? claudeCliAuthConfigured;
  const wsValid = diagnosticsReport?.workspace.valid;
  const wsReadable = diagnosticsReport?.workspace.readable;
  const wsWritable = diagnosticsReport?.workspace.writable;
  const wsResolved = diagnosticsReport?.workspace.resolved ?? effectiveWorkspacePath;
  const observedModel = diagnosticsReport?.observedModel ?? cliModelState.runtimeObservedModel;
  const activeModel =
    observedModel ?? diagnosticsReport?.activeModel ?? cliModelState.activeModel ?? settings.primaryModel;
  const effortVal =
    diagnosticsReport?.effortLevel ?? cliModelState.effortLevelEnv ?? settings.effortLevel;
  const ultraInfo = diagnosticsReport?.ultraCode;
  const ultraConfigured =
    ultraInfo?.configured ??
    diagnosticsReport?.ultraCodeActive ??
    (cliModelState.ultraCodeActive || settings.effortLevel === 'max');
  const ultraRuntimeVerified = Boolean(ultraInfo?.runtimeVerified);
  const storageWritable = checkLocalStorageWritable();

  const statusLabels: Record<DiagnosticCheckStatus, { text: string; cls: string }> = {
    ok: {
      text: isEn ? 'Passed' : 'Berhasil',
      cls: 'text-[#5CE0D2] border-[#20B8A8]/40 bg-[#0F1E1C]',
    },
    fail: {
      text: isEn ? 'Failed' : 'Gagal',
      cls: 'text-[#FCA5A5] border-[#6E2727] bg-[#241313]',
    },
    untested: {
      text: isEn ? 'Untested' : 'Belum diperiksa',
      cls: 'text-[#9C9CA8] border-[#343444] bg-[#18181E]',
    },
    unavailable: {
      text: isEn ? 'Unavailable' : 'Tidak tersedia',
      cls: 'text-[#FFB074] border-[#FF7A1A]/40 bg-[#1A1614]',
    },
    unverified: {
      text: isEn ? 'Unverified' : 'Tidak dapat diverifikasi',
      cls: 'text-[#C4B5FD] border-[#8B78E6]/40 bg-[#171524]',
    },
  };

  const safeStorageErrorText = safeStorageStatus?.error || bridgeSafeStorageErr || null;
  const safeStorageDiagStatus: DiagnosticCheckStatus = !desktop
    ? 'unavailable'
    : !safeStorageStatus
      ? 'untested'
      : safeStorageStatus.available && !safeStorageErrorText
        ? 'ok'
        : 'fail';

  const rows: CheckRow[] = [
    {
      id: 'runtime',
      label: isEn ? '1. Application Runtime' : '1. Runtime Aplikasi',
      status: 'ok',
      detail: desktop
        ? `Electron Desktop (${desktop.platform})`
        : isEn
          ? 'Browser Web Workspace (no desktop OS shell)'
          : 'Workspace Web Browser (tanpa shell desktop OS)',
    },
    {
      id: 'bridge',
      label: isEn ? '2. Local Bridge Service' : '2. Layanan Local Bridge',
      status: bridgeUntested ? 'untested' : bridgeConnected ? 'ok' : 'fail',
      detail: bridgeConnected
        ? `${settings.localBridgeUrl} (${diagnosticsReport ? `${diagnosticsReport.host}:${diagnosticsReport.port}` : 'HTTP OK'})`
        : bridgeUntested
          ? isEn
            ? 'Not checked yet — click Recheck'
            : 'Belum diperiksa — klik Periksa Ulang'
          : bridgeError ||
            (isEn
              ? `Offline — start Local Bridge at ${settings.localBridgeUrl}`
              : `Terputus — jalankan Local Bridge di ${settings.localBridgeUrl}`),
    },
    {
      id: 'bridge-auth',
      label: isEn ? '3. Bridge Token Authentication' : '3. Autentikasi Token Bridge',
      status: bridgeAuthError
        ? 'fail'
        : bridgeConnected && diagnosticsReport?.tokenConfigured
          ? 'ok'
          : bridgeUntested
            ? 'untested'
            : settings.bridgeToken
              ? 'unverified'
              : 'fail',
      detail: bridgeAuthError
        ? isEn
          ? 'Token rejected (401). Check Settings or restart Bridge.'
          : 'Token ditolak (401). Periksa Pengaturan atau restart Bridge.'
        : diagnosticsReport?.tokenMask
          ? `${diagnosticsReport.tokenMask} (${isEn ? 'session token active' : 'token sesi aktif'})`
          : settings.bridgeToken
            ? isEn
              ? 'Token present in memory; awaiting Bridge verification'
              : 'Token tersedia di memori; menunggu verifikasi Bridge'
            : isEn
              ? 'No Bridge token available'
              : 'Token Bridge tidak tersedia',
    },
    {
      id: 'safe-storage',
      label: isEn ? '4. OS Secret Storage (safeStorage)' : '4. Penyimpanan Rahasia OS (safeStorage)',
      status: safeStorageDiagStatus,
      detail: !desktop
        ? isEn
          ? 'Browser mode: memory-only secrets (OS safeStorage requires Electron Desktop)'
          : 'Mode browser: rahasia memori-saja (OS safeStorage hanya tersedia di Desktop Electron)'
        : !safeStorageStatus
          ? isEn
            ? 'Checking Electron safeStorage status...'
            : 'Memeriksa status Electron safeStorage...'
          : safeStorageErrorText
            ? safeStorageErrorText
            : safeStorageStatus.available
              ? `OS safeStorage (${safeStorageStatus.backend || 'active'})`
              : isEn
                ? `OS encryption unavailable (${safeStorageStatus.backend || 'none'}) — plaintext fallback blocked`
                : `Enkripsi OS tidak tersedia (${safeStorageStatus.backend || 'none'}) — fallback plaintext ditolak`,
    },
    {
      id: 'cli-discovery',
      label: isEn ? '5. Claude CLI Discovery' : '5. Penemuan Claude Code CLI',
      status: bridgeUntested
        ? 'untested'
        : !bridgeConnected
          ? 'unavailable'
          : cliFound
            ? 'ok'
            : 'fail',
      detail: !bridgeConnected
        ? isEn
          ? 'Requires active Local Bridge connection'
          : 'Memerlukan koneksi Local Bridge aktif'
        : cliFound
          ? `${cliPath || 'claude'} (${diagnosticsReport?.cli.kind || 'detected'})`
          : diagnosticsReport?.cli.error ||
            (isEn
              ? 'Claude Code CLI binary not found in PATH or CLAUDE_CLI_PATH'
              : 'Binary Claude Code CLI tidak ditemukan di PATH atau CLAUDE_CLI_PATH'),
    },
    {
      id: 'cli-version',
      label: isEn ? '6. Claude CLI Version (--version)' : '6. Versi Claude CLI (--version)',
      status: bridgeUntested
        ? 'untested'
        : !bridgeConnected || !cliFound
          ? 'unavailable'
          : cliVer
            ? 'ok'
            : 'unverified',
      detail: cliVer
        ? cliVer
        : isEn
          ? 'Unavailable until Claude CLI binary is found'
          : 'Tidak tersedia sebelum binary Claude CLI ditemukan',
    },
    {
      id: 'cli-auth',
      label: isEn ? '7. Claude CLI Authentication' : '7. Autentikasi Claude CLI',
      status: bridgeUntested
        ? 'untested'
        : !bridgeConnected
          ? 'unavailable'
          : cliAuth === true
            ? 'ok'
            : 'unverified',
      detail: !bridgeConnected
        ? isEn
          ? 'Requires Local Bridge'
          : 'Memerlukan Local Bridge'
        : cliAuth === true
          ? `${isEn ? 'Detected' : 'Terdeteksi'} (${diagnosticsReport?.cliAuth.method || 'credentials'})`
          : isEn
            ? 'Credentials not confirmed from ~/.claude or env; verify by running a prompt or "claude" in terminal.'
            : 'Kredensial belum terkonfirmasi di ~/.claude atau env; verifikasi dengan mengirim prompt atau menjalankan "claude".',
    },
    {
      id: 'workspace-dir',
      label: isEn ? '8. Workspace Directory' : '8. Direktori Workspace',
      status: bridgeUntested
        ? 'untested'
        : !bridgeConnected
          ? 'unavailable'
          : wsValid === true
            ? 'ok'
            : wsValid === false
              ? 'fail'
              : 'unverified',
      detail: !bridgeConnected
        ? wsResolved || (isEn ? 'Waiting for Bridge' : 'Menunggu Bridge')
        : wsValid === false
          ? diagnosticsReport?.workspace.error || (isEn ? 'Invalid workspace path' : 'Jalur workspace tidak valid')
          : wsResolved || (isEn ? 'No workspace resolved' : 'Workspace belum dipilih'),
    },
    {
      id: 'workspace-access',
      label: isEn ? '9. Workspace Read/Write Access' : '9. Akses Baca/Tulis Workspace',
      status: bridgeUntested
        ? 'untested'
        : !bridgeConnected || !wsValid
          ? 'unavailable'
          : wsReadable && wsWritable
            ? 'ok'
            : wsReadable === false
              ? 'fail'
              : 'unverified',
      detail: !bridgeConnected || !wsValid
        ? isEn
          ? 'Unavailable without a valid workspace and Bridge'
          : 'Tidak tersedia tanpa workspace valid dan Bridge'
        : typeof wsReadable === 'boolean'
          ? `${isEn ? 'Read' : 'Baca'}: ${wsReadable ? 'OK' : 'NO'} · ${isEn ? 'Write' : 'Tulis'}: ${wsWritable ? 'OK' : 'NO'}`
          : isEn
            ? 'Access flags not returned by Bridge'
            : 'Status akses tidak dilaporkan Bridge',
    },
    {
      id: 'actual-model',
      label: isEn ? '10. Active / Observed Model' : '10. Model Aktif / Teramati',
      status: bridgeUntested
        ? 'untested'
        : observedModel
          ? 'ok'
          : activeModel
            ? 'unverified'
            : 'unverified',
      detail: observedModel
        ? `${observedModel} (${isEn ? 'verified from live CLI event' : 'terverifikasi dari event CLI langsung'})`
        : activeModel
          ? `${activeModel} (${isEn ? 'configured, not yet observed in runtime event' : 'terkonfigurasi, belum diamati di runtime'})`
          : isEn
            ? 'CLI default model used — exact model id cannot be verified without running a session.'
            : 'Default CLI digunakan — ID model aktual tidak dapat diverifikasi sebelum sesi dijalankan.',
    },
    {
      id: 'effort-level',
      label: isEn ? '11. Effort Level Policy' : '11. Tingkat Penalaran (Effort)',
      status: (effortVal || 'max') === 'max' ? (bridgeConnected ? 'ok' : 'unverified') : 'unverified',
      detail: `CLAUDE_CODE_EFFORT_LEVEL=${effortVal || 'max'} (${
        isEn ? 'enforced per CLI run' : 'diterapkan pada setiap proses CLI'
      })`,
    },
    {
      id: 'ultracode',
      label: '12. UltraCode (env / settings / runtime)',
      status: bridgeUntested
        ? 'untested'
        : !bridgeConnected
          ? 'unavailable'
          : ultraRuntimeVerified
            ? 'ok'
            : ultraConfigured
              ? 'unverified'
              : 'fail',
      detail: !bridgeConnected
        ? isEn
          ? 'Requires Local Bridge'
          : 'Memerlukan Local Bridge'
        : ultraRuntimeVerified
          ? isEn
            ? `Verified at runtime (effort=${ultraInfo?.observedEffort || effortVal || 'max'})`
            : `Terverifikasi di runtime (effort=${ultraInfo?.observedEffort || effortVal || 'max'})`
          : ultraConfigured
            ? isEn
              ? `Configured (env=${ultraInfo?.detectedFromEnv ? 'yes' : 'no'}, settings=${ultraInfo?.detectedFromSettings ? 'yes' : 'no'}); runtime event pending first run`
              : `Terkonfigurasi (env=${ultraInfo?.detectedFromEnv ? 'ya' : 'tidak'}, settings=${ultraInfo?.detectedFromSettings ? 'ya' : 'tidak'}); verifikasi runtime menunggu sesi pertama`
            : isEn
              ? 'UltraCode (effort=max) not detected'
              : 'UltraCode (effort=max) tidak terdeteksi',
    },
    {
      id: 'gateway',
      label: isEn ? '13. FreeLLMAPI Gateway (Optional)' : '13. Gateway FreeLLMAPI (Opsional)',
      status:
        providerCompatibility === 'unconfigured'
          ? 'unavailable'
          : providerCompatibility === 'untested'
            ? 'untested'
            : providerCompatibility === 'compatible'
              ? 'ok'
              : 'fail',
      detail:
        providerCompatibility === 'unconfigured'
          ? isEn
            ? 'Not configured — using native Claude CLI auth directly'
            : 'Tidak dikonfigurasi — memakai autentikasi Claude CLI langsung'
          : providerCompatibility === 'compatible'
            ? `${settings.freeLlmApiUrl} (${isEn ? 'Anthropic compatible' : 'kompatibel Anthropic'})`
            : providerCompatibility === 'untested'
              ? `${settings.freeLlmApiUrl} (${isEn ? 'not evaluated yet' : 'belum diuji'})`
              : `${settings.freeLlmApiUrl} (${providerCompatibility})`,
    },
    {
      id: 'local-storage-health',
      label: isEn ? '14. Local Storage Health' : '14. Kesehatan Penyimpanan Lokal',
      status: storageWritable ? 'ok' : 'fail',
      detail: storageWritable
        ? isEn
          ? 'localStorage read/write probe OK (plaintext secrets excluded)'
          : 'Uji tulis/baca localStorage OK (rahasia plaintext dikecualikan)'
        : isEn
          ? 'localStorage write probe failed (quota full or blocked)'
          : 'Uji tulis localStorage gagal (kuota penuh atau diblokir)',
    },
    {
      id: 'app-version',
      label: isEn ? '15. Application Version' : '15. Versi Aplikasi',
      status: 'ok',
      detail: `APL-CC-V4 v${desktop?.appVersion || APP_VERSION_FALLBACK}`,
    },
  ];

  const handleClose = () => {
    setDiagnosticsModalOpen(false);
  };

  return (
    <Modal
      isOpen={diagnosticsModalOpen}
      onClose={handleClose}
      maxWidthClass="max-w-2xl"
      title={
        <span className="inline-flex items-center gap-2">
          <Activity className="w-4 h-4 text-[#20B8A8]" />
          <span>{isEn ? 'Setup & Connection Diagnostics' : 'Panduan Awal & Diagnostik Koneksi'}</span>
        </span>
      }
      subtitle={
        isEn
          ? 'APL-CC-V4 connects to one native Claude Code CLI through Local Bridge. Your ~/.claude config is never overwritten.'
          : 'APL-CC-V4 terhubung ke satu Claude Code CLI native melalui Local Bridge. Konfigurasi ~/.claude tidak pernah ditimpa.'
      }
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MotionButton
              type="button"
              variant="secondary"
              onClick={() => void downloadRedactedLogs()}
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isEn ? 'Export Redacted Logs' : 'Ekspor Log Aman'}</span>
            </MotionButton>
            <MotionButton
              type="button"
              variant="ghost"
              onClick={() => {
                setDiagnosticsModalOpen(false);
                setActiveTab('settings');
              }}
            >
              <Settings className="w-3.5 h-3.5" />
              <span>{isEn ? 'Settings' : 'Pengaturan'}</span>
            </MotionButton>
          </div>
          <div className="flex items-center gap-2">
            <MotionButton
              type="button"
              variant="teal"
              disabled={diagnosticsLoading}
              onClick={async () => {
                await testLocalBridge();
                await refreshDiagnostics();
              }}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${diagnosticsLoading ? 'animate-spin' : ''}`} />
              <span>{isEn ? 'Recheck' : 'Periksa Ulang'}</span>
            </MotionButton>
            <MotionButton type="button" variant="primary" onClick={dismissOnboarding}>
              <span>{isEn ? "Done · Don't show again" : 'Selesai · Jangan tampilkan lagi'}</span>
            </MotionButton>
          </div>
        </div>
      }
    >
      <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-1" data-testid="diagnostics-check-list">
        {rows.map((row) => {
          const badge = statusLabels[row.status];
          return (
            <div
              key={row.id}
              data-check-id={row.id}
              data-check-status={row.status}
              className="rounded-md bg-[#0B0B0D] border border-[#262630] px-3 py-2 flex items-start justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="text-xs font-medium text-[#F2F2F5]">{row.label}</div>
                <div className="text-[11px] font-mono text-[#9C9CA8] break-all mt-0.5">
                  {row.detail}
                </div>
              </div>
              <div className="shrink-0 flex items-center gap-1.5 mt-0.5">
                <span className={`px-2 py-0.5 rounded border text-[10px] font-medium ${badge.cls}`}>
                  {badge.text}
                </span>
                {row.status === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 text-[#20B8A8]" aria-label={badge.text} />
                ) : row.status === 'fail' ? (
                  <XCircle className="w-4 h-4 text-[#F87171]" aria-label={badge.text} />
                ) : row.status === 'unavailable' ? (
                  <MinusCircle className="w-4 h-4 text-[#FF7A1A]" aria-label={badge.text} />
                ) : row.status === 'unverified' ? (
                  <HelpCircle className="w-4 h-4 text-[#8B78E6]" aria-label={badge.text} />
                ) : (
                  <CircleDashed className="w-4 h-4 text-[#6E6E7C]" aria-label={badge.text} />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Modal>
  );
};
