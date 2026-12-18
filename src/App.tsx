import React, { useEffect } from 'react';
import {
  AnimatePresence,
  MotionConfig,
  motion,
  useReducedMotion,
} from 'motion/react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { StudioProvider, useStudio } from './context/StudioContext';
import { getDesktopApi } from './types/desktop';
import { TopBar } from './components/TopBar';
import { Sidebar } from './components/Sidebar';
import { FocusPopup } from './components/FocusPopup';
import { ChatView } from './components/views/ChatView';
import { SkillsView } from './components/views/SkillsView';
import { PluginsView } from './components/views/PluginsView';
import { McpView } from './components/views/McpView';
import { AgentMapView } from './components/views/AgentMapView';
import { SettingsView } from './components/views/SettingsView';
import { FreeLlmApiModal } from './components/modals/FreeLlmApiModal';
import { CommandPaletteModal } from './components/modals/CommandPaletteModal';
import { OnboardingDiagnosticsModal } from './components/modals/OnboardingDiagnosticsModal';
import { AboutModal } from './components/modals/AboutModal';
import { ConfirmModal } from './components/ui/ConfirmModal';
import {
  EASE_SETTLE,
  MOTION_DURATION,
  SPRING_TACTILE,
  getViewMotion,
  type ToastTone,
} from './components/ui/motionSystem';

const TOAST_STYLE_BY_TONE: Record<
  ToastTone,
  { border: string; iconClass: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  success: {
    border: 'border-[#20B8A8]/45',
    iconClass: 'text-[#20B8A8]',
    Icon: CheckCircle2,
  },
  info: {
    border: 'border-[#8B78E6]/45',
    iconClass: 'text-[#8B78E6]',
    Icon: Info,
  },
  warning: {
    border: 'border-[#FF7A1A]/50',
    iconClass: 'text-[#FF7A1A]',
    Icon: AlertTriangle,
  },
  error: {
    border: 'border-[#F87171]/55',
    iconClass: 'text-[#F87171]',
    Icon: AlertCircle,
  },
};

const StudioShell: React.FC = () => {
  const {
    t,
    activeTab,
    setActiveTab,
    toggleSidebarCollapsed,
    startNewChatDraft,
    activeConversationId,
    exportConversationMarkdown,
    commandPaletteOpen,
    setCommandPaletteOpen,
    setDiagnosticsModalOpen,
    setAboutModalOpen,
    toastMessage,
    toastTone,
    toastKey,
    confirmDialog,
    closeConfirmation,
  } = useStudio();
  const activeToastStyle = TOAST_STYLE_BY_TONE[toastTone] || TOAST_STYLE_BY_TONE.success;
  const ToastIcon = activeToastStyle.Icon;
  const prefersReducedMotion = useReducedMotion();

  const lastPaletteMenuAtRef = React.useRef(0);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.altKey) return;
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if ((key === 'k' || e.code === 'KeyK') && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        if (Date.now() - lastPaletteMenuAtRef.current < 150) {
          return;
        }
        setCommandPaletteOpen((prev) => !prev);
        return;
      }
      if (key === ',') {
        e.preventDefault();
        setActiveTab('settings');
        return;
      }
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if ((key === 'n' || e.code === 'KeyN') && !isEditable && !e.shiftKey) {
        e.preventDefault();
        startNewChatDraft();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [setActiveTab, setCommandPaletteOpen, startNewChatDraft]);

  useEffect(() => {
    const desktop = getDesktopApi();
    if (!desktop) return;
    return desktop.onMenuAction((action) => {
      switch (action) {
        case 'new-chat':
          startNewChatDraft();
          break;
        case 'command-palette':
          lastPaletteMenuAtRef.current = Date.now();
          setCommandPaletteOpen(true);
          break;
        case 'open-settings':
          setActiveTab('settings');
          break;
        case 'open-diagnostics':
          setDiagnosticsModalOpen(true);
          break;
        case 'open-about':
        case 'check-updates':
          setAboutModalOpen(true);
          break;
        case 'export-markdown':
          if (activeConversationId) {
            exportConversationMarkdown(activeConversationId);
          }
          break;
        case 'toggle-sidebar':
          toggleSidebarCollapsed();
          break;
      }
    });
  }, [
    activeConversationId,
    exportConversationMarkdown,
    setAboutModalOpen,
    setActiveTab,
    setCommandPaletteOpen,
    setDiagnosticsModalOpen,
    startNewChatDraft,
    toggleSidebarCollapsed,
  ]);

  const renderActiveView = () => {
    switch (activeTab) {
      case 'chat':
        return <ChatView />;
      case 'skills':
        return <SkillsView />;
      case 'plugins':
        return <PluginsView />;
      case 'mcp':
        return <McpView />;
      case 'agent-map':
        return <AgentMapView />;
      case 'settings':
        return <SettingsView />;
      default:
        return <ChatView />;
    }
  };

  const viewMotion = getViewMotion(prefersReducedMotion);

  return (
    <div className="h-dvh w-full max-w-full min-w-0 min-h-0 bg-[#0B0B0D] text-[#F2F2F5] flex overflow-hidden">
      <Sidebar />

      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        <TopBar />

        <div className="flex-1 flex min-w-0 min-h-0 overflow-hidden">
          <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={activeTab}
                initial={viewMotion.initial}
                animate={viewMotion.animate}
                exit={viewMotion.exit}
                transition={viewMotion.transition}
                className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden"
              >
                {renderActiveView()}
              </motion.div>
            </AnimatePresence>
          </main>
        </div>
      </div>

      <FocusPopup />

      <FreeLlmApiModal />

      <CommandPaletteModal />

      <OnboardingDiagnosticsModal />

      <AboutModal />

      <ConfirmModal
        isOpen={Boolean(confirmDialog)}
        onClose={closeConfirmation}
        onConfirm={() => {
          if (confirmDialog) void confirmDialog.onConfirm();
        }}
        title={confirmDialog?.title || t.common.confirmTitle}
        message={confirmDialog?.message || ''}
        confirmLabel={confirmDialog?.confirmLabel || t.common.confirm}
        cancelLabel={t.common.cancel}
        danger={confirmDialog?.danger ?? true}
      />

      <AnimatePresence mode="wait">
        {toastMessage && (
          <motion.div
            key={toastKey}
            role={toastTone === 'error' ? 'alert' : 'status'}
            aria-live={toastTone === 'error' ? 'assertive' : 'polite'}
            initial={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: 12, scale: 0.96 }
            }
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: 8, scale: 0.96 }
            }
            transition={
              prefersReducedMotion
                ? { duration: 0.01 }
                : SPRING_TACTILE
            }
            className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-3.5 py-2 rounded-lg bg-[#1B1B22] border ${activeToastStyle.border} shadow-2xl text-xs text-[#F2F2F5] pointer-events-none inline-flex items-center gap-2 max-w-[calc(100vw-32px)]`}
          >
            <ToastIcon className={`w-3.5 h-3.5 ${activeToastStyle.iconClass} shrink-0`} />
            <span className="truncate">{toastMessage}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default function App() {
  return (
    <MotionConfig
      reducedMotion="user"
      transition={{ duration: MOTION_DURATION.fast, ease: EASE_SETTLE }}
    >
      <StudioProvider>
        <StudioShell />
      </StudioProvider>
    </MotionConfig>
  );
}
