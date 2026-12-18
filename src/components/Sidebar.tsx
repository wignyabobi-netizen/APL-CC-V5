import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowUpDown,
  Blocks,
  Check,
  ChevronsLeft,
  GitBranch,
  History,
  MessageSquarePlus,
  Pencil,
  PlugZap,
  Puzzle,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext';
import { NavTab } from '../types/studio';
import { ClaudeLogo } from './ui/ClaudeLogo';
import {
  EASE_SETTLE,
  MOTION_DURATION,
  SPRING_TACTILE,
  getEmptyStateMotion,
} from './ui/motionSystem';
import { StudioTooltip } from './ui/StudioTooltip';

const COMPACT_BREAKPOINT_PX = 960;

export const Sidebar: React.FC = () => {
  const {
    t,
    tf,
    language,
    activeTab,
    setActiveTab,
    sidebarCollapsed,
    toggleSidebarCollapsed,
    conversations,
    activeConversationId,
    startNewChatDraft,
    selectConversation,
    renameConversation,
    deleteConversation,
    requestConfirmation,
    localSkills,
    localPlugins,
    localMcpServers,
  } = useStudio();

  const prefersReducedMotion = useReducedMotion();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [historyQuery, setHistoryQuery] = useState('');
  const [historySort, setHistorySort] = useState<'newest' | 'oldest' | 'title'>('newest');
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1920
  );

  const visibleConversations = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    const filtered = q
      ? conversations.filter((conv) => {
          if (conv.title.toLowerCase().includes(q)) return true;
          return conv.messages.some((m) => m.content.toLowerCase().includes(q));
        })
      : [...conversations];

    if (historySort === 'title') {
      filtered.sort((a, b) => a.title.localeCompare(b.title));
    } else if (historySort === 'oldest') {
      filtered.sort((a, b) => (a.updatedAt || a.createdAt).localeCompare(b.updatedAt || b.createdAt));
    } else {
      filtered.sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
    }
    return filtered;
  }, [conversations, historyQuery, historySort]);

  const cycleHistorySort = () => {
    setHistorySort((prev) => (prev === 'newest' ? 'oldest' : prev === 'oldest' ? 'title' : 'newest'));
  };

  const sortLabel =
    historySort === 'newest'
      ? language === 'en'
        ? 'Sort: Newest'
        : 'Urutan: Terbaru'
      : historySort === 'oldest'
        ? language === 'en'
          ? 'Sort: Oldest'
          : 'Urutan: Terlama'
        : language === 'en'
          ? 'Sort: A–Z'
          : 'Urutan: A–Z';

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => {
      setViewportWidth(window.innerWidth);
    };
    onResize();
    window.addEventListener('resize', onResize);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && document.documentElement) {
      ro = new ResizeObserver(onResize);
      ro.observe(document.documentElement);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
    };
  }, []);

  const isAutoCompact = viewportWidth <= COMPACT_BREAKPOINT_PX;
  const compact = isAutoCompact || sidebarCollapsed;

  useEffect(() => {
    if (compact) {
      setEditingId(null);
    }
  }, [compact]);

  const startEdit = (id: string, title: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingId(id);
    setDraftTitle(title);
  };

  const commitEdit = (id: string) => {
    if (draftTitle.trim()) {
      renameConversation(id, draftTitle);
    }
    setEditingId(null);
  };

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: React.FC<{ className?: string }>;
    accentClass: string;
    count?: number;
  }> = [
    {
      id: 'skills',
      label: t.nav.skills,
      icon: Blocks,
      accentClass: 'text-[#8B78E6]',
      count: localSkills.length || undefined,
    },
    {
      id: 'plugins',
      label: t.nav.plugins,
      icon: Puzzle,
      accentClass: 'text-[#FF7A1A]',
      count: localPlugins.length || undefined,
    },
    {
      id: 'mcp',
      label: t.nav.mcp,
      icon: PlugZap,
      accentClass: 'text-[#20B8A8]',
      count: localMcpServers.length || undefined,
    },
    {
      id: 'agent-map',
      label: t.nav.agentMap,
      icon: GitBranch,
      accentClass: 'text-[#8B78E6]',
      count: conversations.length || undefined,
    },
  ];

  const handleSelectNav = (id: NavTab) => {
    setActiveTab(id);
  };

  return (
    <aside
      data-testid="desktop-sidebar"
      data-sidebar-mode={compact ? 'compact' : 'normal'}
      data-auto-compact={isAutoCompact ? 'true' : 'false'}
      className={`flex shrink-0 flex-col min-h-0 overflow-hidden select-none transition-[width] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
        compact ? 'w-[54px]' : 'w-[216px] 2xl:w-[244px]'
      }`}
    >
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[#141418] border-r border-[#262630]">
        {/* Brand + Collapse Toggle */}
        <div
          className={`h-8 px-2 flex items-center ${
            compact ? 'justify-center' : 'justify-between'
          } border-b border-[#262630] shrink-0`}
        >
          <div
            aria-hidden={compact}
            className={`flex items-center min-w-0 overflow-hidden whitespace-nowrap transition-[opacity,max-width] duration-150 ease-out motion-reduce:transition-none ${
              compact ? 'max-w-0 opacity-0 pointer-events-none gap-0' : 'max-w-[150px] opacity-100 gap-1.5'
            }`}
          >
            <ClaudeLogo size={16} />
            <span className="text-[11px] font-semibold tracking-tight text-[#F2F2F5] truncate">
              Claude Code
            </span>
          </div>

          {isAutoCompact ? (
            <StudioTooltip content={t.nav.compactAutoHint} align="left" side="right">
              <span
                className="w-6 h-6 rounded inline-flex items-center justify-center"
                aria-label={t.nav.compactAutoHint}
              >
                <ClaudeLogo size={17} />
              </span>
            </StudioTooltip>
          ) : (
            <StudioTooltip
              content={compact ? t.nav.expandSidebar : t.nav.collapseSidebar}
              align="left"
              side={compact ? 'right' : 'bottom'}
            >
              <motion.button
                type="button"
                whileHover={prefersReducedMotion ? undefined : { scale: 1.06 }}
                whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
                transition={SPRING_TACTILE}
                onClick={toggleSidebarCollapsed}
                aria-label={compact ? t.nav.expandSidebar : t.nav.collapseSidebar}
                className="p-1 rounded text-[#9C9CA8] hover:text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[#FF7A1A]"
              >
                <motion.span
                  animate={{ rotate: compact ? 180 : 0 }}
                  transition={{
                    duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast,
                    ease: EASE_SETTLE,
                  }}
                  className="inline-flex"
                >
                  <ChevronsLeft className="w-3.5 h-3.5" />
                </motion.span>
              </motion.button>
            </StudioTooltip>
          )}
        </div>

        {/* 1. Primary Action: New Chat Draft (does NOT add empty row to History until prompt sent) */}
        <div className="p-1.5 shrink-0">
          <StudioTooltip
            content={compact ? t.nav.newChat : ''}
            side="right"
            align="center"
            className="w-full"
          >
            <motion.button
              type="button"
              whileHover={prefersReducedMotion ? undefined : { scale: 1.015 }}
              whileTap={prefersReducedMotion ? undefined : { scale: 0.975 }}
              transition={prefersReducedMotion ? { duration: 0.01 } : SPRING_TACTILE}
              onClick={startNewChatDraft}
              title={t.nav.newChat}
              aria-label={t.nav.newChat}
              className={`w-full py-1.5 rounded-md bg-[#FF7A1A] hover:bg-[#FF8E3D] active:bg-[#E8690D] text-[#0B0B0D] font-semibold text-xs flex items-center justify-center transition-colors cursor-pointer shadow-sm ${
                compact ? 'px-0 gap-0' : 'px-2 gap-1.5'
              }`}
            >
              <MessageSquarePlus className="w-3.5 h-3.5 shrink-0" />
              <span
                className={`truncate overflow-hidden whitespace-nowrap transition-[opacity,max-width] duration-150 ease-out motion-reduce:transition-none ${
                  compact ? 'max-w-0 opacity-0 pointer-events-none' : 'max-w-[160px] opacity-100'
                }`}
              >
                {t.nav.newChat}
              </span>
            </motion.button>
          </StudioTooltip>
        </div>

        {/* 2. History (Real conversations; 0 conversations is a valid state) */}
        <div className="flex-1 min-h-0 flex flex-col px-1.5">
          {!compact && (
            <div className="px-1.5 py-1 flex items-center justify-between text-[10px] uppercase tracking-wider text-[#6E6E7C] font-medium">
              <span className="inline-flex items-center gap-1">
                <History className="w-3 h-3" />
                {t.nav.history}
              </span>
              <div className="inline-flex items-center gap-1.5">
                {conversations.length > 1 && (
                  <button
                    type="button"
                    onClick={cycleHistorySort}
                    title={sortLabel}
                    aria-label={sortLabel}
                    data-testid="sidebar-history-sort"
                    className="p-0.5 rounded text-[#6E6E7C] hover:text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer"
                  >
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                )}
                <span data-testid="sidebar-history-count" className="font-mono tabular-nums">
                  {conversations.length}
                </span>
              </div>
            </div>
          )}

          {!compact && conversations.length > 0 && (
            <div className="px-0.5 pb-1">
              <div className="relative flex items-center">
                <Search className="w-3 h-3 text-[#6E6E7C] absolute left-2 pointer-events-none" />
                <input
                  type="text"
                  value={historyQuery}
                  onChange={(e) => setHistoryQuery(e.target.value)}
                  placeholder={language === 'en' ? 'Search history...' : 'Cari riwayat...'}
                  aria-label={language === 'en' ? 'Search chat history' : 'Cari riwayat chat'}
                  data-testid="sidebar-history-search"
                  className="w-full bg-[#0B0B0D] border border-[#262630] focus:border-[#FF7A1A]/70 rounded pl-6 pr-6 py-1 text-[11px] text-[#F2F2F5] placeholder-[#6E6E7C] focus:outline-none transition-colors"
                />
                {historyQuery && (
                  <button
                    type="button"
                    onClick={() => setHistoryQuery('')}
                    aria-label={language === 'en' ? 'Clear search' : 'Hapus pencarian'}
                    className="absolute right-1.5 p-0.5 text-[#6E6E7C] hover:text-[#F2F2F5] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="flex-1 overflow-y-auto py-0.5">
            <AnimatePresence mode="wait" initial={false}>
              {conversations.length === 0 ? (
                !compact ? (
                  <motion.div
                    key="sidebar-history-empty"
                    data-testid="sidebar-history-empty"
                    {...getEmptyStateMotion(prefersReducedMotion)}
                    className="px-2 py-4 text-[11px] text-[#6E6E7C] text-center leading-relaxed"
                  >
                    {t.nav.noHistory}
                  </motion.div>
                ) : (
                  <motion.div key="sidebar-history-empty-compact" className="h-0" />
                )
              ) : (
                <motion.div
                  key="sidebar-history-list"
                  initial={prefersReducedMotion ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.micro }}
                  className="space-y-0.5"
                >
                  <AnimatePresence initial={false}>
                {!compact && visibleConversations.length === 0 && historyQuery.trim() ? (
                  <div className="px-2 py-3 text-[11px] text-[#6E6E7C] text-center">
                    {language === 'en' ? 'No matching chats.' : 'Tidak ada chat yang cocok.'}
                  </div>
                ) : null}
                {(compact ? conversations : visibleConversations).map((conv) => {
                  const isSelected = activeTab === 'chat' && conv.id === activeConversationId;
                  const isRunning = conv.runtimeStatus === 'running';
                  const isEditing = editingId === conv.id;

                  return (
                    <motion.div
                      key={conv.id}
                      initial={prefersReducedMotion ? false : { opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, x: -8 }}
                      transition={{
                        duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast,
                        ease: EASE_SETTLE,
                      }}
                      className={`group rounded-md px-1 py-0.5 flex items-center min-h-[36px] ${
                        compact ? 'justify-center' : 'justify-between gap-1'
                      } text-xs transition-colors duration-150 ${
                        isSelected
                          ? 'bg-[#1B1B22] text-[#F2F2F5] border border-[#262630]'
                          : 'text-[#9C9CA8] hover:text-[#F2F2F5] hover:bg-[#1B1B22]/60 border border-transparent'
                      }`}
                    >
                      {compact ? (
                        <StudioTooltip content={conv.title} side="right" align="center">
                          <motion.button
                            type="button"
                            whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
                            onClick={() => selectConversation(conv.id)}
                            title={conv.title}
                            aria-label={conv.title}
                            className="w-8 h-8 flex items-center justify-center rounded cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[#FF7A1A]"
                          >
                            <span
                              className={`w-2 h-2 rounded-full transition-colors duration-150 ${
                                isRunning
                                  ? 'bg-[#FF7A1A] motion-safe:animate-pulse'
                                  : isSelected
                                    ? 'bg-[#FF7A1A]'
                                    : 'bg-[#6E6E7C]'
                              }`}
                            />
                          </motion.button>
                        </StudioTooltip>
                      ) : isEditing ? (
                        <div
                          className="flex items-center gap-1 w-full px-1 py-0.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="text"
                            value={draftTitle}
                            onChange={(e) => setDraftTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitEdit(conv.id);
                              if (e.key === 'Escape') setEditingId(null);
                            }}
                            autoFocus
                            aria-label={tf(t.nav.editTitleAria, { title: conv.title })}
                            className="flex-1 min-w-0 bg-[#0B0B0D] border border-[#FF7A1A] rounded px-1.5 py-1 text-xs text-[#F2F2F5] focus:outline-none"
                          />
                          <motion.button
                            type="button"
                            whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                            onClick={() => commitEdit(conv.id)}
                            aria-label={t.nav.saveChatTitle}
                            title={t.nav.saveChatTitle}
                            className="w-7 h-7 rounded inline-flex items-center justify-center text-[#20B8A8] hover:bg-[#1B1B22] hover:text-white transition-colors cursor-pointer shrink-0"
                          >
                            <Check className="w-4 h-4" />
                          </motion.button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => selectConversation(conv.id)}
                            title={conv.title}
                            className="flex items-center gap-1.5 min-w-0 flex-1 text-left px-1 py-1.5 rounded cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[#FF7A1A]"
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 transition-colors duration-150 ${
                                isRunning
                                  ? 'bg-[#FF7A1A] motion-safe:animate-pulse'
                                  : conv.claudeSessionId
                                    ? 'bg-[#20B8A8]'
                                    : isSelected
                                      ? 'bg-[#F2F2F5]'
                                      : 'bg-[#6E6E7C]/60'
                              }`}
                            />
                            <span className="truncate">{conv.title}</span>
                          </button>

                          <div
                            className={`flex items-center gap-1 shrink-0 transition-opacity duration-150 ${
                              isSelected
                                ? 'opacity-100'
                                : 'opacity-70 group-hover:opacity-100 focus-within:opacity-100'
                            }`}
                          >
                            <motion.button
                              type="button"
                              whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                              onClick={(e) => startEdit(conv.id, conv.title, e)}
                              title={t.nav.renameChat}
                              aria-label={tf(t.nav.renameChatAria, { title: conv.title })}
                              className="w-7 h-7 rounded-md inline-flex items-center justify-center text-[#9C9CA8] hover:text-[#F2F2F5] hover:bg-[#24242E] transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-[#FF7A1A] cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </motion.button>
                            <motion.button
                              type="button"
                              whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                              onClick={(e) => {
                                e.stopPropagation();
                                requestConfirmation({
                                  title: t.nav.deleteChatConfirmTitle,
                                  message: tf(t.nav.deleteChatConfirmMsg, { title: conv.title }),
                                  confirmLabel: t.common.delete,
                                  danger: true,
                                  onConfirm: () => deleteConversation(conv.id),
                                });
                              }}
                              title={t.nav.deleteChat}
                              aria-label={tf(t.nav.deleteChatAria, { title: conv.title })}
                              className="w-7 h-7 rounded-md inline-flex items-center justify-center text-[#9C9CA8] hover:text-[#F87171] hover:bg-[#3A1919]/60 transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-[#F87171] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </motion.button>
                          </div>
                        </>
                      )}
                    </motion.div>
                  );
                })}
                  </AnimatePresence>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* 3-6. Extensions & Agent Map */}
        <nav
          aria-label={t.nav.mainNavAria}
          className="px-1.5 py-1.5 border-t border-[#262630] space-y-0.5 shrink-0"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const button = (
              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.985 }}
                onClick={() => handleSelectNav(item.id)}
                title={item.label}
                aria-label={item.label}
                className={`relative w-full rounded-md py-1.5 flex items-center ${
                  compact ? 'justify-center px-0' : 'justify-between px-2'
                } text-xs transition-colors duration-150 cursor-pointer ${
                  active
                    ? 'text-[#F2F2F5] font-medium'
                    : 'text-[#9C9CA8] hover:text-[#F2F2F5] hover:bg-[#1B1B22]/60'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="sidebar-nav-desktop-active"
                    transition={{
                      duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast,
                      ease: EASE_SETTLE,
                    }}
                    className="absolute inset-0 rounded-md bg-[#1B1B22] border border-[#262630]"
                    aria-hidden="true"
                  />
                )}
                <span
                  className={`relative z-10 flex items-center min-w-0 ${
                    compact ? 'gap-0 justify-center' : 'gap-2'
                  }`}
                >
                  <Icon
                    className={`w-3.5 h-3.5 shrink-0 transition-colors duration-150 ${
                      active ? item.accentClass : 'text-[#6E6E7C]'
                    }`}
                  />
                  <span
                    className={`truncate overflow-hidden whitespace-nowrap transition-[opacity,max-width] duration-150 ease-out motion-reduce:transition-none ${
                      compact ? 'max-w-0 opacity-0 pointer-events-none' : 'max-w-[140px] opacity-100'
                    }`}
                  >
                    {item.label}
                  </span>
                </span>
                {item.count !== undefined && (
                  <span
                    aria-hidden={compact}
                    className={`relative z-10 text-[10px] font-mono tabular-nums text-[#6E6E7C] overflow-hidden whitespace-nowrap transition-[opacity,max-width] duration-150 ease-out motion-reduce:transition-none ${
                      compact ? 'max-w-0 opacity-0 pointer-events-none' : 'max-w-[40px] opacity-100'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </motion.button>
            );

            return (
              <StudioTooltip
                key={item.id}
                content={compact ? item.label : ''}
                side="right"
                align="center"
                className="w-full"
              >
                {button}
              </StudioTooltip>
            );
          })}
        </nav>

        {/* 7. Settings */}
        <div className="p-1.5 border-t border-[#262630] shrink-0">
          <StudioTooltip
            content={compact ? t.nav.settings : ''}
            side="right"
            align="center"
            className="w-full"
          >
            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.985 }}
              onClick={() => handleSelectNav('settings')}
              title={t.nav.settings}
              aria-label={t.nav.settings}
              className={`relative w-full rounded-md py-1.5 flex items-center ${
                compact ? 'justify-center gap-0 px-0' : 'gap-2 px-2'
              } text-xs transition-colors duration-150 cursor-pointer ${
                activeTab === 'settings'
                  ? 'text-[#F2F2F5] font-medium'
                  : 'text-[#9C9CA8] hover:text-[#F2F2F5] hover:bg-[#1B1B22]/60'
              }`}
            >
              {activeTab === 'settings' && (
                <motion.span
                  layoutId="sidebar-nav-desktop-active"
                  transition={{
                    duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast,
                    ease: EASE_SETTLE,
                  }}
                  className="absolute inset-0 rounded-md bg-[#1B1B22] border border-[#262630]"
                  aria-hidden="true"
                />
              )}
              <Settings
                className={`relative z-10 w-3.5 h-3.5 shrink-0 transition-transform duration-200 motion-reduce:transition-none ${
                  activeTab === 'settings' ? 'text-[#FF7A1A] rotate-45' : 'text-[#6E6E7C]'
                }`}
              />
              <span
                className={`relative z-10 truncate overflow-hidden whitespace-nowrap transition-[opacity,max-width] duration-150 ease-out motion-reduce:transition-none ${
                  compact ? 'max-w-0 opacity-0 pointer-events-none' : 'max-w-[140px] opacity-100'
                }`}
              >
                {t.nav.settings}
              </span>
            </motion.button>
          </StudioTooltip>
        </div>
      </div>
    </aside>
  );
};
