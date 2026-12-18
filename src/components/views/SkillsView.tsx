import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  Blocks,
  CheckCircle2,
  ExternalLink,
  Eye,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { OnlineSkillResult } from '../../types/studio';
import { Modal } from '../ui/Modal';
import { AsyncButtonState, MotionButton } from '../ui/MotionButton';
import {
  EASE_SETTLE,
  MOTION_DURATION,
  SPRING_PANEL,
  getEmptyStateMotion,
  getListItemMotion,
} from '../ui/motionSystem';

export const SkillsView: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();
  const {
    t,
    tf,
    language,
    formatTimeSeconds,
    onlineSkills,
    skillsLoading,
    skillsLoadingMore,
    skillsError,
    skillsPage,
    skillsHasMore,
    skillsFetchedAt,
    skillsCached,
    fetchOnlineSkills,
    localSkills,
    localSkillsLoading,
    refreshLocalSkills,
    installOnlineSkill,
    toggleLocalSkill,
    uninstallLocalSkill,
    bridgeStatus,
    requestConfirmation,
  } = useStudio();

  const [subTab, setSubTab] = useState<'online' | 'local'>('online');
  const [query, setQuery] = useState('');
  const [inspectingSkill, setInspectingSkill] = useState<OnlineSkillResult | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailData, setDetailData] = useState<{
    content: string;
    instructionsPreview: string;
    validStructure: boolean;
    validationNote: string;
  } | null>(null);
  const [installScope, setInstallScope] = useState<'project' | 'user'>('project');
  const [installing, setInstalling] = useState(false);
  const [installState, setInstallState] = useState<AsyncButtonState>('idle');
  const [installFeedback, setInstallFeedback] = useState<string | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const didInitialFetchRef = useRef(false);

  useEffect(() => {
    if (
      !didInitialFetchRef.current &&
      onlineSkills.length === 0 &&
      !skillsLoading &&
      !skillsError
    ) {
      didInitialFetchRef.current = true;
      void fetchOnlineSkills('', 1, false);
    }
  }, [fetchOnlineSkills, onlineSkills.length, skillsError, skillsLoading]);

  const loadNextPage = useCallback(() => {
    if (
      subTab !== 'online' ||
      !skillsHasMore ||
      skillsLoading ||
      skillsLoadingMore ||
      skillsError
    ) {
      return;
    }
    void fetchOnlineSkills(query, skillsPage + 1, false);
  }, [
    fetchOnlineSkills,
    query,
    skillsError,
    skillsHasMore,
    skillsLoading,
    skillsLoadingMore,
    skillsPage,
    subTab,
  ]);

  useEffect(() => {
    if (subTab !== 'online' || !skillsHasMore) return;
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
  }, [loadNextPage, skillsHasMore, subTab]);

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 280) {
      loadNextPage();
    }
  };

  const openSkillInspector = async (skill: OnlineSkillResult) => {
    setInspectingSkill(skill);
    setDetailData(null);
    setDetailError(null);
    setInstallFeedback(null);
    setInstallState('idle');
    setDetailLoading(true);
    try {
      const res = await fetch(
        `/api/discovery/skill-detail?rawUrl=${encodeURIComponent(skill.rawSkillUrl)}&lang=${language}`
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setDetailData(data);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : t.common.failed);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    void fetchOnlineSkills(query, 1, false);
  };

  const handleApproveAndInstall = async () => {
    if (!inspectingSkill) return;
    setInstalling(true);
    setInstallState('loading');
    setInstallFeedback(null);
    const result = await installOnlineSkill(inspectingSkill, installScope);
    setInstallFeedback(result.message);
    setInstallState(result.ok ? 'success' : 'error');
    setInstalling(false);
    window.setTimeout(() => {
      setInstallState('idle');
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
              <Blocks className="w-4 h-4 text-[#8B78E6]" />
              <span>{t.skills.title}</span>
            </h1>
            <p className="text-xs text-[#9C9CA8] mt-0.5">{t.skills.subtitle}</p>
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
                  layoutId="skills-subtab-pill"
                  transition={prefersReducedMotion ? { duration: 0.01 } : SPRING_PANEL}
                  className="absolute inset-0 rounded bg-[#8B78E6]/20 border border-[#8B78E6]/35"
                />
              )}
              <span className="relative z-10">{t.skills.discoverOnline}</span>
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
                  layoutId="skills-subtab-pill"
                  transition={prefersReducedMotion ? { duration: 0.01 } : SPRING_PANEL}
                  className="absolute inset-0 rounded bg-[#8B78E6]/20 border border-[#8B78E6]/35"
                />
              )}
              <span className="relative z-10">
                {tf(t.skills.installedCount, { count: localSkills.length })}
              </span>
            </button>
          </div>
        </div>

        <div className="h-0.5 -mt-4 overflow-hidden rounded-full">
          <AnimatePresence>
            {(skillsLoading || localSkillsLoading) && (
              <motion.div
                key="skills-progress"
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
            key="skills-online"
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast, ease: EASE_SETTLE }}
            className="space-y-4 min-w-0"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 min-w-0">
              <form onSubmit={handleSearch} className="flex items-center gap-2 flex-1 min-w-0 flex-wrap">
                <div className="relative flex-1 min-w-[140px] max-w-md">
                  <Search className="w-3.5 h-3.5 text-[#6E6E7C] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t.skills.searchPlaceholder}
                    className="w-full bg-[#141418] border border-[#262630] rounded-md pl-9 pr-3 py-1.5 text-xs text-[#F2F2F5] placeholder-[#6E6E7C] focus:outline-none focus:border-[#8B78E6] transition-colors"
                  />
                </div>
                <MotionButton type="submit" variant="violet">
                  {t.common.search}
                </MotionButton>
              </form>

              <div className="flex items-center gap-2 text-[11px] text-[#6E6E7C]">
                {skillsFetchedAt && (
                  <span className="font-mono">
                    {skillsCached ? t.common.cached : t.common.live} ·{' '}
                    {formatTimeSeconds(skillsFetchedAt)}
                  </span>
                )}
                <MotionButton
                  type="button"
                  variant="secondary"
                  disabled={skillsLoading}
                  onClick={() => fetchOnlineSkills(query, 1, true)}
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${skillsLoading ? 'animate-spin' : ''}`}
                  />
                  <span>{t.common.refresh}</span>
                </MotionButton>
              </div>
            </div>

            <AnimatePresence>
              {skillsError && (
                <motion.div
                  initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="rounded-lg bg-[#241313] border border-[#6E2727] p-3 text-xs text-[#FCA5A5] flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{skillsError}</span>
                </motion.div>
              )}
            </AnimatePresence>

            {skillsLoading ? (
              <div className="space-y-3" aria-label={t.skills.loadingOnline}>
                <div className="flex items-center gap-2 text-xs text-[#9C9CA8]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8B78E6]" />
                  <span>{t.skills.loadingOnline}</span>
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
                        <div className="h-3 w-4/5 rounded studio-skeleton" />
                      </div>
                      <div className="pt-2 border-t border-[#262630] flex items-center justify-between">
                        <div className="h-3 w-14 rounded studio-skeleton" />
                        <div className="h-7 w-28 rounded studio-skeleton" />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : onlineSkills.length === 0 ? (
              <motion.div
                {...getEmptyStateMotion(prefersReducedMotion)}
                className="rounded-lg bg-[#141418] border border-[#262630] p-6 text-center text-xs text-[#9C9CA8]"
              >
                {t.skills.emptyOnline}
              </motion.div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {onlineSkills.map((skill) => (
                  <div
                    key={skill.id}
                    className="rounded-lg bg-[#141418] hover:bg-[#17171D] border border-[#262630] hover:border-[#383848] motion-safe:hover:-translate-y-0.5 transition-[transform,border-color,background-color] duration-150 p-3.5 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#F2F2F5] truncate">
                            {skill.name}
                          </div>
                          <div className="text-[11px] text-[#9C9CA8] truncate">
                            {skill.author} · {skill.sourceName}
                          </div>
                        </div>
                        <span className="text-[10px] font-mono text-[#6E6E7C] shrink-0">
                          {skill.version}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#9C9CA8] line-clamp-2">
                        {skill.description}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#262630]">
                      <a
                        href={skill.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-[#9C9CA8] hover:text-[#F2F2F5]"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>{t.common.source}</span>
                      </a>

                      <MotionButton
                        type="button"
                        variant="violet"
                        onClick={() => openSkillInspector(skill)}
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>{t.skills.inspectBtn}</span>
                      </MotionButton>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Infinite scroll sentinel */}
            {onlineSkills.length > 0 && (
              <div
                ref={sentinelRef}
                data-testid="skills-infinite-sentinel"
                className="py-4 flex items-center justify-center gap-2 text-[11px] font-mono text-[#6E6E7C]"
              >
                {skillsLoadingMore ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8B78E6]" />
                    <span>{t.skills.loadingMore}</span>
                  </>
                ) : skillsHasMore ? (
                  <span>
                    {tf(t.skills.scrollMore, { count: onlineSkills.length })}
                  </span>
                ) : (
                  <span>
                    {tf(t.skills.allLoaded, { count: onlineSkills.length })}
                  </span>
                )}
              </div>
            )}
          </motion.div>
        ) : (
          <motion.div
            key="skills-local"
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast, ease: EASE_SETTLE }}
            className="space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs text-[#9C9CA8]">{t.skills.localHint}</span>
              <MotionButton
                type="button"
                variant="secondary"
                disabled={bridgeStatus !== 'connected' || localSkillsLoading}
                onClick={() => refreshLocalSkills()}
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${localSkillsLoading ? 'animate-spin' : ''}`}
                />
                <span>{t.common.refreshLocal}</span>
              </MotionButton>
            </div>

            {bridgeStatus !== 'connected' ? (
              <motion.div
                {...getEmptyStateMotion(prefersReducedMotion)}
                className="rounded-lg bg-[#141418] border border-[#262630] p-4 text-xs text-[#9C9CA8]"
              >
                {t.skills.bridgeDisconnected}
              </motion.div>
            ) : localSkills.length === 0 ? (
              <motion.div
                {...getEmptyStateMotion(prefersReducedMotion)}
                className="rounded-lg bg-[#141418] border border-[#262630] p-6 text-center text-xs text-[#9C9CA8]"
              >
                {t.skills.emptyLocal}
              </motion.div>
            ) : (
              <div className="space-y-2.5">
                <AnimatePresence initial={false}>
                  {localSkills.map((sk, idx) => (
                    <motion.div
                      key={sk.id}
                      {...getListItemMotion(prefersReducedMotion, idx)}
                      className="rounded-lg bg-[#141418] hover:bg-[#17171D] border border-[#262630] hover:border-[#343444] transition-colors duration-150 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-[#F2F2F5]">
                          {sk.name}
                        </span>
                        <span className="text-[10px] font-mono text-[#6E6E7C]">
                          {sk.scope}
                        </span>
                        <span
                          className={`text-[10px] font-mono ${
                            sk.valid ? 'text-[#20B8A8]' : 'text-[#FBBF24]'
                          }`}
                        >
                          {sk.valid
                            ? t.skills.validFrontmatter
                            : t.skills.needsFrontmatter}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#9C9CA8] truncate">
                        {sk.description || sk.preview}
                      </p>
                      <div className="text-[10px] font-mono text-[#6E6E7C] truncate">
                        {sk.path}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <MotionButton
                        type="button"
                        variant={sk.enabled ? 'teal' : 'secondary'}
                        onClick={() => toggleLocalSkill(sk)}
                      >
                        {sk.enabled ? t.common.active : t.common.inactive}
                      </MotionButton>
                      <MotionButton
                        type="button"
                        variant="danger"
                        aria-label={`${t.skills.uninstallTitle}: ${sk.name}`}
                        title={t.skills.uninstallTitle}
                        onClick={() =>
                          requestConfirmation({
                            title: t.skills.uninstallTitle,
                            message: tf(t.skills.uninstallMsg, {
                              name: sk.name,
                              path: sk.path,
                            }),
                            confirmLabel: t.skills.uninstallConfirm,
                            danger: true,
                            onConfirm: () => uninstallLocalSkill(sk),
                          })
                        }
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </MotionButton>
                    </div>
                  </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            )}
          </motion.div>
        )}
        </AnimatePresence>
      </div>

      {/* Inspect SKILL.md & Approve Installation Modal */}
      <Modal
        isOpen={Boolean(inspectingSkill)}
        onClose={() => setInspectingSkill(null)}
        maxWidthClass="max-w-2xl"
        title={
          inspectingSkill
            ? tf(t.skills.modalTitle, { name: inspectingSkill.name })
            : ''
        }
        subtitle={inspectingSkill?.rawSkillUrl}
        footer={
          <>
            <MotionButton
              type="button"
              variant="ghost"
              onClick={() => setInspectingSkill(null)}
            >
              {t.common.close}
            </MotionButton>
            {detailData && (
              <MotionButton
                type="button"
                variant="primary"
                asyncState={installState}
                idleLabel={t.skills.approveInstall}
                loadingLabel={t.skills.installing}
                successLabel={t.common.saved}
                errorLabel={t.common.failed}
                disabled={installing || bridgeStatus !== 'connected'}
                onClick={handleApproveAndInstall}
              >
                {t.skills.approveInstall}
              </MotionButton>
            )}
          </>
        }
      >
        <div className="space-y-3 text-xs">
          {detailLoading && (
            <div className="space-y-2.5 py-2">
              <div className="flex items-center gap-2 text-[#9C9CA8]">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8B78E6]" />
                <span>{t.skills.fetchingDetail}</span>
              </div>
              <div className="h-9 rounded-md studio-skeleton" />
              <div className="h-36 rounded-md studio-skeleton" />
            </div>
          )}

          {detailError && (
            <div className="rounded-md bg-[#241313] border border-[#6E2727] p-3 text-[#FCA5A5]">
              {detailError}
            </div>
          )}

          {detailData && (
            <>
              <div
                className={`rounded-md p-2.5 border flex items-center gap-2 ${
                  detailData.validStructure
                    ? 'bg-[#20B8A8]/10 border-[#20B8A8]/40 text-[#5CE0D2]'
                    : 'bg-[#3A2813] border-[#6E4B1F] text-[#FCD34D]'
                }`}
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{detailData.validationNote}</span>
              </div>

              <div className="flex items-center justify-between gap-2 bg-[#0B0B0D] border border-[#262630] rounded-md px-3 py-2">
                <span className="text-[#9C9CA8]">{t.skills.installScopeLabel}</span>
                <select
                  value={installScope}
                  onChange={(e) =>
                    setInstallScope(e.target.value === 'user' ? 'user' : 'project')
                  }
                  className="bg-[#141418] border border-[#262630] rounded px-2 py-1 text-xs text-[#F2F2F5]"
                >
                  <option value="project">{t.skills.scopeProject}</option>
                  <option value="user">{t.skills.scopeUser}</option>
                </select>
              </div>

              <pre className="p-3 rounded-md bg-[#0B0B0D] border border-[#262630] font-mono text-[11px] text-[#F2F2F5] max-h-72 overflow-y-auto whitespace-pre-wrap">
                {detailData.content}
              </pre>

              {bridgeStatus !== 'connected' && (
                <p className="text-[11px] text-[#FF7A1A]">
                  {t.skills.connectBridgeToInstall}
                </p>
              )}

              <AnimatePresence>
                {installFeedback && (
                  <motion.div
                    initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="rounded-md bg-[#1B1B22] border border-[#262630] p-2.5 text-[11px] text-[#F2F2F5]"
                  >
                    {installFeedback}
                  </motion.div>
                )}
              </AnimatePresence>
            </>
          )}
        </div>
      </Modal>
    </div>
  );
};
