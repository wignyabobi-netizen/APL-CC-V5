import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Activity,
  Blocks,
  Download,
  GitBranch,
  Globe,
  Info,
  MessageSquare,
  MessageSquarePlus,
  PanelLeft,
  PlugZap,
  Puzzle,
  RefreshCw,
  Search,
  Settings,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { EASE_SETTLE, MOTION_DURATION } from '../ui/motionSystem';

interface PaletteAction {
  id: string;
  label: string;
  group: string;
  hint?: string;
  keywords?: string;
  icon: React.ComponentType<{ className?: string }>;
  run: () => void;
}

export const CommandPaletteModal: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();
  const {
    language,
    setLanguage,
    t,
    commandPaletteOpen,
    setCommandPaletteOpen,
    setActiveTab,
    startNewChatDraft,
    conversations,
    activeConversation,
    selectConversation,
    toggleSidebarCollapsed,
    testLocalBridge,
    setDiagnosticsModalOpen,
    setAboutModalOpen,
    exportConversationMarkdown,
    exportBackupJson,
  } = useStudio();

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const isEn = language === 'en';

  const actions = useMemo<PaletteAction[]>(() => {
    const coreGroup = isEn ? 'Actions' : 'Aksi';
    const navGroup = isEn ? 'Navigation' : 'Navigasi';
    const systemGroup = isEn ? 'System & Data' : 'Sistem & Data';
    const chatGroup = isEn ? 'Recent Chats' : 'Riwayat Chat';

    const list: PaletteAction[] = [
      {
        id: 'new-chat',
        label: t.nav.newChat,
        group: coreGroup,
        hint: 'Ctrl+N',
        keywords: 'chat new draft baru percakapan',
        icon: MessageSquarePlus,
        run: () => startNewChatDraft(),
      },
      {
        id: 'nav-chat',
        label: isEn ? 'Open Chat' : 'Buka Chat',
        group: navGroup,
        keywords: 'chat open buka workspace',
        icon: MessageSquare,
        run: () => setActiveTab('chat'),
      },
      {
        id: 'nav-agent-map',
        label: t.nav.agentMap,
        group: navGroup,
        keywords: 'agent map peta agen canvas graph',
        icon: GitBranch,
        run: () => setActiveTab('agent-map'),
      },
      {
        id: 'nav-skills',
        label: t.nav.skills,
        group: navGroup,
        keywords: 'skills kemampuan',
        icon: Blocks,
        run: () => setActiveTab('skills'),
      },
      {
        id: 'nav-plugins',
        label: t.nav.plugins,
        group: navGroup,
        keywords: 'plugins ekstensi marketplace',
        icon: Puzzle,
        run: () => setActiveTab('plugins'),
      },
      {
        id: 'nav-mcp',
        label: t.nav.mcp,
        group: navGroup,
        keywords: 'mcp server model context protocol',
        icon: PlugZap,
        run: () => setActiveTab('mcp'),
      },
      {
        id: 'nav-settings',
        label: t.settings.title,
        group: navGroup,
        hint: 'Ctrl+,',
        keywords: 'settings preferences pengaturan konfigurasi bridge token',
        icon: Settings,
        run: () => setActiveTab('settings'),
      },
      {
        id: 'open-diagnostics',
        label: isEn ? 'Connection Diagnostics' : 'Diagnostik Koneksi',
        group: systemGroup,
        keywords: 'diagnostics doctor health cli bridge status pemeriksaan',
        icon: Activity,
        run: () => setDiagnosticsModalOpen(true),
      },
      {
        id: 'test-bridge',
        label: t.topbar.testBridge,
        group: systemGroup,
        keywords: 'test bridge cek koneksi ulang reconnect',
        icon: RefreshCw,
        run: () => void testLocalBridge(),
      },
      {
        id: 'toggle-sidebar',
        label: isEn ? 'Toggle Sidebar' : 'Ubah Tampilan Sidebar',
        group: coreGroup,
        keywords: 'toggle sidebar panel kiri sembunyikan tampilkan',
        icon: PanelLeft,
        run: () => toggleSidebarCollapsed(),
      },
      {
        id: 'toggle-language',
        label: isEn ? 'Switch Language to Bahasa Indonesia' : 'Ganti Bahasa ke English',
        group: systemGroup,
        keywords: 'language bahasa indonesia english locale',
        icon: Globe,
        run: () => setLanguage(isEn ? 'id' : 'en'),
      },
      {
        id: 'export-backup',
        label: isEn ? 'Export Backup JSON (no secrets)' : 'Ekspor Backup JSON (tanpa rahasia)',
        group: systemGroup,
        keywords: 'export backup json cadangan',
        icon: Download,
        run: () => exportBackupJson(false),
      },
      {
        id: 'open-about',
        label: isEn ? 'About & Check for Updates' : 'Tentang & Periksa Update',
        group: systemGroup,
        keywords: 'about update version tentang pembaruan versi',
        icon: Info,
        run: () => setAboutModalOpen(true),
      },
    ];

    if (activeConversation && activeConversation.messages.length > 0) {
      list.splice(1, 0, {
        id: 'export-md',
        label: isEn ? 'Export Active Chat to Markdown' : 'Ekspor Chat Aktif ke Markdown',
        group: coreGroup,
        keywords: 'export markdown chat ekspor',
        icon: Download,
        run: () => exportConversationMarkdown(activeConversation.id),
      });
    }

    for (const conv of conversations.slice(0, 12)) {
      list.push({
        id: `conv-${conv.id}`,
        label: conv.title || (isEn ? 'Untitled chat' : 'Chat tanpa judul'),
        group: chatGroup,
        hint: `${conv.messages.length}`,
        keywords: conv.claudeSessionId || '',
        icon: MessageSquare,
        run: () => selectConversation(conv.id),
      });
    }

    return list;
  }, [
    activeConversation,
    conversations,
    exportBackupJson,
    exportConversationMarkdown,
    isEn,
    selectConversation,
    setAboutModalOpen,
    setActiveTab,
    setDiagnosticsModalOpen,
    setLanguage,
    startNewChatDraft,
    t.nav.agentMap,
    t.nav.mcp,
    t.nav.newChat,
    t.nav.plugins,
    t.nav.skills,
    t.settings.title,
    t.topbar.testBridge,
    testLocalBridge,
    toggleSidebarCollapsed,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        a.group.toLowerCase().includes(q) ||
        (a.keywords && a.keywords.toLowerCase().includes(q))
    );
  }, [actions, query]);

  useEffect(() => {
    if (!commandPaletteOpen) return;
    setQuery('');
    setSelectedIndex(0);
    inputRef.current?.focus();
    const rafId = window.requestAnimationFrame(() => inputRef.current?.focus());
    const timerId = window.setTimeout(() => inputRef.current?.focus(), 20);
    const onGlobalEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setCommandPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onGlobalEscape, true);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
      window.removeEventListener('keydown', onGlobalEscape, true);
    };
  }, [commandPaletteOpen, setCommandPaletteOpen]);

  useEffect(() => {
    setSelectedIndex((prev) => (filtered.length === 0 ? 0 : Math.min(prev, filtered.length - 1)));
  }, [filtered.length]);

  const execute = (action: PaletteAction | undefined) => {
    if (!action) return;
    setCommandPaletteOpen(false);
    action.run();
  };

  return (
    <AnimatePresence>
      {commandPaletteOpen && (
        <motion.div
          key="cmd-palette-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.micro }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setCommandPaletteOpen(false);
          }}
          role="dialog"
          aria-modal="true"
          aria-label={isEn ? 'Command Palette' : 'Palet Perintah'}
          data-testid="command-palette-modal"
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[3px] flex items-start justify-center pt-[14vh] px-4"
        >
          <motion.div
            key="cmd-palette-panel"
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.98 }}
            transition={{
              duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast,
              ease: EASE_SETTLE,
            }}
            className="w-full max-w-lg rounded-xl bg-[#141418] border border-[#262630] shadow-2xl overflow-hidden flex flex-col max-h-[68vh]"
          >
            <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-[#262630]">
              <Search className="w-4 h-4 text-[#6E6E7C] shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSelectedIndex(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setCommandPaletteOpen(false);
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSelectedIndex((prev) =>
                      filtered.length === 0 ? 0 : (prev + 1) % filtered.length
                    );
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSelectedIndex((prev) =>
                      filtered.length === 0 ? 0 : (prev - 1 + filtered.length) % filtered.length
                    );
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    execute(filtered[selectedIndex]);
                  }
                }}
                placeholder={isEn ? 'Type a command or search chat...' : 'Ketik perintah atau cari chat...'}
                data-testid="command-palette-input"
                className="flex-1 bg-transparent text-xs text-[#F2F2F5] placeholder-[#6E6E7C] focus:outline-none"
              />
              <kbd className="px-1.5 py-0.5 rounded bg-[#1B1B22] border border-[#262630] text-[10px] font-mono text-[#6E6E7C]">
                ESC
              </kbd>
            </div>

            <div className="overflow-y-auto p-1.5 space-y-0.5">
              {filtered.length === 0 ? (
                <div className="px-3 py-6 text-center text-xs text-[#6E6E7C]">
                  {isEn ? 'No matching commands.' : 'Tidak ada perintah yang cocok.'}
                </div>
              ) : (
                filtered.map((item, idx) => {
                  const Icon = item.icon;
                  const active = idx === selectedIndex;
                  const showGroup = idx === 0 || filtered[idx - 1].group !== item.group;
                  return (
                    <React.Fragment key={item.id}>
                      {showGroup && (
                        <div className="px-2.5 pt-2 pb-1 text-[10px] uppercase tracking-wider text-[#6E6E7C] font-medium">
                          {item.group}
                        </div>
                      )}
                      <button
                        type="button"
                        onMouseEnter={() => setSelectedIndex(idx)}
                        onClick={() => execute(item)}
                        className={`w-full px-2.5 py-2 rounded-md flex items-center justify-between gap-2 text-left text-xs transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#1B1B22] text-[#F2F2F5] border border-[#343444]'
                            : 'text-[#9C9CA8] hover:text-[#F2F2F5] border border-transparent'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2 min-w-0">
                          <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#FF7A1A]' : 'text-[#6E6E7C]'}`} />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {item.hint && (
                          <span className="text-[10px] font-mono text-[#6E6E7C] shrink-0">
                            {item.hint}
                          </span>
                        )}
                      </button>
                    </React.Fragment>
                  );
                })
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
