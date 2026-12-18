import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  PlugZap,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Wrench,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { OnlineMcpResult } from '../../types/studio';
import { ConnectionStatusDot } from '../ui/ConnectionStatusDot';
import { Modal } from '../ui/Modal';
import { AsyncButtonState, MotionButton } from '../ui/MotionButton';
import { MotionCheckbox } from '../ui/MotionToggle';
import {
  EASE_SETTLE,
  MOTION_DURATION,
  SPRING_PANEL,
  getEmptyStateMotion,
  getListItemMotion,
} from '../ui/motionSystem';

export const McpView: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();
  const {
    t,
    tf,
    formatTimeSeconds,
    onlineMcpServers,
    mcpLoading,
    mcpLoadingMore,
    mcpError,
    mcpNextCursor,
    mcpFetchedAt,
    mcpCached,
    fetchOnlineMcp,
    localMcpServers,
    localMcpLoading,
    mcpCliOutput,
    mcpTestResults,
    refreshLocalMcp,
    saveMcpServer,
    toggleMcpServer,
    deleteMcpServer,
    testMcpServer,
    bridgeStatus,
    requestConfirmation,
  } = useStudio();

  const [subTab, setSubTab] = useState<'online' | 'workspace'>('online');
  const [query, setQuery] = useState('');
  const [transportFilter, setTransportFilter] = useState<'all' | 'stdio' | 'http' | 'sse'>('all');

  const [configOpen, setConfigOpen] = useState(false);
  const [mcpName, setMcpName] = useState('');
  const [mcpTransport, setMcpTransport] = useState<'stdio' | 'http' | 'sse'>('http');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpCommand, setMcpCommand] = useState('npx');
  const [mcpArgsText, setMcpArgsText] = useState('');
  const [mcpEnvText, setMcpEnvText] = useState('');
  const [approvalChecked, setApprovalChecked] = useState(false);
  const [savingMcp, setSavingMcp] = useState(false);
  const [saveMcpState, setSaveMcpState] = useState<AsyncButtonState>('idle');
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [testingName, setTestingName] = useState<string | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const didInitialFetchRef = useRef(false);

  useEffect(() => {
    if (
      !didInitialFetchRef.current &&
      onlineMcpServers.length === 0 &&
      !mcpLoading &&
      !mcpError
    ) {
      didInitialFetchRef.current = true;
      void fetchOnlineMcp('', 'all', '', false);
    }
  }, [fetchOnlineMcp, mcpError, mcpLoading, onlineMcpServers.length]);

  const loadNextCursor = useCallback(() => {
    if (
      subTab !== 'online' ||
      !mcpNextCursor ||
      mcpLoading ||
      mcpLoadingMore ||
      mcpError
    ) {
      return;
    }
    void fetchOnlineMcp(query, transportFilter, mcpNextCursor, false);
  }, [
    fetchOnlineMcp,
    mcpError,
    mcpLoading,
    mcpLoadingMore,
    mcpNextCursor,
    query,
    subTab,
    transportFilter,
  ]);

  useEffect(() => {
    if (subTab !== 'online' || !mcpNextCursor) return;
    const root = scrollContainerRef.current;
    const target = sentinelRef.current;
    if (!root || !target || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadNextCursor();
        }
      },
      { root, rootMargin: '260px' }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [loadNextCursor, mcpNextCursor, subTab]);

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 280) {
      loadNextCursor();
    }
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    void fetchOnlineMcp(query, transportFilter, '', false);
  };

  const openFromRegistry = (srv: OnlineMcpResult) => {
    const cleanSlug = srv.name
      .split('/')
      .pop()!
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .slice(0, 64);

    setMcpName(cleanSlug || 'mcp-server');
    setMcpTransport(srv.transport);
    setMcpUrl(srv.remoteUrl || '');
    setMcpCommand(srv.suggestedCommand || 'npx');
    setMcpArgsText(srv.suggestedArgs.join(' '));
    setMcpEnvText(srv.requiredEnvVars.map((k) => `${k}=`).join('\n'));
    setApprovalChecked(false);
    setSaveMessage(null);
    setSaveMcpState('idle');
    setConfigOpen(true);
  };

  const openManualConfig = () => {
    setMcpName('');
    setMcpTransport('stdio');
    setMcpUrl('');
    setMcpCommand('npx');
    setMcpArgsText('-y @modelcontextprotocol/server-filesystem .');
    setMcpEnvText('');
    setApprovalChecked(false);
    setSaveMessage(null);
    setSaveMcpState('idle');
    setConfigOpen(true);
  };

  const parseEnvMap = (raw: string): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.includes('=')) continue;
      const idx = trimmed.indexOf('=');
      const k = trimmed.slice(0, idx).trim();
      const v = trimmed.slice(idx + 1).trim();
      if (k && v) out[k] = v;
    }
    return out;
  };

  const handleSaveMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approvalChecked) {
      setSaveMessage(t.mcp.approvalRequiredErr);
      setSaveMcpState('error');
      window.setTimeout(() => setSaveMcpState('idle'), 1400);
      return;
    }
    setSavingMcp(true);
    setSaveMcpState('loading');
    setSaveMessage(null);
    const args = mcpArgsText
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await saveMcpServer({
      name: mcpName.trim(),
      transport: mcpTransport,
      ...(mcpTransport === 'stdio'
        ? {
            command: mcpCommand.trim(),
            args,
            env: parseEnvMap(mcpEnvText),
          }
        : {
            url: mcpUrl.trim(),
          }),
    });
    setSaveMessage(res.message);
    setSavingMcp(false);
    setSaveMcpState(res.ok ? 'success' : 'error');
    window.setTimeout(() => setSaveMcpState('idle'), 1800);
    if (res.ok) {
      setSubTab('workspace');
    }
  };

  const handleTestServer = async (name: string) => {
    setTestingName(name);
    await testMcpServer(name);
    setTestingName(null);
  };

  return (
    <div
      ref={scrollContainerRef}
      onScroll={handleScroll}
      className="flex-1 overflow-y-auto bg-[#0B0B0D] px-4 sm:px-6 py-5 min-w-0"
    >
      <div className="max-w-6xl mx-auto space-y-5 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#262630] min-w-0">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold text-[#F2F2F5] flex items-center gap-2">
              <PlugZap className="w-4 h-4 text-[#20B8A8]" />
              <span>{t.mcp.title}</span>
            </h1>
            <p className="text-xs text-[#9C9CA8] mt-0.5">{t.mcp.subtitle}</p>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <div className="inline-flex rounded-md bg-[#141418] border border-[#262630] p-0.5">
              <button
                type="button"
                onClick={() => setSubTab('online')}
                className={`relative px-3 py-1 rounded text-xs font-medium cursor-pointer transition-colors ${
                  subTab === 'online' ? 'text-[#F2F2F5]' : 'text-[#9C9CA8] hover:text-[#F2F2F5]'
                }`}
              >
                {subTab === 'online' && (
                  <motion.span
                    layoutId="mcp-subtab-pill"
                    transition={prefersReducedMotion ? { duration: 0.01 } : SPRING_PANEL}
                    className="absolute inset-0 rounded bg-[#20B8A8]/20 border border-[#20B8A8]/35"
                  />
                )}
                <span className="relative z-10">{t.mcp.onlineRegistry}</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('workspace')}
                className={`relative px-3 py-1 rounded text-xs font-medium cursor-pointer transition-colors ${
                  subTab === 'workspace' ? 'text-[#F2F2F5]' : 'text-[#9C9CA8] hover:text-[#F2F2F5]'
                }`}
              >
                {subTab === 'workspace' && (
                  <motion.span
                    layoutId="mcp-subtab-pill"
                    transition={prefersReducedMotion ? { duration: 0.01 } : SPRING_PANEL}
                    className="absolute inset-0 rounded bg-[#20B8A8]/20 border border-[#20B8A8]/35"
                  />
                )}
                <span className="relative z-10">
                  {tf(t.mcp.workspaceCount, { count: localMcpServers.length })}
                </span>
              </button>
            </div>
            <MotionButton type="button" variant="teal" onClick={openManualConfig}>
              <Plus className="w-3.5 h-3.5" />
              <span>{t.mcp.addCustomBtn}</span>
            </MotionButton>
          </div>
        </div>

        <div className="h-0.5 -mt-4 overflow-hidden rounded-full">
          <AnimatePresence>
            {(mcpLoading || localMcpLoading) && (
              <motion.div
                key="mcp-progress"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.micro }}
                className="studio-progress-track h-full w-full"
                aria-hidden="true"
              >
                <div className="studio-progress-bar" />
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <AnimatePresence mode="wait" initial={false}>
        {subTab === 'online' ? (
          <motion.div
            key="mcp-online"
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast, ease: EASE_SETTLE }}
            className="space-y-4 min-w-0"
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 min-w-0">
              <form
                onSubmit={handleSearch}
                className="flex items-center gap-2 flex-1 min-w-0 flex-wrap"
              >
                <div className="relative flex-1 min-w-[140px] max-w-md">
                  <Search className="w-3.5 h-3.5 text-[#6E6E7C] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t.mcp.searchPlaceholder}
                    className="w-full bg-[#141418] border border-[#262630] rounded-md pl-9 pr-3 py-1.5 text-xs text-[#F2F2F5] placeholder-[#6E6E7C] focus:outline-none focus:border-[#20B8A8] transition-colors"
                  />
                </div>
                <select
                  aria-label={t.mcp.transportFilterAria}
                  value={transportFilter}
                  onChange={(e) => {
                    const next = e.target.value as 'all' | 'stdio' | 'http' | 'sse';
                    setTransportFilter(next);
                    void fetchOnlineMcp(query, next, '', false);
                  }}
                  className="bg-[#141418] border border-[#262630] rounded-md px-2.5 py-1.5 text-xs text-[#F2F2F5] focus:outline-none focus:border-[#20B8A8] transition-colors duration-150"
                >
                  <option value="all">{t.mcp.allTransports}</option>
                  <option value="stdio">stdio</option>
                  <option value="http">http</option>
                  <option value="sse">sse</option>
                </select>
                <MotionButton type="submit" variant="teal">
                  {t.common.search}
                </MotionButton>
              </form>

              <div className="flex items-center gap-2 text-[11px] text-[#6E6E7C]">
                {mcpFetchedAt && (
                  <span className="font-mono">
                    {mcpCached ? t.common.cached : t.common.live} ·{' '}
                    {formatTimeSeconds(mcpFetchedAt)}
                  </span>
                )}
                <MotionButton
                  type="button"
                  variant="secondary"
                  disabled={mcpLoading}
                  onClick={() => fetchOnlineMcp(query, transportFilter, '', true)}
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${mcpLoading ? 'animate-spin' : ''}`}
                  />
                  <span>{t.common.refresh}</span>
                </MotionButton>
              </div>
            </div>

            <AnimatePresence>
              {mcpError && (
                <motion.div
                  initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="rounded-lg bg-[#241313] border border-[#6E2727] p-3 text-xs text-[#FCA5A5] flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{mcpError}</span>
                </motion.div>
              )}
            </AnimatePresence>

            {mcpLoading ? (
              <div className="space-y-3" aria-label={t.mcp.loadingOnline}>
                <div className="flex items-center gap-2 text-xs text-[#9C9CA8]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#20B8A8]" />
                  <span>{t.mcp.loadingOnline}</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {[0, 1, 2, 3].map((idx) => (
                    <div
                      key={idx}
                      className="rounded-lg bg-[#141418] border border-[#262630] p-3.5 space-y-3"
                    >
                      <div className="space-y-2">
                        <div className="h-3.5 w-2/5 rounded studio-skeleton" />
                        <div className="h-2.5 w-1/2 rounded studio-skeleton" />
                        <div className="h-3 w-full rounded studio-skeleton mt-2" />
                      </div>
                      <div className="pt-2 border-t border-[#262630] flex items-center justify-between">
                        <div className="h-3 w-16 rounded studio-skeleton" />
                        <div className="h-7 w-28 rounded studio-skeleton" />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : onlineMcpServers.length === 0 ? (
              <motion.div
                {...getEmptyStateMotion(prefersReducedMotion)}
                className="rounded-lg bg-[#141418] border border-[#262630] p-6 text-center text-xs text-[#9C9CA8]"
              >
                {t.mcp.emptyOnline}
              </motion.div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {onlineMcpServers.map((srv) => (
                  <div
                    key={srv.id}
                    className="rounded-lg bg-[#141418] hover:bg-[#17171D] border border-[#262630] hover:border-[#383848] motion-safe:hover:-translate-y-0.5 transition-[transform,border-color,background-color] duration-150 p-3.5 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#F2F2F5] truncate">
                            {srv.title}
                          </div>
                          <div className="text-[11px] font-mono text-[#6E6E7C] truncate">
                            {srv.name} · v{srv.version}
                          </div>
                        </div>
                        <span className="text-[10px] font-mono text-[#20B8A8] shrink-0 uppercase">
                          {srv.transport}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#9C9CA8] line-clamp-2">
                        {srv.description}
                      </p>
                      {srv.requiredEnvVars.length > 0 && (
                        <div className="text-[10px] font-mono text-[#6E6E7C] truncate">
                          {tf(t.mcp.envVars, {
                            vars: srv.requiredEnvVars.join(', '),
                          })}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#262630]">
                      <div className="flex items-center gap-3 text-[11px]">
                        <a
                          href={srv.docsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[#9C9CA8] hover:text-[#F2F2F5]"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>{t.common.docs}</span>
                        </a>
                        {srv.repositoryUrl && (
                          <a
                            href={srv.repositoryUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[#9C9CA8] hover:text-[#F2F2F5]"
                          >
                            {t.common.repo}
                          </a>
                        )}
                      </div>

                      <MotionButton
                        type="button"
                        variant="teal"
                        onClick={() => openFromRegistry(srv)}
                      >
                        {t.mcp.configureAdd}
                      </MotionButton>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Infinite scroll sentinel */}
            {onlineMcpServers.length > 0 && (
              <div
                ref={sentinelRef}
                data-testid="mcp-infinite-sentinel"
                className="py-4 flex items-center justify-center gap-2 text-[11px] font-mono text-[#6E6E7C]"
              >
                {mcpLoadingMore ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#20B8A8]" />
                    <span>{t.mcp.loadingMore}</span>
                  </>
                ) : mcpNextCursor ? (
                  <span>
                    {tf(t.mcp.scrollMore, { count: onlineMcpServers.length })}
                  </span>
                ) : (
                  <span>
                    {tf(t.mcp.allLoaded, { count: onlineMcpServers.length })}
                  </span>
                )}
              </div>
            )}
          </motion.div>
        ) : (
          <motion.div
            key="mcp-workspace"
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast, ease: EASE_SETTLE }}
            className="space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs text-[#9C9CA8]">{t.mcp.localHint}</span>
              <MotionButton
                type="button"
                variant="secondary"
                disabled={bridgeStatus !== 'connected' || localMcpLoading}
                onClick={() => refreshLocalMcp()}
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${localMcpLoading ? 'animate-spin' : ''}`}
                />
                <span>{t.common.refreshLocal}</span>
              </MotionButton>
            </div>

            {bridgeStatus !== 'connected' ? (
              <motion.div
                {...getEmptyStateMotion(prefersReducedMotion)}
                className="rounded-lg bg-[#141418] border border-[#262630] p-4 text-xs text-[#9C9CA8]"
              >
                {t.mcp.bridgeDisconnected}
              </motion.div>
            ) : localMcpServers.length === 0 ? (
              <motion.div
                {...getEmptyStateMotion(prefersReducedMotion)}
                className="rounded-lg bg-[#141418] border border-[#262630] p-6 text-center text-xs text-[#9C9CA8]"
              >
                {t.mcp.emptyLocal}
              </motion.div>
            ) : (
              <div className="space-y-3">
                <AnimatePresence initial={false}>
                  {localMcpServers.map((srv, idx) => {
                    const testRes = mcpTestResults[srv.name];
                    const isTesting = testingName === srv.name;
                    return (
                      <motion.div
                        key={srv.name}
                        {...getListItemMotion(prefersReducedMotion, idx)}
                        className="rounded-lg bg-[#141418] hover:bg-[#17171D] border border-[#262630] hover:border-[#343444] transition-colors duration-150 p-3.5 space-y-2.5"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2">
                              <ConnectionStatusDot
                                sizeClass="w-1.5 h-1.5"
                                status={
                                  isTesting
                                    ? 'loading'
                                    : testRes
                                      ? testRes.connected
                                        ? 'connected'
                                        : 'disconnected'
                                      : srv.enabled
                                        ? 'configured'
                                        : 'untested'
                                }
                              />
                            <span className="text-xs font-semibold font-mono text-[#F2F2F5]">
                              {srv.name}
                            </span>
                            <span className="text-[10px] font-mono uppercase text-[#20B8A8]">
                              {srv.transport}
                            </span>
                            <span
                              className={`text-[10px] font-mono ${
                                srv.enabled ? 'text-[#5CE0D2]' : 'text-[#6E6E7C]'
                              }`}
                            >
                              {srv.enabled ? t.common.active : t.common.inactive}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-[#9C9CA8] truncate">
                            {srv.url
                              ? srv.url
                              : `${srv.command} ${srv.args.join(' ')}`}
                          </div>
                          {srv.envKeys.length > 0 && (
                            <div className="text-[10px] font-mono text-[#6E6E7C]">
                              {tf(t.mcp.envKeys, { keys: srv.envKeys.join(', ') })}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                          {srv.enabled && (
                            <MotionButton
                              type="button"
                              variant="teal"
                              disabled={isTesting}
                              onClick={() => handleTestServer(srv.name)}
                            >
                              {isTesting ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Wrench className="w-3.5 h-3.5" />
                              )}
                              <span>{t.mcp.testTools}</span>
                            </MotionButton>
                          )}
                          <MotionButton
                            type="button"
                            variant="secondary"
                            onClick={() => toggleMcpServer(srv.name)}
                          >
                            {srv.enabled ? t.common.disable : t.common.enable}
                          </MotionButton>
                          <MotionButton
                            type="button"
                            variant="danger"
                            aria-label={`${t.mcp.deleteMcpTitle}: ${srv.name}`}
                            title={t.mcp.deleteMcpTitle}
                            onClick={() =>
                              requestConfirmation({
                                title: t.mcp.deleteMcpTitle,
                                message: tf(t.mcp.deleteMcpMsg, { name: srv.name }),
                                confirmLabel: t.common.delete,
                                danger: true,
                                onConfirm: () => deleteMcpServer(srv.name),
                              })
                            }
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </MotionButton>
                        </div>
                      </div>

                      <AnimatePresence>
                        {testRes && (
                          <motion.div
                            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0 }}
                            transition={{
                              duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast,
                              ease: EASE_SETTLE,
                            }}
                            className={`rounded-md p-2.5 border text-[11px] space-y-1.5 ${
                              testRes.connected
                                ? 'bg-[#20B8A8]/10 border-[#20B8A8]/40 text-[#5CE0D2]'
                                : 'bg-[#241313] border-[#6E2727] text-[#FCA5A5]'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="inline-flex items-center gap-1.5 font-medium">
                                {testRes.connected ? (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                ) : (
                                  <AlertCircle className="w-3.5 h-3.5" />
                                )}
                                {testRes.connected
                                  ? tf(t.mcp.handshakeOk, {
                                      count: testRes.tools.length,
                                    })
                                  : t.mcp.connectionFailed}
                              </span>
                              <span className="font-mono text-[10px]">
                                {testRes.testedAt}
                              </span>
                            </div>
                            {testRes.error && (
                              <div className="font-mono text-[11px] break-all">
                                {testRes.error}
                              </div>
                            )}
                            {testRes.tools.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {testRes.tools.map((toolItem) => (
                                  <span
                                    key={toolItem.name}
                                    title={toolItem.description}
                                    className="px-2 py-0.5 rounded bg-[#0B0B0D] border border-[#262630] font-mono text-[10px] text-[#F2F2F5]"
                                  >
                                    {toolItem.name}
                                  </span>
                                ))}
                              </div>
                            )}
                          </motion.div>
                        )}
                      </AnimatePresence>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              </div>
            )}

            {mcpCliOutput && (
              <pre className="p-3 rounded-md bg-[#141418] border border-[#262630] font-mono text-[11px] text-[#9C9CA8] overflow-x-auto">
                {mcpCliOutput}
              </pre>
            )}
          </motion.div>
        )}
        </AnimatePresence>
      </div>

      {/* Add / Security Approval Modal for .mcp.json */}
      <Modal
        isOpen={configOpen}
        onClose={() => setConfigOpen(false)}
        title={t.mcp.modalTitle}
        subtitle={t.mcp.modalSub}
        footer={
          <>
            <MotionButton
              type="button"
              variant="ghost"
              onClick={() => setConfigOpen(false)}
            >
              {t.common.close}
            </MotionButton>
            <MotionButton
              type="submit"
              form="mcp-config-form"
              variant="teal"
              asyncState={saveMcpState}
              idleLabel={t.mcp.approveSave}
              loadingLabel={t.mcp.saving}
              successLabel={t.common.saved}
              errorLabel={t.common.failed}
              disabled={savingMcp || bridgeStatus !== 'connected'}
            >
              {t.mcp.approveSave}
            </MotionButton>
          </>
        }
      >
        <form id="mcp-config-form" onSubmit={handleSaveMcp} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] text-[#9C9CA8] mb-1">
                {t.mcp.serverNameLabel}
              </label>
              <input
                type="text"
                required
                value={mcpName}
                onChange={(e) => setMcpName(e.target.value)}
                placeholder="context7"
                className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 font-mono text-[#F2F2F5] focus:outline-none focus:border-[#20B8A8] transition-colors duration-150"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#9C9CA8] mb-1">
                {t.mcp.transportLabel}
              </label>
              <select
                value={mcpTransport}
                onChange={(e) =>
                  setMcpTransport(e.target.value as 'stdio' | 'http' | 'sse')
                }
                className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 text-[#F2F2F5] focus:outline-none focus:border-[#20B8A8] transition-colors duration-150"
              >
                <option value="http">HTTP</option>
                <option value="sse">SSE</option>
                <option value="stdio">{t.mcp.transportStdioLocal}</option>
              </select>
            </div>
          </div>

          {mcpTransport === 'stdio' ? (
            <>
              <div>
                <label className="block text-[11px] text-[#9C9CA8] mb-1">
                  {t.mcp.commandLabel}
                </label>
                <input
                  type="text"
                  required
                  value={mcpCommand}
                  onChange={(e) => setMcpCommand(e.target.value)}
                  placeholder="npx"
                  className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 font-mono text-[#F2F2F5] focus:outline-none focus:border-[#20B8A8] transition-colors duration-150"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#9C9CA8] mb-1">
                  {t.mcp.argsLabel}
                </label>
                <input
                  type="text"
                  value={mcpArgsText}
                  onChange={(e) => setMcpArgsText(e.target.value)}
                  placeholder="-y @modelcontextprotocol/server-github"
                  className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 font-mono text-[#F2F2F5] focus:outline-none focus:border-[#20B8A8] transition-colors duration-150"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#9C9CA8] mb-1">
                  {t.mcp.envVarsLabel}
                </label>
                <textarea
                  rows={3}
                  value={mcpEnvText}
                  onChange={(e) => setMcpEnvText(e.target.value)}
                  placeholder="GITHUB_TOKEN=..."
                  className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 font-mono text-[#F2F2F5] focus:outline-none focus:border-[#20B8A8] transition-colors duration-150"
                />
              </div>
            </>
          ) : (
            <div>
              <label className="block text-[11px] text-[#9C9CA8] mb-1">
                {t.mcp.endpointUrlLabel}
              </label>
              <input
                type="url"
                required
                value={mcpUrl}
                onChange={(e) => setMcpUrl(e.target.value)}
                placeholder="https://mcp.example.com/mcp"
                className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 font-mono text-[#F2F2F5] focus:outline-none focus:border-[#20B8A8] transition-colors duration-150"
              />
            </div>
          )}

          <div
            onClick={() => setApprovalChecked((prev) => !prev)}
            className="flex items-start gap-2.5 rounded-md bg-[#1B1B22] hover:bg-[#21212B] border border-[#262630] p-2.5 transition-colors cursor-pointer"
          >
            <div onClick={(e) => e.stopPropagation()} className="mt-0.5">
              <MotionCheckbox
                checked={approvalChecked}
                onChange={setApprovalChecked}
                accent="teal"
                ariaLabel={t.mcp.approvalText}
              />
            </div>
            <span className="text-[11px] text-[#9C9CA8]">
              <strong className="text-[#F2F2F5] inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-[#20B8A8]" />
                {t.mcp.approvalTitle}
              </strong>{' '}
              {t.mcp.approvalText}
            </span>
          </div>

          {bridgeStatus !== 'connected' && (
            <p className="text-[11px] text-[#FF7A1A]">{t.mcp.connectBridgeNotice}</p>
          )}

          <AnimatePresence>
            {saveMessage && (
              <motion.div
                initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="rounded-md bg-[#1B1B22] border border-[#262630] p-2.5 text-[11px] text-[#F2F2F5]"
              >
                {saveMessage}
              </motion.div>
            )}
          </AnimatePresence>
        </form>
      </Modal>
    </div>
  );
};
