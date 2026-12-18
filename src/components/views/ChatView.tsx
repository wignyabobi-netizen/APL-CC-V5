import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowUp,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  FileText,
  GitBranch,
  Loader2,
  Maximize2,
  Minimize2,
  Paperclip,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Square,
  Terminal,
  Users,
  X,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { CLAUDE_CODE_MODES, SLASH_COMMANDS } from '../../data/mockStudioData';
import { getDesktopApi } from '../../types/desktop';
import { ChatMessage } from '../../types/studio';
import {
  composePromptWithAttachments,
  formatByteSize,
  isTextAttachment,
  PendingLocalAttachment,
  validateAttachmentCandidate,
} from '../../utils/attachmentHelpers';
import {
  clampSelectionRange,
  COMPOSER_DEFAULT_LINE_HEIGHT,
  computeComposerMetrics,
  getComposerDraftKey,
} from '../../utils/composerHelpers';
import { ConnectionStatusDot } from '../ui/ConnectionStatusDot';
import { MessageContent } from '../ui/MessageContent';
import { MotionButton } from '../ui/MotionButton';
import { StudioTooltip } from '../ui/StudioTooltip';
import {
  EASE_SETTLE,
  getBannerMotion,
  getListItemMotion,
  getPopoverMotion,
  getStatusSwapMotion,
  MOTION_DURATION,
  SPRING_TACTILE,
} from '../ui/motionSystem';

export const ChatView: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();
  const {
    t,
    tf,
    language,
    activeConversation,
    settings,
    bridgeStatus,
    bridgeCapabilities,
    claudeCliAvailable,
    customAgents,
    createConversation,
    sendPromptToClaude,
    retryFailedMessage,
    submitDraftPrompt,
    stopActiveRun,
    respondToPermission,
    startInteractiveAgentTeamsSession,
    sendInteractiveInput,
    clearConversationContext,
    setConversationRequestedAgent,
    subscribeComposerDrafts,
    getComposerDraftsSnapshot,
    setComposerDraft,
    setActiveTab,
    setDiagnosticsModalOpen,
    exportConversationMarkdown,
    selectPermissionMode,
    testLocalBridge,
    setInspectorTarget,
    showToast,
  } = useStudio();

  const composerDrafts = useSyncExternalStore(
    subscribeComposerDrafts,
    getComposerDraftsSnapshot,
    getComposerDraftsSnapshot
  );
  const draftKey = getComposerDraftKey(activeConversation?.id);
  const input = composerDrafts[draftKey] ?? '';
  const setInput = useCallback(
    (value: string) => setComposerDraft(draftKey, value),
    [draftKey, setComposerDraft]
  );

  const [expandedForKey, setExpandedForKey] = useState<string | null>(null);
  const [composerOverflow, setComposerOverflow] = useState({
    isOverflowing: false,
    shouldScroll: false,
  });
  const [draftAgentName, setDraftAgentName] = useState<string | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [isSubmittingDraft, setIsSubmittingDraft] = useState(false);
  const [isSendingExisting, setIsSendingExisting] = useState(false);
  const [attachments, setAttachments] = useState<PendingLocalAttachment[]>([]);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [retryingMsgId, setRetryingMsgId] = useState<string | null>(null);
  const [showPtyConsole, setShowPtyConsole] = useState(true);
  const endRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const restoreSelectionRafRef = useRef<number | null>(null);
  const activeDraftKeyRef = useRef(draftKey);
  activeDraftKeyRef.current = draftKey;
  const isExpanded = expandedForKey === draftKey;
  const prevExpandedRef = useRef(isExpanded);
  const prevDraftKeyRef = useRef(draftKey);

  const isPtyActive = Boolean(activeConversation?.ptyActive);
  const isRunning = activeConversation?.runtimeStatus === 'running';
  const pendingPermission = activeConversation?.pendingPermission || null;
  const messages = activeConversation?.messages || [];
  const activeModeLabel =
    t.modes[settings.permissionPolicy]?.shortLabel || settings.permissionPolicy;

  const enabledAgents = useMemo(
    () => customAgents.filter((a) => a.enabled),
    [customAgents]
  );

  const slashSuggestions = useMemo(() => {
    const trimmed = input.trim();
    if (!trimmed.startsWith('/')) return [];
    const token = trimmed.split(/\s+/)[0].toLowerCase();
    return SLASH_COMMANDS.filter((sc) => sc.command.startsWith(token)).map((sc) => ({
      ...sc,
      localizedDescription:
        t.slashCommands[sc.command as keyof typeof t.slashCommands] || sc.description,
    }));
  }, [input, t.slashCommands]);

  const agentMentionSuggestions = useMemo(() => {
    const trimmed = input.trimStart();
    if (!trimmed.startsWith('@')) return [];
    const token = trimmed.slice(1).split(/\s+/)[0].toLowerCase();
    if (trimmed.includes(' ')) return [];
    return enabledAgents.filter((a) => a.name.toLowerCase().includes(token));
  }, [enabledAgents, input]);

  useEffect(() => {
    setDraftError(null);
    setAttachments([]);
    setExpandedForKey((prev) => (prev === draftKey ? prev : null));
    if (restoreSelectionRafRef.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(restoreSelectionRafRef.current);
      restoreSelectionRafRef.current = null;
    }
    return () => {
      if (restoreSelectionRafRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(restoreSelectionRafRef.current);
        restoreSelectionRafRef.current = null;
      }
    };
  }, [draftKey]);

  const syncComposerLayout = useCallback(
    (animateHeight: boolean) => {
      const el = textareaRef.current;
      if (!el) return;

      const computed =
        typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
          ? window.getComputedStyle(el)
          : null;
      const parsedLineHeight = computed ? Number.parseFloat(computed.lineHeight) : Number.NaN;
      const parsedPadTop = computed ? Number.parseFloat(computed.paddingTop) : Number.NaN;
      const parsedPadBottom = computed ? Number.parseFloat(computed.paddingBottom) : Number.NaN;
      const parsedBorderTop = computed ? Number.parseFloat(computed.borderTopWidth) : Number.NaN;
      const parsedBorderBottom = computed
        ? Number.parseFloat(computed.borderBottomWidth)
        : Number.NaN;

      const lineHeight =
        Number.isFinite(parsedLineHeight) && parsedLineHeight > 0
          ? parsedLineHeight
          : COMPOSER_DEFAULT_LINE_HEIGHT;
      const verticalPadding =
        (Number.isFinite(parsedPadTop) ? parsedPadTop : 4) +
        (Number.isFinite(parsedPadBottom) ? parsedPadBottom : 4);
      const verticalBorder =
        (Number.isFinite(parsedBorderTop) ? parsedBorderTop : 0) +
        (Number.isFinite(parsedBorderBottom) ? parsedBorderBottom : 0);

      const prevHeight = el.style.height;
      const currentRenderedHeight = el.getBoundingClientRect().height;
      const prevScrollTop = el.scrollTop;
      const hadPreviousHeight = prevHeight.length > 0;

      // Measure full text height without interrupting active height transitions
      el.style.transition = 'none';
      el.style.height = '0px';
      const contentHeight = el.scrollHeight + verticalBorder;

      const viewportHeight =
        typeof window !== 'undefined'
          ? window.visualViewport?.height || window.innerHeight || 800
          : 800;

      const nextMetrics = computeComposerMetrics({
        contentHeight,
        viewportHeight,
        isExpanded,
        lineHeight,
        verticalPadding,
        verticalBorder,
      });

      const nextHeightPx = `${nextMetrics.height}px`;
      const startHeightPx =
        currentRenderedHeight > 0 ? `${Math.round(currentRenderedHeight)}px` : prevHeight;
      const shouldAnimate =
        animateHeight &&
        hadPreviousHeight &&
        !prefersReducedMotion &&
        startHeightPx !== nextHeightPx;

      if (shouldAnimate) {
        el.style.height = startHeightPx;
        el.scrollTop = prevScrollTop;
        void el.offsetHeight;
        el.style.transition = '';
        el.style.height = nextHeightPx;
      } else {
        el.style.height = nextHeightPx;
        el.scrollTop = prevScrollTop;
        el.style.transition = '';
      }

      setComposerOverflow((prev) =>
        prev.isOverflowing === nextMetrics.isOverflowing &&
        prev.shouldScroll === nextMetrics.shouldScroll
          ? prev
          : {
              isOverflowing: nextMetrics.isOverflowing,
              shouldScroll: nextMetrics.shouldScroll,
            }
      );
    },
    [isExpanded, prefersReducedMotion]
  );

  useLayoutEffect(() => {
    const switchedSession = prevDraftKeyRef.current !== draftKey;
    const toggledExpand = prevExpandedRef.current !== isExpanded;
    prevDraftKeyRef.current = draftKey;
    prevExpandedRef.current = isExpanded;
    syncComposerLayout(toggledExpand && !switchedSession);
  }, [draftKey, input, isExpanded, syncComposerLayout]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el || typeof window === 'undefined') return;

    const onViewportResize = () => syncComposerLayout(false);
    window.addEventListener('resize', onViewportResize);
    window.visualViewport?.addEventListener('resize', onViewportResize);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      let lastWidth = Math.round(el.getBoundingClientRect().width);
      ro = new ResizeObserver((entries) => {
        const nextWidth = Math.round(
          entries[0]?.contentRect.width ?? el.getBoundingClientRect().width
        );
        if (nextWidth !== lastWidth) {
          lastWidth = nextWidth;
          syncComposerLayout(false);
        }
      });
      ro.observe(el);
    }

    return () => {
      window.removeEventListener('resize', onViewportResize);
      window.visualViewport?.removeEventListener('resize', onViewportResize);
      ro?.disconnect();
    };
  }, [syncComposerLayout]);

  const handleToggleExpand = useCallback(() => {
    const el = textareaRef.current;
    const wasFocused = typeof document !== 'undefined' && document.activeElement === el;
    const snapshot = el
      ? clampSelectionRange(
          el.value.length,
          el.selectionStart,
          el.selectionEnd,
          el.selectionDirection ?? undefined
        )
      : null;
    const nextExpanded = expandedForKey !== draftKey;

    setExpandedForKey(nextExpanded ? draftKey : null);

    if (el && snapshot) {
      const capturedDraftKey = draftKey;
      const restoreSelection = () => {
        restoreSelectionRafRef.current = null;
        if (activeDraftKeyRef.current !== capturedDraftKey) return;
        const current = textareaRef.current;
        if (!current) return;
        const clamped = clampSelectionRange(
          current.value.length,
          snapshot.start,
          snapshot.end,
          snapshot.direction
        );
        if (wasFocused || nextExpanded) {
          current.focus({ preventScroll: true });
        }
        try {
          current.setSelectionRange(clamped.start, clamped.end, clamped.direction);
        } catch {
          // Ignore environments that restrict setSelectionRange on unfocused controls
        }
      };

      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        if (restoreSelectionRafRef.current !== null) {
          window.cancelAnimationFrame(restoreSelectionRafRef.current);
        }
        restoreSelectionRafRef.current = window.requestAnimationFrame(restoreSelection);
      } else {
        restoreSelection();
      }
    }
  }, [draftKey, expandedForKey]);

  const showExpandToggle = composerOverflow.isOverflowing || isExpanded;

  useEffect(() => {
    if (messages.length === 0 && !pendingPermission) {
      return;
    }
    endRef.current?.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth' });
  }, [messages.length, pendingPermission, prefersReducedMotion]);

  const addBrowserFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;
      const next: PendingLocalAttachment[] = [...attachments];
      for (const file of files) {
        const mimeType = file.type || 'application/octet-stream';
        const check = validateAttachmentCandidate(
          { name: file.name, size: file.size, mimeType },
          next
        );
        if (!check.ok) {
          showToast(tf(t.toasts.attachmentRejected, { reason: check.reason }), 'warning');
          continue;
        }
        const textFile = isTextAttachment(file.name, mimeType);
        let textContent: string | undefined;
        if (textFile) {
          try {
            textContent = await file.text();
          } catch {
            textContent = undefined;
          }
        }
        next.push({
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          size: file.size,
          mimeType,
          isText: textFile,
          textContent,
        });
      }
      setAttachments(next);
    },
    [attachments, showToast, t.toasts.attachmentRejected, tf]
  );

  const handlePickFiles = useCallback(async () => {
    const desktop = getDesktopApi();
    if (desktop) {
      try {
        const picked = await desktop.dialog.pickLocalFiles({ multiple: true });
        if (!picked || picked.length === 0) return;
        const next: PendingLocalAttachment[] = [...attachments];
        for (const item of picked) {
          const check = validateAttachmentCandidate(
            { name: item.name, size: item.size, mimeType: item.mimeType || 'application/octet-stream' },
            next
          );
          if (!check.ok) {
            showToast(tf(t.toasts.attachmentRejected, { reason: check.reason }), 'warning');
            continue;
          }
          next.push({
            id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: item.name,
            size: item.size,
            mimeType: item.mimeType || 'application/octet-stream',
            localPath: item.path,
            isText: isTextAttachment(item.name, item.mimeType || ''),
            textContent: item.textContent,
          });
        }
        setAttachments(next);
      } catch {
        // Ignore cancelled desktop picker
      }
      return;
    }
    fileInputRef.current?.click();
  }, [attachments, showToast, t.toasts.attachmentRejected, tf]);

  const handleCopyMessage = useCallback(
    async (msg: ChatMessage) => {
      const text = msg.codeBlock?.code
        ? `${msg.content ? `${msg.content}\n\n` : ''}\`\`\`${msg.codeBlock.language || ''}\n${msg.codeBlock.code}\n\`\`\``
        : msg.content;
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        setCopiedMsgId(msg.id);
        showToast(t.toasts.copied, 'info');
        window.setTimeout(() => {
          setCopiedMsgId((prev) => (prev === msg.id ? null : prev));
        }, 1500);
      } catch {
        // Ignore clipboard failure
      }
    },
    [showToast, t.toasts.copied]
  );

  const handleRetryMessage = useCallback(
    async (convId: string, msgId: string) => {
      if (!convId || isRunning || isSendingExisting || retryingMsgId) return;
      setRetryingMsgId(msgId);
      setDraftError(null);
      try {
        const res = await retryFailedMessage(convId, msgId);
        if (!res.ok && res.error) {
          setDraftError(res.error);
        }
      } finally {
        setRetryingMsgId(null);
      }
    },
    [isRunning, isSendingExisting, retryingMsgId, retryFailedMessage]
  );

  const handleStartAgentTeams = useCallback(async () => {
    if (!bridgeCapabilities?.agentTeamsSupported) return;
    const trimmed = input.trim();
    const targetConv =
      activeConversation ||
      createConversation({
        initialTitle: trimmed ? trimmed.slice(0, 36) : t.agentMap.agentTeamsSection,
        requestedAgentName: draftAgentName,
      });
    setDraftError(null);
    const res = await startInteractiveAgentTeamsSession(targetConv.id, trimmed || undefined);
    if (res.ok) {
      if (trimmed) {
        setComposerDraft(draftKey, '');
        setComposerDraft(getComposerDraftKey(targetConv.id), '');
      }
      setDraftAgentName(null);
    } else if (res.error) {
      setDraftError(res.error);
    }
  }, [
    activeConversation,
    bridgeCapabilities?.agentTeamsSupported,
    createConversation,
    draftAgentName,
    draftKey,
    input,
    setComposerDraft,
    startInteractiveAgentTeamsSession,
    t.agentMap.agentTeamsSection,
  ]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = input.trim();
    const canSendToActivePty = Boolean(activeConversation?.ptyActive) && Boolean(trimmed);
    if (
      (!trimmed && attachments.length === 0) ||
      (!canSendToActivePty && isRunning) ||
      isSubmittingDraft ||
      isSendingExisting
    ) {
      return;
    }
    const targetDraftKey = draftKey;
    const targetConversation = activeConversation;
    const currentAttachments = [...attachments];
    const attachmentMeta = currentAttachments.map(({ name, size, mimeType }) => ({
      name,
      size,
      mimeType,
    }));
    const effectiveDisplay =
      trimmed ||
      (language === 'en'
        ? `Attached ${currentAttachments.length} local file(s)`
        : `Melampirkan ${currentAttachments.length} file lokal`);
    const composedPrompt = composePromptWithAttachments(effectiveDisplay, currentAttachments);

    const clearSubmittedDraft = () => {
      setComposerDraft(targetDraftKey, '');
      setAttachments([]);
      setExpandedForKey((prev) => (prev === targetDraftKey ? null : prev));
    };

    if (trimmed.startsWith('/')) {
      const cmd = trimmed.split(/\s+/)[0].toLowerCase();
      if (cmd === '/clear') {
        if (targetConversation) {
          clearConversationContext(targetConversation.id);
        } else {
          setDraftAgentName(null);
          setDraftError(null);
        }
        clearSubmittedDraft();
        return;
      }
      if (cmd === '/plan') {
        selectPermissionMode('plan');
        clearSubmittedDraft();
        return;
      }
      if (cmd === '/permissions' || cmd === '/memory') {
        setActiveTab('settings');
        clearSubmittedDraft();
        return;
      }
      if (cmd === '/doctor') {
        clearSubmittedDraft();
        setDiagnosticsModalOpen(true);
        await testLocalBridge();
        return;
      }
      if (cmd === '/model') {
        showToast(t.chat.modelSlashToast);
        clearSubmittedDraft();
        return;
      }
      if (cmd === '/compact') {
        if (
          !targetConversation ||
          (targetConversation.messages.length === 0 && !targetConversation.claudeSessionId)
        ) {
          showToast(t.chat.compactNoConversation);
          clearSubmittedDraft();
          return;
        }
        setIsSendingExisting(true);
        setDraftError(null);
        try {
          const res = await sendPromptToClaude(targetConversation.id, t.chat.compactPromptText, {
            overrideConv: targetConversation,
          });
          if (res.ok) {
            clearSubmittedDraft();
          } else if (res.error) {
            setDraftError(res.error);
          }
        } finally {
          setIsSendingExisting(false);
        }
        return;
      }
    }

    if (!targetConversation) {
      setIsSubmittingDraft(true);
      setDraftError(null);
      try {
        const result = await submitDraftPrompt(composedPrompt, {
          requestedAgentName: draftAgentName,
          displayContent: effectiveDisplay,
          attachments: attachmentMeta.length > 0 ? attachmentMeta : undefined,
        });
        if (result.ok) {
          clearSubmittedDraft();
          setDraftAgentName(null);
          setDraftError(null);
        } else if (result.error) {
          setDraftError(result.error);
        }
      } finally {
        setIsSubmittingDraft(false);
      }
      return;
    }

    if (targetConversation.ptyActive) {
      setIsSendingExisting(true);
      setDraftError(null);
      try {
        const sent = await sendInteractiveInput(targetConversation.id, composedPrompt, true);
        if (sent) {
          clearSubmittedDraft();
        }
      } finally {
        setIsSendingExisting(false);
      }
      return;
    }

    setIsSendingExisting(true);
    setDraftError(null);
    try {
      const res = await sendPromptToClaude(targetConversation.id, composedPrompt, {
        overrideConv: targetConversation,
        displayContent: effectiveDisplay,
        attachments: attachmentMeta.length > 0 ? attachmentMeta : undefined,
      });
      if (res.ok) {
        clearSubmittedDraft();
      } else if (res.error) {
        setDraftError(res.error);
      }
    } finally {
      setIsSendingExisting(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#0B0B0D]">
      {/* Scrollable Conversation Area */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-6 min-w-0 [overflow-anchor:auto]">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={activeConversation?.id || 'draft'}
            initial={prefersReducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{
              duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.micro,
              ease: EASE_SETTLE,
            }}
            className="max-w-[840px] 2xl:max-w-[960px] w-full min-w-0 mx-auto space-y-5"
          >
            {/* Native Claude Code Agent Teams Interactive Session Strip */}
            {activeConversation?.sessionMode === 'interactive-teams' && (
              <div
                data-testid="chat-agent-teams-panel"
                className="rounded-lg bg-[#141418] border border-[#20B8A8]/40 p-3 space-y-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {activeConversation.ptyActive ? (
                      <ConnectionStatusDot sizeClass="w-1.5 h-1.5" status="running" />
                    ) : (
                      <Users className="w-3.5 h-3.5 text-[#20B8A8] shrink-0" />
                    )}
                    <span className="font-semibold text-[#F2F2F5] truncate">
                      {t.agentMap.agentTeamsSection}
                    </span>
                    <span className="font-mono text-[11px] text-[#5CE0D2]">
                      · {tf(t.agentMap.agentTeamsActiveBanner, {
                        backend: bridgeCapabilities?.ptyBackend || 'pty',
                        count: (activeConversation.teammates || []).length,
                      })}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowPtyConsole((v) => !v)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#1B1B22] hover:bg-[#23232C] border border-[#262630] text-[11px] text-[#C8C8D4] cursor-pointer whitespace-nowrap"
                    >
                      <Terminal className="w-3 h-3 text-[#FF7A1A]" />
                      <span>{showPtyConsole ? t.chat.collapseComposer : 'PTY'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('agent-map')}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#1B1B22] hover:bg-[#23232C] border border-[#262630] text-[11px] text-[#D6CEFB] cursor-pointer whitespace-nowrap"
                    >
                      <GitBranch className="w-3 h-3 text-[#8B78E6]" />
                      <span>{t.nav.agentMap}</span>
                    </button>
                    {activeConversation.ptyActive ? (
                      <button
                        type="button"
                        data-testid="chat-agent-teams-stop-btn"
                        onClick={() => stopActiveRun(activeConversation.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#3A1919] hover:bg-[#4E2020] text-[11px] text-[#FCA5A5] cursor-pointer whitespace-nowrap"
                      >
                        <Square className="w-3 h-3 fill-current" />
                        <span>{t.chat.stopExecution}</span>
                      </button>
                    ) : (
                      bridgeCapabilities?.agentTeamsSupported && (
                        <button
                          type="button"
                          data-testid="chat-agent-teams-resume-btn"
                          onClick={() => void startInteractiveAgentTeamsSession(activeConversation.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#20B8A8]/20 hover:bg-[#20B8A8]/30 border border-[#20B8A8]/50 text-[11px] text-[#5CE0D2] cursor-pointer whitespace-nowrap"
                        >
                          <Users className="w-3 h-3" />
                          <span>Resume PTY</span>
                        </button>
                      )
                    )}
                  </div>
                </div>

                {(activeConversation.teammates || []).length > 0 && (
                  <div
                    data-testid="chat-teammates-list"
                    className="grid grid-cols-1 sm:grid-cols-2 gap-1.5"
                  >
                    {(activeConversation.teammates || []).map((tm) => (
                      <div
                        key={tm.id}
                        data-teammate-id={tm.id}
                        className="rounded bg-[#0B0B0D] border border-[#262630] px-2.5 py-1.5 flex items-center justify-between gap-2 min-w-0"
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-[11px] text-[#F2F2F5] truncate">
                            {tm.name}
                            {tm.role && tm.role !== tm.name ? ` · ${tm.role}` : ''}
                          </div>
                          {tm.task && (
                            <div className="text-[10px] text-[#9C9CA8] truncate">
                              {tm.task}
                            </div>
                          )}
                        </div>
                        <span
                          className={`text-[10px] font-mono shrink-0 ${
                            tm.status === 'running'
                              ? 'text-[#FF7A1A]'
                              : tm.status === 'error'
                                ? 'text-[#FCA5A5]'
                                : 'text-[#5CE0D2]'
                          }`}
                        >
                          {tm.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {showPtyConsole && activeConversation.ptyOutput && (
                  <pre
                    data-testid="chat-pty-output"
                    className="max-h-48 overflow-y-auto rounded bg-[#0B0B0D] border border-[#262630] p-2.5 text-[11px] font-mono text-[#C8C8D4] whitespace-pre-wrap break-words"
                  >
                    {activeConversation.ptyOutput}
                  </pre>
                )}
              </div>
            )}

            {messages.length === 0 ? (
              <motion.div
                key="chat-empty-state"
                initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.base, ease: EASE_SETTLE }}
                className="pt-8 space-y-6"
              >
                <div className="space-y-1.5">
                  <h1 className="text-xl font-semibold tracking-tight text-[#F2F2F5]">
                    Claude Code
                  </h1>
                  <p className="text-sm text-[#9C9CA8]">{t.chat.subtitle}</p>
                </div>

                <AnimatePresence initial={false}>
                  {(bridgeStatus !== 'connected' || !claudeCliAvailable) && (
                    <motion.div
                      key="chat-bridge-warning"
                      {...getBannerMotion(prefersReducedMotion)}
                      className="rounded-lg bg-[#141418] border border-[#262630] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-2.5 text-xs text-[#9C9CA8]">
                        <AlertTriangle className="w-4 h-4 text-[#FF7A1A] shrink-0 mt-0.5" />
                        <div>
                          <div className="font-medium text-[#F2F2F5]">
                            {bridgeStatus !== 'connected'
                              ? t.chat.bridgeDisconnectedTitle
                              : t.chat.cliNotDetectedTitle}
                          </div>
                          <p className="text-[11px] text-[#6E6E7C] mt-0.5">
                            {t.chat.bridgeSetupHint}
                          </p>
                        </div>
                      </div>
                      <MotionButton
                        type="button"
                        variant="secondary"
                        onClick={() => setActiveTab('settings')}
                      >
                        {t.chat.openSettings}
                      </MotionButton>
                    </motion.div>
                  )}
                </AnimatePresence>

                <AnimatePresence initial={false}>
                  {draftError && !activeConversation && (
                    <motion.div
                      key="chat-draft-error-banner"
                      role="alert"
                      data-testid="chat-draft-error"
                      {...getBannerMotion(prefersReducedMotion)}
                      className="rounded-lg bg-[#241313] border border-[#6E2727] p-3 flex items-start justify-between gap-2.5 text-xs text-[#FCA5A5]"
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#F87171]" />
                        <span className="leading-relaxed break-words">{draftError}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setDraftError(null)}
                        aria-label={t.chat.draftErrorDismiss}
                        className="p-0.5 rounded text-[#FCA5A5]/80 hover:text-[#FCA5A5] hover:bg-[#3A1919] transition-colors cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {t.starterPrompts.map((promptText, idx) => (
                    <motion.button
                      key={promptText}
                      type="button"
                      {...getListItemMotion(prefersReducedMotion, idx)}
                      whileHover={prefersReducedMotion ? undefined : { y: -1 }}
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.985 }}
                      onClick={() => setInput(promptText)}
                      className="text-left p-3 rounded-lg bg-[#141418] hover:bg-[#1B1B22] border border-[#262630] hover:border-[#343444] text-xs text-[#9C9CA8] hover:text-[#F2F2F5] transition-colors duration-150 cursor-pointer"
                    >
                      {promptText}
                    </motion.button>
                  ))}
                </div>
              </motion.div>
            ) : (
              <AnimatePresence initial={false}>
              {messages.map((msg: ChatMessage, idx: number) => {
                const isUser = msg.role === 'user';
                const isLast = idx === messages.length - 1;
                const convId = activeConversation?.id || '';

                return (
                  <motion.div
                    key={msg.id}
                    initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.base,
                      ease: EASE_SETTLE,
                    }}
                    className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[92%] min-w-0 space-y-2.5 ${
                        isUser
                          ? 'bg-[#1B1B22] border border-[#262630] rounded-2xl rounded-tr-sm px-4 py-2.5 text-[#F2F2F5]'
                          : 'w-full text-[#F2F2F5]'
                      }`}
                    >
                      {!isUser && (
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[#6E6E7C]">
                          <span className="inline-flex items-center gap-1.5 font-medium text-[#FF7A1A]">
                            {isRunning && isLast && (
                              <ConnectionStatusDot status="running" sizeClass="w-1.5 h-1.5" />
                            )}
                            <span>Claude Code</span>
                          </span>
                          <span className="font-mono">{msg.timestamp}</span>
                        </div>
                      )}

                      {/* Tool Executions */}
                      {!isUser && msg.toolTrace && msg.toolTrace.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {msg.toolTrace.map((toolItem) => (
                            <motion.button
                              key={toolItem.id}
                              type="button"
                              initial={
                                prefersReducedMotion
                                  ? false
                                  : { opacity: 0, scale: 0.95 }
                              }
                              animate={{ opacity: 1, scale: 1 }}
                              whileHover={prefersReducedMotion ? undefined : { y: -1 }}
                              whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
                              transition={{
                                duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast,
                                ease: EASE_SETTLE,
                              }}
                              onClick={(e) =>
                                setInspectorTarget(
                                  {
                                    kind: 'tool',
                                    data: toolItem,
                                    conversationId: convId,
                                  },
                                  e.currentTarget
                                )
                              }
                              className={`inline-flex items-center gap-1.5 max-w-full min-w-0 px-2.5 py-1 rounded-md border text-[11px] font-mono transition-colors duration-150 cursor-pointer ${
                                toolItem.status === 'error'
                                  ? 'bg-[#3A1919]/60 border-[#6E2A2A] hover:border-[#8C3737] text-[#FCA5A5]'
                                  : toolItem.status === 'running'
                                    ? 'bg-[#1A1614] border-[#FF7A1A]/50 text-[#F2F2F5]'
                                    : 'bg-[#141418] hover:bg-[#1B1B22] border-[#262630] hover:border-[#343444] text-[#9C9CA8] hover:text-[#F2F2F5]'
                              }`}
                            >
                              <AnimatePresence mode="wait" initial={false}>
                                <motion.span
                                  key={toolItem.status}
                                  {...getStatusSwapMotion(prefersReducedMotion)}
                                  className="inline-flex shrink-0"
                                >
                                  {toolItem.status === 'running' ? (
                                    <Loader2 className="w-3 h-3 text-[#FF7A1A] animate-spin" />
                                  ) : toolItem.status === 'error' ? (
                                    <AlertTriangle className="w-3 h-3 text-[#FCA5A5]" />
                                  ) : (
                                    <CheckCircle2 className="w-3 h-3 text-[#20B8A8]" />
                                  )}
                                </motion.span>
                              </AnimatePresence>
                              <span className="truncate max-w-[240px]">
                                {toolItem.summary}
                              </span>
                            </motion.button>
                          ))}
                        </div>
                      )}

                      {/* File Changes */}
                      {!isUser && msg.fileChanges && msg.fileChanges.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {msg.fileChanges.map((fc) => (
                            <motion.button
                              key={fc.id}
                              type="button"
                              initial={
                                prefersReducedMotion
                                  ? false
                                  : { opacity: 0, scale: 0.95 }
                              }
                              animate={{ opacity: 1, scale: 1 }}
                              whileHover={prefersReducedMotion ? undefined : { y: -1 }}
                              whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
                              transition={{
                                duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast,
                                ease: EASE_SETTLE,
                              }}
                              onClick={(e) =>
                                setInspectorTarget(
                                  {
                                    kind: 'file',
                                    data: fc,
                                    conversationId: convId,
                                  },
                                  e.currentTarget
                                )
                              }
                              className="inline-flex items-center gap-1.5 max-w-full min-w-0 px-2.5 py-1 rounded-md bg-[#141418] hover:bg-[#1B1B22] border border-[#20B8A8]/35 hover:border-[#20B8A8]/65 text-[11px] font-mono text-[#5CE0D2] transition-colors duration-150 cursor-pointer"
                            >
                              <FileCode2 className="w-3 h-3 shrink-0" />
                              <span>{fc.fileName}</span>
                            </motion.button>
                          ))}
                        </div>
                      )}

                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {msg.attachments.map((att, attIdx) => (
                            <span
                              key={`${msg.id}-att-${attIdx}`}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#141418] border border-[#262630] text-[10px] font-mono text-[#9C9CA8] max-w-[220px]"
                            >
                              <FileText className="w-3 h-3 text-[#FF7A1A] shrink-0" />
                              <span className="truncate">{att.name}</span>
                              <span className="text-[#6E6E7C] shrink-0">
                                {formatByteSize(att.size)}
                              </span>
                            </span>
                          ))}
                        </div>
                      )}

                      {msg.content || msg.codeBlock?.code ? (
                        <div className="group/msg space-y-1.5">
                          <div
                            className={`text-sm leading-relaxed break-words ${
                              msg.isError
                                ? 'text-[#FCA5A5] bg-[#241313] border border-[#6E2727] rounded-lg px-3.5 py-2.5'
                                : ''
                            }`}
                          >
                            <MessageContent
                              content={msg.content}
                              codeBlock={msg.codeBlock}
                              copyLabel={t.common.copy}
                              copiedLabel={t.common.copied}
                              onCopied={() => showToast(t.toasts.copied, 'info')}
                              trailingCursor={
                                !isUser && isRunning && isLast ? (
                                  <motion.span
                                    aria-hidden="true"
                                    animate={
                                      prefersReducedMotion
                                        ? { opacity: 1 }
                                        : { opacity: [1, 0.2, 1] }
                                    }
                                    transition={{
                                      duration: 0.9,
                                      repeat: prefersReducedMotion ? 0 : Infinity,
                                      ease: 'easeInOut',
                                    }}
                                    className="inline-block w-1.5 h-4 ml-1 align-middle bg-[#FF7A1A]"
                                  />
                                ) : undefined
                              }
                            />
                          </div>

                          {(!isRunning || !isLast) && (
                            <div
                              className={`flex items-center gap-1.5 ${
                                isUser ? 'justify-end' : 'justify-start'
                              } opacity-0 group-hover/msg:opacity-100 focus-within:opacity-100 ${
                                msg.isError ? 'opacity-100' : ''
                              } transition-opacity duration-150`}
                            >
                              <button
                                type="button"
                                onClick={() => void handleCopyMessage(msg)}
                                aria-label={language === 'en' ? 'Copy message' : 'Salin pesan'}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-[#9C9CA8] hover:text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer"
                              >
                                {copiedMsgId === msg.id ? (
                                  <>
                                    <Check className="w-3 h-3 text-[#20B8A8]" />
                                    <span>{language === 'en' ? 'Copied' : 'Disalin'}</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    <span>{t.common.copy}</span>
                                  </>
                                )}
                              </button>
                              {!isUser && msg.isError && convId && (
                                <button
                                  type="button"
                                  disabled={isRunning || isSendingExisting || retryingMsgId === msg.id}
                                  onClick={() => void handleRetryMessage(convId, msg.id)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] bg-[#3A1919]/70 hover:bg-[#4E2020] border border-[#6E2727] text-[#FCA5A5] transition-colors cursor-pointer disabled:opacity-50"
                                >
                                  <RefreshCw
                                    className={`w-3 h-3 ${retryingMsgId === msg.id ? 'animate-spin' : ''}`}
                                  />
                                  <span>{language === 'en' ? 'Retry' : 'Coba lagi'}</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        !isUser &&
                        isRunning && (
                          <div className="min-h-[20px] text-xs text-[#9C9CA8] inline-flex items-center gap-2.5">
                            <span className="inline-flex items-end gap-0.5 h-3" aria-hidden="true">
                              {[0, 1, 2].map((bar) => (
                                <motion.span
                                  key={bar}
                                  animate={
                                    prefersReducedMotion
                                      ? { scaleY: 0.65, opacity: 0.8 }
                                      : { scaleY: [0.35, 1, 0.35], opacity: [0.45, 1, 0.45] }
                                  }
                                  transition={{
                                    duration: 0.95,
                                    delay: bar * 0.14,
                                    repeat: prefersReducedMotion ? 0 : Infinity,
                                    ease: 'easeInOut',
                                  }}
                                  className="w-0.5 h-3 origin-bottom rounded-full bg-[#FF7A1A]"
                                />
                              ))}
                            </span>
                            <AnimatePresence mode="wait" initial={false}>
                              <motion.span
                                key={activeConversation?.currentStage || ''}
                                initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 2 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -2 }}
                                transition={{
                                  duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.micro,
                                  ease: EASE_SETTLE,
                                }}
                              >
                                {activeConversation?.currentStage || ''}
                              </motion.span>
                            </AnimatePresence>
                          </div>
                        )
                      )}
                    </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          )}

          {/* Native Permission Prompt */}
          <AnimatePresence>
            {pendingPermission && activeConversation && (
              <motion.div
                key={pendingPermission.requestId}
                initial={
                  prefersReducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, y: 6, scale: 0.985 }
                }
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={
                  prefersReducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, y: -4, scale: 0.985 }
                }
                transition={{
                  duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.base,
                  ease: EASE_SETTLE,
                }}
                className="rounded-lg bg-[#141418] border border-[#FF7A1A]/50 p-3.5 space-y-2.5 shadow-lg"
              >
                <div className="flex items-start gap-2.5">
                  <ShieldAlert className="w-4 h-4 text-[#FF7A1A] shrink-0 mt-0.5" />
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="text-xs font-semibold text-[#F2F2F5]">
                      {tf(t.chat.permissionRequiredTitle, {
                        tool: pendingPermission.toolName,
                      })}
                    </div>
                    <div className="text-[11px] font-mono text-[#9C9CA8] bg-[#0B0B0D] border border-[#262630] rounded px-2.5 py-1.5 break-all">
                      {pendingPermission.commandOrPath}
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <MotionButton
                    type="button"
                    variant="danger"
                    onClick={() =>
                      respondToPermission(
                        activeConversation.id,
                        pendingPermission.requestId,
                        false
                      )
                    }
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>{t.chat.deny}</span>
                  </MotionButton>
                  <MotionButton
                    type="button"
                    variant="primary"
                    onClick={() =>
                      respondToPermission(
                        activeConversation.id,
                        pendingPermission.requestId,
                        true
                      )
                    }
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{t.chat.allow}</span>
                  </MotionButton>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

            <div ref={endRef} />
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Minimal Composer Bar */}
      <div className="px-3 sm:px-6 pb-4 pt-2 shrink-0 min-w-0">
        <div className="max-w-[840px] 2xl:max-w-[960px] w-full min-w-0 mx-auto relative">
          {/* Slash command helper */}
          <AnimatePresence>
            {slashSuggestions.length > 0 && (
              <motion.div
                key="slash-suggestions"
                {...getPopoverMotion(prefersReducedMotion, 6)}
                className="absolute bottom-full mb-2 left-0 right-0 rounded-lg bg-[#141418] border border-[#262630] shadow-2xl overflow-hidden z-20"
              >
                {slashSuggestions.map((sc) => (
                  <button
                    key={sc.command}
                    type="button"
                    onClick={() => setInput(`${sc.command} `)}
                    className="w-full px-3 py-2 flex items-center justify-between gap-3 text-left hover:bg-[#1B1B22] transition-colors text-xs cursor-pointer"
                  >
                    <span className="font-mono text-[#FF7A1A] font-medium">
                      {sc.command}
                    </span>
                    <span className="text-[#9C9CA8] truncate">
                      {sc.localizedDescription}
                    </span>
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Optional @agent autocomplete */}
          <AnimatePresence>
            {agentMentionSuggestions.length > 0 && (
              <motion.div
                key="agent-suggestions"
                {...getPopoverMotion(prefersReducedMotion, 6)}
                className="absolute bottom-full mb-2 left-0 right-0 rounded-lg bg-[#141418] border border-[#262630] shadow-2xl overflow-hidden z-20"
              >
                {agentMentionSuggestions.map((ag) => (
                  <button
                    key={ag.id}
                    type="button"
                    onClick={() => setInput(`@${ag.name} `)}
                    className="w-full px-3 py-2 flex items-center justify-between gap-3 text-left hover:bg-[#1B1B22] transition-colors text-xs cursor-pointer"
                  >
                    <span className="font-mono text-[#8B78E6] font-medium inline-flex items-center gap-1.5">
                      <Bot className="w-3.5 h-3.5" />@{ag.name}
                    </span>
                    <span className="text-[#9C9CA8] truncate">{ag.description}</span>
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence initial={false}>
            {draftError && activeConversation && (
              <motion.div
                key="chat-existing-error-banner"
                role="alert"
                data-testid="chat-send-error"
                {...getBannerMotion(prefersReducedMotion)}
                className="mb-2 rounded-lg bg-[#241313] border border-[#6E2727] px-3 py-2 flex items-start justify-between gap-2 text-xs text-[#FCA5A5]"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#F87171]" />
                  <span className="leading-relaxed break-words">{draftError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setDraftError(null)}
                  aria-label={t.chat.draftErrorDismiss}
                  className="p-0.5 rounded text-[#FCA5A5]/80 hover:text-[#FCA5A5] hover:bg-[#3A1919] transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            onChange={(e) => {
              if (e.target.files) {
                void addBrowserFiles(e.target.files);
                e.target.value = '';
              }
            }}
            className="hidden"
          />

          <form
            onSubmit={handleSubmit}
            onDragOver={(e) => {
              e.preventDefault();
              if (!isDraggingFiles) setIsDraggingFiles(true);
            }}
            onDragLeave={(e) => {
              if (e.currentTarget === e.target) setIsDraggingFiles(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingFiles(false);
              if (e.dataTransfer?.files?.length) {
                void addBrowserFiles(e.dataTransfer.files);
              }
            }}
            className={`rounded-xl bg-[#141418] border transition-colors duration-150 p-2.5 ${
              isDraggingFiles
                ? 'border-[#FF7A1A] bg-[#1A1614]'
                : 'border-[#262630] focus-within:border-[#FF7A1A]/70'
            }`}
          >
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-1.5 px-1 pb-2">
                {attachments.map((att) => (
                  <span
                    key={att.id}
                    className="inline-flex items-center gap-1.5 pl-2 pr-1 py-0.5 rounded-md bg-[#1B1B22] border border-[#262630] text-[11px] font-mono text-[#E4E4EC] max-w-[240px]"
                  >
                    <FileText className="w-3 h-3 text-[#FF7A1A] shrink-0" />
                    <span className="truncate">{att.name}</span>
                    <span className="text-[10px] text-[#6E6E7C] shrink-0">
                      {formatByteSize(att.size)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                      }
                      aria-label={language === 'en' ? `Remove ${att.name}` : `Hapus ${att.name}`}
                      className="p-0.5 rounded text-[#9C9CA8] hover:text-white hover:bg-[#262630] cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <textarea
              ref={textareaRef}
              rows={2}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                if (draftError) setDraftError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder={isPtyActive ? t.agentMap.agentTeamsInputPlaceholder : t.chat.inputPlaceholder}
              aria-label={t.chat.inputAria}
              data-testid="chat-composer-textarea"
              data-expanded={isExpanded ? 'true' : 'false'}
              className={`block w-full bg-transparent text-sm leading-5 text-[#F2F2F5] placeholder-[#6E6E7C] resize-none focus:outline-none px-1.5 py-1 transition-[height] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
                composerOverflow.shouldScroll ? 'overflow-y-auto' : 'overflow-y-hidden'
              }`}
            />

            <div className="pt-2 border-t border-[#262630]/80 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-[11px] text-[#9C9CA8] min-w-0 flex-wrap">
                <select
                  aria-label={t.chat.permissionModeAria}
                  value={settings.permissionPolicy}
                  onChange={(e) =>
                    selectPermissionMode(
                      e.target.value as typeof settings.permissionPolicy
                    )
                  }
                  className="bg-[#1B1B22] hover:bg-[#23232C] border border-[#262630] rounded px-2 py-0.5 text-[11px] text-[#F2F2F5] transition-colors cursor-pointer focus:outline-none"
                >
                  {CLAUDE_CODE_MODES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {t.modes[m.id]?.shortLabel || m.shortLabel}
                    </option>
                  ))}
                </select>

                <select
                  aria-label={t.chat.optionalAgentAria}
                  value={activeConversation?.requestedAgentName ?? draftAgentName ?? ''}
                  onChange={(e) => {
                    const nextAgent = e.target.value || null;
                    if (activeConversation) {
                      setConversationRequestedAgent(activeConversation.id, nextAgent);
                    } else {
                      setDraftAgentName(nextAgent);
                    }
                  }}
                  className="bg-[#1B1B22] hover:bg-[#23232C] border border-[#262630] rounded px-2 py-0.5 text-[11px] text-[#9C9CA8] transition-colors cursor-pointer focus:outline-none max-w-[180px] truncate"
                >
                  <option value="">{t.chat.directClaudeCode}</option>
                  {enabledAgents.map((a) => (
                    <option key={a.id} value={a.name}>
                      {tf(t.chat.agentPrefix, { name: a.name })}
                    </option>
                  ))}
                </select>

                {!isPtyActive && (
                  <StudioTooltip
                    content={
                      bridgeCapabilities?.agentTeamsSupported
                        ? t.agentMap.startAgentTeamsBtn
                        : tf(t.agentMap.agentTeamsUnavailable, {
                            reason: bridgeCapabilities?.agentTeamsReason || t.common.inactive,
                          })
                    }
                    side="top"
                  >
                    <button
                      type="button"
                      data-testid="chat-start-agent-teams-btn"
                      disabled={
                        bridgeStatus !== 'connected' ||
                        !claudeCliAvailable ||
                        !bridgeCapabilities?.agentTeamsSupported ||
                        isRunning
                      }
                      onClick={() => void handleStartAgentTeams()}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1B1B22] hover:bg-[#23232C] border border-[#262630] text-[11px] text-[#5CE0D2] disabled:text-[#6E6E7C] disabled:opacity-60 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      <Users className="w-3 h-3 shrink-0" />
                      <span>Agent Teams</span>
                    </button>
                  </StudioTooltip>
                )}

                {activeConversation?.claudeSessionId && (
                  <span
                    className="hidden sm:inline font-mono text-[10px] text-[#20B8A8]"
                    title={tf(t.chat.resumeTitle, {
                      id: activeConversation.claudeSessionId,
                    })}
                  >
                    --resume
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 ml-auto">
                <AnimatePresence initial={false}>
                  {showExpandToggle && (
                    <motion.div
                      key="composer-expand-toggle"
                      initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94 }}
                      transition={{
                        duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.micro,
                        ease: EASE_SETTLE,
                      }}
                      className="inline-flex shrink-0"
                    >
                      <StudioTooltip
                        content={isExpanded ? t.chat.collapseComposerAria : t.chat.expandComposerAria}
                        side="top"
                      >
                        <motion.button
                          type="button"
                          data-testid="chat-composer-expand-btn"
                          whileTap={prefersReducedMotion ? undefined : { scale: 0.95 }}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={handleToggleExpand}
                          aria-expanded={isExpanded}
                          aria-label={
                            isExpanded ? t.chat.collapseComposerAria : t.chat.expandComposerAria
                          }
                          className="px-2 py-1 rounded-md bg-[#1B1B22] hover:bg-[#23232C] border border-[#262630] hover:border-[#343444] text-[11px] font-medium text-[#9C9CA8] hover:text-[#F2F2F5] inline-flex items-center gap-1 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[#FF7A1A]"
                        >
                          {isExpanded ? (
                            <Minimize2 className="w-3 h-3 shrink-0" />
                          ) : (
                            <Maximize2 className="w-3 h-3 shrink-0" />
                          )}
                          <span>
                            {isExpanded ? t.chat.collapseComposer : t.chat.expandComposer}
                          </span>
                        </motion.button>
                      </StudioTooltip>
                    </motion.div>
                  )}
                </AnimatePresence>

                <StudioTooltip
                  content={language === 'en' ? 'Attach local file' : 'Lampirkan file lokal'}
                  side="top"
                >
                  <motion.button
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                    onClick={() => void handlePickFiles()}
                    aria-label={language === 'en' ? 'Attach local file' : 'Lampirkan file lokal'}
                    data-testid="chat-attach-btn"
                    className="p-1.5 rounded-md text-[#6E6E7C] hover:text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer"
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                  </motion.button>
                </StudioTooltip>

                {messages.length > 0 && activeConversation && (
                  <StudioTooltip
                    content={language === 'en' ? 'Export Markdown' : 'Ekspor Markdown'}
                    side="top"
                  >
                    <motion.button
                      type="button"
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                      onClick={() => exportConversationMarkdown(activeConversation.id)}
                      aria-label={language === 'en' ? 'Export Markdown' : 'Ekspor Markdown'}
                      data-testid="chat-export-md-btn"
                      className="p-1.5 rounded-md text-[#6E6E7C] hover:text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </motion.button>
                  </StudioTooltip>
                )}

                {messages.length > 0 && !isRunning && activeConversation && (
                  <StudioTooltip content={t.chat.clearContext} side="top">
                    <motion.button
                      type="button"
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                      onClick={() => clearConversationContext(activeConversation.id)}
                      aria-label={t.chat.clearContext}
                      className="p-1.5 rounded-md text-[#6E6E7C] hover:text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </motion.button>
                  </StudioTooltip>
                )}

                <AnimatePresence mode="wait" initial={false}>
                  {isRunning && activeConversation && (!isPtyActive || !input.trim()) ? (
                    <motion.button
                      key="stop-btn"
                      type="button"
                      initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.94 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94 }}
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.95 }}
                      transition={prefersReducedMotion ? { duration: 0.01 } : SPRING_TACTILE}
                      onClick={() => stopActiveRun(activeConversation.id)}
                      aria-label={t.chat.stopClaudeAria}
                      className="px-2.5 py-1.5 rounded-md bg-[#3A1919] hover:bg-[#4E2020] text-[#FCA5A5] text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      <span>{t.chat.stopExecution}</span>
                    </motion.button>
                  ) : (
                    <motion.button
                      key="send-btn"
                      type="submit"
                      disabled={
                        (!input.trim() && attachments.length === 0) ||
                        isSubmittingDraft ||
                        isSendingExisting
                      }
                      initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.94 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94 }}
                      whileHover={
                        prefersReducedMotion ||
                        (!input.trim() && attachments.length === 0) ||
                        isSubmittingDraft ||
                        isSendingExisting
                          ? undefined
                          : { scale: 1.05 }
                      }
                      whileTap={
                        prefersReducedMotion ||
                        (!input.trim() && attachments.length === 0) ||
                        isSubmittingDraft ||
                        isSendingExisting
                          ? undefined
                          : { scale: 0.94 }
                      }
                      transition={prefersReducedMotion ? { duration: 0.01 } : SPRING_TACTILE}
                      aria-label={t.chat.sendPromptAria}
                      title={tf(t.chat.sendPromptTitle, { mode: activeModeLabel })}
                      className="p-1.5 rounded-md bg-[#FF7A1A] hover:bg-[#FF8E3D] text-[#0B0B0D] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                    >
                      {isSubmittingDraft || isSendingExisting ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <ArrowUp className="w-4 h-4" />
                      )}
                    </motion.button>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
