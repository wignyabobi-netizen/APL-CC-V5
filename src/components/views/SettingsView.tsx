import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  Eye,
  EyeOff,
  FolderGit2,
  Globe,
  Info,
  KeyRound,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  Shield,
  ShieldCheck,
  Terminal,
  Upload,
  XCircle,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { CLAUDE_CODE_MODES, EFFORT_LEVELS } from '../../data/mockStudioData';
import { getDesktopApi } from '../../types/desktop';
import { AppLanguage, EffortLevel, PermissionMode } from '../../types/studio';
import {
  buildStudioBackupBundle,
  parseStudioBackupBundle,
  summarizeBackupBundle,
} from '../../utils/backupHelpers';
import { ConnectionStatusDot } from '../ui/ConnectionStatusDot';
import { AsyncButtonState, MotionButton } from '../ui/MotionButton';
import { MotionToggle } from '../ui/MotionToggle';
import { EASE_SETTLE, MOTION_DURATION } from '../ui/motionSystem';

export const SettingsView: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();
  const {
    language,
    setLanguage,
    t,
    tf,
    settings,
    updateSettings,
    resetSettings,
    cliModelState,
    refreshCliModels,
    bridgeStatus,
    bridgeAuthError,
    bridgeCheckState,
    bridgeError,
    claudeCliAvailable,
    claudeCliVersion,
    claudeCliError,
    bridgeCapabilities,
    lastBridgeCheckAt,
    testLocalBridge,
    providerCompatibility,
    setFreeLlmModalOpen,
    workspaces,
    activeWorkspace,
    selectWorkspace,
    requestConfirmation,
    secretStorageMode,
    setDiagnosticsModalOpen,
    setAboutModalOpen,
    downloadRedactedLogs,
    exportBackupJson,
    importBackupJson,
    conversations,
    customAgents,
    agentMapDoc,
    showToast,
  } = useStudio();

  const [form, setForm] = useState(settings);
  const [showBridgeToken, setShowBridgeToken] = useState(false);
  const [saveBtnState, setSaveBtnState] = useState<AsyncButtonState>('idle');
  const [migrating, setMigrating] = useState(false);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const isEn = language === 'en';
  const desktopApi = getDesktopApi();

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const triggerSave = React.useCallback(() => {
    updateSettings(form);
    setSaveBtnState('success');
    window.setTimeout(() => {
      setSaveBtnState('idle');
    }, 1600);
  }, [form, updateSettings]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    triggerSave();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        triggerSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [triggerSave]);

  const capabilityRows: Array<{ label: string; flag: string; supported?: boolean }> = [
    {
      label: t.settings.capOutputStream,
      flag: '--output-format stream-json',
      supported: bridgeCapabilities?.outputStreamJson,
    },
    {
      label: t.settings.capInputStream,
      flag: '--input-format stream-json',
      supported: bridgeCapabilities?.inputStreamJson,
    },
    {
      label: t.settings.capPartial,
      flag: '--include-partial-messages',
      supported: bridgeCapabilities?.includePartialMessages,
    },
    {
      label: t.settings.capResume,
      flag: '--resume',
      supported: bridgeCapabilities?.resume,
    },
    {
      label: t.settings.capPermissionMode,
      flag: '--permission-mode',
      supported: bridgeCapabilities?.permissionMode,
    },
    {
      label: t.settings.capAgentFlag,
      flag: '--agent',
      supported: bridgeCapabilities?.agentFlag,
    },
    {
      label: t.settings.capPlugin,
      flag: 'claude plugin',
      supported: bridgeCapabilities?.pluginSubcommand,
    },
    {
      label: t.settings.capMcp,
      flag: 'claude mcp',
      supported: bridgeCapabilities?.mcpSubcommand,
    },
    {
      label: t.agentMap.agentTeamsSection,
      flag: `--teammate-mode · ${bridgeCapabilities?.ptyBackend || 'pty'}`,
      supported: bridgeCapabilities?.agentTeamsSupported,
    },
  ];

  const bridgeStatusLabel =
    bridgeStatus === 'connected'
      ? t.topbar.bridgeConnected
      : bridgeStatus === 'untested'
        ? t.settings.untested
        : t.topbar.bridgeOffline;

  const providerCompatLabel =
    providerCompatibility === 'compatible'
      ? t.providerStatus.compatible
      : providerCompatibility === 'unconfigured'
        ? t.providerStatus.unconfigured
        : providerCompatibility === 'openai-incompatible'
          ? t.providerStatus.openaiIncompatible
          : providerCompatibility === 'unreachable'
            ? t.providerStatus.unreachable
            : t.providerStatus.untested;

  return (
    <div className="flex-1 overflow-y-auto bg-[#0B0B0D] px-4 sm:px-6 py-5 min-w-0">
      <div className="max-w-5xl mx-auto space-y-6 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#262630] min-w-0">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold text-[#F2F2F5]">{t.settings.title}</h1>
            <p className="text-xs text-[#9C9CA8] mt-0.5">{t.settings.subtitle}</p>
          </div>
          <div className="flex items-center gap-2">
            <MotionButton
              type="button"
              variant="ghost"
              onClick={() =>
                requestConfirmation({
                  title: t.settings.resetConfirmTitle,
                  message: t.settings.resetConfirmMsg,
                  confirmLabel: t.settings.resetConfirmLabel,
                  danger: true,
                  onConfirm: resetSettings,
                })
              }
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{t.common.reset}</span>
            </MotionButton>
            <MotionButton
              type="submit"
              form="studio-settings-form"
              variant="primary"
              asyncState={saveBtnState}
              idleLabel={t.settings.saveBtn}
              successLabel={t.common.saved}
            >
              <Save className="w-3.5 h-3.5" />
              <span>{t.settings.saveBtn}</span>
            </MotionButton>
          </div>
        </div>

        {/* Instant Bilingual Language Selector */}
        <section className="rounded-lg bg-[#141418] hover:border-[#343444] transition-colors border border-[#262630] p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-xs font-semibold text-[#F2F2F5] flex items-center gap-2">
                <Globe className="w-3.5 h-3.5 text-[#FF7A1A]" />
                <span>{t.settings.languageSectionTitle}</span>
              </h2>
              <p className="text-[11px] text-[#9C9CA8] mt-0.5">
                {t.settings.languageSectionSub}
              </p>
            </div>
            <div className="w-full sm:w-64 shrink-0">
              <label htmlFor="settings-language-select" className="sr-only">
                {t.settings.languageLabel}
              </label>
              <select
                id="settings-language-select"
                data-testid="settings-language-select"
                value={language}
                onChange={(e) => setLanguage(e.target.value as AppLanguage)}
                className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-3 py-1.5 text-xs text-[#F2F2F5] focus:outline-none focus:border-[#FF7A1A] cursor-pointer"
              >
                <option value="id">{t.settings.languageId}</option>
                <option value="en">{t.settings.languageEn}</option>
              </select>
            </div>
          </div>
        </section>

        <form id="studio-settings-form" onSubmit={handleSave} className="space-y-5">
          {/* Local Bridge & Auth Token */}
          <section className="rounded-lg bg-[#141418] border border-[#262630] p-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-semibold text-[#F2F2F5] flex items-center gap-2">
                  <Server className="w-3.5 h-3.5 text-[#20B8A8]" />
                  <span>{t.settings.bridgeSectionTitle}</span>
                </h2>
                <p className="text-[11px] text-[#9C9CA8] mt-0.5">
                  {t.settings.bridgeSectionSub}
                </p>
              </div>
              <MotionButton
                type="button"
                variant="teal"
                asyncState={bridgeCheckState}
                idleLabel={t.settings.testConnection}
                loadingLabel={t.common.checking}
                successLabel={t.settings.authenticated}
                errorLabel={t.common.failed}
                onClick={() => testLocalBridge(form.localBridgeUrl, form.bridgeToken)}
              >
                {t.settings.testConnection}
              </MotionButton>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#9C9CA8] mb-1">
                  {t.settings.bridgeUrlLabel}
                </label>
                <input
                  type="url"
                  value={form.localBridgeUrl}
                  onChange={(e) => setForm({ ...form, localBridgeUrl: e.target.value })}
                  placeholder="http://127.0.0.1:47120"
                  className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-3 py-1.5 text-xs font-mono text-[#F2F2F5] focus:outline-none focus:border-[#20B8A8] transition-colors duration-150"
                />
              </div>

              <div>
                <label className="block text-[11px] text-[#9C9CA8] mb-1">
                  {t.settings.bridgeTokenLabel}
                </label>
                <div className="relative">
                  <KeyRound className="w-3.5 h-3.5 text-[#6E6E7C] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showBridgeToken ? 'text' : 'password'}
                    value={form.bridgeToken}
                    onChange={(e) => setForm({ ...form, bridgeToken: e.target.value })}
                    placeholder={t.settings.bridgeTokenPlaceholder}
                    autoComplete="off"
                    className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md pl-9 pr-9 py-1.5 text-xs font-mono text-[#F2F2F5] focus:outline-none focus:border-[#20B8A8] transition-colors duration-150"
                  />
                  <motion.button
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                    onClick={() => setShowBridgeToken((v) => !v)}
                    aria-label={showBridgeToken ? t.settings.hideToken : t.settings.showToken}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6E6E7C] hover:text-[#F2F2F5] transition-colors cursor-pointer"
                  >
                    {showBridgeToken ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                  </motion.button>
                </div>
              </div>
            </div>

            <AnimatePresence>
              {bridgeError && (
                <motion.div
                  initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast, ease: EASE_SETTLE }}
                  className="rounded-md bg-[#241313] border border-[#6E2727] p-2.5 text-[11px] text-[#FCA5A5]"
                >
                  {bridgeError}
                </motion.div>
              )}

              {bridgeAuthError && !bridgeError && (
                <motion.div
                  initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast, ease: EASE_SETTLE }}
                  className="rounded-md bg-[#241313] border border-[#6E2727] p-2.5 text-[11px] text-[#FCA5A5]"
                >
                  {t.settings.bridgeAuth401}
                </motion.div>
              )}
            </AnimatePresence>

            <div className="rounded-md bg-[#0B0B0D] border border-[#262630] p-3 space-y-2 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="text-[#9C9CA8]">{t.settings.bridgeStatusRow}</span>
                <span className="inline-flex items-center gap-2 font-mono text-[#F2F2F5]">
                  <ConnectionStatusDot
                    sizeClass="w-1.5 h-1.5"
                    status={
                      bridgeStatus === 'connected'
                        ? 'connected'
                        : bridgeStatus === 'untested'
                          ? 'untested'
                          : 'disconnected'
                    }
                  />
                  <span>
                    {bridgeStatusLabel}{' '}
                    {lastBridgeCheckAt
                      ? `· ${tf(t.settings.bridgeCheckedAt, { time: lastBridgeCheckAt })}`
                      : ''}
                  </span>
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#9C9CA8]">{t.settings.claudeCliRow}</span>
                <span className="font-mono text-[#F2F2F5]">
                  {claudeCliAvailable
                    ? claudeCliVersion || t.settings.available
                    : claudeCliError || t.settings.notDetected}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#262630]">
                <span className="text-[#9C9CA8]">
                  {isEn ? 'Secret Storage' : 'Penyimpanan Rahasia'}
                </span>
                <span
                  data-testid="settings-secret-storage-mode"
                  className="inline-flex items-center gap-1 font-mono text-[#5CE0D2]"
                >
                  <ShieldCheck className="w-3 h-3 shrink-0" />
                  <span>
                    {secretStorageMode === 'desktop-safe-storage'
                      ? isEn
                        ? 'OS-encrypted safeStorage'
                        : 'Terenkripsi OS (safeStorage)'
                      : isEn
                        ? 'Memory only (never written to localStorage)'
                        : 'Memori saja (tidak disimpan di localStorage)'}
                  </span>
                </span>
              </div>
            </div>
          </section>

          {/* Native Claude Code CLI Model Synchronization */}
          <section className="rounded-lg bg-[#141418] border border-[#262630] p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-semibold text-[#F2F2F5] flex items-center gap-2">
                  <Cpu className="w-3.5 h-3.5 text-[#8B78E6]" />
                  <span>{t.settings.modelSyncSectionTitle}</span>
                </h2>
                <p className="text-[11px] text-[#9C9CA8] mt-0.5">
                  {t.settings.modelSyncSectionSub}
                </p>
              </div>
              <MotionButton
                type="button"
                variant="violet"
                disabled={cliModelState.syncing || bridgeStatus !== 'connected'}
                onClick={() => void refreshCliModels()}
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${cliModelState.syncing ? 'animate-spin' : ''}`}
                />
                <span>{t.settings.refreshFromCli}</span>
              </MotionButton>
            </div>

            {cliModelState.syncing && (
              <div className="studio-progress-track h-0.5 w-full rounded-full" aria-hidden="true">
                <div className="studio-progress-bar" />
              </div>
            )}

            <div className="rounded-md bg-[#0B0B0D] border border-[#262630] p-3 space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#9C9CA8]">{t.settings.activeModelLabel}</span>
                <span className="font-mono text-[#F2F2F5]">
                  {cliModelState.activeModel || settings.primaryModel || t.topbar.modelUnavailable}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#9C9CA8]">{t.settings.activeModelSourceLabel}</span>
                <span className="font-mono text-[#B4A7F5]">
                  {cliModelState.activeModelSource || '—'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#9C9CA8]">{t.settings.ultraCodeLabel}</span>
                <span className="font-mono text-[#5CE0D2]">
                  {cliModelState.effortLevelEnv || settings.effortLevel}
                </span>
              </div>
              {cliModelState.limitationReason && (
                <div className="pt-1.5 border-t border-[#262630] text-[#9C9CA8]">
                  {cliModelState.limitationReason}
                </div>
              )}
            </div>
          </section>

          {/* Detected Claude CLI Capabilities */}
          <section className="rounded-lg bg-[#141418] border border-[#262630] p-4 space-y-3">
            <h2 className="text-xs font-semibold text-[#F2F2F5] flex items-center gap-2">
              <Terminal className="w-3.5 h-3.5 text-[#FF7A1A]" />
              <span>{t.settings.capabilitiesTitle}</span>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {capabilityRows.map((row) => (
                <div
                  key={row.flag}
                  className="rounded-md bg-[#0B0B0D] border border-[#262630] px-3 py-2 flex items-center justify-between text-[11px]"
                >
                  <div>
                    <div className="text-[#F2F2F5]">{row.label}</div>
                    <div className="font-mono text-[10px] text-[#6E6E7C]">{row.flag}</div>
                  </div>
                  {bridgeCapabilities ? (
                    row.supported ? (
                      <CheckCircle2 className="w-4 h-4 text-[#20B8A8] shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-[#6E6E7C] shrink-0" />
                    )
                  ) : (
                    <span className="text-[10px] font-mono text-[#6E6E7C]">
                      {t.settings.untested}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Workspace & FreeLLMAPI */}
          <section className="rounded-lg bg-[#141418] border border-[#262630] p-4 space-y-3">
            <h2 className="text-xs font-semibold text-[#F2F2F5] flex items-center gap-2">
              <FolderGit2 className="w-3.5 h-3.5 text-[#8B78E6]" />
              <span>{t.settings.workspaceSectionTitle}</span>
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#9C9CA8] mb-1">
                  {t.settings.workspacePresetLabel}
                </label>
                <select
                  value={activeWorkspace.id}
                  onChange={(e) => {
                    const found = workspaces.find((w) => w.id === e.target.value);
                    if (found) selectWorkspace(found);
                  }}
                  className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 text-xs text-[#F2F2F5] focus:outline-none focus:border-[#8B78E6] transition-colors duration-150 cursor-pointer"
                >
                  {workspaces.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.id === 'ws-current'
                        ? t.workspaces.current
                        : w.id === 'ws-custom'
                          ? t.workspaces.custom
                          : w.name}{' '}
                      ({w.directory})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#9C9CA8] mb-1">
                  {t.settings.customWorkspaceLabel}
                </label>
                <input
                  type="text"
                  value={form.customWorkspacePath}
                  onChange={(e) => setForm({ ...form, customWorkspacePath: e.target.value })}
                  placeholder={t.settings.customWorkspacePlaceholder}
                  className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-3 py-1.5 text-xs font-mono text-[#F2F2F5] focus:outline-none focus:border-[#8B78E6] transition-colors duration-150"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-[#9C9CA8] mb-1">
                {t.settings.freeLlmAppPathLabel}
              </label>
              <input
                type="text"
                value={form.freeLlmAppPath}
                onChange={(e) => setForm({ ...form, freeLlmAppPath: e.target.value })}
                placeholder={t.settings.freeLlmAppPathPlaceholder}
                className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-3 py-1.5 text-xs font-mono text-[#F2F2F5] focus:outline-none focus:border-[#8B78E6] transition-colors duration-150"
              />
            </div>

            <div className="flex items-center justify-between rounded-md bg-[#0B0B0D] border border-[#262630] px-3 py-2 text-xs">
              <div>
                <div className="font-medium text-[#F2F2F5]">
                  {t.settings.freeLlmGatewayTitle}
                </div>
                <div className="text-[11px] text-[#6E6E7C]">
                  {tf(t.settings.freeLlmGatewayStatus, {
                    status: providerCompatLabel,
                    endpoint: form.freeLlmApiUrl,
                  })}
                </div>
              </div>
              <MotionButton
                type="button"
                variant="secondary"
                onClick={() => setFreeLlmModalOpen(true)}
              >
                {t.settings.configureGateway}
              </MotionButton>
            </div>
          </section>

          {/* Claude CLI Execution Defaults */}
          <section className="rounded-lg bg-[#141418] border border-[#262630] p-4 space-y-3">
            <h2 className="text-xs font-semibold text-[#F2F2F5] flex items-center gap-2">
              <Shield className="w-3.5 h-3.5 text-[#FF7A1A]" />
              <span>{t.settings.cliDefaultsTitle}</span>
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#9C9CA8] mb-1">
                  {t.settings.defaultPermissionMode}
                </label>
                <select
                  value={form.permissionPolicy}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      permissionPolicy: e.target.value as PermissionMode,
                    })
                  }
                  className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 text-xs text-[#F2F2F5] focus:outline-none focus:border-[#FF7A1A] transition-colors duration-150 cursor-pointer"
                >
                  {CLAUDE_CODE_MODES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {t.modes[m.id]?.label || m.label} ({m.cliFlag})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#9C9CA8] mb-1">
                  {t.settings.defaultEffortLevel}
                </label>
                <select
                  value={form.effortLevel}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      effortLevel: e.target.value as EffortLevel,
                    })
                  }
                  className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 text-xs text-[#F2F2F5] focus:outline-none focus:border-[#FF7A1A] transition-colors duration-150 cursor-pointer"
                >
                  {EFFORT_LEVELS.map((ef) => (
                    <option key={ef.id} value={ef.id}>
                      {t.effortLevels[ef.id]?.label || ef.label} —{' '}
                      {t.effortLevels[ef.id]?.hint || ef.hint}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div
              onClick={() => setForm({ ...form, bareMode: !form.bareMode })}
              className="flex items-center justify-between px-3 py-2.5 rounded-md bg-[#0B0B0D] hover:bg-[#111116] border border-[#262630] transition-colors cursor-pointer text-xs"
            >
              <span>{t.settings.bareModeLabel}</span>
              <div onClick={(e) => e.stopPropagation()}>
                <MotionToggle
                  checked={form.bareMode}
                  onChange={(checked) => setForm({ ...form, bareMode: checked })}
                  accent="orange"
                  ariaLabel={t.settings.bareModeLabel}
                />
              </div>
            </div>
          </section>

          {/* Maintenance, Backup & Diagnostics */}
          <section className="rounded-lg bg-[#141418] border border-[#262630] p-4 space-y-3">
            <div>
              <h2 className="text-xs font-semibold text-[#F2F2F5] flex items-center gap-2">
                <Database className="w-3.5 h-3.5 text-[#20B8A8]" />
                <span>{isEn ? 'Maintenance & Data' : 'Pemeliharaan & Data'}</span>
              </h2>
              <p className="text-[11px] text-[#9C9CA8] mt-0.5">
                {isEn
                  ? 'Export files exclude tokens and API keys. Your native ~/.claude folder is never modified.'
                  : 'File ekspor mengecualikan token dan API key. Folder native ~/.claude tidak pernah diubah.'}
              </p>
            </div>

            <input
              ref={backupInputRef}
              type="file"
              accept="application/json,.json"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                try {
                  const text = await file.text();
                  const parsed = parseStudioBackupBundle(text);
                  if (parsed.ok === false) {
                    showToast(parsed.error, 'error');
                    return;
                  }
                  const preview = summarizeBackupBundle(parsed.bundle, parsed.checksumVerified);
                  requestConfirmation({
                    title: isEn ? 'Restore Backup Preview' : 'Pratinjau Pemulihan Backup',
                    confirmLabel: isEn ? 'Restore Backup' : 'Pulihkan Backup',
                    message: (
                      <div className="space-y-1.5 text-xs text-[#C6C6D0]">
                        <p>
                          {isEn
                            ? 'Review the contents of this backup before replacing current workspace state:'
                            : 'Periksa isi backup ini sebelum menimpa state workspace saat ini:'}
                        </p>
                        <div className="rounded bg-[#0B0B0D] border border-[#262630] p-2.5 font-mono text-[11px] space-y-1">
                          <div>
                            {isEn ? 'Exported:' : 'Diekspor:'} {preview.exportedAt}
                          </div>
                          <div>
                            {isEn ? 'Checksum:' : 'Checksum:'}{' '}
                            {preview.checksumVerified
                              ? isEn
                                ? 'Verified'
                                : 'Terverifikasi'
                              : isEn
                                ? 'Not present (legacy file)'
                                : 'Tidak ada (file lama)'}
                          </div>
                          <div>
                            {isEn ? 'Conversations:' : 'Percakapan:'} {preview.conversationCount}
                          </div>
                          <div>
                            {isEn ? 'Agent Profiles:' : 'Profil Agen:'} {preview.customAgentCount}
                          </div>
                          <div>
                            {isEn ? 'Settings:' : 'Pengaturan:'}{' '}
                            {preview.settingsIncluded
                              ? isEn
                                ? 'Included'
                                : 'Disertakan'
                              : isEn
                                ? 'No'
                                : 'Tidak'}
                          </div>
                          <div>
                            {isEn ? 'Agent Map:' : 'Peta Agen:'}{' '}
                            {preview.hasAgentMap
                              ? isEn
                                ? 'Included'
                                : 'Disertakan'
                              : isEn
                                ? 'No'
                                : 'Tidak'}
                          </div>
                          <div className="text-[#5CE0D2]">
                            {isEn
                              ? 'Secrets excluded — active tokens remain untouched.'
                              : 'Secret dikecualikan — token aktif tetap dipertahankan.'}
                          </div>
                        </div>
                      </div>
                    ),
                    onConfirm: () => {
                      const res = importBackupJson(text);
                      if (!res.ok) {
                        showToast(res.error || (isEn ? 'Import failed' : 'Impor gagal'), 'error');
                      }
                    },
                  });
                } catch {
                  showToast(isEn ? 'Could not read file' : 'Gagal membaca file', 'error');
                }
              }}
              className="hidden"
            />

            <div className="flex flex-wrap gap-2">
              <MotionButton
                type="button"
                variant="teal"
                onClick={() => setDiagnosticsModalOpen(true)}
              >
                <Activity className="w-3.5 h-3.5" />
                <span>{isEn ? 'Run Diagnostics' : 'Jalankan Diagnostik'}</span>
              </MotionButton>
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
                variant="secondary"
                onClick={() => exportBackupJson(false)}
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isEn ? 'Export Full Backup' : 'Ekspor Backup Penuh'}</span>
              </MotionButton>
              <MotionButton
                type="button"
                variant="secondary"
                onClick={() => exportBackupJson(true)}
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isEn ? 'Export Settings Only' : 'Ekspor Pengaturan Saja'}</span>
              </MotionButton>
              <MotionButton
                type="button"
                variant="secondary"
                onClick={() => backupInputRef.current?.click()}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{isEn ? 'Import Backup' : 'Impor Backup'}</span>
              </MotionButton>
              <MotionButton
                type="button"
                variant="ghost"
                onClick={() => setAboutModalOpen(true)}
              >
                <Info className="w-3.5 h-3.5" />
                <span>{isEn ? 'About & Updates' : 'Tentang & Update'}</span>
              </MotionButton>
              {desktopApi && (
                <MotionButton
                  type="button"
                  variant="violet"
                  disabled={migrating}
                  onClick={async () => {
                    setMigrating(true);
                    try {
                      const bundle = buildStudioBackupBundle({
                        language,
                        settings,
                        conversations,
                        customAgents,
                        agentMapDoc,
                      });
                      const res = await desktopApi.migration.migrateFromWeb(
                        bundle as unknown as Record<string, unknown>
                      );
                      if (res.ok) {
                        showToast(
                          isEn
                            ? `Desktop migration complete (${res.migratedKeys ?? 0} keys).`
                            : `Migrasi desktop selesai (${res.migratedKeys ?? 0} item).`,
                          'success'
                        );
                      } else {
                        showToast(res.error || (isEn ? 'Migration failed' : 'Migrasi gagal'), 'error');
                      }
                    } finally {
                      setMigrating(false);
                    }
                  }}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${migrating ? 'animate-spin' : ''}`} />
                  <span>{isEn ? 'Migrate Web Data to Desktop' : 'Migrasi Data Web ke Desktop'}</span>
                </MotionButton>
              )}
            </div>

            <p className="text-[11px] text-[#6E6E7C]">
              {isEn
                ? 'System tray mode, auto-start on login, and desktop notifications remain disabled by default.'
                : 'Mode system tray, auto-start saat login, dan notifikasi desktop tetap nonaktif secara default.'}
            </p>
          </section>
        </form>
      </div>
    </div>
  );
};
