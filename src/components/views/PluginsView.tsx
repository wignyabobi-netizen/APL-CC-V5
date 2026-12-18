import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  ExternalLink,
  Loader2,
  Puzzle,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { OnlinePluginResult } from '../../types/studio';
import { Modal } from '../ui/Modal';
import { AsyncButtonState, MotionButton } from '../ui/MotionButton';
import {
  EASE_SETTLE,
  MOTION_DURATION,
  SPRING_PANEL,
  getEmptyStateMotion,
  getListItemMotion,
} from '../ui/motionSystem';

export const PluginsView: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();
  const {
    t,
    tf,
    formatTimeSeconds,
    onlinePlugins,
    pluginsLoading,
    pluginsLoadingMore,
    pluginsError,
    pluginsPage,
    pluginsHasMore,
    pluginsFetchedAt,
    pluginsCached,
    fetchOnlinePlugins,
    localPlugins,
    localPluginsLoading,
    pluginsCliSupported,
    pluginsCliOutput,
    refreshLocalPlugins,
    runPluginAction,
    bridgeStatus,
  } = useStudio();

  const [subTab, setSubTab] = useState<'online' | 'local'>('online');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'all' | 'Official' | 'Community'>('all');
  const [pendingApprovalPlugin, setPendingApprovalPlugin] =
    useState<OnlinePluginResult | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionBtnState, setActionBtnState] = useState<AsyncButtonState>('idle');
  const [actionResult, setActionResult] = useState<string | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const didInitialFetchRef = useRef(false);

  useEffect(() => {
    if (
      !didInitialFetchRef.current &&
      onlinePlugins.length === 0 &&
      !pluginsLoading &&
      !pluginsError
    ) {
      didInitialFetchRef.current = true;
      void fetchOnlinePlugins('', 'all', 1, false);
    }
  }, [fetchOnlinePlugins, onlinePlugins.length, pluginsError, pluginsLoading]);

  const loadNextPage = useCallback(() => {
    if (
      subTab !== 'online' ||
      !pluginsHasMore ||
      pluginsLoading ||
      pluginsLoadingMore ||
      pluginsError
    ) {
      return;
    }
    void fetchOnlinePlugins(query, category, pluginsPage + 1, false);
  }, [
    category,
    fetchOnlinePlugins,
    pluginsError,
    pluginsHasMore,
    pluginsLoading,
    pluginsLoadingMore,
    pluginsPage,
    query,
    subTab,
  ]);

  useEffect(() => {
    if (subTab !== 'online' || !pluginsHasMore) return;
    const root = scrollContainerRef.current;
    const target = sentinelRef.current;
    if (!root || !target || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadNextPage();
        }
      },
      { root, rootMargin: '260px' }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [loadNextPage, pluginsHasMore, subTab]);

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 280) {
      loadNextPage();
    }
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    void fetchOnlinePlugins(query, category, 1, false);
  };

  const handleInstallPlugin = async (plugin: OnlinePluginResult) => {
    setActionBusy(true);
    setActionBtnState('loading');
    setActionResult(null);
    const action =
      plugin.category === 'Official' ? 'install' : 'marketplace-add';
    const target =
      plugin.category === 'Official'
        ? plugin.pluginRef
        : plugin.marketplaceRequired || plugin.pluginRef;
    const res = await runPluginAction(action, target, true);
    setActionResult(res.message);
    setActionBtnState(res.ok ? 'success' : 'error');
    setActionBusy(false);
    window.setTimeout(() => {
      setActionBtnState('idle');
    }, 1800);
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
              <Puzzle className="w-4 h-4 text-[#FF7A1A]" />
              <span>{t.plugins.title}</span>
            </h1>
            <p className="text-xs text-[#9C9CA8] mt-0.5">{t.plugins.subtitle}</p>
          </div>

          <div className="inline-flex rounded-md bg-[#141418] border border-[#262630] p-0.5 self-start shrink-0">
            <button
              type="button"
              onClick={() => setSubTab('online')}
              className={`relative px-3 py-1 rounded text-xs font-medium cursor-pointer transition-colors ${
                subTab === 'online' ? 'text-[#F2F2F5]' : 'text-[#9C9CA8] hover:text-[#F2F2F5]'
              }`}
            >
              {subTab === 'online' && (
                <motion.span
                  layoutId="plugins-subtab-pill"
                  transition={prefersReducedMotion ? { duration: 0.01 } : SPRING_PANEL}
                  className="absolute inset-0 rounded bg-[#FF7A1A]/20 border border-[#FF7A1A]/35"
                />
              )}
              <span className="relative z-10">{t.plugins.onlineCatalog}</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('local')}
              className={`relative px-3 py-1 rounded text-xs font-medium cursor-pointer transition-colors ${
                subTab === 'local' ? 'text-[#F2F2F5]' : 'text-[#9C9CA8] hover:text-[#F2F2F5]'
              }`}
            >
              {subTab === 'local' && (
                <motion.span
                  layoutId="plugins-subtab-pill"
                  transition={prefersReducedMotion ? { duration: 0.01 } : SPRING_PANEL}
                  className="absolute inset-0 rounded bg-[#FF7A1A]/20 border border-[#FF7A1A]/35"
                />
              )}
              <span className="relative z-10">
                {tf(t.plugins.installedCount, { count: localPlugins.length })}
              </span>
            </button>
          </div>
        </div>

        <div className="h-0.5 -mt-4 overflow-hidden rounded-full">
          <AnimatePresence>
            {(pluginsLoading || localPluginsLoading) && (
              <motion.div
                key="plugins-progress"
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
            key="plugins-online"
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
                    placeholder={t.plugins.searchPlaceholder}
                    className="w-full bg-[#141418] border border-[#262630] rounded-md pl-9 pr-3 py-1.5 text-xs text-[#F2F2F5] placeholder-[#6E6E7C] focus:outline-none focus:border-[#FF7A1A] transition-colors"
                  />
                </div>
                <select
                  aria-label={t.plugins.filterCategoryAria}
                  value={category}
                  onChange={(e) => {
                    const next = e.target.value as 'all' | 'Official' | 'Community';
                    setCategory(next);
                    void fetchOnlinePlugins(query, next, 1, false);
                  }}
                  className="bg-[#141418] border border-[#262630] rounded-md px-2.5 py-1.5 text-xs text-[#F2F2F5] focus:outline-none focus:border-[#FF7A1A] transition-colors duration-150"
                >
                  <option value="all">{t.plugins.allSources}</option>
                  <option value="Official">{t.plugins.official}</option>
                  <option value="Community">{t.plugins.community}</option>
                </select>
                <MotionButton type="submit" variant="primary">
                  {t.common.search}
                </MotionButton>
              </form>

              <div className="flex items-center gap-2 text-[11px] text-[#6E6E7C]">
                {pluginsFetchedAt && (
                  <span className="font-mono">
                    {pluginsCached ? t.common.cached : t.common.live} ·{' '}
                    {formatTimeSeconds(pluginsFetchedAt)}
                  </span>
                )}
                <MotionButton
                  type="button"
                  variant="secondary"
                  disabled={pluginsLoading}
                  onClick={() => fetchOnlinePlugins(query, category, 1, true)}
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${pluginsLoading ? 'animate-spin' : ''}`}
                  />
                  <span>{t.common.refresh}</span>
                </MotionButton>
              </div>
            </div>

            <AnimatePresence>
              {pluginsError && (
                <motion.div
                  initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="rounded-lg bg-[#241313] border border-[#6E2727] p-3 text-xs text-[#FCA5A5] flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{pluginsError}</span>
                </motion.div>
              )}
            </AnimatePresence>

            {pluginsLoading ? (
              <div className="space-y-3" aria-label={t.plugins.loadingOnline}>
                <div className="flex items-center gap-2 text-xs text-[#9C9CA8]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF7A1A]" />
                  <span>{t.plugins.loadingOnline}</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {[0, 1, 2, 3].map((idx) => (
                    <div
                      key={idx}
                      className="rounded-lg bg-[#141418] border border-[#262630] p-3.5 space-y-3"
                    >
                      <div className="space-y-2">
                        <div className="h-3.5 w-2/5 rounded studio-skeleton" />
                        <div className="h-2.5 w-1/3 rounded studio-skeleton" />
                        <div className="h-3 w-full rounded studio-skeleton mt-2" />
                        <div className="h-2.5 w-3/4 rounded studio-skeleton" />
                      </div>
                      <div className="pt-2 border-t border-[#262630] flex items-center justify-between">
                        <div className="h-3 w-16 rounded studio-skeleton" />
                        <div className="h-7 w-28 rounded studio-skeleton" />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : onlinePlugins.length === 0 ? (
              <motion.div
                {...getEmptyStateMotion(prefersReducedMotion)}
                className="rounded-lg bg-[#141418] border border-[#262630] p-6 text-center text-xs text-[#9C9CA8]"
              >
                {t.plugins.emptyOnline}
              </motion.div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {onlinePlugins.map((pl) => (
                  <div
                    key={pl.id}
                    className="rounded-lg bg-[#141418] hover:bg-[#17171D] border border-[#262630] hover:border-[#383848] motion-safe:hover:-translate-y-0.5 transition-[transform,border-color,background-color] duration-150 p-3.5 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-[#F2F2F5] truncate">
                              {pl.name}
                            </span>
                            <span
                              className={`text-[10px] font-mono ${
                                pl.category === 'Official'
                                  ? 'text-[#20B8A8]'
                                  : 'text-[#9C9CA8]'
                              }`}
                            >
                              {pl.category === 'Official'
                                ? t.plugins.official
                                : t.plugins.community}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#9C9CA8] truncate">
                            {pl.author} · {pl.version}
                          </div>
                        </div>
                      </div>
                      <p className="text-[11px] text-[#9C9CA8] line-clamp-2">
                        {pl.description}
                      </p>
                      <div className="text-[10px] font-mono text-[#6E6E7C] truncate">
                        {tf(t.plugins.commandPrefix, { cmd: pl.installCommand })}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#262630]">
                      <div className="flex items-center gap-3 text-[11px]">
                        <a
                          href={pl.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[#9C9CA8] hover:text-[#F2F2F5]"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>{t.common.repo}</span>
                        </a>
                        <a
                          href={pl.docsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[#9C9CA8] hover:text-[#F2F2F5]"
                        >
                          <span>{t.common.docs}</span>
                        </a>
                      </div>

                      <MotionButton
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          setActionResult(null);
                          setActionBtnState('idle');
                          setPendingApprovalPlugin(pl);
                        }}
                      >
                        {pl.category === 'Official'
                          ? t.plugins.installPlugin
                          : t.plugins.reviewAdd}
                      </MotionButton>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Infinite scroll sentinel */}
            {onlinePlugins.length > 0 && (
              <div
                ref={sentinelRef}
                data-testid="plugins-infinite-sentinel"
                className="py-4 flex items-center justify-center gap-2 text-[11px] font-mono text-[#6E6E7C]"
              >
                {pluginsLoadingMore ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF7A1A]" />
                    <span>{t.plugins.loadingMore}</span>
                  </>
                ) : pluginsHasMore ? (
                  <span>
                    {tf(t.plugins.scrollMore, { count: onlinePlugins.length })}
                  </span>
                ) : (
                  <span>
                    {tf(t.plugins.allLoaded, { count: onlinePlugins.length })}
                  </span>
                )}
              </div>
            )}
          </motion.div>
        ) : (
          <motion.div
            key="plugins-local"
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast, ease: EASE_SETTLE }}
            className="space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs text-[#9C9CA8]">{t.plugins.localHint}</span>
              <MotionButton
                type="button"
                variant="secondary"
                disabled={bridgeStatus !== 'connected' || localPluginsLoading}
                onClick={() => refreshLocalPlugins()}
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${localPluginsLoading ? 'animate-spin' : ''}`}
                />
                <span>{t.common.refreshLocal}</span>
              </MotionButton>
            </div>

            {bridgeStatus !== 'connected' ? (
              <motion.div
                {...getEmptyStateMotion(prefersReducedMotion)}
                className="rounded-lg bg-[#141418] border border-[#262630] p-4 text-xs text-[#9C9CA8]"
              >
                {t.plugins.bridgeDisconnected}
              </motion.div>
            ) : (
              <>
                {!pluginsCliSupported && (
                  <div className="rounded-lg bg-[#141418] border border-[#FF7A1A]/40 p-3 text-xs text-[#FCD34D]">
                    {t.plugins.cliUnsupported}
                  </div>
                )}

                {localPlugins.length === 0 ? (
                  <motion.div
                    {...getEmptyStateMotion(prefersReducedMotion)}
                    className="rounded-lg bg-[#141418] border border-[#262630] p-6 text-center text-xs text-[#9C9CA8]"
                  >
                    {t.plugins.emptyLocal}
                  </motion.div>
                ) : (
                  <div className="space-y-2.5">
                    <AnimatePresence initial={false}>
                      {localPlugins.map((pl, idx) => (
                        <motion.div
                          key={pl.id}
                          {...getListItemMotion(prefersReducedMotion, idx)}
                          className="rounded-lg bg-[#141418] hover:bg-[#17171D] border border-[#262630] hover:border-[#343444] transition-colors duration-150 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-[#F2F2F5]">
                              {pl.name}
                            </span>
                            <span className="text-[10px] font-mono text-[#6E6E7C]">
                              {pl.version}
                            </span>
                            <span className="text-[10px] font-mono text-[#20B8A8]">
                              {pl.status}
                            </span>
                          </div>
                          <div className="text-[10px] font-mono text-[#6E6E7C] truncate">
                            {pl.source}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <MotionButton
                            type="button"
                            variant="secondary"
                            onClick={() =>
                              runPluginAction(pl.enabled ? 'disable' : 'enable', pl.id)
                            }
                          >
                            {pl.enabled ? t.common.disable : t.common.enable}
                          </MotionButton>
                          <MotionButton
                            type="button"
                            variant="secondary"
                            onClick={() => runPluginAction('update', pl.id)}
                          >
                            {t.common.update}
                          </MotionButton>
                          <MotionButton
                            type="button"
                            variant="danger"
                            aria-label={`${t.common.delete}: ${pl.name}`}
                            title={t.common.delete}
                            onClick={() => runPluginAction('uninstall', pl.id)}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </MotionButton>
                        </div>
                      </motion.div>
                      ))}
                    </AnimatePresence>
                  </div>
                )}

                {pluginsCliOutput && (
                  <pre className="p-3 rounded-md bg-[#141418] border border-[#262630] font-mono text-[11px] text-[#9C9CA8] overflow-x-auto">
                    {pluginsCliOutput}
                  </pre>
                )}
              </>
            )}
          </motion.div>
        )}
        </AnimatePresence>
      </div>

      {/* Plugin Marketplace / Install Security Modal */}
      <Modal
        isOpen={Boolean(pendingApprovalPlugin)}
        onClose={() => setPendingApprovalPlugin(null)}
        title={
          pendingApprovalPlugin
            ? tf(t.plugins.modalTitle, { name: pendingApprovalPlugin.name })
            : ''
        }
        subtitle={pendingApprovalPlugin?.sourceName}
        footer={
          <>
            <MotionButton
              type="button"
              variant="ghost"
              onClick={() => setPendingApprovalPlugin(null)}
            >
              {t.common.close}
            </MotionButton>
            {pendingApprovalPlugin && (
              <MotionButton
                type="button"
                variant="primary"
                asyncState={actionBtnState}
                idleLabel={
                  pendingApprovalPlugin.category === 'Official'
                    ? t.plugins.approveInstall
                    : t.plugins.approveMarketplace
                }
                loadingLabel={t.plugins.executing}
                successLabel={t.common.saved}
                errorLabel={t.common.failed}
                disabled={actionBusy || bridgeStatus !== 'connected'}
                onClick={() => handleInstallPlugin(pendingApprovalPlugin)}
              >
                {pendingApprovalPlugin.category === 'Official'
                  ? t.plugins.approveInstall
                  : t.plugins.approveMarketplace}
              </MotionButton>
            )}
          </>
        }
      >
        {pendingApprovalPlugin && (
          <div className="space-y-3 text-xs">
            <div className="rounded-md bg-[#1B1B22] border border-[#262630] p-3 flex items-start gap-2.5 text-[#9C9CA8]">
              <ShieldAlert className="w-4 h-4 text-[#FF7A1A] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-medium text-[#F2F2F5]">
                  {t.plugins.securityTitle}
                </div>
                <p className="text-[11px]">{t.plugins.securityBody}</p>
              </div>
            </div>

            <div className="rounded-md bg-[#0B0B0D] border border-[#262630] p-2.5 font-mono text-[11px] text-[#F2F2F5]">
              {pendingApprovalPlugin.installCommand}
            </div>

            {bridgeStatus !== 'connected' && (
              <p className="text-[11px] text-[#FF7A1A]">
                {t.plugins.connectBridgeNotice}
              </p>
            )}

            <AnimatePresence>
              {actionResult && (
                <motion.div
                  initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="rounded-md bg-[#1B1B22] border border-[#262630] p-2.5 font-mono text-[11px] text-[#F2F2F5]"
                >
                  {actionResult}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </Modal>
    </div>
  );
};
