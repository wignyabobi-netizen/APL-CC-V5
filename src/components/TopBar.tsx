import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Activity,
  ChevronDown,
  ExternalLink,
  RefreshCw,
  Settings,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext';
import { DiscoveredCliModel } from '../types/studio';
import { ConnectionStatusDot } from './ui/ConnectionStatusDot';
import { MotionButton } from './ui/MotionButton';
import { StudioTooltip } from './ui/StudioTooltip';
import {
  EASE_SETTLE,
  MOTION_DURATION,
  SPRING_TACTILE,
  getPopoverMotion,
  getStatusSwapMotion,
} from './ui/motionSystem';

export const TopBar: React.FC = () => {
  const {
    t,
    tf,
    settings,
    selectPrimaryModel,
    cliModelState,
    refreshCliModels,
    activeConversation,
    bridgeStatus,
    bridgeAuthError,
    bridgeCheckState,
    claudeCliAvailable,
    claudeCliVersion,
    testLocalBridge,
    providerCompatibility,
    freeLlmGatewayStatus,
    openFreeLlmApp,
    setFreeLlmModalOpen,
    setDiagnosticsModalOpen,
    setAboutModalOpen,
    setActiveTab,
    language,
  } = useStudio();

  const prefersReducedMotion = useReducedMotion();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!popoverOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPopoverOpen(false);
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [popoverOpen]);

  const isRunning = activeConversation?.runtimeStatus === 'running';
  const awaitingPerm = activeConversation?.runtimeStatus === 'awaiting-permission';

  const activityText = isRunning
    ? t.topbar.activityRunning
    : awaitingPerm
      ? t.topbar.activityPermission
      : claudeCliAvailable
        ? t.topbar.activityReady
        : bridgeStatus === 'connected'
          ? t.topbar.activityCliMissing
          : t.topbar.activityOffline;

  const connectionDot =
    bridgeStatus === 'connected' && claudeCliAvailable
      ? 'connected'
      : bridgeStatus === 'connected'
        ? 'configured'
        : bridgeStatus === 'disconnected'
          ? 'disconnected'
          : 'unconfigured';

  const connectionLabel =
    bridgeStatus === 'connected' && claudeCliAvailable
      ? t.topbar.bridgeConnected
      : bridgeStatus === 'connected'
        ? t.topbar.bridgeOnly
        : bridgeAuthError
          ? t.topbar.bridgeAuthRequired
          : t.topbar.bridgeOffline;

  const providerCompatLabel =
    providerCompatibility === 'compatible'
      ? t.providerStatus.compatible
      : providerCompatibility === 'openai-incompatible'
        ? t.providerStatus.openaiShort
        : providerCompatibility === 'unconfigured'
          ? t.providerStatus.cliAuth
          : providerCompatibility === 'unreachable'
            ? t.providerStatus.unreachable
            : t.providerStatus.untested;

  // Merge active model & verified models discovered directly from Claude Code CLI / compatible gateway
  const verifiedModels = cliModelState.verifiedModels;
  const activeModelId = cliModelState.activeModel || settings.primaryModel || '';
  const modelOptions = [...verifiedModels];
  if (activeModelId && !modelOptions.some((m) => m.id === activeModelId)) {
    modelOptions.unshift({
      id: activeModelId,
      label: activeModelId,
      source: (cliModelState.activeModelSource as DiscoveredCliModel['source']) || 'cli-runtime',
      verified: cliModelState.activeModelVerified,
    });
  }

  const freeLlmConnected = freeLlmGatewayStatus.gatewayConnected;
  const freeLlmTooltip = freeLlmConnected
    ? tf(t.topbar.freeLlmTooltipConnected, { endpoint: freeLlmGatewayStatus.endpoint })
    : tf(t.topbar.freeLlmTooltipDisconnected, { endpoint: freeLlmGatewayStatus.endpoint });

  const popoverMotion = getPopoverMotion(prefersReducedMotion, -4);

  return (
    <header className="h-8 bg-[#141418] border-b border-[#262630] px-2.5 flex items-center justify-between gap-2 select-none shrink-0 z-20 min-w-0 max-w-full">
      {/* Left: Synced Native CLI Model Selector */}
      <div className="flex items-center gap-1.5 min-w-0">
        <label htmlFor="topbar-model-select" className="sr-only">
          {t.topbar.activeModelAria}
        </label>
        <div className="relative flex items-center min-w-0 w-full max-w-[110px] sm:max-w-[200px] lg:max-w-[260px]">
          <select
            id="topbar-model-select"
            data-testid="topbar-model-select"
            value={activeModelId}
            onChange={(e) => {
              if (e.target.value) {
                void selectPrimaryModel(e.target.value);
              }
            }}
            title={
              cliModelState.limitationReason ||
              (activeModelId
                ? `${t.topbar.modelSyncedPrefix}: ${activeModelId} (${cliModelState.activeModelSource || 'cli'})`
                : t.topbar.modelNoCatalog)
            }
            className="w-full appearance-none bg-[#1B1B22] hover:bg-[#22222B] border border-[#262630] hover:border-[#343444] rounded pl-2 pr-6 py-0.5 text-[11px] leading-tight font-medium font-mono text-[#F2F2F5] focus:outline-none focus:border-[#FF7A1A] transition-colors duration-150 cursor-pointer truncate"
          >
            {modelOptions.length === 0 ? (
              <option value="" className="bg-[#141418] text-[#9C9CA8]">
                {bridgeStatus === 'connected'
                  ? t.topbar.modelUnavailable
                  : t.topbar.modelCliUnverified}
              </option>
            ) : (
              modelOptions.map((m) => (
                <option key={m.id} value={m.id} className="bg-[#141418] text-[#F2F2F5]">
                  {m.label}
                  {m.id === activeModelId ? ` (${t.topbar.modelActiveTag})` : ''}
                </option>
              ))
            )}
            {!cliModelState.catalogReadable && (
              <option value="__cli_limitation__" disabled className="bg-[#141418] text-[#6E6E7C]">
                {t.topbar.modelNoCatalog}
              </option>
            )}
          </select>
          <ChevronDown className="w-3 h-3 text-[#6E6E7C] pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2" />
        </div>

        <StudioTooltip content={t.topbar.refreshModelsFromCli} align="left">
          <motion.button
            type="button"
            whileHover={prefersReducedMotion || cliModelState.syncing ? undefined : { scale: 1.06 }}
            whileTap={prefersReducedMotion || cliModelState.syncing ? undefined : { scale: 0.92 }}
            transition={SPRING_TACTILE}
            onClick={() => void refreshCliModels()}
            disabled={cliModelState.syncing}
            aria-label={t.topbar.refreshModelsFromCli}
            className="p-1 rounded bg-[#1B1B22] hover:bg-[#22222B] border border-[#262630] hover:border-[#343444] text-[#9C9CA8] hover:text-[#F2F2F5] transition-colors duration-150 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[#FF7A1A] disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3 h-3 ${cliModelState.syncing ? 'animate-spin text-[#FF7A1A]' : ''}`}
            />
          </motion.button>
        </StudioTooltip>

        {(cliModelState.ultraCodeActive || settings.effortLevel === 'max') && (
          <StudioTooltip content="CLAUDE_CODE_EFFORT_LEVEL=max" align="left">
            <span className="hidden lg:inline-flex items-center px-1.5 py-0.5 rounded bg-[#20B8A8]/10 border border-[#20B8A8]/30 text-[10px] font-mono text-[#5CE0D2]">
              --effort max
            </span>
          </StudioTooltip>
        )}
      </div>

      {/* Right: FreeLLMAPI Desktop Launcher + Activity Text + Connection Popover */}
      <div className="flex items-center gap-1.5 shrink-0">
        <StudioTooltip content={freeLlmTooltip} align="right">
          <motion.button
            type="button"
            data-testid="topbar-freellmapi-btn"
            whileHover={prefersReducedMotion || freeLlmGatewayStatus.launching ? undefined : { scale: 1.015 }}
            whileTap={prefersReducedMotion || freeLlmGatewayStatus.launching ? undefined : { scale: 0.97 }}
            transition={SPRING_TACTILE}
            onClick={() => void openFreeLlmApp()}
            disabled={freeLlmGatewayStatus.launching}
            aria-label={freeLlmTooltip}
            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#1B1B22] hover:bg-[#22222B] border border-[#262630] hover:border-[#343444] text-[11px] leading-tight text-[#F2F2F5] transition-colors duration-150 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[#FF7A1A] disabled:opacity-60"
          >
            <ConnectionStatusDot
              status={
                freeLlmGatewayStatus.launching
                  ? 'loading'
                  : freeLlmConnected
                    ? 'connected'
                    : 'disconnected'
              }
            />
            <span className="hidden sm:inline font-medium">FreeLLMAPI</span>
            <span
              className={`hidden md:inline font-mono text-[10px] transition-colors duration-150 ${
                freeLlmConnected ? 'text-[#5CE0D2]' : 'text-[#F87171]'
              }`}
            >
              {freeLlmGatewayStatus.launching
                ? '...'
                : freeLlmConnected
                  ? t.topbar.freeLlmBtnConnected
                  : t.topbar.freeLlmBtnDisconnected}
            </span>
            <ExternalLink className="w-2.5 h-2.5 text-[#6E6E7C] hidden sm:inline" />
          </motion.button>
        </StudioTooltip>

        <motion.span
          layout={false}
          animate={{
            opacity: 1,
          }}
          className={`hidden sm:inline-flex items-center gap-1.5 text-[11px] px-1.5 py-0.5 rounded transition-colors duration-150 ${
            isRunning
              ? 'text-[#FF7A1A] bg-[#FF7A1A]/10'
              : awaitingPerm
                ? 'text-[#FBBF24] bg-[#FBBF24]/10'
                : 'text-[#9C9CA8]'
          }`}
        >
          {isRunning ? (
            <ConnectionStatusDot status="running" sizeClass="w-1.5 h-1.5" />
          ) : (
            <Activity className="w-3 h-3 text-[#6E6E7C]" />
          )}
          <span className="inline-flex items-center gap-1">
            <span>Claude Code ·</span>
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={activityText}
                {...getStatusSwapMotion(prefersReducedMotion)}
                className="inline-block"
              >
                {activityText}
              </motion.span>
            </AnimatePresence>
          </span>
        </motion.span>

        <div className="relative" ref={popoverRef}>
          <StudioTooltip content={connectionLabel} align="right">
            <motion.button
              type="button"
              whileHover={prefersReducedMotion ? undefined : { scale: 1.015 }}
              whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
              transition={SPRING_TACTILE}
              onClick={() => setPopoverOpen((v) => !v)}
              aria-expanded={popoverOpen}
              aria-label={connectionLabel}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#1B1B22] hover:bg-[#22222B] border border-[#262630] hover:border-[#343444] text-[11px] leading-tight text-[#F2F2F5] transition-colors duration-150 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[#FF7A1A]"
            >
              <ConnectionStatusDot status={connectionDot} />
              <span className="hidden sm:inline">{connectionLabel}</span>
              <motion.span
                animate={{ rotate: popoverOpen ? 180 : 0 }}
                transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast, ease: EASE_SETTLE }}
                className="inline-flex"
              >
                <ChevronDown className="w-3 h-3 text-[#6E6E7C]" />
              </motion.span>
            </motion.button>
          </StudioTooltip>

          <AnimatePresence>
            {popoverOpen && (
              <motion.div
                key="topbar-runtime-popover"
                initial={popoverMotion.initial}
                animate={popoverMotion.animate}
                exit={popoverMotion.exit}
                transition={popoverMotion.transition}
                className="absolute right-0 mt-1.5 w-72 max-w-[calc(100vw-16px)] rounded-lg bg-[#141418] border border-[#262630] shadow-2xl p-3 z-50 space-y-2.5 text-xs origin-top-right"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[#F2F2F5] shrink-0">
                    {t.topbar.runtimeConnection}
                  </span>
                  <span className="text-[10px] font-mono text-[#6E6E7C] truncate max-w-[140px]">
                    {settings.localBridgeUrl}
                  </span>
                </div>

                <div className="space-y-1.5 rounded-md bg-[#0B0B0D] border border-[#262630] p-2 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[#9C9CA8]">{t.topbar.localBridge}</span>
                    <span className="text-[#F2F2F5] font-medium">{connectionLabel}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#9C9CA8]">{t.topbar.claudeCli}</span>
                    <span className="font-mono text-[#F2F2F5] truncate max-w-[140px]">
                      {claudeCliAvailable
                        ? claudeCliVersion || t.topbar.claudeCliReady
                        : t.topbar.claudeCliNotFound}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#9C9CA8]">{t.topbar.freeLlmGateway}</span>
                    <span className="text-[#F2F2F5]">{providerCompatLabel}</span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <MotionButton
                    type="button"
                    variant="teal"
                    asyncState={bridgeCheckState}
                    idleLabel={t.topbar.testBridge}
                    loadingLabel={t.topbar.testingBridge}
                    successLabel={t.topbar.bridgeOk}
                    errorLabel={t.common.failed}
                    className="flex-1"
                    onClick={() => testLocalBridge()}
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>{t.topbar.testBridge}</span>
                  </MotionButton>
                  <motion.button
                    type="button"
                    whileHover={prefersReducedMotion ? undefined : { scale: 1.02 }}
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                    transition={SPRING_TACTILE}
                    onClick={() => {
                      setPopoverOpen(false);
                      setFreeLlmModalOpen(true);
                    }}
                    className="px-2.5 py-1.5 rounded-md bg-[#1B1B22] hover:bg-[#23232C] border border-[#262630] text-[11px] text-[#F2F2F5] transition-colors cursor-pointer"
                  >
                    {t.topbar.gatewayButton}
                  </motion.button>
                  <motion.button
                    type="button"
                    whileHover={prefersReducedMotion ? undefined : { scale: 1.05 }}
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.94 }}
                    transition={SPRING_TACTILE}
                    onClick={() => {
                      setPopoverOpen(false);
                      setActiveTab('settings');
                    }}
                    aria-label={t.topbar.openSettingsAria}
                    className="p-1.5 rounded-md bg-[#1B1B22] hover:bg-[#23232C] border border-[#262630] text-[#9C9CA8] hover:text-[#F2F2F5] transition-colors cursor-pointer"
                  >
                    <Settings className="w-3.5 h-3.5" />
                  </motion.button>
                </div>

                <div className="pt-2 border-t border-[#262630] flex items-center justify-between gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      setPopoverOpen(false);
                      setDiagnosticsModalOpen(true);
                    }}
                    className="text-[#9C9CA8] hover:text-[#F2F2F5] transition-colors cursor-pointer"
                  >
                    {language === 'en' ? 'Connection Diagnostics' : 'Diagnostik Koneksi'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPopoverOpen(false);
                      setAboutModalOpen(true);
                    }}
                    className="text-[#9C9CA8] hover:text-[#F2F2F5] transition-colors cursor-pointer"
                  >
                    {language === 'en' ? 'About v3.0.0' : 'Tentang v3.0.0'}
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </header>
  );
};
