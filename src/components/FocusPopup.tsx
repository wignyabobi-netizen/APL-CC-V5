import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  FileCode2,
  Link2,
  Loader2,
  MessageSquare,
  Save,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext';
import { CLAUDE_CODE_MODES } from '../data/mockStudioData';
import { CustomAgentProfile, PermissionMode } from '../types/studio';
import { agentNodeId, sessionNodeId } from '../utils/agentGraph';
import { computePopupPosition, ComputedPopupPosition } from '../utils/studioHelpers';
import { AsyncButtonState, MotionButton } from './ui/MotionButton';
import { MotionToggle } from './ui/MotionToggle';
import {
  EASE_SETTLE,
  MOTION_DURATION,
  SPRING_TACTILE,
  getStatusSwapMotion,
} from './ui/motionSystem';

interface AgentConfigFormProps {
  agent: CustomAgentProfile;
  onSave: (agent: CustomAgentProfile) => Promise<boolean>;
  onCopy: (agent: CustomAgentProfile) => Promise<void>;
  onStartConnect: (agent: CustomAgentProfile) => void;
  onRequestDelete: (agent: CustomAgentProfile) => void;
}

const AgentConfigForm: React.FC<AgentConfigFormProps> = ({
  agent,
  onSave,
  onCopy,
  onStartConnect,
  onRequestDelete,
}) => {
  const { t, tf } = useStudio();
  const [draft, setDraft] = useState<CustomAgentProfile>(() => ({ ...agent }));
  const [toolsText, setToolsText] = useState(() => agent.tools.join(', '));
  const [disallowedText, setDisallowedText] = useState(() =>
    agent.disallowedTools.join(', ')
  );
  const [copiedRecently, setCopiedRecently] = useState(false);
  const [saveState, setSaveState] = useState<AsyncButtonState>('idle');

  useEffect(() => {
    setDraft({ ...agent });
    setToolsText(agent.tools.join(', '));
    setDisallowedText(agent.disallowedTools.join(', '));
    setCopiedRecently(false);
    setSaveState('idle');
  }, [agent]);

  const parseCsv = (raw: string) =>
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  const handleCopy = async () => {
    await onCopy(agent);
    setCopiedRecently(true);
    window.setTimeout(() => setCopiedRecently(false), 1600);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveState('loading');
    const ok = await onSave({
      ...draft,
      tools: parseCsv(toolsText),
      disallowedTools: parseCsv(disallowedText),
    });
    setSaveState(ok ? 'success' : 'error');
    window.setTimeout(() => setSaveState('idle'), 1800);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3" data-agent-id={agent.id}>
      <div className="rounded-md bg-[#1B1B22] border border-[#262630] p-2.5 flex items-center justify-between text-[11px]">
        <span className="text-[#9C9CA8]">{t.focusPopup.nativePath}</span>
        <span className="font-mono text-[#B4A7F5] truncate max-w-[205px]">
          {draft.scope === 'user'
            ? `~/.claude/agents/${draft.name}.md`
            : `.claude/agents/${draft.name}.md`}
        </span>
      </div>

      <div className="flex items-center gap-2">
        <MotionButton
          type="button"
          variant={copiedRecently ? 'teal' : 'secondary'}
          className="flex-1"
          onClick={() => void handleCopy()}
        >
          {copiedRecently ? (
            <Check className="w-3.5 h-3.5" />
          ) : (
            <Copy className="w-3.5 h-3.5" />
          )}
          <span>
            {copiedRecently ? t.common.copied : t.focusPopup.copyConfigAndInstructions}
          </span>
        </MotionButton>
        <MotionButton
          type="button"
          variant="violet"
          onClick={() => onStartConnect(agent)}
          title={t.focusPopup.startConnection}
        >
          <Link2 className="w-3.5 h-3.5" />
          <span>{t.focusPopup.startConnection}</span>
        </MotionButton>
      </div>

      <div>
        <label htmlFor="focus-agent-name" className="block text-[11px] text-[#9C9CA8] mb-1">
          {t.focusPopup.nameSlug}
        </label>
        <input
          id="focus-agent-name"
          type="text"
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 text-xs font-mono text-[#F2F2F5] focus:outline-none focus:border-[#8B78E6] transition-colors"
        />
      </div>

      <div>
        <label htmlFor="focus-agent-desc" className="block text-[11px] text-[#9C9CA8] mb-1">
          {t.focusPopup.description}
        </label>
        <input
          id="focus-agent-desc"
          type="text"
          value={draft.description}
          onChange={(e) => setDraft({ ...draft, description: e.target.value })}
          className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 text-xs text-[#F2F2F5] focus:outline-none focus:border-[#8B78E6] transition-colors"
        />
      </div>

      <div>
        <label htmlFor="focus-agent-instructions" className="block text-[11px] text-[#9C9CA8] mb-1">
          {t.focusPopup.instructionsMarkdown}
        </label>
        <textarea
          id="focus-agent-instructions"
          rows={4}
          value={draft.instructions}
          onChange={(e) => setDraft({ ...draft, instructions: e.target.value })}
          className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 text-xs font-mono text-[#F2F2F5] focus:outline-none focus:border-[#8B78E6] transition-colors"
        />
      </div>

      <div>
        <label htmlFor="focus-agent-tools" className="block text-[11px] text-[#9C9CA8] mb-1">
          {t.focusPopup.allowedTools}
        </label>
        <input
          id="focus-agent-tools"
          type="text"
          value={toolsText}
          onChange={(e) => setToolsText(e.target.value)}
          placeholder="Read, Edit, Glob, Grep, Bash"
          className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 text-xs font-mono text-[#F2F2F5] focus:outline-none focus:border-[#8B78E6] transition-colors"
        />
      </div>

      <div>
        <label htmlFor="focus-agent-disallowed" className="block text-[11px] text-[#9C9CA8] mb-1">
          {t.focusPopup.disallowedTools}
        </label>
        <input
          id="focus-agent-disallowed"
          type="text"
          value={disallowedText}
          onChange={(e) => setDisallowedText(e.target.value)}
          placeholder="Bash, Write"
          className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 text-xs font-mono text-[#F2F2F5] focus:outline-none focus:border-[#8B78E6] transition-colors"
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label htmlFor="focus-agent-scope" className="block text-[11px] text-[#9C9CA8] mb-1">
            {t.focusPopup.scope}
          </label>
          <select
            id="focus-agent-scope"
            value={draft.scope}
            onChange={(e) =>
              setDraft({
                ...draft,
                scope: e.target.value === 'user' ? 'user' : 'project',
              })
            }
            className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2 py-1.5 text-xs text-[#F2F2F5] focus:outline-none focus:border-[#8B78E6] transition-colors cursor-pointer"
          >
            <option value="project">{t.agentMap.scopeProject}</option>
            <option value="user">{t.agentMap.scopeUser}</option>
          </select>
        </div>

        <div>
          <label htmlFor="focus-agent-mode" className="block text-[11px] text-[#9C9CA8] mb-1">
            {t.focusPopup.permissionMode}
          </label>
          <select
            id="focus-agent-mode"
            value={draft.permissionMode || 'default'}
            onChange={(e) =>
              setDraft({
                ...draft,
                permissionMode: e.target.value as PermissionMode,
              })
            }
            className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2 py-1.5 text-xs text-[#F2F2F5] focus:outline-none focus:border-[#8B78E6] transition-colors cursor-pointer"
          >
            {CLAUDE_CODE_MODES.map((m) => (
              <option key={m.id} value={m.id}>
                {t.modes[m.id]?.shortLabel || m.shortLabel}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex items-center justify-between px-3 py-2 rounded-md bg-[#1B1B22] border border-[#262630]">
        <span className="text-xs text-[#F2F2F5]">{t.focusPopup.agentEnabled}</span>
        <MotionToggle
          checked={draft.enabled}
          accent="violet"
          ariaLabel={t.focusPopup.agentEnabled}
          onChange={(checked) => setDraft({ ...draft, enabled: checked })}
        />
      </div>

      <div className="flex items-center gap-2 pt-1">
        <MotionButton
          type="submit"
          variant="primary"
          className="flex-1"
          asyncState={saveState}
          idleLabel={t.focusPopup.saveAgent}
          loadingLabel={t.common.checking}
          successLabel={t.common.saved}
          errorLabel={t.common.failed}
        >
          <Save className="w-3.5 h-3.5" />
          <span>{t.focusPopup.saveAgent}</span>
        </MotionButton>
        <MotionButton
          type="button"
          variant="danger"
          aria-label={tf(t.focusPopup.deleteAgentAria, { name: draft.name })}
          onClick={() => onRequestDelete(agent)}
        >
          <Trash2 className="w-3.5 h-3.5" />
        </MotionButton>
      </div>
    </form>
  );
};

export const FocusPopup: React.FC = () => {
  const {
    t,
    tf,
    inspectorTarget,
    inspectorAnchorRect,
    setInspectorTarget,
    closeInspector,
    conversations,
    selectConversation,
    customAgents,
    saveAgentProfile,
    copySingleAgentToClipboard,
    setAgentMapConnectIntentNodeId,
    setActiveTab,
    deleteAgentProfile,
    requestConfirmation,
    confirmDialog,
  } = useStudio();

  const prefersReducedMotion = useReducedMotion();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState<ComputedPopupPosition | null>(null);

  const selectedAgent =
    inspectorTarget?.kind === 'agent'
      ? customAgents.find((a) => a.id === inspectorTarget.agentId) || null
      : null;

  const session =
    inspectorTarget &&
    (inspectorTarget.kind === 'session' ||
      inspectorTarget.kind === 'file' ||
      inspectorTarget.kind === 'tool')
      ? conversations.find((c) => c.id === inspectorTarget.conversationId) || null
      : null;

  useLayoutEffect(() => {
    if (!inspectorTarget) {
      setPosition(null);
      return;
    }

    const updatePosition = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const popupEl = dialogRef.current;
      const measuredW = popupEl ? popupEl.offsetWidth || 380 : Math.min(380, vw - 24);
      const measuredH = popupEl ? popupEl.offsetHeight || 460 : 460;

      setPosition(
        computePopupPosition({
          anchorRect: inspectorAnchorRect,
          viewportWidth: vw,
          viewportHeight: vh,
          popupWidth: measuredW,
          popupHeight: measuredH,
        })
      );
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    return () => window.removeEventListener('resize', updatePosition);
  }, [inspectorAnchorRect, inspectorTarget]);

  useEffect(() => {
    if (!inspectorTarget) return;
    const raf = window.requestAnimationFrame(() => {
      if (closeBtnRef.current) {
        closeBtnRef.current.focus();
      } else {
        dialogRef.current?.focus();
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [inspectorTarget]);

  useEffect(() => {
    if (!inspectorTarget || confirmDialog) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeInspector();
        return;
      }

      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);

        if (focusables.length === 0) {
          e.preventDefault();
          dialogRef.current.focus();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (!active || active === first || !dialogRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !dialogRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [closeInspector, confirmDialog, inspectorTarget]);

  const headerTitle = !inspectorTarget
    ? ''
    : inspectorTarget.kind === 'file'
      ? tf(t.focusPopup.fileTitle, { name: inspectorTarget.data.fileName })
      : inspectorTarget.kind === 'tool'
        ? tf(t.focusPopup.toolTitle, { name: inspectorTarget.data.toolName })
        : inspectorTarget.kind === 'session'
          ? tf(t.focusPopup.sessionTitle, { title: session?.title || '' })
          : selectedAgent
            ? tf(t.focusPopup.agentTitle, { name: selectedAgent.name })
            : t.focusPopup.agentConfigFallback;

  const contentKey = !inspectorTarget
    ? 'empty'
    : inspectorTarget.kind === 'file'
      ? `file:${inspectorTarget.data.id}`
      : inspectorTarget.kind === 'tool'
        ? `tool:${inspectorTarget.data.id}`
        : inspectorTarget.kind === 'session'
          ? `session:${inspectorTarget.conversationId}`
          : `agent:${inspectorTarget.agentId}`;

  return (
    <AnimatePresence>
      {inspectorTarget && (
        <motion.div
          key="focus-popup-backdrop"
          data-testid="focus-popup-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast, ease: EASE_SETTLE }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              closeInspector();
            }
          }}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[3px]"
        >
          <motion.div
            key="focus-popup-dialog"
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="focus-popup-title"
            tabIndex={-1}
            data-popup-mode={position?.mode || 'centered'}
            data-popup-placement={position?.placement || 'center'}
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 6 }}
            animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 4 }}
            transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.base, ease: EASE_SETTLE }}
            style={
              position
                ? {
                    position: 'fixed',
                    top: `${position.top}px`,
                    left: `${position.left}px`,
                    maxHeight: `${position.maxHeight}px`,
                  }
                : {
                    position: 'fixed',
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                    maxHeight: '84vh',
                  }
            }
            className="w-[380px] max-w-[calc(100vw-24px)] rounded-xl bg-[#141418] border border-[#262630] shadow-2xl flex flex-col overflow-hidden focus:outline-none"
          >
            {/* Popup Header */}
            <div className="h-9 px-3.5 border-b border-[#262630] flex items-center justify-between gap-2 shrink-0 bg-[#141418]">
              <div className="flex items-center gap-2 min-w-0">
                {inspectorTarget.kind === 'file' && (
                  <FileCode2 className="w-3.5 h-3.5 text-[#20B8A8] shrink-0" />
                )}
                {inspectorTarget.kind === 'tool' && (
                  <Terminal className="w-3.5 h-3.5 text-[#FF7A1A] shrink-0" />
                )}
                {(inspectorTarget.kind === 'session' || inspectorTarget.kind === 'agent') && (
                  <Bot className="w-3.5 h-3.5 text-[#8B78E6] shrink-0" />
                )}
                <h2
                  id="focus-popup-title"
                  className="text-xs font-semibold text-[#F2F2F5] truncate"
                >
                  {headerTitle}
                </h2>
              </div>

              <motion.button
                ref={closeBtnRef}
                type="button"
                whileHover={prefersReducedMotion ? undefined : { scale: 1.08 }}
                whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
                transition={SPRING_TACTILE}
                onClick={closeInspector}
                aria-label={t.common.closeFocusPopupAria}
                title={`${t.common.close} (Esc)`}
                className="w-7 h-7 rounded-md inline-flex items-center justify-center text-[#9C9CA8] hover:text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-[#FF7A1A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </motion.button>
            </div>

            {/* Scrollable Popup Body */}
            <div className="flex-1 overflow-y-auto p-3.5 text-xs">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={contentKey}
                  initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -3 }}
                  transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.micro, ease: EASE_SETTLE }}
                  className="space-y-3.5"
                >
                  {/* 1. FILE CHANGE */}
                  {inspectorTarget.kind === 'file' && (
                    <>
                      <div className="rounded-md bg-[#1B1B22] border border-[#262630] p-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#F2F2F5] truncate">
                            {inspectorTarget.data.fileName}
                          </span>
                          <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-[#20B8A8]/15 text-[#5CE0D2]">
                            {inspectorTarget.data.changeType}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-[#9C9CA8] break-all">
                          {inspectorTarget.data.filePath}
                        </div>
                        <div className="text-[11px] text-[#9C9CA8]">
                          {inspectorTarget.data.summary}
                        </div>
                        <div className="pt-1 flex items-center justify-between text-[10px] text-[#6E6E7C]">
                          <span>
                            {t.common.status}: {inspectorTarget.data.status}
                          </span>
                          <span className="font-mono tabular-nums">{inspectorTarget.data.timestamp}</span>
                        </div>
                      </div>

                      {inspectorTarget.data.beforeText !== undefined && (
                        <div className="space-y-1">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#F87171]">
                            {t.focusPopup.before}
                          </div>
                          <pre className="p-2.5 rounded-md bg-[#0B0B0D] border border-[#262630] font-mono text-[11px] text-[#FCA5A5] overflow-x-auto whitespace-pre-wrap">
                            {inspectorTarget.data.beforeText}
                          </pre>
                        </div>
                      )}

                      {inspectorTarget.data.afterText !== undefined && (
                        <div className="space-y-1">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#5CE0D2]">
                            {t.focusPopup.after}
                          </div>
                          <pre className="p-2.5 rounded-md bg-[#0B0B0D] border border-[#262630] font-mono text-[11px] text-[#A7F3D0] overflow-x-auto whitespace-pre-wrap">
                            {inspectorTarget.data.afterText}
                          </pre>
                        </div>
                      )}
                    </>
                  )}

                  {/* 2. TOOL EXECUTION */}
                  {inspectorTarget.kind === 'tool' && (
                    <>
                      <div className="rounded-md bg-[#1B1B22] border border-[#262630] p-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-[#F2F2F5]">
                            {inspectorTarget.data.toolName}
                          </span>
                          <span
                            className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                              inspectorTarget.data.status === 'error'
                                ? 'bg-[#3A1919] text-[#FCA5A5]'
                                : inspectorTarget.data.status === 'completed'
                                  ? 'bg-[#20B8A8]/15 text-[#5CE0D2]'
                                  : 'bg-[#FF7A1A]/15 text-[#FF7A1A]'
                            }`}
                          >
                            {inspectorTarget.data.status}
                          </span>
                        </div>
                        {inspectorTarget.data.targetFile && (
                          <div className="text-[11px] font-mono text-[#9C9CA8] break-all">
                            {t.focusPopup.target}: {inspectorTarget.data.targetFile}
                          </div>
                        )}
                        <div className="text-[11px] text-[#9C9CA8]">
                          {inspectorTarget.data.summary}
                        </div>
                      </div>

                      {inspectorTarget.data.inputSummary && (
                        <div className="space-y-1">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6E6E7C]">
                            {t.focusPopup.toolInput}
                          </div>
                          <pre className="p-2.5 rounded-md bg-[#0B0B0D] border border-[#262630] font-mono text-[11px] text-[#F2F2F5] overflow-x-auto whitespace-pre-wrap">
                            {inspectorTarget.data.inputSummary}
                          </pre>
                        </div>
                      )}

                      {inspectorTarget.data.resultSummary && (
                        <div className="space-y-1">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6E6E7C]">
                            {t.focusPopup.result}
                          </div>
                          <pre className="p-2.5 rounded-md bg-[#0B0B0D] border border-[#262630] font-mono text-[11px] text-[#9C9CA8] overflow-x-auto whitespace-pre-wrap">
                            {inspectorTarget.data.resultSummary}
                          </pre>
                        </div>
                      )}
                    </>
                  )}

                  {/* 3. SESSION DETAILS */}
                  {inspectorTarget.kind === 'session' && session && (
                    <>
                      <div className="rounded-md bg-[#1B1B22] border border-[#262630] p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#F2F2F5] truncate">
                            {session.title}
                          </span>
                          <span className="text-[10px] font-mono text-[#9C9CA8]">
                            {session.runtimeStatus}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#9C9CA8]">{session.currentStage}</div>
                        <div className="pt-1 border-t border-[#262630] space-y-1 text-[10px] font-mono text-[#6E6E7C]">
                          <div>
                            {t.focusPopup.sessionKey}: {session.id}
                          </div>
                          <div>
                            {t.focusPopup.claudeResumeId}:{' '}
                            <span className="text-[#F2F2F5]">
                              {session.claudeSessionId || t.focusPopup.noResumeYet}
                            </span>
                          </div>
                          {session.activeFile && (
                            <div>
                              {t.focusPopup.activeFile}: {session.activeFile}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-2 mt-2">
                          <MotionButton
                            type="button"
                            variant="primary"
                            className="flex-1"
                            onClick={() => {
                              selectConversation(session.id);
                              closeInspector();
                            }}
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>{t.focusPopup.openInChat}</span>
                          </MotionButton>
                          <MotionButton
                            type="button"
                            variant="violet"
                            onClick={() => {
                              setAgentMapConnectIntentNodeId(sessionNodeId(session.id));
                              setActiveTab('agent-map');
                              closeInspector();
                            }}
                          >
                            <Link2 className="w-3.5 h-3.5" />
                            <span>{t.focusPopup.startConnection}</span>
                          </MotionButton>
                        </div>
                      </div>

                      {session.fileChanges.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6E6E7C]">
                            {tf(t.focusPopup.fileChanges, { count: session.fileChanges.length })}
                          </div>
                          {session.fileChanges.map((fc) => (
                            <motion.button
                              key={fc.id}
                              type="button"
                              whileHover={prefersReducedMotion ? undefined : { x: 2 }}
                              whileTap={prefersReducedMotion ? undefined : { scale: 0.99 }}
                              transition={SPRING_TACTILE}
                              onClick={(e) =>
                                setInspectorTarget(
                                  {
                                    kind: 'file',
                                    data: fc,
                                    conversationId: session.id,
                                  },
                                  e.currentTarget,
                                  dialogRef.current || e.currentTarget
                                )
                              }
                              className="w-full text-left px-2.5 py-2 rounded-md bg-[#1B1B22] hover:bg-[#23232C] border border-[#262630] hover:border-[#343444] transition-colors flex items-center justify-between gap-2 cursor-pointer"
                            >
                              <span className="font-mono text-[11px] text-[#F2F2F5] truncate">
                                {fc.filePath}
                              </span>
                              <span className="text-[10px] text-[#20B8A8] shrink-0">
                                {fc.changeType}
                              </span>
                            </motion.button>
                          ))}
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6E6E7C]">
                          {tf(t.focusPopup.toolActivity, { count: session.toolTrace.length })}
                        </div>
                        {session.toolTrace.length === 0 ? (
                          <p className="text-[11px] text-[#6E6E7C]">
                            {t.focusPopup.noToolCallsYet}
                          </p>
                        ) : (
                          session.toolTrace
                            .slice(-12)
                            .reverse()
                            .map((toolItem) => (
                              <motion.button
                                key={toolItem.id}
                                type="button"
                                whileHover={prefersReducedMotion ? undefined : { x: 2 }}
                                whileTap={prefersReducedMotion ? undefined : { scale: 0.99 }}
                                transition={SPRING_TACTILE}
                                onClick={(e) =>
                                  setInspectorTarget(
                                    {
                                      kind: 'tool',
                                      data: toolItem,
                                      conversationId: session.id,
                                    },
                                    e.currentTarget,
                                    dialogRef.current || e.currentTarget
                                  )
                                }
                                className="w-full text-left px-2.5 py-2 rounded-md bg-[#1B1B22] hover:bg-[#23232C] border border-[#262630] hover:border-[#343444] transition-colors flex items-center justify-between gap-2 cursor-pointer"
                              >
                                <span className="font-mono text-[11px] text-[#F2F2F5] truncate">
                                  {toolItem.summary}
                                </span>
                                <AnimatePresence mode="wait" initial={false}>
                                  <motion.span
                                    key={toolItem.status}
                                    {...getStatusSwapMotion(prefersReducedMotion)}
                                    className="inline-flex shrink-0"
                                  >
                                    {toolItem.status === 'running' ? (
                                      <Loader2 className="w-3.5 h-3.5 text-[#FF7A1A] animate-spin" />
                                    ) : toolItem.status === 'error' ? (
                                      <AlertTriangle className="w-3.5 h-3.5 text-[#FCA5A5]" />
                                    ) : (
                                      <CheckCircle2 className="w-3.5 h-3.5 text-[#20B8A8]" />
                                    )}
                                  </motion.span>
                                </AnimatePresence>
                              </motion.button>
                            ))
                        )}
                      </div>
                    </>
                  )}

                  {/* 4. CUSTOM AGENT CONFIGURATION */}
                  {inspectorTarget.kind === 'agent' && selectedAgent && (
                    <AgentConfigForm
                      key={selectedAgent.id}
                      agent={selectedAgent}
                      onSave={saveAgentProfile}
                      onCopy={copySingleAgentToClipboard}
                      onStartConnect={(ag) => {
                        setAgentMapConnectIntentNodeId(agentNodeId(ag.id));
                        setActiveTab('agent-map');
                        closeInspector();
                      }}
                      onRequestDelete={(agentToDelete) =>
                        requestConfirmation({
                          title: t.focusPopup.deleteAgentTitle,
                          message: tf(t.focusPopup.deleteAgentMsg, { name: agentToDelete.name }),
                          confirmLabel: t.focusPopup.deleteAgentConfirm,
                          danger: true,
                          onConfirm: () => deleteAgentProfile(agentToDelete),
                        })
                      }
                    />
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
