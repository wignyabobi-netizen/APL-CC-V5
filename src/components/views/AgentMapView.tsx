import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bot,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Download,
  GitBranch,
  HelpCircle,
  Layers,
  Link2,
  Maximize2,
  MessageSquare,
  MessageSquarePlus,
  Pencil,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  RotateCcw,
  Save,
  Scissors,
  ShieldAlert,
  Square,
  Terminal,
  Trash2,
  Undo2,
  Upload,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import { formatLocaleTime } from '../../i18n';
import {
  AgentMapViewport,
  CustomAgentProfile,
  PermissionMode,
  WorkflowConnection,
} from '../../types/studio';
import {
  agentNodeId,
  buildSessionOverviewGraph,
  buildSessionWorkspaceGraph,
  clampZoom,
  computeFitViewport,
  computeZoomAroundPointer,
  findNearestSpatialNodeId,
  GRAPH_STEP_SIZE,
  isViewportShowingAnyNode,
  LiveGraphNode,
  screenToWorld,
  snapToGrid,
  wouldCreateCycle,
} from '../../utils/agentGraph';
import { routeGraphEdges } from '../../utils/orthogonalRouting';
import { sanitizeAgentSlug } from '../../utils/studioHelpers';
import { compileWorkflowExecutionPlan } from '../../utils/workflowEngine';
import { ConnectionStatusDot } from '../ui/ConnectionStatusDot';
import { Modal } from '../ui/Modal';
import { MotionButton, type AsyncButtonState } from '../ui/MotionButton';
import { StudioTooltip } from '../ui/StudioTooltip';
import {
  EASE_SETTLE,
  getListItemMotion,
  getPopoverMotion,
  getStatusSwapMotion,
  getViewMotion,
  MOTION_DURATION,
} from '../ui/motionSystem';

interface WorkflowEdgePathProps {
  d: string;
  strokeColor: string;
  strokeWidth: number;
  isConflict: boolean;
  markerId: string;
  isNew: boolean;
  reduced: boolean;
}

const WorkflowEdgePath = React.memo<WorkflowEdgePathProps>(
  ({ d, strokeColor, strokeWidth, isConflict, markerId, isNew, reduced }) => {
    const animateOnMountRef = useRef(isNew && !isConflict && !reduced);
    const shouldDraw = animateOnMountRef.current && !isConflict && !reduced;
    return (
      <path
        d={d}
        fill="none"
        stroke={strokeColor}
        strokeWidth={strokeWidth}
        strokeDasharray={isConflict ? '5 3' : undefined}
        strokeLinejoin="miter"
        markerEnd={markerId}
        pathLength={shouldDraw ? 1 : undefined}
        className={
          shouldDraw
            ? 'pointer-events-none studio-edge-draw transition-[stroke,stroke-width,stroke-opacity] duration-150'
            : 'pointer-events-none transition-[stroke,stroke-width,stroke-opacity] duration-150'
        }
      />
    );
  }
);
WorkflowEdgePath.displayName = 'WorkflowEdgePath';

interface DragSession {
  anchorNodeId: string;
  startClientX: number;
  startClientY: number;
  movingNodeIds: string[];
  initialPositions: Record<string, { x: number; y: number }>;
  moved: boolean;
  shiftKey: boolean;
  ctrlKey: boolean;
}

interface PanSession {
  startClientX: number;
  startClientY: number;
  startViewportX: number;
  startViewportY: number;
  fromLeftButton?: boolean;
  fromRightButton?: boolean;
  panned?: boolean;
}

interface GraphContextMenuState {
  clientX: number;
  clientY: number;
  worldX: number;
  worldY: number;
  nodeId: string | null;
}

interface NudgeHudState {
  dx: number;
  dy: number;
  x: number;
  y: number;
}

export const AgentMapView: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();
  const {
    t,
    tf,
    language,
    activeTab,
    conversations,
    activeConversationId,
    selectConversation,
    startNewChatDraft,
    setActiveTab,
    customAgents,
    agentsSyncing,
    bridgeStatus,
    bridgeCapabilities,
    inspectorTarget,
    setInspectorTarget,
    freeLlmModalOpen,
    refreshAgents,
    saveAgentProfile,
    deleteAgentProfile,
    toggleAgentEnabled,
    importAgentsJson,
    exportAgentsJson,
    agentMapDoc,
    agentMapSyncing,
    agentMapSaveStatus,
    agentMapError,
    agentMapConflict,
    agentMapCanUndo,
    agentMapCanRedo,
    agentMapConnectIntentNodeId,
    setAgentMapConnectIntentNodeId,
    refreshAgentMap,
    commitAgentMapChange,
    saveAgentMapExplicit,
    attachAgentToWorkspace,
    resolveAgentMapConflict,
    undoAgentMap,
    redoAgentMap,
    copySingleAgentToClipboard,
    copySelectedAgentsToClipboard,
    cutSelectedNodes,
    pasteAgentsFromClipboard,
    duplicateSelectedAgents,
    deleteSelectedGraphNodes,
    workflowRuns,
    startWorkflowRun,
    approveWorkflowGate,
    rejectWorkflowGate,
    retryWorkflowStep,
    stopWorkflowRun,
    respondToWorkflowStepPermission,
    startInteractiveAgentTeamsSession,
    stopActiveRun,
    confirmDialog,
    requestConfirmation,
    showToast,
  } = useStudio();

  // Level 1 (null) = Session Overview; Level 2 (sessionId) = Isolated Session Workspace
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const selectedSession = useMemo(
    () =>
      selectedSessionId
        ? conversations.find((c) => c.id === selectedSessionId) || null
        : null,
    [conversations, selectedSessionId]
  );

  // Viewport & container measurement
  const [viewport, setViewport] = useState<AgentMapViewport>(() =>
    agentMapDoc.overviewViewport
      ? { ...agentMapDoc.overviewViewport }
      : { x: 24, y: 24, zoom: 1 }
  );
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  // Selection, focus, drag, pan, HUD
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [dragPositions, setDragPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [isPanning, setIsPanning] = useState(false);
  const [spacePressed, setSpacePressed] = useState(false);
  const [nudgeHud, setNudgeHud] = useState<NudgeHudState | null>(null);
  const [shortcutHelpOpen, setShortcutHelpOpen] = useState(false);

  // Graph animation, toolbar feedback & context menu states
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<GraphContextMenuState | null>(null);
  const [saveGraphState, setSaveGraphState] = useState<AsyncButtonState>('idle');
  const [copiedFlash, setCopiedFlash] = useState(false);
  const [pastedFlash, setPastedFlash] = useState(false);
  const [undoPulse, setUndoPulse] = useState(0);
  const [redoPulse, setRedoPulse] = useState(0);
  const [canvasEl, setCanvasEl] = useState<HTMLDivElement | null>(null);

  // Direct 2-click / 2-Enter connection state (NO Connect Mode toggle, NO creation modal)
  const [connectSourceNodeId, setConnectSourceNodeId] = useState<string | null>(null);
  const [connectSourceOrigin, setConnectSourceOrigin] = useState<'mouse' | 'keyboard' | null>(null);
  const [editingConnection, setEditingConnection] = useState<WorkflowConnection | null>(null);
  const [editConnLabel, setEditConnLabel] = useState('');
  const [editConnType, setEditConnType] = useState<WorkflowConnection['type']>('dependency');
  const [editConnReviewGate, setEditConnReviewGate] = useState(false);
  const [editConnHandoffTemplate, setEditConnHandoffTemplate] = useState('');

  // Workflow execution UI state
  const [workflowGoal, setWorkflowGoal] = useState('');
  const [workflowPlanOpen, setWorkflowPlanOpen] = useState(false);

  // Workspace Add Agent Modal (Create new OR Attach existing available profile)
  const [createOpen, setCreateOpen] = useState(false);
  const [addMode, setAddMode] = useState<'create' | 'attach'>('create');
  const [attachAgentId, setAttachAgentId] = useState('');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newInstructions, setNewInstructions] = useState('');
  const [newTools, setNewTools] = useState('Read, Glob, Grep, Edit');
  const [newScope, setNewScope] = useState<'project' | 'user'>('project');

  // Explicit Edit Custom Agent Modal (opened only via toolbar Edit button or context menu — never on node click)
  const [editingAgent, setEditingAgent] = useState<CustomAgentProfile | null>(null);
  const [editAgentDesc, setEditAgentDesc] = useState('');
  const [editAgentInstructions, setEditAgentInstructions] = useState('');
  const [editAgentTools, setEditAgentTools] = useState('');
  const [editAgentDisallowedTools, setEditAgentDisallowedTools] = useState('');
  const [editAgentScope, setEditAgentScope] = useState<'project' | 'user'>('project');
  const [editAgentPermissionMode, setEditAgentPermissionMode] = useState<PermissionMode>('default');
  const [editAgentEnabled, setEditAgentEnabled] = useState(true);
  const [editAgentStepPrompt, setEditAgentStepPrompt] = useState('');
  const [editAgentReviewGate, setEditAgentReviewGate] = useState(false);
  const [editAgentFailurePolicy, setEditAgentFailurePolicy] = useState<'halt' | 'continue'>('halt');

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const nodeElementRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const dragSessionRef = useRef<DragSession | null>(null);
  const panSessionRef = useRef<PanSession | null>(null);
  const rightClickRef = useRef<{
    clientX: number;
    clientY: number;
    nodeId: string | null;
    panned: boolean;
  } | null>(null);
  const latestDragPositionsRef = useRef<Record<string, { x: number; y: number }>>({});
  const nudgeTimerRef = useRef<number | null>(null);
  const nudgeAccumRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const recentlyCreatedEdgeIdsRef = useRef<Set<string>>(new Set());
  const saveResetTimerRef = useRef<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const pastedTimerRef = useRef<number | null>(null);
  const lastViewFitKeyRef = useRef<string>('');
  const hadNodesRef = useRef<boolean>(false);

  const setCanvasNodeRef = useCallback((el: HTMLDivElement | null) => {
    canvasRef.current = el;
    setCanvasEl(el);
  }, []);

  const triggerCopiedFlash = useCallback(() => {
    setCopiedFlash(true);
    if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => setCopiedFlash(false), 1200);
  }, []);

  const triggerPastedFlash = useCallback(() => {
    setPastedFlash(true);
    if (pastedTimerRef.current) window.clearTimeout(pastedTimerRef.current);
    pastedTimerRef.current = window.setTimeout(() => setPastedFlash(false), 1200);
  }, []);

  useEffect(() => {
    return () => {
      if (saveResetTimerRef.current) window.clearTimeout(saveResetTimerRef.current);
      if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
      if (pastedTimerRef.current) window.clearTimeout(pastedTimerRef.current);
    };
  }, []);

  const clearConnectSource = useCallback(() => {
    setConnectSourceNodeId(null);
    setConnectSourceOrigin(null);
  }, []);

  const openEditAgentModal = useCallback(
    (agent: CustomAgentProfile) => {
      const nid = agentNodeId(agent.id);
      const layout = selectedSession
        ? agentMapDoc.workspaces?.[selectedSession.id]?.nodes?.[nid] || agentMapDoc.nodes?.[nid]
        : agentMapDoc.nodes?.[nid];
      setEditingAgent(agent);
      setEditAgentDesc(agent.description || '');
      setEditAgentInstructions(agent.instructions || '');
      setEditAgentTools(agent.tools.join(', '));
      setEditAgentDisallowedTools(agent.disallowedTools.join(', '));
      setEditAgentScope(agent.scope === 'user' ? 'user' : 'project');
      setEditAgentPermissionMode(agent.permissionMode || 'default');
      setEditAgentEnabled(agent.enabled);
      setEditAgentStepPrompt(layout?.stepPrompt || '');
      setEditAgentReviewGate(Boolean(layout?.reviewGate));
      setEditAgentFailurePolicy(layout?.failurePolicy === 'continue' ? 'continue' : 'halt');
    },
    [agentMapDoc.nodes, agentMapDoc.workspaces, selectedSession]
  );

  // If the currently inspected session is deleted from conversations, return cleanly to Overview
  useEffect(() => {
    if (selectedSessionId && !conversations.some((c) => c.id === selectedSessionId)) {
      setSelectedSessionId(null);
    }
    if (conversations.length === 0) {
      lastViewFitKeyRef.current = '';
      hadNodesRef.current = false;
    }
  }, [conversations, selectedSessionId]);

  // Measure actual graph container via ResizeObserver so responsive windows & animated view swaps stay accurate
  useEffect(() => {
    const el = canvasEl;
    if (!el) return;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.round(rect.width);
      const h = Math.round(rect.height);
      setCanvasSize((prev) =>
        prev.width === w && prev.height === h ? prev : { width: w, height: h }
      );
    };

    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }

    const ro = new ResizeObserver(() => measure());
    ro.observe(el);
    return () => ro.disconnect();
  }, [canvasEl]);

  // Reset transient interaction states whenever switching between Overview and Workspace or sessions
  useEffect(() => {
    setSelectedNodeIds([]);
    setSelectedEdgeId(null);
    setFocusedNodeId(null);
    setConnectSourceNodeId(null);
    setConnectSourceOrigin(null);
    setContextMenu(null);
    setIsPanning(false);
    setSpacePressed(false);
    setEditingConnection(null);
    setEditingAgent(null);
    setCreateOpen(false);
    setShortcutHelpOpen(false);
    setNudgeHud(null);
    nudgeAccumRef.current = { dx: 0, dy: 0 };

    if (!selectedSession) {
      lastViewFitKeyRef.current = '';
      hadNodesRef.current = false;
      setCanvasSize({ width: 0, height: 0 });
      setViewport({ x: 24, y: 24, zoom: 1 });
      return;
    }

    const persistedVp = agentMapDoc.workspaces?.[selectedSession.id]?.viewport;
    if (persistedVp) {
      setViewport({ ...persistedVp });
    } else {
      setViewport({ x: 24, y: 24, zoom: 1 });
    }
  }, [selectedSession?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Compute graph nodes & edges strictly for the active level
  const workspaceGraph = useMemo(
    () =>
      selectedSession
        ? buildSessionWorkspaceGraph({
            doc: agentMapDoc,
            session: selectedSession,
            customAgents,
          })
        : null,
    [agentMapDoc, customAgents, selectedSession]
  );

  const overviewGraph = useMemo(
    () =>
      !selectedSession
        ? buildSessionOverviewGraph({
            doc: agentMapDoc,
            conversations,
            activeConversationId: activeConversationId || '',
          })
        : null,
    [activeConversationId, agentMapDoc, conversations, selectedSession]
  );

  const baseNodes = useMemo(
    () =>
      selectedSession
        ? workspaceGraph?.nodes || []
        : overviewGraph?.nodes || [],
    [overviewGraph, selectedSession, workspaceGraph]
  );

  const mergedLayouts = useMemo(
    () =>
      selectedSession
        ? workspaceGraph?.layouts || {}
        : overviewGraph?.layouts || {},
    [overviewGraph, selectedSession, workspaceGraph]
  );

  const overviewMetaById = useMemo(() => {
    if (selectedSession) return new Map<string, { agents: number; subagents: number; conns: number }>();
    const map = new Map<string, { agents: number; subagents: number; conns: number }>();
    for (const conv of conversations) {
      const wsGraph = buildSessionWorkspaceGraph({
        doc: agentMapDoc,
        session: conv,
        customAgents,
      });
      map.set(conv.id, {
        agents: wsGraph.nodes.filter((n) => n.kind === 'agent').length,
        subagents: wsGraph.nodes.filter((n) => n.kind === 'subagent').length,
        conns: wsGraph.connections.length,
      });
    }
    return map;
  }, [agentMapDoc, conversations, customAgents, selectedSession]);

  // Auto-fit viewport on workspace entry, node arrival from empty, or if persisted viewport hides all nodes
  useEffect(() => {
    if (!selectedSession || canvasSize.width <= 0 || canvasSize.height <= 0 || baseNodes.length === 0) {
      hadNodesRef.current = Boolean(selectedSession) && baseNodes.length > 0;
      return;
    }

    const viewKey = selectedSession ? `ws:${selectedSession.id}` : 'overview';
    const viewChanged = lastViewFitKeyRef.current !== viewKey;
    const nodesJustAppeared = !hadNodesRef.current && baseNodes.length > 0;

    if (viewChanged || nodesJustAppeared) {
      lastViewFitKeyRef.current = viewKey;
      hadNodesRef.current = true;
      const persistedVp = selectedSession
        ? agentMapDoc.workspaces?.[selectedSession.id]?.viewport
        : agentMapDoc.overviewViewport;
      const candidate = persistedVp || viewport;
      if (!isViewportShowingAnyNode(baseNodes, candidate, canvasSize.width, canvasSize.height)) {
        setViewport(
          computeFitViewport({
            nodes: baseNodes,
            canvasWidth: canvasSize.width,
            canvasHeight: canvasSize.height,
          })
        );
      } else if (persistedVp && viewChanged) {
        setViewport({ ...persistedVp });
      }
    }
  }, [
    agentMapDoc.overviewViewport,
    agentMapDoc.workspaces,
    baseNodes,
    canvasSize.height,
    canvasSize.width,
    selectedSession,
    viewport,
  ]);

  // Apply active discrete drag offsets
  const renderedNodes = useMemo(
    () =>
      baseNodes.map((n) => {
        const override = dragPositions[n.nodeId];
        return override ? { ...n, x: override.x, y: override.y } : n;
      }),
    [baseNodes, dragPositions]
  );

  const nodeMap = useMemo(() => {
    const map = new Map<string, LiveGraphNode>();
    for (const n of renderedNodes) map.set(n.nodeId, n);
    return map;
  }, [renderedNodes]);

  // Prune stale selected/focused IDs if nodes were removed
  useEffect(() => {
    setSelectedNodeIds((prev) => {
      const next = prev.filter((id) => nodeMap.has(id));
      return next.length === prev.length ? prev : next;
    });
    setFocusedNodeId((prev) => (prev && nodeMap.has(prev) ? prev : null));
  }, [nodeMap]);

  // Honor external connect intent; if currently in Overview, open the target session first
  useEffect(() => {
    if (!agentMapConnectIntentNodeId) return;
    if (!selectedSession && agentMapConnectIntentNodeId.startsWith('session:')) {
      const targetSid = agentMapConnectIntentNodeId.slice(8);
      if (conversations.some((c) => c.id === targetSid)) {
        setSelectedSessionId(targetSid);
        return;
      }
    }
    if (selectedSession && nodeMap.has(agentMapConnectIntentNodeId)) {
      setConnectSourceNodeId(agentMapConnectIntentNodeId);
      setConnectSourceOrigin('mouse');
      setSelectedNodeIds([agentMapConnectIntentNodeId]);
    }
    setAgentMapConnectIntentNodeId(null);
  }, [
    agentMapConnectIntentNodeId,
    conversations,
    nodeMap,
    selectedSession,
    setAgentMapConnectIntentNodeId,
  ]);

  const selectedNodes = useMemo(
    () => renderedNodes.filter((n) => selectedNodeIds.includes(n.nodeId)),
    [renderedNodes, selectedNodeIds]
  );

  const selectedAgentIds = useMemo(
    () => selectedNodes.filter((n) => n.kind === 'agent').map((n) => n.refId),
    [selectedNodes]
  );

  // Runtime edges observed from live subagents and Agent Teams teammates on THIS session only
  const runtimeEdges = useMemo(
    () =>
      selectedSession
        ? renderedNodes
            .filter(
              (n) =>
                (n.kind === 'subagent' || n.kind === 'teammate') &&
                n.parentSessionNodeId &&
                nodeMap.has(n.parentSessionNodeId)
            )
            .map((n) => ({
              id: `runtime-${n.parentSessionNodeId}-${n.nodeId}`,
              sourceNodeId: n.parentSessionNodeId!,
              targetNodeId: n.nodeId,
              status: n.teammateStatus || n.subagentStatus || 'running',
            }))
        : [],
    [nodeMap, renderedNodes, selectedSession]
  );

  // Scoped workflow edges inside the active Session Workspace
  const workflowEdges = useMemo(
    () => (selectedSession ? workspaceGraph?.connections || [] : []),
    [selectedSession, workspaceGraph]
  );

  const compiledWorkflowPlan = useMemo(
    () =>
      selectedSession && workspaceGraph
        ? compileWorkflowExecutionPlan({
            sessionId: selectedSession.id,
            nodes: workspaceGraph.nodes,
            connections: workspaceGraph.connections,
            customAgents,
          })
        : null,
    [customAgents, selectedSession, workspaceGraph]
  );

  const activeWorkflowRun = selectedSession ? workflowRuns[selectedSession.id] || null : null;

  // Prune stale selectedEdgeId or connectSourceNodeId if deleted/undone
  useEffect(() => {
    if (selectedEdgeId && !workflowEdges.some((c) => c.id === selectedEdgeId)) {
      setSelectedEdgeId(null);
    }
  }, [selectedEdgeId, workflowEdges]);

  useEffect(() => {
    if (connectSourceNodeId && !nodeMap.has(connectSourceNodeId)) {
      clearConnectSource();
    }
  }, [clearConnectSource, connectSourceNodeId, nodeMap]);

  // Collision-aware orthogonal (90-degree) routing computed dynamically from node rects & edges
  const isDraggingNodes = Object.keys(dragPositions).length > 0;
  const routedGraph = useMemo(() => {
    if (!selectedSession) return { edges: {}, conflicts: [] };
    return routeGraphEdges(
      renderedNodes,
      [
        ...workflowEdges.map((c) => ({
          id: c.id,
          sourceNodeId: c.sourceNodeId,
          targetNodeId: c.targetNodeId,
          kind: 'workflow' as const,
        })),
        ...runtimeEdges.map((e) => ({
          id: e.id,
          sourceNodeId: e.sourceNodeId,
          targetNodeId: e.targetNodeId,
          kind: 'runtime' as const,
        })),
      ],
      { mode: isDraggingNodes ? 'fast' : 'full' }
    );
  }, [isDraggingNodes, renderedNodes, runtimeEdges, selectedSession, workflowEdges]);

  const activeRoutingConflicts = isDraggingNodes ? [] : routedGraph.conflicts;

  const attachedAgentIdSet = useMemo(
    () =>
      new Set(
        selectedSession
          ? agentMapDoc.workspaces?.[selectedSession.id]?.attachedAgentIds || []
          : []
      ),
    [agentMapDoc.workspaces, selectedSession]
  );

  const availableToAttachAgents = useMemo(
    () => customAgents.filter((a) => !attachedAgentIdSet.has(a.id)),
    [attachedAgentIdSet, customAgents]
  );

  useEffect(() => {
    if (availableToAttachAgents.length > 0 && !availableToAttachAgents.some((a) => a.id === attachAgentId)) {
      setAttachAgentId(availableToAttachAgents[0].id);
    } else if (availableToAttachAgents.length === 0) {
      setAttachAgentId('');
    }
  }, [attachAgentId, availableToAttachAgents]);

  // Helper: persist layout changes scoped to Overview or active Session Workspace
  const commitScopedPositions = useCallback(
    async (
      positions: Record<string, { x: number; y: number }>,
      options?: { historyGroupKey?: string; nextViewport?: AgentMapViewport }
    ) => {
      if (selectedSession) {
        const sid = selectedSession.id;
        await commitAgentMapChange(
          (prev) => {
            const currWs = prev.workspaces?.[sid] || {
              attachedAgentIds: [],
              nodes: {},
              connections: [],
            };
            const nextNodes = { ...currWs.nodes };
            for (const [nid, pos] of Object.entries(positions)) {
              const base = mergedLayouts[nid];
              if (!base) continue;
              nextNodes[nid] = {
                ...base,
                x: snapToGrid(pos.x, GRAPH_STEP_SIZE),
                y: snapToGrid(pos.y, GRAPH_STEP_SIZE),
              };
            }
            return {
              ...prev,
              workspaces: {
                ...(prev.workspaces || {}),
                [sid]: {
                  ...currWs,
                  nodes: nextNodes,
                  viewport: options?.nextViewport || viewport,
                },
              },
            };
          },
          {
            pushUndo: true,
            historyGroupKey: options?.historyGroupKey,
          }
        );
      } else {
        await commitAgentMapChange(
          (prev) => {
            const nextNodes = { ...prev.nodes };
            for (const [nid, pos] of Object.entries(positions)) {
              const base = mergedLayouts[nid];
              if (!base) continue;
              nextNodes[nid] = {
                ...base,
                x: snapToGrid(pos.x, GRAPH_STEP_SIZE),
                y: snapToGrid(pos.y, GRAPH_STEP_SIZE),
              };
            }
            return {
              ...prev,
              nodes: nextNodes,
              overviewViewport: options?.nextViewport || viewport,
            };
          },
          {
            pushUndo: true,
            historyGroupKey: options?.historyGroupKey,
          }
        );
      }
    },
    [commitAgentMapChange, mergedLayouts, selectedSession, viewport]
  );

  // Direct workflow edge creation (shared by 2-click mouse and 2-Enter keyboard; strictly NO modal)
  const createDirectWorkflowConnection = useCallback(
    async (sourceNodeId: string, targetNodeId: string): Promise<boolean> => {
      if (!selectedSession) return false;
      const sid = selectedSession.id;

      if (!nodeMap.has(sourceNodeId) || !nodeMap.has(targetNodeId)) {
        clearConnectSource();
        return false;
      }

      if (sourceNodeId === targetNodeId) {
        clearConnectSource();
        showToast(t.agentMap.selfConnectionError, 'warning');
        return false;
      }

      const duplicate = workflowEdges.some(
        (c) => c.sourceNodeId === sourceNodeId && c.targetNodeId === targetNodeId
      );
      if (duplicate) {
        clearConnectSource();
        showToast(t.agentMap.duplicateConnectionError, 'warning');
        return false;
      }

      if (wouldCreateCycle(workflowEdges, sourceNodeId, targetNodeId)) {
        clearConnectSource();
        showToast(t.agentMap.cycleError, 'warning');
        return false;
      }

      const sourceNode = nodeMap.get(sourceNodeId);
      const targetNode = nodeMap.get(targetNodeId);

      const newConn: WorkflowConnection = {
        id: `conn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        sourceNodeId,
        targetNodeId,
        type: 'dependency',
        label: '',
        createdBy: 'user',
        createdAt: new Date().toISOString(),
      };

      recentlyCreatedEdgeIdsRef.current.add(newConn.id);
      window.setTimeout(() => {
        recentlyCreatedEdgeIdsRef.current.delete(newConn.id);
      }, 600);

      await commitAgentMapChange((prev) => {
        const currWs = prev.workspaces?.[sid] || {
          attachedAgentIds: Array.from(attachedAgentIdSet),
          nodes: { ...mergedLayouts },
          connections: [...workflowEdges],
        };
        // Guard inside updater against rapid duplicate commits
        const alreadyExists = currWs.connections.some(
          (c) => c.sourceNodeId === sourceNodeId && c.targetNodeId === targetNodeId
        );
        if (alreadyExists || wouldCreateCycle(currWs.connections, sourceNodeId, targetNodeId)) {
          return prev;
        }
        return {
          ...prev,
          workspaces: {
            ...(prev.workspaces || {}),
            [sid]: {
              ...currWs,
              connections: [...currWs.connections, newConn],
            },
          },
        };
      });

      clearConnectSource();
      setSelectedNodeIds([targetNodeId]);
      showToast(
        tf(t.toasts.connectionCreated, {
          from: sourceNode?.title || sourceNodeId,
          to: targetNode?.title || targetNodeId,
        })
      );
      return true;
    },
    [
      attachedAgentIdSet,
      clearConnectSource,
      commitAgentMapChange,
      mergedLayouts,
      nodeMap,
      selectedSession,
      showToast,
      t.agentMap.cycleError,
      t.agentMap.duplicateConnectionError,
      t.agentMap.selfConnectionError,
      t.toasts.connectionCreated,
      tf,
      workflowEdges,
    ]
  );

  const handleDeleteConnectionById = useCallback(
    async (targetId: string) => {
      if (!selectedSession || !targetId) return;
      const sid = selectedSession.id;
      await commitAgentMapChange((prev) => {
        const currWs = prev.workspaces?.[sid] || {
          attachedAgentIds: [],
          nodes: {},
          connections: [],
        };
        return {
          ...prev,
          workspaces: {
            ...(prev.workspaces || {}),
            [sid]: {
              ...currWs,
              connections: currWs.connections.filter((c) => c.id !== targetId),
            },
          },
        };
      });
      setSelectedEdgeId((prev) => (prev === targetId ? null : prev));
      setEditingConnection((prev) => (prev?.id === targetId ? null : prev));
      showToast(t.toasts.connectionDeleted, 'info');
    },
    [commitAgentMapChange, selectedSession, showToast, t.toasts.connectionDeleted]
  );

  const handleSaveExplicitWithViewport = useCallback(async () => {
    if (saveResetTimerRef.current) window.clearTimeout(saveResetTimerRef.current);
    setSaveGraphState('loading');
    try {
      if (selectedSession) {
        const sid = selectedSession.id;
        await commitAgentMapChange(
          (prev) => {
            const currWs = prev.workspaces?.[sid] || {
              attachedAgentIds: Array.from(attachedAgentIdSet),
              nodes: {},
              connections: [...workflowEdges],
            };
            return {
              ...prev,
              workspaces: {
                ...(prev.workspaces || {}),
                [sid]: {
                  ...currWs,
                  viewport: { ...viewport },
                },
              },
            };
          },
          { pushUndo: false }
        );
      }
      const savedToServer = await saveAgentMapExplicit();
      if (savedToServer) {
        setSaveGraphState('success');
      } else if (bridgeStatus !== 'connected') {
        setSaveGraphState('idle');
      } else {
        setSaveGraphState('error');
      }
    } catch {
      setSaveGraphState('error');
    } finally {
      saveResetTimerRef.current = window.setTimeout(() => {
        setSaveGraphState('idle');
      }, 1400);
    }
  }, [
    attachedAgentIdSet,
    bridgeStatus,
    commitAgentMapChange,
    saveAgentMapExplicit,
    selectedSession,
    viewport,
    workflowEdges,
  ]);

  // Move selected nodes discretely by arrow step and group held key repeats into 1 Undo step
  const nudgeSelectedNodes = useCallback(
    (dx: number, dy: number) => {
      if (selectedNodeIds.length === 0) return;

      const nextPositions: Record<string, { x: number; y: number }> = {};
      let anchorX = 0;
      let anchorY = 0;
      let foundAnchor = false;

      for (const nid of selectedNodeIds) {
        const node = nodeMap.get(nid);
        if (!node) continue;
        const nx = snapToGrid(node.x + dx, GRAPH_STEP_SIZE);
        const ny = snapToGrid(node.y + dy, GRAPH_STEP_SIZE);
        nextPositions[nid] = { x: nx, y: ny };
        if (!foundAnchor) {
          anchorX = nx;
          anchorY = ny;
          foundAnchor = true;
        }
      }

      if (!foundAnchor) return;

      nudgeAccumRef.current = {
        dx: nudgeAccumRef.current.dx + dx,
        dy: nudgeAccumRef.current.dy + dy,
      };
      setNudgeHud({
        dx: nudgeAccumRef.current.dx,
        dy: nudgeAccumRef.current.dy,
        x: anchorX,
        y: anchorY,
      });

      if (nudgeTimerRef.current) window.clearTimeout(nudgeTimerRef.current);
      nudgeTimerRef.current = window.setTimeout(() => {
        setNudgeHud(null);
        nudgeAccumRef.current = { dx: 0, dy: 0 };
      }, 1100);

      const groupKey = `nudge:${selectedSession?.id || 'overview'}:${[...selectedNodeIds]
        .sort()
        .join(',')}`;
      void commitScopedPositions(nextPositions, { historyGroupKey: groupKey });
    },
    [commitScopedPositions, nodeMap, selectedNodeIds, selectedSession?.id]
  );

  const handleZoomStep = useCallback((delta: number) => {
    if (!canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    setViewport((prev) =>
      computeZoomAroundPointer({
        viewport: prev,
        pointerLocalX: rect.width / 2,
        pointerLocalY: rect.height / 2,
        nextZoom: clampZoom(prev.zoom + delta),
      })
    );
  }, []);

  const handleFitView = useCallback(() => {
    if (!canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    setViewport(
      computeFitViewport({
        nodes: renderedNodes,
        canvasWidth: rect.width,
        canvasHeight: rect.height,
      })
    );
  }, [renderedNodes]);

  const handleResetLayout = useCallback(() => {
    const resetVp = { x: 24, y: 24, zoom: 1 };
    setViewport(resetVp);
    if (selectedSession) {
      const sid = selectedSession.id;
      void commitAgentMapChange((prev) => {
        const currWs = prev.workspaces?.[sid] || {
          attachedAgentIds: [],
          nodes: {},
          connections: [],
        };
        return {
          ...prev,
          workspaces: {
            ...(prev.workspaces || {}),
            [sid]: {
              ...currWs,
              nodes: {},
              viewport: resetVp,
            },
          },
        };
      });
    } else {
      void commitAgentMapChange((prev) => ({
        ...prev,
        nodes: {},
        overviewViewport: resetVp,
      }));
    }
  }, [commitAgentMapChange, selectedSession]);

  // Centralized, Context-Aware Keyboard Control System (single listener, strictly Session Workspace only)
  useEffect(() => {
    if (activeTab !== 'agent-map' || !selectedSession) return;

    const isEditableTarget = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      if (!el) return false;
      if (el.isContentEditable) return true;
      if (el.closest('[contenteditable="true"], [role="textbox"]')) return true;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    };

    const modalOpen =
      createOpen ||
      Boolean(editingAgent) ||
      Boolean(editingConnection) ||
      Boolean(confirmDialog) ||
      Boolean(inspectorTarget) ||
      freeLlmModalOpen;

    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target) || modalOpen) return;

      const targetEl = e.target as HTMLElement | null;
      const isNativeControl = Boolean(
        targetEl?.closest('button, a, input, select, textarea, [role="menuitem"]')
      );
      const nodeEl = !isNativeControl
        ? (targetEl?.closest('[data-graph-node]') as HTMLElement | null)
        : null;
      const focusedDomNodeId = nodeEl?.getAttribute('data-graph-node') || null;
      const mod = e.ctrlKey || e.metaKey;

      // Centralized 2-step keyboard connection on Enter (mirrors 2-click mouse behavior)
      if (e.key === 'Enter' && !mod && !e.altKey && focusedDomNodeId) {
        e.preventDefault();
        if (!connectSourceNodeId) {
          setConnectSourceNodeId(focusedDomNodeId);
          setConnectSourceOrigin('keyboard');
          setSelectedNodeIds([focusedDomNodeId]);
          setSelectedEdgeId(null);
        } else if (connectSourceNodeId === focusedDomNodeId) {
          clearConnectSource();
          showToast(t.agentMap.connectionCancelled, 'info');
        } else {
          void createDirectWorkflowConnection(connectSourceNodeId, focusedDomNodeId);
        }
        return;
      }

      // Context-aware Space: select focused node OR hold Space+drag to pan canvas (never hijack native buttons)
      if (e.code === 'Space' && !e.altKey && !isNativeControl) {
        e.preventDefault();
        if (focusedDomNodeId) {
          clearConnectSource();
          setSelectedEdgeId(null);
          if (mod) {
            setSelectedNodeIds((prev) =>
              prev.includes(focusedDomNodeId)
                ? prev.filter((id) => id !== focusedDomNodeId)
                : [...prev, focusedDomNodeId]
            );
          } else if (e.shiftKey) {
            setSelectedNodeIds((prev) =>
              prev.includes(focusedDomNodeId) ? prev : [...prev, focusedDomNodeId]
            );
          } else {
            setSelectedNodeIds((prev) =>
              prev.length === 1 && prev[0] === focusedDomNodeId ? [] : [focusedDomNodeId]
            );
          }
        } else {
          setSpacePressed(true);
        }
        return;
      }

      if ((e.key === '?' || (e.shiftKey && e.key === '/')) && !mod && !e.altKey) {
        e.preventDefault();
        setShortcutHelpOpen((v) => !v);
        return;
      }

      if (e.key === 'Escape') {
        if (contextMenu) {
          e.preventDefault();
          setContextMenu(null);
          return;
        }
        if (shortcutHelpOpen) {
          e.preventDefault();
          setShortcutHelpOpen(false);
          return;
        }
        if (connectSourceNodeId) {
          e.preventDefault();
          clearConnectSource();
          return;
        }
        if (selectedEdgeId) {
          e.preventDefault();
          setSelectedEdgeId(null);
          return;
        }
        if (selectedNodeIds.length > 0) {
          e.preventDefault();
          setSelectedNodeIds([]);
        }
        return;
      }

      // Alt + Arrow Keys = pan viewport without altering node positions
      if (
        e.altKey &&
        !mod &&
        (e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight')
      ) {
        e.preventDefault();
        const panStep = 48;
        const px = e.key === 'ArrowLeft' ? panStep : e.key === 'ArrowRight' ? -panStep : 0;
        const py = e.key === 'ArrowUp' ? panStep : e.key === 'ArrowDown' ? -panStep : 0;
        setViewport((v) => ({
          ...v,
          x: Math.round(v.x + px),
          y: Math.round(v.y + py),
        }));
        return;
      }

      // Zoom shortcuts (+/-/0 without modifier)
      if (!mod && !e.altKey && (e.key === '+' || e.key === '=')) {
        e.preventDefault();
        handleZoomStep(0.15);
        return;
      }
      if (!mod && !e.altKey && e.key === '-') {
        e.preventDefault();
        handleZoomStep(-0.15);
        return;
      }
      if (!mod && !e.altKey && e.key === '0') {
        e.preventDefault();
        handleFitView();
        return;
      }

      // Save (Ctrl/Meta + S)
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSaveExplicitWithViewport();
        return;
      }

      // Select All (Ctrl/Meta + A) scoped to active Agent Map workspace
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        clearConnectSource();
        setSelectedEdgeId(null);
        setSelectedNodeIds(renderedNodes.map((n) => n.nodeId));
        return;
      }

      // Undo (Ctrl/Meta + Z) & Redo (Ctrl/Meta + Shift + Z or Ctrl/Meta + Y)
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        clearConnectSource();
        void undoAgentMap();
        return;
      }
      if (
        (mod && e.shiftKey && e.key.toLowerCase() === 'z') ||
        (mod && e.key.toLowerCase() === 'y')
      ) {
        e.preventDefault();
        clearConnectSource();
        void redoAgentMap();
        return;
      }

      // Arrow Keys:
      // - During keyboard-initiated connect (Enter on source): move DOM focus to pick target
      // - When >= 1 node selected: nudge selected nodes by 16px (Shift = 64px) & clear pending mouse source
      // - When 0 nodes selected: move DOM focus to nearest spatial node without moving any node
      if (
        !mod &&
        !e.altKey &&
        (e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight')
      ) {
        e.preventDefault();
        const dir =
          e.key === 'ArrowUp'
            ? 'up'
            : e.key === 'ArrowDown'
              ? 'down'
              : e.key === 'ArrowLeft'
                ? 'left'
                : 'right';

        const pickingKeyboardTarget =
          Boolean(connectSourceNodeId) && connectSourceOrigin === 'keyboard';

        if (!pickingKeyboardTarget && selectedNodeIds.length > 0) {
          if (connectSourceNodeId) clearConnectSource();
          const step = (e.shiftKey ? 4 : 1) * GRAPH_STEP_SIZE;
          const dx = dir === 'left' ? -step : dir === 'right' ? step : 0;
          const dy = dir === 'up' ? -step : dir === 'down' ? step : 0;
          nudgeSelectedNodes(dx, dy);
        } else {
          const anchorId = focusedDomNodeId || focusedNodeId || selectedNodeIds[0] || null;
          const nextFocusId = findNearestSpatialNodeId(renderedNodes, anchorId, dir);
          if (nextFocusId) {
            setFocusedNodeId(nextFocusId);
            nodeElementRefs.current.get(nextFocusId)?.focus({ preventScroll: true });
          }
        }
        return;
      }

      const wsId = selectedSession.id;

      if (mod && e.key.toLowerCase() === 'c' && selectedNodeIds.length > 0) {
        e.preventDefault();
        if (selectedAgentIds.length === 0) {
          showToast(t.toasts.copyRuntimeIgnored);
          return;
        }
        if (selectedAgentIds.length === 1 && selectedNodeIds.length === 1) {
          const ag = customAgents.find((a) => a.id === selectedAgentIds[0]);
          if (ag) void copySingleAgentToClipboard(ag);
        } else {
          void copySelectedAgentsToClipboard(selectedAgentIds, selectedNodeIds, wsId);
        }
        return;
      }

      if (mod && e.key.toLowerCase() === 'x' && selectedNodeIds.length > 0) {
        e.preventDefault();
        clearConnectSource();
        void cutSelectedNodes(selectedAgentIds, selectedNodeIds, wsId);
        setSelectedNodeIds([]);
        return;
      }

      if (mod && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        clearConnectSource();
        void pasteAgentsFromClipboard(undefined, undefined, wsId).then((created) => {
          if (created.length > 0) {
            setSelectedNodeIds(created.map((a) => agentNodeId(a.id)));
          }
        });
        return;
      }

      if (mod && e.key.toLowerCase() === 'd' && selectedNodeIds.length > 0) {
        e.preventDefault();
        if (selectedAgentIds.length === 0) {
          showToast(t.toasts.copyRuntimeIgnored);
          return;
        }
        clearConnectSource();
        void duplicateSelectedAgents(selectedAgentIds, wsId).then((dups) => {
          if (dups.length > 0) {
            setSelectedNodeIds(dups.map((a) => agentNodeId(a.id)));
          }
        });
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedEdgeId && selectedNodeIds.length === 0) {
          e.preventDefault();
          void handleDeleteConnectionById(selectedEdgeId);
          return;
        }
        if (selectedNodeIds.length > 0) {
          e.preventDefault();
          const otherCount = selectedNodeIds.length - selectedAgentIds.length;
          requestConfirmation({
            title: t.agentMap.deleteSelectedConfirmTitle,
            message: tf(t.agentMap.deleteSelectedConfirmMsg, {
              agents: selectedAgentIds.length,
              other: otherCount,
            }),
            confirmLabel: t.common.delete,
            danger: true,
            onConfirm: async () => {
              await deleteSelectedGraphNodes(selectedAgentIds, selectedNodeIds, wsId);
              clearConnectSource();
              setSelectedNodeIds([]);
            },
          });
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePressed(false);
      }
    };

    const onBlur = () => setSpacePressed(false);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      setSpacePressed(false);
    };
  }, [
    activeTab,
    clearConnectSource,
    confirmDialog,
    connectSourceNodeId,
    connectSourceOrigin,
    contextMenu,
    copySelectedAgentsToClipboard,
    copySingleAgentToClipboard,
    createDirectWorkflowConnection,
    createOpen,
    customAgents,
    cutSelectedNodes,
    deleteSelectedGraphNodes,
    duplicateSelectedAgents,
    editingAgent,
    editingConnection,
    focusedNodeId,
    freeLlmModalOpen,
    handleDeleteConnectionById,
    handleFitView,
    handleSaveExplicitWithViewport,
    handleZoomStep,
    inspectorTarget,
    nudgeSelectedNodes,
    pasteAgentsFromClipboard,
    redoAgentMap,
    renderedNodes,
    requestConfirmation,
    selectedAgentIds,
    selectedEdgeId,
    selectedNodeIds,
    selectedSession,
    shortcutHelpOpen,
    showToast,
    t.agentMap.connectionCancelled,
    t.agentMap.deleteSelectedConfirmMsg,
    t.agentMap.deleteSelectedConfirmTitle,
    t.common.delete,
    t.toasts.copyRuntimeIgnored,
    tf,
    undoAgentMap,
  ]);

  // Close context menu on outside click
  useEffect(() => {
    if (!contextMenu) return;
    const onGlobalPointerDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement)?.closest('[data-graph-context-menu]')) return;
      setContextMenu(null);
    };
    window.addEventListener('pointerdown', onGlobalPointerDown);
    return () => window.removeEventListener('pointerdown', onGlobalPointerDown);
  }, [contextMenu]);

  // Global pointer move & up handlers for Stepped Drag, Left-Drag Pan, & Direct 2-Click Connect (STRICTLY NO FocusPopup!)
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (panSessionRef.current) {
        const pan = panSessionRef.current;
        const dx = e.clientX - pan.startClientX;
        const dy = e.clientY - pan.startClientY;
        const threshold = pan.fromRightButton ? 5 : pan.fromLeftButton ? 4 : 0;
        if (!pan.panned) {
          if (Math.hypot(dx, dy) < threshold) {
            return;
          }
          pan.panned = true;
          setIsPanning(true);
          if (pan.fromRightButton && rightClickRef.current) {
            rightClickRef.current.panned = true;
          }
        }
        setViewport((v) => ({
          ...v,
          x: Math.round(pan.startViewportX + dx),
          y: Math.round(pan.startViewportY + dy),
        }));
        return;
      }

      if (dragSessionRef.current) {
        const ds = dragSessionRef.current;
        const dist = Math.hypot(e.clientX - ds.startClientX, e.clientY - ds.startClientY);
        if (!ds.moved && dist < 4) {
          return;
        }
        if (!ds.moved) {
          ds.moved = true;
          clearConnectSource();
        }

        const dxWorld = (e.clientX - ds.startClientX) / viewport.zoom;
        const dyWorld = (e.clientY - ds.startClientY) / viewport.zoom;
        const snappedDx = snapToGrid(dxWorld, GRAPH_STEP_SIZE);
        const snappedDy = snapToGrid(dyWorld, GRAPH_STEP_SIZE);

        const nextPositions: Record<string, { x: number; y: number }> = {};
        for (const nid of ds.movingNodeIds) {
          const init = ds.initialPositions[nid];
          if (init) {
            nextPositions[nid] = {
              x: snapToGrid(init.x + snappedDx, GRAPH_STEP_SIZE),
              y: snapToGrid(init.y + snappedDy, GRAPH_STEP_SIZE),
            };
          }
        }
        latestDragPositionsRef.current = nextPositions;
        setDragPositions(nextPositions);
      }
    };

    const onPointerUp = () => {
      if (panSessionRef.current) {
        const pan = panSessionRef.current;
        panSessionRef.current = null;
        setIsPanning(false);
        // Plain click on empty canvas cancels pending connect source & clears selection
        if (pan.fromLeftButton && !pan.panned) {
          clearConnectSource();
          setSelectedNodeIds([]);
          setSelectedEdgeId(null);
        }
        return;
      }

      if (dragSessionRef.current) {
        const ds = dragSessionRef.current;
        dragSessionRef.current = null;

        if (!ds.moved) {
          latestDragPositionsRef.current = {};
          setDragPositions({});
          const clickedNode = nodeMap.get(ds.anchorNodeId);
          if (!clickedNode) return;

          setFocusedNodeId(clickedNode.nodeId);
          setSelectedEdgeId(null);

          if (ds.ctrlKey) {
            clearConnectSource();
            setSelectedNodeIds((prev) =>
              prev.includes(clickedNode.nodeId)
                ? prev.filter((id) => id !== clickedNode.nodeId)
                : [...prev, clickedNode.nodeId]
            );
          } else if (ds.shiftKey) {
            clearConnectSource();
            setSelectedNodeIds((prev) =>
              prev.includes(clickedNode.nodeId) ? prev : [...prev, clickedNode.nodeId]
            );
          } else {
            // Preserve 2-click workflow connection when a source is active;
            // otherwise clicking an agent node opens FocusPopup anchored near the node.
            if (connectSourceNodeId) {
              if (connectSourceNodeId === clickedNode.nodeId) {
                clearConnectSource();
                setSelectedNodeIds([clickedNode.nodeId]);
              } else {
                void createDirectWorkflowConnection(connectSourceNodeId, clickedNode.nodeId);
              }
            } else if (clickedNode.kind === 'agent' && clickedNode.refId) {
              setSelectedNodeIds([clickedNode.nodeId]);
              const escaped =
                typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
                  ? CSS.escape(clickedNode.nodeId)
                  : clickedNode.nodeId.replace(/"/g, '\\"');
              const nodeEl = document.querySelector(
                `[data-graph-node="${escaped}"]`
              ) as HTMLElement | null;
              setInspectorTarget({ kind: 'agent', agentId: clickedNode.refId }, nodeEl, nodeEl);
            } else {
              setConnectSourceNodeId(clickedNode.nodeId);
              setConnectSourceOrigin('mouse');
              setSelectedNodeIds([clickedNode.nodeId]);
            }
          }
          return;
        }

        const finalPositions = { ...latestDragPositionsRef.current };
        latestDragPositionsRef.current = {};
        setDragPositions({});
        if (Object.keys(finalPositions).length > 0) {
          if (!selectedNodeIds.includes(ds.anchorNodeId)) {
            setSelectedNodeIds(ds.movingNodeIds);
          }
          void commitScopedPositions(finalPositions);
        }
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [
    clearConnectSource,
    commitScopedPositions,
    connectSourceNodeId,
    createDirectWorkflowConnection,
    nodeMap,
    selectedNodeIds,
    setInspectorTarget,
    viewport.zoom,
  ]);

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const targetEl = e.target as HTMLElement;
    if (
      targetEl.closest('[data-graph-node]') ||
      targetEl.closest('[data-graph-edge-label]') ||
      targetEl.closest('[data-workflow-edge]') ||
      targetEl.closest('[data-graph-context-menu]') ||
      targetEl.closest('[data-graph-hud]')
    ) {
      return;
    }

    if (e.button === 2) {
      e.preventDefault();
      setContextMenu(null);
      rightClickRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        nodeId: null,
        panned: false,
      };
      panSessionRef.current = {
        startClientX: e.clientX,
        startClientY: e.clientY,
        startViewportX: viewport.x,
        startViewportY: viewport.y,
        fromRightButton: true,
        panned: false,
      };
      return;
    }

    if (e.button === 1 || (spacePressed && e.button === 0)) {
      e.preventDefault();
      setContextMenu(null);
      setIsPanning(true);
      panSessionRef.current = {
        startClientX: e.clientX,
        startClientY: e.clientY,
        startViewportX: viewport.x,
        startViewportY: viewport.y,
        panned: true,
      };
      return;
    }

    // Left-drag on empty canvas pans the entire viewport (NOT marquee selection)
    if (e.button !== 0) return;
    setContextMenu(null);
    panSessionRef.current = {
      startClientX: e.clientX,
      startClientY: e.clientY,
      startViewportX: viewport.x,
      startViewportY: viewport.y,
      fromLeftButton: true,
      panned: false,
    };
  };

  const handleNodePointerDown = (e: React.PointerEvent<HTMLDivElement>, node: LiveGraphNode) => {
    if (e.button === 2) {
      e.preventDefault();
      e.stopPropagation();
      rightClickRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        nodeId: node.nodeId,
        panned: false,
      };
      if (!selectedNodeIds.includes(node.nodeId)) {
        setSelectedNodeIds([node.nodeId]);
      }
      return;
    }

    if (e.button === 1 || spacePressed) {
      e.stopPropagation();
      setContextMenu(null);
      setIsPanning(true);
      panSessionRef.current = {
        startClientX: e.clientX,
        startClientY: e.clientY,
        startViewportX: viewport.x,
        startViewportY: viewport.y,
        panned: true,
      };
      return;
    }

    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, input, select, a')) return;
    e.stopPropagation();
    setContextMenu(null);

    const isSelected = selectedNodeIds.includes(node.nodeId);
    const movingNodeIds =
      isSelected && selectedNodeIds.length > 1 ? [...selectedNodeIds] : [node.nodeId];

    const initialPositions: Record<string, { x: number; y: number }> = {};
    for (const nid of movingNodeIds) {
      const targetNode = nodeMap.get(nid);
      if (targetNode) {
        initialPositions[nid] = { x: targetNode.x, y: targetNode.y };
      }
    }

    dragSessionRef.current = {
      anchorNodeId: node.nodeId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      movingNodeIds,
      initialPositions,
      moved: false,
      shiftKey: e.shiftKey,
      ctrlKey: e.ctrlKey || e.metaKey,
    };
  };

  const handleCanvasContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const rc = rightClickRef.current;
    rightClickRef.current = null;
    if (rc?.panned) return;

    const targetNodeEl = (e.target as HTMLElement).closest('[data-graph-node]') as HTMLElement | null;
    const nodeId = rc?.nodeId || targetNodeEl?.getAttribute('data-graph-node') || null;
    if (!canvasRef.current) return;

    const rect = canvasRef.current.getBoundingClientRect();
    const worldPt = screenToWorld(e.clientX, e.clientY, rect, viewport);
    const localX = Math.max(8, Math.min(rect.width - 220, e.clientX - rect.left));
    const localY = Math.max(8, Math.min(rect.height - 240, e.clientY - rect.top));

    setContextMenu({
      clientX: localX,
      clientY: localY,
      worldX: snapToGrid(worldPt.x, GRAPH_STEP_SIZE),
      worldY: snapToGrid(worldPt.y, GRAPH_STEP_SIZE),
      nodeId,
    });
  };

  useEffect(() => {
    const canvasEl = canvasRef.current;
    if (!canvasEl) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setContextMenu(null);
      const rect = canvasEl.getBoundingClientRect();
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      setViewport((prev) =>
        computeZoomAroundPointer({
          viewport: prev,
          pointerLocalX: e.clientX - rect.left,
          pointerLocalY: e.clientY - rect.top,
          nextZoom: prev.zoom * factor,
        })
      );
    };
    canvasEl.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      canvasEl.removeEventListener('wheel', onWheel);
    };
  }, [conversations.length, selectedSession?.id]);

  const handleCreateOrAttachAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSession) return;
    const sid = selectedSession.id;

    if (addMode === 'attach') {
      if (!attachAgentId) return;
      await attachAgentToWorkspace(sid, attachAgentId);
      const nid = agentNodeId(attachAgentId);
      setCreateOpen(false);
      setSelectedNodeIds([nid]);
      return;
    }

    const slug = sanitizeAgentSlug(newName);
    if (!slug) {
      showToast(t.toasts.invalidSlug);
      return;
    }
    const created: CustomAgentProfile = {
      id: `${newScope}:${slug}`,
      name: slug,
      description: newDesc.trim() || t.agentMap.defaultAgentDesc,
      instructions: newInstructions.trim() || t.agentMap.defaultAgentInstructions,
      tools: newTools
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      disallowedTools: [],
      scope: newScope,
      enabled: true,
      source: 'local-preset',
    };
    const ok = await saveAgentProfile(created);
    if (ok) {
      // Strictly attach created agent ONLY to the active session workspace (NO FocusPopup!)
      await attachAgentToWorkspace(sid, created.id);
      setCreateOpen(false);
      setNewName('');
      setNewDesc('');
      setNewInstructions('');
      const nid = agentNodeId(created.id);
      setSelectedNodeIds([nid]);
    }
  };

  const handleSaveEditedAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAgent) return;
    const updated: CustomAgentProfile = {
      ...editingAgent,
      description: editAgentDesc.trim() || t.agentMap.defaultAgentDesc,
      instructions: editAgentInstructions.trim() || t.agentMap.defaultAgentInstructions,
      tools: editAgentTools
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      disallowedTools: editAgentDisallowedTools
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      scope: editAgentScope,
      permissionMode: editAgentPermissionMode,
      enabled: editAgentEnabled,
    };
    const ok = await saveAgentProfile(updated);
    if (ok && selectedSession) {
      const nid = agentNodeId(updated.id);
      const sid = selectedSession.id;
      const trimmedStepPrompt = editAgentStepPrompt.trim();
      await commitAgentMapChange((prev) => {
        const currWs = prev.workspaces?.[sid] || {
          attachedAgentIds: [],
          nodes: {},
          connections: [],
        };
        const existingNode = currWs.nodes?.[nid] || mergedLayouts[nid] || {
          x: 240,
          y: 120,
          width: 224,
          height: 128,
        };
        return {
          ...prev,
          workspaces: {
            ...(prev.workspaces || {}),
            [sid]: {
              ...currWs,
              nodes: {
                ...(currWs.nodes || {}),
                [nid]: {
                  ...existingNode,
                  ...(trimmedStepPrompt ? { stepPrompt: trimmedStepPrompt } : { stepPrompt: undefined }),
                  reviewGate: editAgentReviewGate,
                  failurePolicy: editAgentFailurePolicy,
                },
              },
            },
          },
        };
      });
    }
    if (ok) {
      setEditingAgent(null);
    }
  };

  const handleDeleteEditedAgentPermanent = () => {
    if (!editingAgent || !selectedSession) return;
    const target = editingAgent;
    const wsId = selectedSession.id;
    requestConfirmation({
      title: t.focusPopup.deleteAgentTitle,
      message: tf(t.focusPopup.deleteAgentMsg, { name: target.name }),
      confirmLabel: t.focusPopup.deleteAgentConfirm,
      danger: true,
      onConfirm: async () => {
        await deleteSelectedGraphNodes([target.id], [agentNodeId(target.id)], wsId);
        await deleteAgentProfile(target);
        setEditingAgent(null);
        setSelectedNodeIds((prev) => prev.filter((id) => id !== agentNodeId(target.id)));
        clearConnectSource();
      },
    });
  };

  const handleSaveEditedConnection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingConnection || !selectedSession) return;
    const sid = selectedSession.id;
    const label = editConnLabel.trim();
    const handoffTemplate = editConnHandoffTemplate.trim();
    await commitAgentMapChange((prev) => {
      const currWs = prev.workspaces?.[sid] || {
        attachedAgentIds: [],
        nodes: {},
        connections: [],
      };
      return {
        ...prev,
        workspaces: {
          ...(prev.workspaces || {}),
          [sid]: {
            ...currWs,
            connections: currWs.connections.map((c) =>
              c.id === editingConnection.id
                ? {
                    ...c,
                    label,
                    type: editConnType,
                    reviewGate: editConnReviewGate,
                    ...(handoffTemplate ? { handoffTemplate } : { handoffTemplate: undefined }),
                  }
                : c
            ),
          },
        },
      };
    });
    setEditingConnection(null);
    setSelectedEdgeId(null);
  };

  const handleDeleteEditedConnection = async () => {
    if (!editingConnection) return;
    await handleDeleteConnectionById(editingConnection.id);
  };

  const handleExport = (onlySelected = false) => {
    const workspaceIds = Array.from(attachedAgentIdSet);
    const ids =
      onlySelected && selectedAgentIds.length > 0
        ? selectedAgentIds
        : workspaceIds.length > 0
          ? workspaceIds
          : undefined;
    const json = exportAgentsJson(ids);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = selectedSession
      ? `claude-agents-${selectedSession.id}.json`
      : 'claude-custom-agents.json';
    a.click();
    URL.revokeObjectURL(url);
    showToast(
      onlySelected && selectedAgentIds.length > 0
        ? tf(t.toasts.exportedSelectedAgents, { count: selectedAgentIds.length })
        : t.toasts.exportedAllAgents
    );
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      const result = importAgentsJson(raw);
      if (result.error) {
        showToast(result.error);
      } else if (selectedSession) {
        try {
          const parsed = JSON.parse(raw) as Array<{ name?: string; scope?: string }>;
          if (Array.isArray(parsed)) {
            parsed.forEach((item) => {
              const slug = sanitizeAgentSlug(String(item?.name || ''));
              if (slug) {
                void attachAgentToWorkspace(selectedSession.id, `local:${slug}`);
              }
            });
          }
        } catch {
          // ignore
        }
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };



  // =========================================================================
  // 0 CONVERSATIONS EMPTY STATE (Strictly no graph nodes or workspace toolbar)
  // =========================================================================
  if (conversations.length === 0) {
    return (
      <div
        data-testid="agent-map-empty-state"
        className="flex-1 min-w-0 min-h-0 flex items-center justify-center bg-[#0B0B0D] p-6"
      >
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.base, ease: EASE_SETTLE }}
          className="max-w-md w-full rounded-xl bg-[#141418] border border-[#262630] p-6 text-center space-y-4 shadow-xl"
        >
          <div className="w-11 h-11 rounded-lg bg-[#1B1B22] border border-[#262630] mx-auto flex items-center justify-center">
            <GitBranch className="w-5 h-5 text-[#8B78E6]" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-sm font-semibold text-[#F2F2F5]">
              {t.agentMap.emptyNoSessionsTitle}
            </h2>
            <p className="text-xs text-[#9C9CA8] leading-relaxed">
              {t.agentMap.emptyNoSessions}
            </p>
          </div>
          <div className="pt-1 flex justify-center">
            <MotionButton type="button" variant="primary" onClick={startNewChatDraft}>
              <MessageSquarePlus className="w-3.5 h-3.5" />
              <span>{t.agentMap.startNewChatCta}</span>
            </MotionButton>
          </div>
        </motion.div>
      </div>
    );
  }

  const gridPixelStep = GRAPH_STEP_SIZE * viewport.zoom;
  const isMac =
    typeof navigator !== 'undefined' &&
    /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
  const modKeyLabel = isMac ? '⌘' : 'Ctrl';
  const connectSourceName = connectSourceNodeId
    ? nodeMap.get(connectSourceNodeId)?.title || connectSourceNodeId
    : '';
  const workspaceAgentCount = renderedNodes.filter((n) => n.kind === 'agent').length;
  const workspaceSubagentCount = renderedNodes.filter(
    (n) => n.kind === 'subagent' || n.kind === 'teammate'
  ).length;
  const singleSelectedAgent =
    selectedNodeIds.length === 1 && selectedAgentIds.length === 1
      ? customAgents.find((a) => a.id === selectedAgentIds[0]) || null
      : null;

  const connectCandidateValidity = useMemo(() => {
    const map = new Map<string, 'valid' | 'invalid'>();
    if (!connectSourceNodeId) return map;
    for (const node of renderedNodes) {
      if (node.nodeId === connectSourceNodeId) continue;
      const isDuplicate = workflowEdges.some(
        (c) => c.sourceNodeId === connectSourceNodeId && c.targetNodeId === node.nodeId
      );
      const createsCycle = wouldCreateCycle(workflowEdges, connectSourceNodeId, node.nodeId);
      map.set(node.nodeId, isDuplicate || createsCycle ? 'invalid' : 'valid');
    }
    return map;
  }, [connectSourceNodeId, renderedNodes, workflowEdges]);

  const renderSessionStatusBadge = (status: LiveGraphNode['runtimeStatus']) => {
    const statusKey = status || 'offline';
    const badgeConfig =
      status === 'running'
        ? {
            className: 'bg-[#FF7A1A]/15 text-[#FF7A1A]',
            dot: <ConnectionStatusDot sizeClass="w-1.5 h-1.5" status="running" />,
            label: t.agentMap.badgeRunning,
          }
        : status === 'awaiting-permission'
          ? {
              className: 'bg-[#FBBF24]/15 text-[#FBBF24]',
              dot: <span className="w-1.5 h-1.5 rounded-full bg-[#FBBF24] shrink-0" />,
              label: t.agentMap.badgeAwaitingPermission,
            }
          : status === 'idle'
            ? {
                className: 'bg-[#20B8A8]/15 text-[#5CE0D2]',
                dot: <span className="w-1.5 h-1.5 rounded-full bg-[#20B8A8] shrink-0" />,
                label: t.agentMap.badgeIdle,
              }
            : status === 'error'
              ? {
                  className: 'bg-[#EF4444]/15 text-[#FCA5A5]',
                  dot: <span className="w-1.5 h-1.5 rounded-full bg-[#EF4444] shrink-0" />,
                  label: t.agentMap.badgeError,
                }
              : {
                  className: 'bg-[#1B1B22] text-[#6E6E7C]',
                  dot: <span className="w-1.5 h-1.5 rounded-full bg-[#6E6E7C] shrink-0" />,
                  label: t.topbar.activityOffline,
                };

    return (
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={statusKey}
          {...getStatusSwapMotion(prefersReducedMotion)}
          className={`inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded text-[9px] font-mono shrink-0 ${badgeConfig.className}`}
        >
          {badgeConfig.dot}
          <span>{badgeConfig.label}</span>
        </motion.span>
      </AnimatePresence>
    );
  };

  return (
    <div
      data-testid="agent-map-root"
      data-agent-map-level={selectedSession ? 'workspace' : 'overview'}
      className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#0B0B0D] overflow-hidden select-none"
    >
      {/* Level-Aware Header (Session Overview has NO toolbar or management controls) */}
      <div className="bg-[#141418] border-b border-[#262630] px-3 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0 min-w-0">
        <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
          {selectedSession ? (
            <>
              <MotionButton
                type="button"
                variant="secondary"
                data-testid="back-to-overview-btn"
                onClick={() => setSelectedSessionId(null)}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{t.agentMap.backToOverview}</span>
              </MotionButton>

              <div className="flex items-center gap-1.5 min-w-0">
                <span className="px-1.5 py-0.5 rounded bg-[#20B8A8]/15 border border-[#20B8A8]/35 text-[10px] font-mono text-[#5CE0D2] shrink-0">
                  {t.agentMap.sessionWorkspaceBadge}
                </span>
                <h1 className="text-xs font-semibold text-[#F2F2F5] truncate max-w-[240px]">
                  {selectedSession.title}
                </h1>
                <span className="hidden xl:inline text-[11px] font-mono text-[#6E6E7C]">
                  ·{' '}
                  {tf(t.agentMap.sessionWorkspaceMeta, {
                    agents: workspaceAgentCount,
                    subagents: workspaceSubagentCount,
                    conns: workflowEdges.length,
                  })}
                </span>
              </div>

              <div className="hidden lg:flex items-center gap-3 text-[10px] text-[#9C9CA8] border-l border-[#262630] pl-3">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-4 border-t-2 border-dashed border-[#FF7A1A]" />
                  <span>{t.agentMap.legendRuntime}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-4 border-t-2 border-[#8B78E6]" />
                  <span>{t.agentMap.legendWorkflow}</span>
                </span>
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <GitBranch className="w-4 h-4 text-[#8B78E6] shrink-0" />
              <h1 className="text-xs font-semibold text-[#F2F2F5] truncate">
                {t.agentMap.overviewTitle}
              </h1>
              <span className="px-1.5 py-0.5 rounded bg-[#1B1B22] border border-[#262630] text-[10px] font-mono text-[#9C9CA8] shrink-0">
                {tf(t.agentMap.overviewSessionCount, {
                  count: overviewGraph?.nodes.length ?? conversations.length,
                })}
              </span>
              <span className="hidden md:inline text-[11px] text-[#6E6E7C] truncate">
                · {t.agentMap.overviewHint}
              </span>
            </div>
          )}

          {selectedSession && agentMapSyncing && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#1B1B22] border border-[#262630] text-[10px] text-[#9C9CA8]">
              <RefreshCw className="w-2.5 h-2.5 animate-spin text-[#FF7A1A]" />
              <span>{t.agentMap.loadingGraph}</span>
            </span>
          )}

          {selectedSession && !agentMapSyncing && (
            <span
              data-testid="agent-map-save-status"
              data-status={agentMapSaveStatus}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono ${
                agentMapSaveStatus === 'saved'
                  ? 'bg-[#20B8A8]/10 border-[#20B8A8]/35 text-[#5CE0D2]'
                  : agentMapSaveStatus === 'pending-sync'
                    ? 'bg-[#FF7A1A]/10 border-[#FF7A1A]/40 text-[#FFB074]'
                    : agentMapSaveStatus === 'conflict'
                      ? 'bg-[#F59E0B]/15 border-[#F59E0B]/50 text-[#FCD34D]'
                      : 'bg-[#3A1919]/60 border-[#6E2727] text-[#FCA5A5]'
              }`}
            >
              {agentMapSaveStatus === 'saved'
                ? language === 'en'
                  ? 'Saved'
                  : 'Tersimpan'
                : agentMapSaveStatus === 'pending-sync'
                  ? language === 'en'
                    ? 'Pending Sync'
                    : 'Menunggu Sinkron'
                  : agentMapSaveStatus === 'conflict'
                    ? language === 'en'
                      ? 'Conflict'
                      : 'Konflik'
                    : language === 'en'
                      ? 'Failed'
                      : 'Gagal'}
            </span>
          )}

          <AnimatePresence initial={false}>
            {selectedSession && selectedNodeIds.length > 0 && (
              <motion.span
                key="selection-count"
                data-testid="graph-selection-count"
                initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
                transition={{
                  duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.micro,
                  ease: EASE_SETTLE,
                }}
                className="px-2 py-0.5 rounded bg-[#8B78E6]/20 border border-[#8B78E6]/50 text-[10px] font-mono text-[#D6CEFB]"
              >
                {tf(t.agentMap.selectedCount, { count: selectedNodeIds.length })}
              </motion.span>
            )}
          </AnimatePresence>
        </div>

        {/* Workspace-Only Management & Viewport Toolbar */}
        {selectedSession && (
          <motion.div
            data-testid="workspace-toolbar"
            initial={prefersReducedMotion ? false : { opacity: 0, y: -3 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast,
              ease: EASE_SETTLE,
            }}
            className="flex items-center gap-1.5 flex-wrap"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              onChange={handleImportFile}
              className="hidden"
            />

            <MotionButton
              type="button"
              variant="secondary"
              disabled={!agentMapCanUndo}
              onClick={() => {
                setUndoPulse((v) => v + 1);
                void undoAgentMap();
              }}
              title={`${t.agentMap.undoAction} (${modKeyLabel}+Z)`}
            >
              <motion.span
                key={`undo-${undoPulse}`}
                initial={
                  undoPulse > 0 && !prefersReducedMotion ? { rotate: -22, scale: 0.9 } : false
                }
                animate={{ rotate: 0, scale: 1 }}
                transition={{ duration: 0.16, ease: EASE_SETTLE }}
                className="inline-flex"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </motion.span>
              <span className="hidden sm:inline">{t.agentMap.undoAction}</span>
            </MotionButton>

            <MotionButton
              type="button"
              variant="secondary"
              disabled={!agentMapCanRedo}
              onClick={() => {
                setRedoPulse((v) => v + 1);
                void redoAgentMap();
              }}
              title={`${t.agentMap.redoAction} (${modKeyLabel}+Shift+Z)`}
            >
              <motion.span
                key={`redo-${redoPulse}`}
                initial={
                  redoPulse > 0 && !prefersReducedMotion ? { rotate: 22, scale: 0.9 } : false
                }
                animate={{ rotate: 0, scale: 1 }}
                transition={{ duration: 0.16, ease: EASE_SETTLE }}
                className="inline-flex"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </motion.span>
              <span className="hidden xl:inline">{t.agentMap.redoAction}</span>
            </MotionButton>

            <MotionButton
              type="button"
              variant="secondary"
              asyncState={saveGraphState}
              loadingLabel={t.common.loading}
              successLabel={t.common.saved}
              onClick={() => void handleSaveExplicitWithViewport()}
              title={`${t.agentMap.saveGraph} (${modKeyLabel}+S)`}
            >
              <Save className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">{t.agentMap.saveGraph}</span>
            </MotionButton>

            <MotionButton
              type="button"
              variant="secondary"
              onClick={() =>
                void pasteAgentsFromClipboard(undefined, undefined, selectedSession.id).then(
                  (created) => {
                    if (created.length > 0) {
                      setSelectedNodeIds(created.map((a) => agentNodeId(a.id)));
                      triggerPastedFlash();
                    }
                  }
                )
              }
              title={t.common.paste}
            >
              {pastedFlash ? (
                <Check className="w-3.5 h-3.5 text-[#5CE0D2]" />
              ) : (
                <ClipboardPaste className="w-3.5 h-3.5" />
              )}
              <span className="hidden xl:inline">{t.common.paste}</span>
            </MotionButton>

            {/* Zoom & Fit Controls */}
            <div className="inline-flex items-center rounded-md bg-[#0B0B0D] border border-[#262630]">
              <StudioTooltip content={`${t.agentMap.zoomOut} (-)`} side="bottom">
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                  onClick={() => handleZoomStep(-0.15)}
                  aria-label={t.agentMap.zoomOut}
                  className="p-1.5 rounded-l-md text-[#9C9CA8] hover:text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </motion.button>
              </StudioTooltip>
              <motion.span
                key={Math.round(viewport.zoom * 100)}
                data-testid="graph-zoom-percent"
                initial={prefersReducedMotion ? false : { scale: 0.94, opacity: 0.75 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{
                  duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.micro,
                  ease: EASE_SETTLE,
                }}
                className="px-1.5 text-[11px] font-mono tabular-nums text-[#F2F2F5] min-w-[42px] text-center select-none"
              >
                {Math.round(viewport.zoom * 100)}%
              </motion.span>
              <StudioTooltip content={`${t.agentMap.zoomIn} (+)`} side="bottom">
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                  onClick={() => handleZoomStep(0.15)}
                  aria-label={t.agentMap.zoomIn}
                  className="p-1.5 text-[#9C9CA8] hover:text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </motion.button>
              </StudioTooltip>
              <StudioTooltip content={`${t.agentMap.fitView} (0)`} side="bottom">
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                  onClick={handleFitView}
                  aria-label={t.agentMap.fitView}
                  className="p-1.5 border-l border-[#262630] text-[#9C9CA8] hover:text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </motion.button>
              </StudioTooltip>
              <StudioTooltip content={t.agentMap.resetLayout} side="bottom" align="right">
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                  onClick={handleResetLayout}
                  aria-label={t.agentMap.resetLayout}
                  className="p-1.5 rounded-r-md border-l border-[#262630] text-[#9C9CA8] hover:text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </motion.button>
              </StudioTooltip>
            </div>

            <MotionButton
              type="button"
              variant="secondary"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{t.common.import}</span>
            </MotionButton>

            <MotionButton
              type="button"
              variant="secondary"
              onClick={() => handleExport(false)}
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{t.common.export}</span>
            </MotionButton>

            {bridgeStatus === 'connected' ? (
              <MotionButton
                type="button"
                variant="secondary"
                data-testid="workspace-refresh-btn"
                disabled={agentsSyncing || agentMapSyncing}
                onClick={() => {
                  void refreshAgents();
                  void refreshAgentMap();
                }}
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${agentsSyncing || agentMapSyncing ? 'animate-spin' : ''}`}
                />
                <span className="hidden sm:inline">{t.agentMap.syncDisk}</span>
              </MotionButton>
            ) : (
              <StudioTooltip content={t.agentMap.refreshOfflineHint} side="bottom">
                <span className="inline-flex">
                  <MotionButton
                    type="button"
                    variant="secondary"
                    data-testid="workspace-refresh-btn"
                    disabled
                    aria-label={t.agentMap.refreshOfflineHint}
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{t.agentMap.syncDisk}</span>
                  </MotionButton>
                </span>
              </StudioTooltip>
            )}

            <MotionButton
              type="button"
              variant="primary"
              data-testid="workspace-add-agent-btn"
              onClick={() => {
                setAddMode('create');
                setCreateOpen(true);
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t.agentMap.addAgent}</span>
            </MotionButton>

            <StudioTooltip content={t.agentMap.shortcutHelpBtn} side="bottom" align="right">
              <motion.button
                type="button"
                data-testid="agent-map-shortcut-help-btn"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.92 }}
                onClick={() => setShortcutHelpOpen((v) => !v)}
                aria-label={t.agentMap.shortcutHelpTitle}
                aria-expanded={shortcutHelpOpen}
                className={`p-1.5 rounded-md border text-xs transition-colors cursor-pointer ${
                  shortcutHelpOpen
                    ? 'bg-[#8B78E6]/20 border-[#8B78E6]/60 text-[#D6CEFB]'
                    : 'bg-[#1B1B22] hover:bg-[#23232C] border-[#262630] text-[#9C9CA8] hover:text-[#F2F2F5]'
                }`}
              >
                <HelpCircle className="w-3.5 h-3.5" />
              </motion.button>
            </StudioTooltip>
          </motion.div>
        )}
      </div>

      {(agentMapSyncing || agentsSyncing) && (
        <div className="studio-progress-track shrink-0" aria-hidden="true">
          <div className="studio-progress-bar" />
        </div>
      )}

      {/* Sync Error Banner (Workspace only) */}
      <AnimatePresence initial={false}>
        {selectedSession && agentMapError && (
          <motion.div
            key="sync-error-banner"
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
            transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast, ease: EASE_SETTLE }}
            className="bg-[#3A1919] border-b border-[#6E2A2A] px-3 py-1.5 flex items-center justify-between gap-2 text-xs text-[#FCA5A5] shrink-0"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {tf(t.agentMap.syncErrorBanner, { error: agentMapError })}
              </span>
            </div>
            <MotionButton type="button" variant="secondary" onClick={() => void refreshAgentMap()}>
              <RefreshCw className="w-3 h-3" />
              <span>{t.common.retry}</span>
            </MotionButton>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Conflict Resolution Banner (.claude/agent-map.json edited externally; Workspace only) */}
      <AnimatePresence initial={false}>
        {selectedSession && agentMapConflict && (
          <motion.div
            key="conflict-banner"
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
            transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast, ease: EASE_SETTLE }}
            className="bg-[#2B1F11] border-b border-[#6E4B1F] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#FCD34D] shrink-0"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{t.agentMap.conflictBanner}</span>
            </div>
            <div className="flex items-center gap-2">
              <MotionButton
                type="button"
                variant="secondary"
                onClick={() => void resolveAgentMapConflict('reload')}
              >
                {t.agentMap.reloadFromDisk}
              </MotionButton>
              <MotionButton
                type="button"
                variant="primary"
                onClick={() => void resolveAgentMapConflict('overwrite')}
              >
                {t.agentMap.overwriteDisk}
              </MotionButton>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Orthogonal Routing Conflict Warning Banner (never silently moves nodes) */}
      <AnimatePresence initial={false}>
        {selectedSession && activeRoutingConflicts.length > 0 && (
          <motion.div
            key="routing-warning-banner"
            data-testid="routing-warning-banner"
            role="alert"
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
            transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast, ease: EASE_SETTLE }}
            className="bg-[#2B1F11] border-b border-[#854D0E] px-3 py-1.5 flex items-center gap-2 text-xs text-[#FCD34D] shrink-0"
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[#F59E0B]" />
            <span className="truncate">
              {tf(t.agentMap.routingWarningBanner, { count: activeRoutingConflicts.length })}
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Active 2-Click / 2-Enter Connection Source Indicator (Workspace only) */}
      <AnimatePresence initial={false}>
        {selectedSession && connectSourceNodeId && (
          <motion.div
            key="connect-helper"
            data-testid="graph-connect-helper"
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
            transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast, ease: EASE_SETTLE }}
            className="bg-[#1F1814] border-b border-[#FF7A1A]/50 px-3 py-1.5 flex items-center justify-between gap-2 text-xs text-[#FFD7B5] shrink-0"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Link2 className="w-3.5 h-3.5 text-[#FF7A1A] shrink-0" />
              <span className="truncate">
                {tf(t.agentMap.connectPickTarget, { name: connectSourceName })}
              </span>
            </div>
            <button
              type="button"
              onClick={clearConnectSource}
              className="text-[11px] text-[#FCA5A5] hover:text-[#F2F2F5] transition-colors cursor-pointer shrink-0"
            >
              {t.agentMap.exitConnectMode}
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Workflow Execution & Native Agent Teams Control Strip (Workspace only) */}
      {selectedSession && (() => {
        const isWorkflowActive =
          activeWorkflowRun?.status === 'running' ||
          activeWorkflowRun?.status === 'paused-review';
        const stepValues = activeWorkflowRun ? Object.values(activeWorkflowRun.steps) : [];
        const completedCount = stepValues.filter((s) => s.status === 'completed').length;
        const totalStepsCount = compiledWorkflowPlan?.steps.length || 0;
        const modeLabel = compiledWorkflowPlan
          ? compiledWorkflowPlan.executionMode === 'parallel'
            ? t.agentMap.workflowModeParallel
            : compiledWorkflowPlan.executionMode === 'hybrid'
              ? t.agentMap.workflowModeHybrid
              : t.agentMap.workflowModeSequential
          : t.agentMap.workflowModeSequential;
        const teamsSupported = Boolean(bridgeCapabilities?.agentTeamsSupported);
        const runtimeTeammateCount = (selectedSession.teammates || []).length;

        return (
          <div
            data-testid="workspace-workflow-strip"
            className="bg-[#111116] border-b border-[#262630] px-3 py-2 flex flex-col gap-2 shrink-0 min-w-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 flex-1 min-w-[260px]">
                <input
                  type="text"
                  data-testid="workflow-goal-input"
                  value={workflowGoal}
                  onChange={(e) => setWorkflowGoal(e.target.value)}
                  placeholder={t.agentMap.workflowGoalPlaceholder}
                  className="flex-1 min-w-[160px] bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1 text-xs text-[#F2F2F5] placeholder-[#6E6E7C] focus:outline-none focus:border-[#8B78E6]"
                />
                <MotionButton
                  type="button"
                  variant="secondary"
                  data-testid="workflow-plan-toggle"
                  onClick={() => setWorkflowPlanOpen((v) => !v)}
                >
                  <Layers className="w-3.5 h-3.5 text-[#8B78E6]" />
                  <span className="whitespace-nowrap">
                    {t.agentMap.workflowPlanBtn} · <span className="font-mono tabular-nums">{compiledWorkflowPlan?.waves.length || 0}W / {totalStepsCount}</span> · {modeLabel}
                  </span>
                </MotionButton>
                {isWorkflowActive ? (
                  <MotionButton
                    type="button"
                    variant="danger"
                    data-testid="workflow-stop-btn"
                    onClick={() => void stopWorkflowRun(selectedSession.id)}
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span className="whitespace-nowrap">{t.agentMap.stopWorkflowBtn}</span>
                  </MotionButton>
                ) : (
                  <MotionButton
                    type="button"
                    variant="violet"
                    data-testid="workflow-run-btn"
                    disabled={!compiledWorkflowPlan?.ok || totalStepsCount === 0}
                    onClick={() => void startWorkflowRun(selectedSession.id, workflowGoal)}
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span className="whitespace-nowrap">{t.agentMap.runWorkflowBtn}</span>
                  </MotionButton>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {activeWorkflowRun && (
                  <span
                    data-testid="workflow-run-status-label"
                    className={`text-[11px] font-mono tabular-nums ${
                      activeWorkflowRun.status === 'completed'
                        ? 'text-[#5CE0D2]'
                        : activeWorkflowRun.status === 'failed'
                          ? 'text-[#FCA5A5]'
                          : activeWorkflowRun.status === 'paused-review'
                            ? 'text-[#FCD34D]'
                            : activeWorkflowRun.status === 'stopped'
                              ? 'text-[#9C9CA8]'
                              : 'text-[#FFB074]'
                    }`}
                  >
                    {activeWorkflowRun.status === 'completed'
                      ? tf(t.agentMap.workflowStatusCompleted, {
                          done: completedCount,
                          total: activeWorkflowRun.plan.steps.length,
                        })
                      : activeWorkflowRun.status === 'failed'
                        ? t.agentMap.workflowStatusFailed
                        : activeWorkflowRun.status === 'paused-review'
                          ? t.agentMap.workflowStatusPausedReview
                          : activeWorkflowRun.status === 'stopped'
                            ? t.agentMap.workflowStatusStopped
                            : tf(t.agentMap.workflowStatusRunning, {
                                done: completedCount,
                                total: activeWorkflowRun.plan.steps.length,
                              })}
                  </span>
                )}

                {selectedSession.ptyActive ? (
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-mono text-[#5CE0D2] inline-flex items-center gap-1.5">
                      <ConnectionStatusDot sizeClass="w-1.5 h-1.5" status="running" />
                      <span>
                        {tf(t.agentMap.agentTeamsActiveBanner, {
                          backend: bridgeCapabilities?.ptyBackend || 'pty',
                          count: runtimeTeammateCount,
                        })}
                      </span>
                    </span>
                    <MotionButton
                      type="button"
                      variant="danger"
                      data-testid="agent-map-teams-stop-btn"
                      onClick={() => stopActiveRun(selectedSession.id)}
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span className="whitespace-nowrap">{t.agentMap.stopAgentTeamsBtn}</span>
                    </MotionButton>
                  </div>
                ) : teamsSupported ? (
                  <MotionButton
                    type="button"
                    variant="secondary"
                    data-testid="agent-map-teams-start-btn"
                    onClick={() => void startInteractiveAgentTeamsSession(selectedSession.id, workflowGoal)}
                  >
                    <Users className="w-3.5 h-3.5 text-[#20B8A8]" />
                    <span className="whitespace-nowrap">{t.agentMap.startAgentTeamsBtn}</span>
                  </MotionButton>
                ) : (
                  <StudioTooltip
                    content={tf(t.agentMap.agentTeamsUnavailable, {
                      reason: bridgeCapabilities?.agentTeamsReason || t.common.inactive,
                    })}
                    side="bottom"
                    align="right"
                  >
                    <span className="inline-flex">
                      <MotionButton
                        type="button"
                        variant="secondary"
                        data-testid="agent-map-teams-start-btn"
                        disabled
                      >
                        <Users className="w-3.5 h-3.5 text-[#6E6E7C]" />
                        <span className="whitespace-nowrap">{t.agentMap.startAgentTeamsBtn}</span>
                      </MotionButton>
                    </span>
                  </StudioTooltip>
                )}
              </div>
            </div>

            {/* Compiled Execution Plan & Live Step Wave Drawer */}
            {(workflowPlanOpen || Boolean(activeWorkflowRun)) && (
              <div
                data-testid="workflow-plan-drawer"
                className="rounded-lg bg-[#0B0B0D] border border-[#262630] p-2.5 max-h-[210px] overflow-y-auto space-y-2 text-xs"
              >
                {!compiledWorkflowPlan || compiledWorkflowPlan.steps.length === 0 ? (
                  <p className="text-[11px] text-[#6E6E7C]">{compiledWorkflowPlan?.error || t.agentMap.workflowEmptyPlan}</p>
                ) : (
                  <div className="space-y-1.5">
                    {compiledWorkflowPlan.waves.map((wave) => (
                      <div
                        key={`wave-${wave.waveIndex}`}
                        data-testid={`workflow-wave-${wave.waveIndex}`}
                        className="flex flex-wrap items-center gap-2 border-b border-[#1E1E27] last:border-b-0 pb-1.5 last:pb-0"
                      >
                        <span className="text-[10px] font-mono text-[#9C9CA8] w-[140px] shrink-0">
                          {tf(t.agentMap.workflowWaveLabel, {
                            index: wave.waveIndex + 1,
                            mode:
                              wave.executionMode === 'parallel'
                                ? t.agentMap.workflowModeParallel
                                : t.agentMap.workflowModeSequential,
                          })}
                        </span>
                        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                          {wave.stepIds.map((nid) => {
                            const compiledStep = compiledWorkflowPlan.stepById[nid];
                            const rt = activeWorkflowRun?.steps[nid];
                            const st = rt?.status || 'pending';
                            const statusLabel =
                              st === 'running'
                                ? t.agentMap.workflowStepRunning
                                : st === 'awaiting-review'
                                  ? t.agentMap.workflowStepAwaitingReview
                                  : st === 'awaiting-permission'
                                    ? t.agentMap.workflowStepAwaitingPermission
                                    : st === 'completed'
                                      ? t.agentMap.workflowStepCompleted
                                      : st === 'failed'
                                        ? t.agentMap.workflowStepFailed
                                        : st === 'blocked'
                                          ? t.agentMap.workflowStepBlocked
                                          : st === 'stopped'
                                            ? t.agentMap.workflowStepStopped
                                            : t.agentMap.workflowStepPending;
                            return (
                              <div
                                key={nid}
                                data-testid={`workflow-plan-step-${nid}`}
                                className={`rounded border px-2 py-1 flex items-center gap-2 text-[11px] min-w-0 max-w-full ${
                                  st === 'running'
                                    ? 'border-[#FF7A1A]/70 bg-[#1B1512] text-[#F2F2F5]'
                                    : st === 'awaiting-review' || st === 'awaiting-permission'
                                      ? 'border-[#F59E0B]/70 bg-[#231B0F] text-[#FCD34D]'
                                      : st === 'completed'
                                        ? 'border-[#20B8A8]/60 bg-[#101F1E] text-[#5CE0D2]'
                                        : st === 'failed'
                                          ? 'border-[#EF4444]/70 bg-[#241313] text-[#FCA5A5]'
                                          : st === 'blocked'
                                            ? 'border-[#3A3A44] bg-[#141418] text-[#6E6E7C]'
                                            : 'border-[#262630] bg-[#141418] text-[#C8C8D4]'
                                }`}
                              >
                                <span className="font-mono font-medium truncate max-w-[160px]">
                                  {compiledStep?.title || nid}
                                </span>
                                {rt?.matchedTeammateName && (
                                  <span className="text-[10px] font-mono text-[#5CE0D2] truncate max-w-[110px]">
                                    · @{rt.matchedTeammateName}
                                  </span>
                                )}
                                {compiledStep?.requiresReviewGate && (
                                  <span className="text-[10px] font-mono text-[#FCD34D]">
                                    · {t.agentMap.reviewGateBadge}
                                  </span>
                                )}
                                {rt && (
                                  <span className="text-[10px] font-mono opacity-90">
                                    · {statusLabel}
                                  </span>
                                )}
                                {rt?.status === 'awaiting-review' && (
                                  <span className="inline-flex items-center gap-1 ml-1">
                                    <button
                                      type="button"
                                      data-testid={`workflow-approve-${nid}`}
                                      onClick={() => void approveWorkflowGate(selectedSession.id, nid)}
                                      className="px-1.5 py-0.5 rounded bg-[#20B8A8] text-[#0B0B0D] font-medium hover:bg-[#38D0C0] cursor-pointer whitespace-nowrap"
                                    >
                                      {t.agentMap.approveGateBtn}
                                    </button>
                                    <button
                                      type="button"
                                      data-testid={`workflow-reject-${nid}`}
                                      onClick={() => rejectWorkflowGate(selectedSession.id, nid)}
                                      className="px-1.5 py-0.5 rounded bg-[#3A1919] text-[#FCA5A5] hover:bg-[#4E2020] cursor-pointer whitespace-nowrap"
                                    >
                                      {t.agentMap.rejectGateBtn}
                                    </button>
                                  </span>
                                )}
                                {rt?.status === 'failed' && (
                                  <button
                                    type="button"
                                    data-testid={`workflow-retry-${nid}`}
                                    onClick={() => void retryWorkflowStep(selectedSession.id, nid)}
                                    className="px-1.5 py-0.5 rounded bg-[#262630] hover:bg-[#343444] text-[#F2F2F5] cursor-pointer whitespace-nowrap"
                                  >
                                    {t.agentMap.retryStepBtn}
                                  </button>
                                )}
                                {rt?.status === 'awaiting-permission' && rt.pendingPermission && (
                                  <span className="inline-flex items-center gap-1 ml-1">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void respondToWorkflowStepPermission(
                                          selectedSession.id,
                                          nid,
                                          rt.pendingPermission!.requestId,
                                          true
                                        )
                                      }
                                      className="px-1.5 py-0.5 rounded bg-[#20B8A8] text-[#0B0B0D] font-medium cursor-pointer whitespace-nowrap"
                                    >
                                      {t.chat.allow}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void respondToWorkflowStepPermission(
                                          selectedSession.id,
                                          nid,
                                          rt.pendingPermission!.requestId,
                                          false
                                        )
                                      }
                                      className="px-1.5 py-0.5 rounded bg-[#3A1919] text-[#FCA5A5] cursor-pointer whitespace-nowrap"
                                    >
                                      {t.chat.deny}
                                    </button>
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                    {activeWorkflowRun && stepValues.some((s) => s.outputText || s.errorText) && (
                      <div className="pt-1.5 border-t border-[#1E1E27] space-y-1">
                        <div className="text-[10px] font-mono uppercase tracking-wider text-[#6E6E7C]">
                          {t.agentMap.workflowStepSummaryTitle}
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                          {stepValues
                            .filter((s) => s.outputText || s.errorText)
                            .map((s) => (
                              <div
                                key={`out-${s.nodeId}`}
                                className="rounded bg-[#141418] border border-[#262630] px-2 py-1 text-[11px] space-y-0.5"
                              >
                                <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[#9C9CA8]">
                                  <span className="truncate text-[#F2F2F5]">
                                    {compiledWorkflowPlan?.stepById[s.nodeId]?.title || s.nodeId}
                                  </span>
                                  <span>
                                    {s.toolCount}t · {s.modifiedFiles.length}f
                                  </span>
                                </div>
                                <p className="text-[#C8C8D4] line-clamp-2 break-words">
                                  {s.errorText || s.outputText}
                                </p>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* Selection Actions Toolbar (Workspace only when >= 1 node selected; STRICTLY NO Bulk Edit) */}
      <AnimatePresence initial={false}>
        {selectedSession && selectedNodeIds.length >= 1 && (
          <motion.div
            key="multi-selection-toolbar"
            data-testid="multi-selection-toolbar"
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
            transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast, ease: EASE_SETTLE }}
            className="bg-[#191923] border-b border-[#8B78E6]/50 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 shrink-0"
          >
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-[#F2F2F5]">
                {tf(t.agentMap.selectedCount, { count: selectedNodeIds.length })}
              </span>
              <span className="text-[11px] text-[#9C9CA8] hidden sm:inline">
                · {t.agentMap.multiToolbarLabel}
              </span>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {singleSelectedAgent && (
                <MotionButton
                  type="button"
                  variant="violet"
                  data-testid="edit-selected-agent-btn"
                  onClick={() => openEditAgentModal(singleSelectedAgent)}
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>{t.agentMap.editAgentAction}</span>
                </MotionButton>
              )}

              <MotionButton
                type="button"
                variant="secondary"
                disabled={selectedAgentIds.length === 0}
                onClick={() =>
                  void copySelectedAgentsToClipboard(
                    selectedAgentIds,
                    selectedNodeIds,
                    selectedSession.id
                  ).then(() => triggerCopiedFlash())
                }
              >
                {copiedFlash ? (
                  <Check className="w-3.5 h-3.5 text-[#5CE0D2]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>
                  {tf(t.agentMap.multiCopy, {
                    count: selectedAgentIds.length || selectedNodeIds.length,
                  })}
                </span>
              </MotionButton>

              <MotionButton
                type="button"
                variant="secondary"
                onClick={async () => {
                  clearConnectSource();
                  await cutSelectedNodes(selectedAgentIds, selectedNodeIds, selectedSession.id);
                  setSelectedNodeIds([]);
                }}
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>{tf(t.agentMap.multiCut, { count: selectedNodeIds.length })}</span>
              </MotionButton>

              <MotionButton
                type="button"
                variant="secondary"
                onClick={() =>
                  void pasteAgentsFromClipboard(undefined, undefined, selectedSession.id).then(
                    (created) => {
                      if (created.length > 0) {
                        setSelectedNodeIds(created.map((a) => agentNodeId(a.id)));
                        triggerPastedFlash();
                      }
                    }
                  )
                }
              >
                {pastedFlash ? (
                  <Check className="w-3.5 h-3.5 text-[#5CE0D2]" />
                ) : (
                  <ClipboardPaste className="w-3.5 h-3.5" />
                )}
                <span>{t.agentMap.multiPaste}</span>
              </MotionButton>

              <MotionButton
                type="button"
                variant="secondary"
                disabled={selectedAgentIds.length === 0}
                onClick={() =>
                  void duplicateSelectedAgents(selectedAgentIds, selectedSession.id).then(
                    (dups) => {
                      if (dups.length > 0) {
                        setSelectedNodeIds(dups.map((a) => agentNodeId(a.id)));
                      }
                    }
                  )
                }
              >
                <CopyPlus className="w-3.5 h-3.5" />
                <span>{t.agentMap.multiDuplicate}</span>
              </MotionButton>

              <MotionButton
                type="button"
                variant="secondary"
                disabled={selectedAgentIds.length === 0}
                onClick={() => handleExport(true)}
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t.agentMap.multiExport}</span>
              </MotionButton>

              <MotionButton
                type="button"
                variant="danger"
                onClick={() => {
                  const otherCount = selectedNodeIds.length - selectedAgentIds.length;
                  requestConfirmation({
                    title: t.agentMap.deleteSelectedConfirmTitle,
                    message: tf(t.agentMap.deleteSelectedConfirmMsg, {
                      agents: selectedAgentIds.length,
                      other: otherCount,
                    }),
                    confirmLabel: t.agentMap.multiDelete,
                    danger: true,
                    onConfirm: async () => {
                      await deleteSelectedGraphNodes(
                        selectedAgentIds,
                        selectedNodeIds,
                        selectedSession.id
                      );
                      clearConnectSource();
                      setSelectedNodeIds([]);
                    },
                  });
                }}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{t.agentMap.multiDelete}</span>
              </MotionButton>

              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                onClick={() => {
                  clearConnectSource();
                  setSelectedNodeIds([]);
                }}
                title={t.agentMap.clearSelection}
                aria-label={t.agentMap.clearSelection}
                className="p-1.5 rounded text-[#9C9CA8] hover:text-[#F2F2F5] hover:bg-[#23232C] transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </motion.button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence mode="wait" initial={false}>
      {!selectedSession ? (
        /* Level 1: Session Overview (View & Select real conversations only) */
        <motion.div
          key="agent-map-overview"
          {...getViewMotion(prefersReducedMotion)}
          data-testid="agent-map-session-overview"
          className="flex-1 min-w-0 min-h-0 overflow-y-auto bg-[#0B0B0D] p-4 sm:p-6"
        >
          <div className="max-w-[1440px] w-full min-w-0 mx-auto">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-3">
              {(overviewGraph?.nodes || []).map((node, idx) => {
                const conv = conversations.find((c) => c.id === node.refId);
                const meta = overviewMetaById.get(node.refId) || {
                  agents: 0,
                  subagents: 0,
                  conns: 0,
                };
                const msgCount = conv?.messages.length || 0;
                const orderLabel = tf(t.agentMap.overviewSessionOrder, {
                  index: node.displayIndex || 1,
                });
                const headingText = `${orderLabel} — ${node.title}`;

                return (
                  <motion.div
                    key={node.nodeId}
                    {...getListItemMotion(prefersReducedMotion, idx)}
                    role="button"
                    tabIndex={0}
                    data-graph-node={node.nodeId}
                    data-node-kind="session"
                    data-conversation-id={node.refId}
                    aria-label={headingText}
                    onClick={() => setSelectedSessionId(node.refId)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.code === 'Space') {
                        e.preventDefault();
                        setSelectedSessionId(node.refId);
                      }
                    }}
                    className={`group rounded-lg bg-[#141418] hover:bg-[#191920] border p-3.5 flex flex-col justify-between gap-3 transition-[border-color,background-color,transform] duration-150 motion-safe:hover:-translate-y-0.5 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5CE0D2] min-w-0 ${
                      node.isActiveTab
                        ? 'border-[#FF7A1A]/55 hover:border-[#FF7A1A]/80'
                        : 'border-[#262630] hover:border-[#3A3A4A]'
                    }`}
                  >
                    <div className="space-y-2 min-w-0">
                      <div className="flex items-start justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <Terminal
                            className={`w-3.5 h-3.5 shrink-0 ${
                              node.runtimeStatus === 'running'
                                ? 'text-[#FF7A1A]'
                                : node.runtimeStatus === 'error'
                                  ? 'text-[#F87171]'
                                  : node.runtimeStatus === 'awaiting-permission'
                                    ? 'text-[#FBBF24]'
                                    : 'text-[#20B8A8]'
                            }`}
                          />
                          <h2
                            title={headingText}
                            className="text-xs font-semibold text-[#F2F2F5] truncate"
                          >
                            <span className="font-mono text-[#9C9CA8] font-medium">
                              {orderLabel}
                            </span>
                            <span className="text-[#6E6E7C] mx-1">—</span>
                            <span>{node.title}</span>
                          </h2>
                        </div>
                        {renderSessionStatusBadge(node.runtimeStatus)}
                      </div>

                      <p className="text-[11px] text-[#9C9CA8] line-clamp-2 leading-snug min-h-[30px]">
                        {node.subtitle}
                      </p>
                    </div>

                    <div className="pt-2.5 border-t border-[#262630]/80 flex items-center justify-between gap-2 text-[10px] font-mono text-[#6E6E7C]">
                      <span className="truncate">
                        {tf(t.agentMap.overviewCardMessages, { count: msgCount })} ·{' '}
                        {tf(t.agentMap.sessionWorkspaceMeta, meta)}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          selectConversation(node.refId);
                          setActiveTab('chat');
                        }}
                        title={t.agentMap.contextOpenChat}
                        aria-label={`${t.agentMap.contextOpenChat}: ${node.title}`}
                        className="p-1 rounded text-[#9C9CA8] hover:text-[#20B8A8] hover:bg-[#1B1B22] transition-colors cursor-pointer shrink-0"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          </div>
        </motion.div>
      ) : (
        /* Level 2: Isolated Session Workspace Graph Canvas */
        <motion.div
          key={`agent-map-workspace-${selectedSession.id}`}
          {...getViewMotion(prefersReducedMotion)}
          ref={setCanvasNodeRef}
          data-testid="agent-graph-canvas"
          onPointerDown={handleCanvasPointerDown}
          onContextMenu={handleCanvasContextMenu}
          className={`relative flex-1 min-w-0 min-h-0 overflow-hidden bg-[#0B0B0D] ${
            isPanning
              ? 'cursor-grabbing'
              : spacePressed
                ? 'cursor-grab active:cursor-grabbing'
                : connectSourceNodeId
                  ? 'cursor-crosshair'
                  : 'cursor-grab'
          }`}
          style={{
            backgroundImage: 'radial-gradient(circle, rgba(255,255,255,0.08) 1px, transparent 1px)',
            backgroundSize: `${Math.max(8, gridPixelStep)}px ${Math.max(8, gridPixelStep)}px`,
            backgroundPosition: `${viewport.x}px ${viewport.y}px`,
          }}
        >
        {/* World Transform Layer (Strict Layer Order: 1 Background -> 2 Workflow -> 3 Runtime -> 4 Nodes -> 5 Selection/Feedback) */}
        <div
          style={{
            transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
            transformOrigin: '0 0',
          }}
          className="absolute inset-0 pointer-events-none"
        >
          {/* Layer 2: Workflow Connections (solid orthogonal 90-degree violet/amber paths) */}
          <svg
            data-testid="layer-workflow-edges"
            className="overflow-visible absolute top-0 left-0 pointer-events-auto z-10"
            width="1"
            height="1"
          >
            <defs>
              <marker
                id="arrow-workflow"
                viewBox="0 0 10 10"
                refX="10"
                refY="5"
                markerUnits="userSpaceOnUse"
                markerWidth="10"
                markerHeight="10"
                orient="auto"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#8B78E6" />
              </marker>
              <marker
                id="arrow-workflow-hover"
                viewBox="0 0 10 10"
                refX="10"
                refY="5"
                markerUnits="userSpaceOnUse"
                markerWidth="10"
                markerHeight="10"
                orient="auto"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#C4B5FD" />
              </marker>
              <marker
                id="arrow-workflow-conflict"
                viewBox="0 0 10 10"
                refX="10"
                refY="5"
                markerUnits="userSpaceOnUse"
                markerWidth="10"
                markerHeight="10"
                orient="auto"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#F59E0B" />
              </marker>
            </defs>

            <AnimatePresence initial={false}>
              {workflowEdges.map((conn) => {
                const routed = routedGraph.edges[conn.id];
                if (!routed) return null;
                const d = routed.svgPath;
                const isHovered = hoveredEdgeId === conn.id;
                const isSelectedEdge = selectedEdgeId === conn.id;
                const isConflict = !isDraggingNodes && routed.hasConflict;
                const isRecentlyCreated = recentlyCreatedEdgeIdsRef.current.has(conn.id);
                const srcStepStatus = activeWorkflowRun?.steps[conn.sourceNodeId]?.status;
                const dstStepStatus = activeWorkflowRun?.steps[conn.targetNodeId]?.status;
                const isEdgeFlowActive =
                  srcStepStatus === 'completed' &&
                  (dstStepStatus === 'running' ||
                    dstStepStatus === 'completed' ||
                    dstStepStatus === 'awaiting-review');
                const strokeColor = isConflict
                  ? '#F59E0B'
                  : isHovered || isSelectedEdge
                    ? '#C4B5FD'
                    : isEdgeFlowActive
                      ? '#20B8A8'
                      : conn.reviewGate
                        ? '#F59E0B'
                        : '#8B78E6';
                const markerId = isConflict
                  ? 'url(#arrow-workflow-conflict)'
                  : isHovered || isSelectedEdge
                    ? 'url(#arrow-workflow-hover)'
                    : 'url(#arrow-workflow)';

                return (
                  <motion.g
                    key={conn.id}
                    data-workflow-edge={conn.id}
                    data-source-node={conn.sourceNodeId}
                    data-target-node={conn.targetNodeId}
                    data-source-side={routed.sourceSide}
                    data-target-side={routed.targetSide}
                    data-has-conflict={isConflict ? 'true' : 'false'}
                    initial={prefersReducedMotion ? false : { opacity: 0.35 }}
                    animate={{ opacity: 1 }}
                    exit={
                      prefersReducedMotion
                        ? { opacity: 0 }
                        : { opacity: 0, transition: { duration: MOTION_DURATION.fast, ease: EASE_SETTLE } }
                    }
                    onMouseEnter={() => setHoveredEdgeId(conn.id)}
                    onMouseLeave={() =>
                      setHoveredEdgeId((prev) => (prev === conn.id ? null : prev))
                    }
                  >
                    <path
                      d={d}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={16}
                      strokeLinejoin="miter"
                      className="cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        clearConnectSource();
                        setSelectedNodeIds([]);
                        setSelectedEdgeId(conn.id);
                        setEditConnLabel(conn.label || '');
                        setEditConnType(conn.type || 'dependency');
                        setEditConnReviewGate(Boolean(conn.reviewGate));
                        setEditConnHandoffTemplate(conn.handoffTemplate || '');
                        setEditingConnection(conn);
                      }}
                    />
                    {(isHovered || isSelectedEdge || isConflict || isEdgeFlowActive) && (
                      <path
                        d={d}
                        fill="none"
                        stroke={isConflict ? '#F59E0B' : isEdgeFlowActive ? '#20B8A8' : '#8B78E6'}
                        strokeOpacity={isConflict ? 0.25 : 0.28}
                        strokeWidth={6}
                        strokeLinejoin="miter"
                        className="pointer-events-none"
                      />
                    )}
                    <WorkflowEdgePath
                      d={d}
                      strokeColor={strokeColor}
                      strokeWidth={isHovered || isSelectedEdge ? 2.5 : 2}
                      isConflict={isConflict}
                      markerId={markerId}
                      isNew={isRecentlyCreated}
                      reduced={Boolean(prefersReducedMotion)}
                    />
                  </motion.g>
                );
              })}
            </AnimatePresence>
          </svg>

          {/* Layer 3: Observed Native Runtime Connections (dashed orange orthogonal 90-degree paths) */}
          <svg
            data-testid="layer-runtime-edges"
            className="overflow-visible absolute top-0 left-0 pointer-events-none z-20"
            width="1"
            height="1"
          >
            <defs>
              <marker
                id="arrow-runtime"
                viewBox="0 0 10 10"
                refX="10"
                refY="5"
                markerUnits="userSpaceOnUse"
                markerWidth="10"
                markerHeight="10"
                orient="auto"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#FF7A1A" />
              </marker>
            </defs>

            {runtimeEdges.map((edge) => {
              const routed = routedGraph.edges[edge.id];
              if (!routed) return null;
              return (
                <motion.path
                  key={edge.id}
                  data-runtime-edge={edge.id}
                  data-source-side={routed.sourceSide}
                  data-target-side={routed.targetSide}
                  d={routed.svgPath}
                  fill="none"
                  stroke="#FF7A1A"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  strokeLinejoin="miter"
                  markerEnd="url(#arrow-runtime)"
                  initial={prefersReducedMotion ? { opacity: 0.9 } : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast }}
                />
              );
            })}
          </svg>

          {/* Interactive Workflow Edge Labels (above edges, below nodes so they never cover a node box) */}
          <div className="absolute inset-0 pointer-events-none z-20">
            <AnimatePresence initial={false}>
              {workflowEdges.map((conn) => {
                const routed = routedGraph.edges[conn.id];
                if (!routed) return null;
                const isHovered = hoveredEdgeId === conn.id;
                const isSelectedEdge = selectedEdgeId === conn.id;
                const isConflict = !isDraggingNodes && routed.hasConflict;
                const showLabel =
                  Boolean(conn.label) || Boolean(conn.reviewGate) || isHovered || isSelectedEdge || isConflict;
                if (!showLabel) return null;

                return (
                  <motion.button
                    key={`lbl-${conn.id}`}
                    type="button"
                    data-graph-edge-label={conn.id}
                    onMouseEnter={() => setHoveredEdgeId(conn.id)}
                    onMouseLeave={() =>
                      setHoveredEdgeId((prev) => (prev === conn.id ? null : prev))
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      clearConnectSource();
                      setSelectedNodeIds([]);
                      setSelectedEdgeId(conn.id);
                      setEditConnLabel(conn.label || '');
                      setEditConnType(conn.type || 'dependency');
                      setEditConnReviewGate(Boolean(conn.reviewGate));
                      setEditConnHandoffTemplate(conn.handoffTemplate || '');
                      setEditingConnection(conn);
                    }}
                    initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: isHovered && !prefersReducedMotion ? 1.04 : 1 }}
                    exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
                    transition={{
                      duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.micro,
                      ease: EASE_SETTLE,
                    }}
                    style={{
                      left: `${routed.labelPoint.x}px`,
                      top: `${routed.labelPoint.y}px`,
                      x: '-50%',
                      y: '-50%',
                    }}
                    className={`pointer-events-auto absolute inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono shadow cursor-pointer max-w-[180px] truncate transition-colors duration-150 ${
                      isConflict
                        ? 'bg-[#2B1F11] border border-[#F59E0B] text-[#FCD34D]'
                        : isHovered || isSelectedEdge
                          ? 'bg-[#211E30] border border-[#C4B5FD] text-[#F2F2F5]'
                          : 'bg-[#141418]/95 hover:bg-[#1B1B22] border border-[#8B78E6]/60 text-[#D6CEFB]'
                    }`}
                  >
                    {isConflict && <AlertTriangle className="w-2.5 h-2.5 shrink-0 text-[#F59E0B]" />}
                    <span className="truncate">
                      {conn.label || t.agentMap.badgeWorkflowEdge}
                      {conn.reviewGate ? ` · ${t.agentMap.reviewGateBadge}` : ''}
                    </span>
                  </motion.button>
                );
              })}
            </AnimatePresence>
          </div>

          {/* Layer 4: Rectangular Node Boxes (compact inline table, Tab/Arrow focusable, ZERO FocusPopup on click) */}
          <div data-testid="layer-nodes" className="absolute inset-0 pointer-events-none z-30">
            {renderedNodes.map((node) => {
              const isSelected = selectedNodeIds.includes(node.nodeId);
              const isConnectSource = connectSourceNodeId === node.nodeId;
              const matchedAgent =
                node.kind === 'agent'
                  ? customAgents.find((a) => a.id === node.refId)
                  : undefined;
              const compiledStep = compiledWorkflowPlan?.stepById[node.nodeId];
              const stepRuntime = activeWorkflowRun?.steps[node.nodeId];

              const borderClass = isConnectSource
                ? 'border-[#FF7A1A] ring-2 ring-[#FF7A1A]/60 shadow-[0_0_24px_rgba(255,122,26,0.24)]'
                : isSelected
                  ? 'border-[#8B78E6] ring-2 ring-[#8B78E6]/45 shadow-[0_0_20px_rgba(139,120,230,0.18)]'
                  : stepRuntime?.status === 'running'
                    ? 'border-[#FF7A1A] ring-1 ring-[#FF7A1A]/40'
                    : stepRuntime?.status === 'awaiting-review' || stepRuntime?.status === 'awaiting-permission'
                      ? 'border-[#F59E0B] ring-1 ring-[#F59E0B]/40'
                      : stepRuntime?.status === 'completed'
                        ? 'border-[#20B8A8] hover:border-[#38D0C0]'
                        : stepRuntime?.status === 'failed'
                          ? 'border-[#EF4444] ring-1 ring-[#EF4444]/40'
                          : node.kind === 'session'
                            ? node.runtimeStatus === 'running'
                              ? 'border-[#FF7A1A]/80 hover:border-[#FF7A1A]'
                              : node.runtimeStatus === 'idle'
                                ? 'border-[#20B8A8]/55 hover:border-[#20B8A8]'
                                : 'border-[#262630] hover:border-[#3E3E4E]'
                            : node.kind === 'subagent' || node.kind === 'teammate'
                              ? 'border-[#FF7A1A]/75 border-dashed hover:border-[#FF7A1A]'
                              : node.enabled
                                ? 'border-[#20B8A8]/50 hover:border-[#20B8A8]/85'
                                : 'border-[#262630] hover:border-[#3E3E4E]';

              const wavePrefix = compiledStep ? `W${compiledStep.waveIndex + 1}` : '';
              const kindCellText =
                node.kind === 'session'
                  ? t.agentMap.nodeKindSession
                  : node.kind === 'subagent'
                    ? t.agentMap.nodeKindSubagent
                    : node.kind === 'teammate'
                      ? t.agentMap.nodeKindTeammate
                      : `${t.agentMap.nodeKindAgent} (${node.scope || 'project'})${wavePrefix ? ` · ${wavePrefix}` : ''}${
                          compiledStep?.requiresReviewGate ? ` · ${t.agentMap.reviewGateBadge}` : ''
                        }`;

              const workflowStatusLabel = stepRuntime
                ? stepRuntime.status === 'running'
                  ? t.agentMap.workflowStepRunning
                  : stepRuntime.status === 'awaiting-review'
                    ? t.agentMap.workflowStepAwaitingReview
                    : stepRuntime.status === 'awaiting-permission'
                      ? t.agentMap.workflowStepAwaitingPermission
                      : stepRuntime.status === 'completed'
                        ? t.agentMap.workflowStepCompleted
                        : stepRuntime.status === 'failed'
                          ? t.agentMap.workflowStepFailed
                          : stepRuntime.status === 'blocked'
                            ? t.agentMap.workflowStepBlocked
                            : stepRuntime.status === 'stopped'
                              ? t.agentMap.workflowStepStopped
                              : t.agentMap.workflowStepPending
                : null;

              const statusCellText = workflowStatusLabel
                ? `${workflowStatusLabel}${stepRuntime?.toolCount ? ` · ${stepRuntime.toolCount} tools` : ''}`
                : node.kind === 'session'
                  ? node.runtimeStatus === 'running'
                    ? t.agentMap.badgeRunning
                    : node.runtimeStatus === 'awaiting-permission'
                      ? t.agentMap.badgeAwaitingPermission
                      : node.runtimeStatus === 'idle'
                        ? t.agentMap.badgeIdle
                        : node.runtimeStatus === 'error'
                          ? t.agentMap.badgeError
                          : t.topbar.activityOffline
                  : node.kind === 'subagent'
                    ? `${
                        node.subagentStatus === 'running'
                          ? t.agentMap.badgeRunning
                          : t.agentMap.badgeCompleted
                      } · ${t.agentMap.badgeRuntimeObserved}`
                    : node.kind === 'teammate'
                      ? `${
                          node.teammateStatus === 'running'
                            ? t.agentMap.badgeRunning
                            : node.teammateStatus === 'error'
                              ? t.agentMap.badgeError
                              : node.teammateStatus === 'completed'
                                ? t.agentMap.badgeCompleted
                                : t.agentMap.badgeIdle
                        } · ${t.agentMap.badgeRuntimeObserved}`
                      : `${node.enabled ? t.agentMap.badgeEnabled : t.agentMap.badgeDisabled} · ${t.agentMap.badgeProfileAvailable}`;

              return (
                <div
                  key={node.nodeId}
                  ref={(el) => {
                    if (el) nodeElementRefs.current.set(node.nodeId, el);
                    else nodeElementRefs.current.delete(node.nodeId);
                  }}
                  tabIndex={0}
                  role="button"
                  aria-label={`${node.title} — ${kindCellText} — ${statusCellText}`}
                  aria-pressed={isSelected || isConnectSource}
                  data-graph-node={node.nodeId}
                  data-node-kind={node.kind}
                  data-workflow-status={stepRuntime?.status || ''}
                  data-connect-source={isConnectSource ? 'true' : 'false'}
                  data-connect-target={connectCandidateValidity.get(node.nodeId)}
                  onFocus={() => setFocusedNodeId(node.nodeId)}
                  onPointerDown={(e) => handleNodePointerDown(e, node)}
                  style={{
                    left: `${node.x}px`,
                    top: `${node.y}px`,
                    width: `${node.width}px`,
                    height: `${node.height}px`,
                  }}
                  className={`pointer-events-auto absolute rounded-md bg-[#141418] border ${borderClass} flex flex-col overflow-hidden shadow-lg transition-[border-color,box-shadow,background-color] duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5CE0D2] ${
                    connectSourceNodeId && !isConnectSource ? 'cursor-crosshair' : 'cursor-move'
                  }`}
                >
                  {/* Node Header: Icon + Name + Compact Status Badge / Toggle */}
                  <div className="px-2.5 py-1.5 bg-[#18181F] border-b border-[#262630] flex items-center justify-between gap-1.5 min-w-0 shrink-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {node.kind === 'session' ? (
                        <Terminal
                          className={`w-3.5 h-3.5 shrink-0 ${
                            node.runtimeStatus === 'running'
                              ? 'text-[#FF7A1A]'
                              : node.runtimeStatus === 'error'
                                ? 'text-[#F87171]'
                                : node.runtimeStatus === 'awaiting-permission'
                                  ? 'text-[#FBBF24]'
                                  : 'text-[#20B8A8]'
                          }`}
                        />
                      ) : node.kind === 'subagent' ? (
                        <Activity
                          className={`w-3.5 h-3.5 shrink-0 ${
                            node.subagentStatus === 'running'
                              ? 'text-[#FF7A1A]'
                              : 'text-[#20B8A8]'
                          }`}
                        />
                      ) : node.kind === 'teammate' ? (
                        <Users
                          className={`w-3.5 h-3.5 shrink-0 ${
                            node.teammateStatus === 'running'
                              ? 'text-[#FF7A1A]'
                              : node.teammateStatus === 'error'
                                ? 'text-[#F87171]'
                                : 'text-[#20B8A8]'
                          }`}
                        />
                      ) : (
                        <Bot className="w-3.5 h-3.5 shrink-0 text-[#8B78E6]" />
                      )}
                      <span
                        title={node.title}
                        className="text-[11px] font-semibold text-[#F2F2F5] font-mono truncate"
                      >
                        {node.title}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {!isConnectSource && (
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (connectSourceNodeId && connectSourceNodeId !== node.nodeId) {
                              void createDirectWorkflowConnection(connectSourceNodeId, node.nodeId);
                            } else {
                              setConnectSourceNodeId(node.nodeId);
                              setConnectSourceOrigin('mouse');
                              setSelectedNodeIds([node.nodeId]);
                            }
                          }}
                          title={language === 'en' ? 'Connect workflow' : 'Hubungkan koneksi'}
                          aria-label={language === 'en' ? `Connect from ${node.title}` : `Hubungkan dari ${node.title}`}
                          className="p-0.5 rounded text-[#6E6E7C] hover:text-[#FF7A1A] hover:bg-[#262630] transition-colors cursor-pointer"
                        >
                          <Link2 className="w-3 h-3" />
                        </button>
                      )}
                      {isConnectSource ? (
                        <span className="px-1.5 py-0.5 rounded bg-[#FF7A1A]/20 border border-[#FF7A1A]/60 text-[9px] font-mono font-semibold text-[#FF9A4D] shrink-0">
                          {t.agentMap.connectSourceBadge}
                        </span>
                      ) : node.kind === 'session' ? (
                        renderSessionStatusBadge(node.runtimeStatus)
                      ) : node.kind === 'subagent' ? (
                        node.subagentStatus === 'running' ? (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono bg-[#FF7A1A]/15 text-[#FF7A1A] shrink-0">
                            <ConnectionStatusDot sizeClass="w-1.5 h-1.5" status="running" />
                            <span>{t.agentMap.badgeRunning}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono bg-[#20B8A8]/15 text-[#5CE0D2] shrink-0">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#20B8A8] shrink-0" />
                            <span>{t.agentMap.badgeCompleted}</span>
                          </span>
                        )
                      ) : node.kind === 'teammate' ? (
                        <span className="inline-flex items-center gap-1 text-[9px] font-mono text-[#5CE0D2] shrink-0">
                          {node.teammateStatus === 'running' && (
                            <ConnectionStatusDot sizeClass="w-1.5 h-1.5" status="running" />
                          )}
                          <span>
                            {node.teammateStatus === 'running'
                              ? t.agentMap.badgeRunning
                              : node.teammateStatus === 'completed'
                                ? t.agentMap.badgeCompleted
                                : t.agentMap.badgeIdle}
                          </span>
                        </span>
                      ) : matchedAgent ? (
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            void toggleAgentEnabled(matchedAgent);
                          }}
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono shrink-0 border transition-colors duration-150 cursor-pointer ${
                            matchedAgent.enabled
                              ? 'bg-[#20B8A8]/15 border-[#20B8A8]/40 text-[#5CE0D2] hover:bg-[#20B8A8]/25'
                              : 'bg-[#1B1B22] border-[#262630] text-[#6E6E7C] hover:text-[#9C9CA8]'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              matchedAgent.enabled ? 'bg-[#20B8A8]' : 'bg-[#6E6E7C]'
                            }`}
                          />
                          <span>
                            {matchedAgent.enabled ? t.agentMap.badgeEnabled : t.agentMap.badgeDisabled}
                          </span>
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {/* Compact Structured Info Table (replaces FocusPopup on click) */}
                  <div className="flex-1 min-h-0 px-2.5 py-1.5 flex flex-col justify-center">
                    <table className="w-full table-fixed border-collapse text-[10px] leading-tight">
                      <tbody className="divide-y divide-[#23232D]">
                        <tr>
                          <th
                            scope="row"
                            className="w-[52px] py-1 pr-2 text-left font-medium text-[#6E6E7C] font-mono"
                          >
                            {t.agentMap.tableColKind}
                          </th>
                          <td
                            title={kindCellText}
                            className="py-1 text-[#C8C8D4] font-mono truncate"
                          >
                            {kindCellText}
                          </td>
                        </tr>
                        <tr>
                          <th
                            scope="row"
                            className="w-[52px] py-1 pr-2 text-left font-medium text-[#6E6E7C] font-mono"
                          >
                            {t.agentMap.tableColStatus}
                          </th>
                          <td
                            title={statusCellText}
                            className="py-1 text-[#C8C8D4] font-mono truncate"
                          >
                            {statusCellText}
                          </td>
                        </tr>
                        <tr>
                          <th
                            scope="row"
                            className="w-[52px] py-1 pr-2 text-left font-medium text-[#6E6E7C] font-mono"
                          >
                            {t.agentMap.tableColRole}
                          </th>
                          <td
                            title={stepRuntime?.stageLabel || node.subtitle}
                            className="py-1 text-[#9C9CA8] truncate"
                          >
                            {stepRuntime?.errorText || stepRuntime?.stageLabel || node.subtitle || '—'}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Layer 5: Selection & Connect-Source Interaction Feedback Overlay */}
          <div data-testid="layer-feedback" className="absolute inset-0 pointer-events-none z-40">
            {connectSourceNodeId && (() => {
              const srcNode = nodeMap.get(connectSourceNodeId);
              if (!srcNode || prefersReducedMotion) return null;
              return (
                <motion.div
                  aria-hidden="true"
                  animate={{ opacity: [0.35, 0.9, 0.35] }}
                  transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
                  style={{
                    left: `${srcNode.x - 4}px`,
                    top: `${srcNode.y - 4}px`,
                    width: `${srcNode.width + 8}px`,
                    height: `${srcNode.height + 8}px`,
                  }}
                  className="pointer-events-none absolute rounded-lg border-2 border-[#FF7A1A]/80"
                />
              );
            })()}
          </div>
        </div>

        {/* Non-blocking Keyboard Nudge Δx/Δy HUD */}
        <AnimatePresence>
          {nudgeHud && (
            <motion.div
              key="nudge-hud"
              data-testid="graph-nudge-hud"
              data-graph-hud="true"
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
              transition={{ duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.micro }}
              className="pointer-events-none absolute bottom-11 right-3 z-30 px-2.5 py-1 rounded-md bg-[#141418]/95 border border-[#8B78E6]/60 text-[11px] font-mono text-[#D6CEFB] shadow-lg"
            >
              {tf(t.agentMap.nudgeHud, {
                dx: `${nudgeHud.dx >= 0 ? '+' : ''}${nudgeHud.dx}`,
                dy: `${nudgeHud.dy >= 0 ? '+' : ''}${nudgeHud.dy}`,
                x: nudgeHud.x,
                y: nudgeHud.y,
              })}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Toggleable Keyboard Shortcut Help Popover (NOT a permanent sidebar) */}
        <AnimatePresence>
          {shortcutHelpOpen && (
            <motion.div
              key="shortcut-help-popover"
              data-testid="agent-map-shortcut-help"
              data-graph-hud="true"
              {...getPopoverMotion(prefersReducedMotion, -6)}
              className="absolute top-3 right-3 z-40 w-[340px] max-w-[calc(100%-24px)] rounded-xl bg-[#141418]/95 border border-[#2C2C38] shadow-2xl p-3.5 text-xs space-y-3 backdrop-blur-sm"
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#262630]">
                <span className="font-semibold text-[#F2F2F5] flex items-center gap-1.5">
                  <HelpCircle className="w-3.5 h-3.5 text-[#8B78E6]" />
                  <span>{t.agentMap.shortcutHelpTitle}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setShortcutHelpOpen(false)}
                  aria-label={t.common.close}
                  className="p-1 rounded text-[#9C9CA8] hover:text-[#F2F2F5] hover:bg-[#1B1B22] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="space-y-2.5 text-[11px]">
                <div className="space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-[#6E6E7C] font-semibold">
                    {t.agentMap.shortcutGroupMove}
                  </div>
                  <div className="flex justify-between gap-2 text-[#9C9CA8]">
                    <span>{t.agentMap.shortcutItemArrows}</span>
                    <kbd className="font-mono text-[#F2F2F5] bg-[#1B1B22] px-1.5 py-0.5 rounded border border-[#262630] shrink-0">
                      ↑ ↓ ← →
                    </kbd>
                  </div>
                  <div className="flex justify-between gap-2 text-[#9C9CA8]">
                    <span>{t.agentMap.shortcutItemShiftArrows}</span>
                    <kbd className="font-mono text-[#F2F2F5] bg-[#1B1B22] px-1.5 py-0.5 rounded border border-[#262630] shrink-0">
                      Shift+Arrows
                    </kbd>
                  </div>
                  <div className="flex justify-between gap-2 text-[#9C9CA8]">
                    <span>{t.agentMap.shortcutItemAltArrows}</span>
                    <kbd className="font-mono text-[#F2F2F5] bg-[#1B1B22] px-1.5 py-0.5 rounded border border-[#262630] shrink-0">
                      Alt+Arrows
                    </kbd>
                  </div>
                  <div className="flex justify-between gap-2 text-[#9C9CA8]">
                    <span>{t.agentMap.shortcutItemZoom}</span>
                    <kbd className="font-mono text-[#F2F2F5] bg-[#1B1B22] px-1.5 py-0.5 rounded border border-[#262630] shrink-0">
                      + / - / 0
                    </kbd>
                  </div>
                </div>

                <div className="space-y-1 pt-1 border-t border-[#262630]/80">
                  <div className="text-[10px] uppercase tracking-wider text-[#6E6E7C] font-semibold">
                    {t.agentMap.shortcutGroupNav}
                  </div>
                  <div className="flex justify-between gap-2 text-[#9C9CA8]">
                    <span>{t.agentMap.shortcutItemTab}</span>
                    <kbd className="font-mono text-[#F2F2F5] bg-[#1B1B22] px-1.5 py-0.5 rounded border border-[#262630] shrink-0">
                      Tab / Shift+Tab
                    </kbd>
                  </div>
                  <div className="flex justify-between gap-2 text-[#9C9CA8]">
                    <span>{t.agentMap.shortcutItemEnter}</span>
                    <kbd className="font-mono text-[#F2F2F5] bg-[#1B1B22] px-1.5 py-0.5 rounded border border-[#262630] shrink-0">
                      Enter
                    </kbd>
                  </div>
                  <div className="flex justify-between gap-2 text-[#9C9CA8]">
                    <span>{t.agentMap.shortcutItemSpace}</span>
                    <kbd className="font-mono text-[#F2F2F5] bg-[#1B1B22] px-1.5 py-0.5 rounded border border-[#262630] shrink-0">
                      Space
                    </kbd>
                  </div>
                  <div className="flex justify-between gap-2 text-[#9C9CA8]">
                    <span>{t.agentMap.shortcutItemSelectAll}</span>
                    <kbd className="font-mono text-[#F2F2F5] bg-[#1B1B22] px-1.5 py-0.5 rounded border border-[#262630] shrink-0">
                      {modKeyLabel}+A / Esc
                    </kbd>
                  </div>
                </div>

                <div className="space-y-1 pt-1 border-t border-[#262630]/80">
                  <div className="text-[10px] uppercase tracking-wider text-[#6E6E7C] font-semibold">
                    {t.agentMap.shortcutGroupEdit}
                  </div>
                  <div className="flex justify-between gap-2 text-[#9C9CA8]">
                    <span>{t.agentMap.shortcutItemClipboard}</span>
                    <kbd className="font-mono text-[#F2F2F5] bg-[#1B1B22] px-1.5 py-0.5 rounded border border-[#262630] shrink-0">
                      {modKeyLabel}+C/X/V/D
                    </kbd>
                  </div>
                  <div className="flex justify-between gap-2 text-[#9C9CA8]">
                    <span>{t.agentMap.shortcutItemUndoRedo}</span>
                    <kbd className="font-mono text-[#F2F2F5] bg-[#1B1B22] px-1.5 py-0.5 rounded border border-[#262630] shrink-0">
                      {modKeyLabel}+Z / Shift+Z
                    </kbd>
                  </div>
                  <div className="flex justify-between gap-2 text-[#9C9CA8]">
                    <span>{t.agentMap.shortcutItemSaveDelete}</span>
                    <kbd className="font-mono text-[#F2F2F5] bg-[#1B1B22] px-1.5 py-0.5 rounded border border-[#262630] shrink-0">
                      {modKeyLabel}+S / Del / Backspace
                    </kbd>
                  </div>
                  <div className="flex justify-between gap-2 text-[#9C9CA8]">
                    <span>{t.agentMap.shortcutItemHelp}</span>
                    <kbd className="font-mono text-[#F2F2F5] bg-[#1B1B22] px-1.5 py-0.5 rounded border border-[#262630] shrink-0">
                      ?
                    </kbd>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Animated Contextual Right-Click Menu (STRICTLY NO FocusPopup entry) */}
        <AnimatePresence>
          {contextMenu && (
            <motion.div
              data-graph-context-menu="true"
              role="menu"
              {...getPopoverMotion(prefersReducedMotion, -4)}
              style={{ left: `${contextMenu.clientX}px`, top: `${contextMenu.clientY}px` }}
              className="absolute z-40 w-52 rounded-lg bg-[#141418] border border-[#2C2C38] shadow-2xl p-1.5 text-xs"
            >
              {(() => {
                const ctxNode = contextMenu.nodeId ? nodeMap.get(contextMenu.nodeId) : null;
                if (!ctxNode) {
                  return (
                    <>
                      {selectedSession && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const { worldX, worldY } = contextMenu;
                              setContextMenu(null);
                              void pasteAgentsFromClipboard(
                                undefined,
                                { x: worldX, y: worldY },
                                selectedSession.id
                              ).then((created) => {
                                if (created.length > 0) {
                                  setSelectedNodeIds(created.map((a) => agentNodeId(a.id)));
                                }
                              });
                            }}
                            className="w-full px-2.5 py-1.5 rounded flex items-center gap-2 text-left text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer"
                          >
                            <ClipboardPaste className="w-3.5 h-3.5 text-[#9C9CA8]" />
                            <span>{t.agentMap.contextPasteHere}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setContextMenu(null);
                              setAddMode('create');
                              setCreateOpen(true);
                            }}
                            className="w-full px-2.5 py-1.5 rounded flex items-center gap-2 text-left text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5 text-[#FF7A1A]" />
                            <span>{t.agentMap.contextAddAgentHere}</span>
                          </button>
                          <div className="my-1 border-t border-[#262630]" />
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setContextMenu(null);
                          handleFitView();
                        }}
                        className="w-full px-2.5 py-1.5 rounded flex items-center gap-2 text-left text-[#9C9CA8] hover:text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                        <span>{t.agentMap.fitView}</span>
                      </button>
                      {selectedSession && (
                        <button
                          type="button"
                          onClick={() => {
                            setContextMenu(null);
                            handleResetLayout();
                          }}
                          className="w-full px-2.5 py-1.5 rounded flex items-center gap-2 text-left text-[#9C9CA8] hover:text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>{t.agentMap.resetLayout}</span>
                        </button>
                      )}
                      {selectedSession && agentMapCanUndo && (
                        <button
                          type="button"
                          onClick={() => {
                            setContextMenu(null);
                            void undoAgentMap();
                          }}
                          className="w-full px-2.5 py-1.5 rounded flex items-center gap-2 text-left text-[#9C9CA8] hover:text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer"
                        >
                          <Undo2 className="w-3.5 h-3.5" />
                          <span>{t.agentMap.undoAction}</span>
                        </button>
                      )}
                    </>
                  );
                }

                // Level 2 Workspace Node Context Menu (NO Connect menu entry, NO FocusPopup entry)
                const ctxAgent =
                  ctxNode.kind === 'agent'
                    ? customAgents.find((a) => a.id === ctxNode.refId)
                    : undefined;

                return (
                  <>
                    {ctxNode.kind === 'session' && (
                      <button
                        type="button"
                        onClick={() => {
                          setContextMenu(null);
                          selectConversation(ctxNode.refId);
                          setActiveTab('chat');
                        }}
                        className="w-full px-2.5 py-1.5 rounded flex items-center gap-2 text-left text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5 text-[#20B8A8]" />
                        <span>{t.agentMap.contextOpenChat}</span>
                      </button>
                    )}

                    {ctxAgent && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setContextMenu(null);
                            openEditAgentModal(ctxAgent);
                          }}
                          className="w-full px-2.5 py-1.5 rounded flex items-center gap-2 text-left text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5 text-[#8B78E6]" />
                          <span>{t.agentMap.editAgentAction}</span>
                        </button>
                        <div className="my-1 border-t border-[#262630]" />
                        <button
                          type="button"
                          onClick={() => {
                            setContextMenu(null);
                            void copySingleAgentToClipboard(ctxAgent);
                          }}
                          className="w-full px-2.5 py-1.5 rounded flex items-center gap-2 text-left text-[#9C9CA8] hover:text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>{t.common.copy}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setContextMenu(null);
                            void duplicateSelectedAgents([ctxAgent.id], selectedSession.id).then(
                              (dups) => {
                                if (dups.length > 0) {
                                  setSelectedNodeIds(dups.map((a) => agentNodeId(a.id)));
                                }
                              }
                            );
                          }}
                          className="w-full px-2.5 py-1.5 rounded flex items-center gap-2 text-left text-[#9C9CA8] hover:text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer"
                        >
                          <CopyPlus className="w-3.5 h-3.5" />
                          <span>{t.common.duplicate}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setContextMenu(null);
                            void toggleAgentEnabled(ctxAgent);
                          }}
                          className="w-full px-2.5 py-1.5 rounded flex items-center gap-2 text-left text-[#9C9CA8] hover:text-[#F2F2F5] hover:bg-[#1B1B22] transition-colors cursor-pointer"
                        >
                          <Bot className="w-3.5 h-3.5 text-[#20B8A8]" />
                          <span>{ctxAgent.enabled ? t.common.disable : t.common.enable}</span>
                        </button>
                      </>
                    )}

                    <div className="my-1 border-t border-[#262630]" />
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenu(null);
                        const agentIds = ctxAgent ? [ctxAgent.id] : [];
                        const nodeIds = [ctxNode.nodeId];
                        requestConfirmation({
                          title: t.agentMap.deleteSelectedConfirmTitle,
                          message: tf(t.agentMap.deleteSelectedConfirmMsg, {
                            agents: agentIds.length,
                            other: nodeIds.length - agentIds.length,
                          }),
                          confirmLabel: t.common.delete,
                          danger: true,
                          onConfirm: async () => {
                            await deleteSelectedGraphNodes(
                              agentIds,
                              nodeIds,
                              selectedSession.id
                            );
                            setSelectedNodeIds((prev) =>
                              prev.filter((id) => id !== ctxNode.nodeId)
                            );
                          },
                        });
                      }}
                      className="w-full px-2.5 py-1.5 rounded flex items-center gap-2 text-left text-[#FCA5A5] hover:bg-[#3A1919]/60 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t.common.delete}</span>
                    </button>
                  </>
                );
              })()}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Subtle Non-Blocking Canvas Footer Hint */}
        <div className="pointer-events-none absolute bottom-2 left-3 right-3 flex items-center justify-between gap-2 text-[10px] text-[#6E6E7C]">
          <span className="bg-[#141418]/90 border border-[#262630] rounded px-2 py-1 truncate">
            {t.agentMap.panZoomHint}
          </span>
          {runtimeEdges.length === 0 && (
            <span className="hidden md:inline bg-[#141418]/90 border border-[#262630] rounded px-2 py-1 truncate">
              {t.agentMap.noSubagentsHint}
            </span>
          )}
        </div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Add Agent Modal (Workspace Scoped: Create New OR Attach Available Profile) */}
      <Modal
        isOpen={createOpen && Boolean(selectedSession)}
        onClose={() => setCreateOpen(false)}
        title={t.agentMap.createAgentModalTitle}
        subtitle={t.agentMap.createAgentModalSub}
        footer={
          <>
            <MotionButton type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
              {t.common.cancel}
            </MotionButton>
            <MotionButton
              type="submit"
              form="create-agent-form"
              variant="primary"
              disabled={addMode === 'attach' && !attachAgentId}
            >
              {addMode === 'attach' ? t.agentMap.attachBtn : t.agentMap.createAgentBtn}
            </MotionButton>
          </>
        }
      >
        <form id="create-agent-form" onSubmit={handleCreateOrAttachAgent} className="space-y-3">
          <div className="grid grid-cols-2 gap-1 p-0.5 rounded-md bg-[#0B0B0D] border border-[#262630]">
            <button
              type="button"
              onClick={() => setAddMode('create')}
              className={`px-2.5 py-1.5 rounded text-xs font-medium transition-colors cursor-pointer ${
                addMode === 'create'
                  ? 'bg-[#1B1B22] text-[#F2F2F5] border border-[#343444]'
                  : 'text-[#9C9CA8] hover:text-[#F2F2F5]'
              }`}
            >
              {t.agentMap.addModeCreate}
            </button>
            <button
              type="button"
              onClick={() => setAddMode('attach')}
              className={`px-2.5 py-1.5 rounded text-xs font-medium transition-colors cursor-pointer ${
                addMode === 'attach'
                  ? 'bg-[#1B1B22] text-[#F2F2F5] border border-[#343444]'
                  : 'text-[#9C9CA8] hover:text-[#F2F2F5]'
              }`}
            >
              {t.agentMap.addModeAttach}
            </button>
          </div>

          {addMode === 'attach' ? (
            <div className="space-y-2">
              <label className="block text-[11px] text-[#9C9CA8]">
                {t.agentMap.attachSelectLabel}
              </label>
              {availableToAttachAgents.length === 0 ? (
                <p className="text-xs text-[#6E6E7C] bg-[#0B0B0D] border border-[#262630] rounded-md p-3">
                  {t.agentMap.noAvailableToAttach}
                </p>
              ) : (
                <select
                  value={attachAgentId}
                  onChange={(e) => setAttachAgentId(e.target.value)}
                  className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-3 py-2 text-xs text-[#F2F2F5] focus:outline-none focus:border-[#8B78E6]"
                >
                  {availableToAttachAgents.map((ag) => (
                    <option key={ag.id} value={ag.id}>
                      {ag.name} — {ag.description}
                    </option>
                  ))}
                </select>
              )}
            </div>
          ) : (
            <>
              <div>
                <label className="block text-[11px] text-[#9C9CA8] mb-1">
                  {t.agentMap.agentNameLabel}
                </label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="security-auditor"
                  className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-3 py-1.5 text-xs font-mono text-[#F2F2F5] focus:outline-none focus:border-[#8B78E6]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#9C9CA8] mb-1">
                  {t.agentMap.agentDescLabel}
                </label>
                <input
                  type="text"
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder={t.agentMap.createDescPlaceholder}
                  className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-3 py-1.5 text-xs text-[#F2F2F5] focus:outline-none focus:border-[#8B78E6]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#9C9CA8] mb-1">
                  {t.agentMap.agentInstructionsLabel}
                </label>
                <textarea
                  rows={4}
                  value={newInstructions}
                  onChange={(e) => setNewInstructions(e.target.value)}
                  className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-3 py-1.5 text-xs font-mono text-[#F2F2F5] focus:outline-none focus:border-[#8B78E6]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-[#9C9CA8] mb-1">
                    {t.agentMap.agentToolsLabel}
                  </label>
                  <input
                    type="text"
                    value={newTools}
                    onChange={(e) => setNewTools(e.target.value)}
                    className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 text-xs font-mono text-[#F2F2F5]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#9C9CA8] mb-1">
                    {t.agentMap.agentScopeLabel}
                  </label>
                  <select
                    value={newScope}
                    onChange={(e) => setNewScope(e.target.value === 'user' ? 'user' : 'project')}
                    className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 text-xs text-[#F2F2F5]"
                  >
                    <option value="project">{t.agentMap.scopeProject}</option>
                    <option value="user">{t.agentMap.scopeUser}</option>
                  </select>
                </div>
              </div>
            </>
          )}
        </form>
      </Modal>

      {/* Edit Custom Agent Modal (Single-agent CRUD only; never opened on plain node click; NO Bulk Edit) */}
      <Modal
        isOpen={Boolean(editingAgent)}
        onClose={() => setEditingAgent(null)}
        title={t.agentMap.editAgentModalTitle}
        subtitle={
          editingAgent
            ? tf(t.agentMap.editAgentModalSub, { name: editingAgent.name })
            : undefined
        }
        maxWidthClass="max-w-lg"
        footer={
          <>
            <MotionButton
              type="button"
              variant="danger"
              onClick={handleDeleteEditedAgentPermanent}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t.agentMap.deleteProfilePermanent}</span>
            </MotionButton>
            <MotionButton type="button" variant="ghost" onClick={() => setEditingAgent(null)}>
              {t.common.cancel}
            </MotionButton>
            <MotionButton type="submit" form="edit-agent-form" variant="primary">
              {t.agentMap.saveAgentChanges}
            </MotionButton>
          </>
        }
      >
        <form id="edit-agent-form" onSubmit={handleSaveEditedAgent} className="space-y-3 text-xs">
          <div>
            <label className="block text-[11px] text-[#9C9CA8] mb-1">
              {t.agentMap.agentDescLabel}
            </label>
            <input
              type="text"
              value={editAgentDesc}
              onChange={(e) => setEditAgentDesc(e.target.value)}
              className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-3 py-1.5 text-xs text-[#F2F2F5] focus:outline-none focus:border-[#8B78E6]"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#9C9CA8] mb-1">
              {t.agentMap.agentInstructionsLabel}
            </label>
            <textarea
              rows={5}
              value={editAgentInstructions}
              onChange={(e) => setEditAgentInstructions(e.target.value)}
              className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-3 py-1.5 text-xs font-mono text-[#F2F2F5] focus:outline-none focus:border-[#8B78E6]"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] text-[#9C9CA8] mb-1">
                {t.agentMap.agentToolsLabel}
              </label>
              <input
                type="text"
                value={editAgentTools}
                onChange={(e) => setEditAgentTools(e.target.value)}
                className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 text-xs font-mono text-[#F2F2F5]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#9C9CA8] mb-1">
                {t.agentMap.agentDisallowedToolsLabel}
              </label>
              <input
                type="text"
                value={editAgentDisallowedTools}
                onChange={(e) => setEditAgentDisallowedTools(e.target.value)}
                className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 text-xs font-mono text-[#F2F2F5]"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] text-[#9C9CA8] mb-1">
                {t.agentMap.agentScopeLabel}
              </label>
              <select
                value={editAgentScope}
                onChange={(e) => setEditAgentScope(e.target.value === 'user' ? 'user' : 'project')}
                className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 text-xs text-[#F2F2F5]"
              >
                <option value="project">{t.agentMap.scopeProject}</option>
                <option value="user">{t.agentMap.scopeUser}</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#9C9CA8] mb-1">
                {t.agentMap.agentPermissionModeLabel}
              </label>
              <select
                value={editAgentPermissionMode}
                onChange={(e) => setEditAgentPermissionMode(e.target.value as PermissionMode)}
                className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 text-xs text-[#F2F2F5]"
              >
                <option value="default">{t.modes.default.label}</option>
                <option value="acceptEdits">{t.modes.acceptEdits.label}</option>
                <option value="plan">{t.modes.plan.label}</option>
                <option value="auto">{t.modes.auto.label}</option>
                <option value="dontAsk">{t.modes.dontAsk.label}</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] text-[#9C9CA8] mb-1">
                {t.agentMap.failurePolicyLabel}
              </label>
              <select
                value={editAgentFailurePolicy}
                onChange={(e) =>
                  setEditAgentFailurePolicy(e.target.value === 'continue' ? 'continue' : 'halt')
                }
                className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 text-xs text-[#F2F2F5]"
              >
                <option value="halt">{t.agentMap.failurePolicyHalt}</option>
                <option value="continue">{t.agentMap.failurePolicyContinue}</option>
              </select>
            </div>
            <div className="flex flex-col justify-end gap-1.5 pb-1">
              <label className="inline-flex items-center gap-2 text-xs text-[#F2F2F5] cursor-pointer">
                <input
                  type="checkbox"
                  checked={editAgentEnabled}
                  onChange={(e) => setEditAgentEnabled(e.target.checked)}
                  className="rounded border-[#262630] bg-[#0B0B0D] accent-[#20B8A8]"
                />
                <span>{t.agentMap.agentEnabledLabel}</span>
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-[#FCD34D] cursor-pointer">
                <input
                  type="checkbox"
                  checked={editAgentReviewGate}
                  onChange={(e) => setEditAgentReviewGate(e.target.checked)}
                  className="rounded border-[#262630] bg-[#0B0B0D] accent-[#F59E0B]"
                />
                <span>{t.agentMap.reviewGateToggle}</span>
              </label>
            </div>
          </div>
          <div>
            <label className="block text-[11px] text-[#9C9CA8] mb-1">
              {t.agentMap.stepPromptLabel}
            </label>
            <input
              type="text"
              value={editAgentStepPrompt}
              onChange={(e) => setEditAgentStepPrompt(e.target.value)}
              placeholder={t.agentMap.stepPromptPlaceholder}
              className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-3 py-1.5 text-xs text-[#F2F2F5] focus:outline-none focus:border-[#8B78E6]"
            />
          </div>
        </form>
      </Modal>

      {/* Edit / Delete Existing Workflow Connection Modal (Creation is strictly 2-click / 2-Enter with NO modal) */}
      <Modal
        isOpen={Boolean(editingConnection)}
        onClose={() => {
          setEditingConnection(null);
          setSelectedEdgeId(null);
        }}
        title={t.agentMap.editConnectionTitle}
        footer={
          <>
            <MotionButton
              type="button"
              variant="danger"
              onClick={() => void handleDeleteEditedConnection()}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t.agentMap.deleteConnection}</span>
            </MotionButton>
            <MotionButton
              type="button"
              variant="ghost"
              onClick={() => {
                setEditingConnection(null);
                setSelectedEdgeId(null);
              }}
            >
              {t.common.cancel}
            </MotionButton>
            <MotionButton type="submit" form="edit-conn-form" variant="violet">
              {t.common.save}
            </MotionButton>
          </>
        }
      >
        <form id="edit-conn-form" onSubmit={handleSaveEditedConnection} className="space-y-3 text-xs">
          {editingConnection && (
            <div className="rounded-md bg-[#0B0B0D] border border-[#262630] p-2.5 space-y-1">
              <div className="font-mono text-[11px] text-[#F2F2F5] truncate">
                {nodeMap.get(editingConnection.sourceNodeId)?.title || editingConnection.sourceNodeId}
                <span className="text-[#8B78E6] mx-1.5">→</span>
                {nodeMap.get(editingConnection.targetNodeId)?.title || editingConnection.targetNodeId}
              </div>
              <div className="text-[10px] text-[#6E6E7C] font-mono">
                {tf(t.agentMap.connectionMetaCreated, {
                  by: editingConnection.createdBy,
                  at: formatLocaleTime(language, editingConnection.createdAt),
                })}
              </div>
            </div>
          )}
          <div>
            <label className="block text-[11px] text-[#9C9CA8] mb-1">
              {t.agentMap.connectionTypeLabel}
            </label>
            <select
              value={editConnType}
              onChange={(e) =>
                setEditConnType(
                  (e.target.value === 'handoff' || e.target.value === 'workflow'
                    ? e.target.value
                    : 'dependency') as WorkflowConnection['type']
                )
              }
              className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-2.5 py-1.5 text-xs text-[#F2F2F5]"
            >
              <option value="dependency">{t.agentMap.connectionTypeDependency}</option>
              <option value="handoff">{t.agentMap.connectionTypeHandoff}</option>
              <option value="workflow">{t.agentMap.connectionTypeWorkflow}</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#9C9CA8] mb-1">
              {t.agentMap.connectionLabel}
            </label>
            <input
              type="text"
              value={editConnLabel}
              onChange={(e) => setEditConnLabel(e.target.value)}
              placeholder={t.agentMap.connectionLabelPlaceholder}
              className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-3 py-1.5 text-xs text-[#F2F2F5] focus:outline-none focus:border-[#8B78E6]"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#9C9CA8] mb-1">
              {t.agentMap.handoffTemplateLabel}
            </label>
            <input
              type="text"
              value={editConnHandoffTemplate}
              onChange={(e) => setEditConnHandoffTemplate(e.target.value)}
              placeholder={t.agentMap.handoffTemplatePlaceholder}
              className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md px-3 py-1.5 text-xs text-[#F2F2F5] focus:outline-none focus:border-[#8B78E6]"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[#FCD34D] cursor-pointer">
            <input
              type="checkbox"
              checked={editConnReviewGate}
              onChange={(e) => setEditConnReviewGate(e.target.checked)}
              className="rounded border-[#262630] bg-[#0B0B0D] accent-[#F59E0B]"
            />
            <span>{t.agentMap.reviewGateToggle}</span>
          </label>
          <p className="text-[10px] text-[#6E6E7C] leading-relaxed">
            {t.agentMap.connectionDesignNotice}
          </p>
        </form>
      </Modal>
    </div>
  );
};
