import {
  CustomAgentProfile,
  WorkflowCompiledStep,
  WorkflowCompiledWave,
  WorkflowConnection,
  WorkflowExecutionPlan,
  WorkflowFailurePolicy,
  WorkflowRunState,
  WorkflowStepRuntimeState,
} from '../types/studio';
import type { LiveGraphNode } from './agentGraph';

export function sanitizeWorkflowRunConversationId(
  runId: string,
  nodeId: string,
  attempt = 1
): string {
  const safeRun = runId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 28) || 'wf';
  const safeNode = nodeId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'step';
  const suffix = `a${Math.max(1, Math.floor(attempt))}`;
  return `wf_${safeRun}_${safeNode}_${suffix}`.slice(0, 120);
}

export function compileWorkflowExecutionPlan(options: {
  sessionId: string;
  nodes: LiveGraphNode[];
  connections: WorkflowConnection[];
  customAgents: CustomAgentProfile[];
}): WorkflowExecutionPlan {
  const executableNodes = options.nodes.filter(
    (n) => n.kind === 'session' || n.kind === 'agent'
  );
  const nodeById = new Map<string, LiveGraphNode>(
    executableNodes.map((n) => [n.nodeId, n])
  );
  const agentById = new Map<string, CustomAgentProfile>(
    options.customAgents.map((a) => [a.id, a])
  );

  // Only consider workflow connections between executable nodes in this session
  const validEdges = options.connections.filter(
    (c) =>
      c.sourceNodeId !== c.targetNodeId &&
      nodeById.has(c.sourceNodeId) &&
      nodeById.has(c.targetNodeId)
  );

  const hasExplicitConnections = validEdges.length > 0;
  let activeNodeIds: string[];

  if (hasExplicitConnections) {
    const connectedSet = new Set<string>();
    for (const edge of validEdges) {
      connectedSet.add(edge.sourceNodeId);
      connectedSet.add(edge.targetNodeId);
    }
    activeNodeIds = executableNodes
      .filter((n) => connectedSet.has(n.nodeId))
      .map((n) => n.nodeId);
  } else {
    const enabledAgents = executableNodes.filter(
      (n) => n.kind === 'agent' && n.enabled !== false
    );
    if (enabledAgents.length > 0) {
      activeNodeIds = enabledAgents.map((n) => n.nodeId);
    } else {
      const sessionRoot = executableNodes.find((n) => n.kind === 'session');
      activeNodeIds = sessionRoot ? [sessionRoot.nodeId] : [];
    }
  }

  if (activeNodeIds.length === 0) {
    return {
      ok: false,
      errorCode: 'EMPTY_WORKFLOW',
      error: 'No executable nodes found in this session workspace.',
      sessionId: options.sessionId,
      hasExplicitConnections,
      executionMode: 'sequential',
      hasReviewGates: false,
      waves: [],
      steps: [],
      stepById: {},
    };
  }

  const activeSet = new Set(activeNodeIds);
  const incomingMap = new Map<string, WorkflowConnection[]>();
  const outgoingMap = new Map<string, WorkflowConnection[]>();
  const inDegree = new Map<string, number>();

  for (const nid of activeNodeIds) {
    incomingMap.set(nid, []);
    outgoingMap.set(nid, []);
    inDegree.set(nid, 0);
  }

  for (const edge of validEdges) {
    if (!activeSet.has(edge.sourceNodeId) || !activeSet.has(edge.targetNodeId)) continue;
    incomingMap.get(edge.targetNodeId)!.push(edge);
    outgoingMap.get(edge.sourceNodeId)!.push(edge);
    inDegree.set(edge.targetNodeId, (inDegree.get(edge.targetNodeId) || 0) + 1);
  }

  // Kahn's algorithm with deterministic topological wave leveling
  const queue: string[] = [];
  const waveLevel = new Map<string, number>();

  for (const nid of activeNodeIds) {
    if ((inDegree.get(nid) || 0) === 0) {
      queue.push(nid);
      waveLevel.set(nid, 0);
    }
  }

  // Deterministic ordering by canvas reading order (y, then x, then title)
  const sortByCanvas = (aId: string, bId: string): number => {
    const a = nodeById.get(aId)!;
    const b = nodeById.get(bId)!;
    if (Math.abs(a.y - b.y) > 24) return a.y - b.y;
    if (a.x !== b.x) return a.x - b.x;
    return a.title.localeCompare(b.title);
  };
  queue.sort(sortByCanvas);

  const orderedIds: string[] = [];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    orderedIds.push(curr);
    const currWave = waveLevel.get(curr) || 0;
    const outs = outgoingMap.get(curr) || [];
    for (const edge of outs) {
      const target = edge.targetNodeId;
      const candidateWave = currWave + 1;
      waveLevel.set(target, Math.max(waveLevel.get(target) || 0, candidateWave));
      const nextDeg = (inDegree.get(target) || 1) - 1;
      inDegree.set(target, nextDeg);
      if (nextDeg === 0) {
        queue.push(target);
        queue.sort(sortByCanvas);
      }
    }
  }

  if (orderedIds.length !== activeNodeIds.length) {
    return {
      ok: false,
      errorCode: 'CYCLE_DETECTED',
      error: 'Workflow graph contains a cycle and cannot be compiled into an execution plan.',
      sessionId: options.sessionId,
      hasExplicitConnections,
      executionMode: 'sequential',
      hasReviewGates: false,
      waves: [],
      steps: [],
      stepById: {},
    };
  }

  // Group into ordered waves
  const waveBuckets = new Map<number, string[]>();
  for (const nid of orderedIds) {
    const wIdx = waveLevel.get(nid) || 0;
    const list = waveBuckets.get(wIdx);
    if (list) list.push(nid);
    else waveBuckets.set(wIdx, [nid]);
  }

  const sortedWaveIndices = Array.from(waveBuckets.keys()).sort((a, b) => a - b);
  const waves: WorkflowCompiledWave[] = [];
  const steps: WorkflowCompiledStep[] = [];
  const stepById: Record<string, WorkflowCompiledStep> = {};

  let globalOrder = 0;
  for (const wIdx of sortedWaveIndices) {
    const bucket = (waveBuckets.get(wIdx) || []).sort(sortByCanvas);
    waves.push({
      waveIndex: wIdx,
      executionMode: bucket.length > 1 ? 'parallel' : 'sequential',
      stepIds: bucket,
    });

    for (const nid of bucket) {
      const node = nodeById.get(nid)!;
      const incoming = incomingMap.get(nid) || [];
      const outgoing = outgoingMap.get(nid) || [];
      const agent = node.kind === 'agent' ? agentById.get(node.refId) : undefined;
      const requiresReviewGate =
        Boolean(node.reviewGate) || incoming.some((edge) => Boolean(edge.reviewGate));
      const failurePolicy: WorkflowFailurePolicy =
        node.failurePolicy === 'continue' ? 'continue' : 'halt';

      const compiled: WorkflowCompiledStep = {
        nodeId: nid,
        kind: node.kind === 'session' ? 'session' : 'agent',
        refId: node.refId,
        title: node.title,
        agentName: agent ? agent.name : null,
        waveIndex: wIdx,
        orderIndex: globalOrder++,
        dependsOn: incoming.map((e) => e.sourceNodeId),
        handoffFrom: incoming
          .filter((e) => e.type === 'handoff' || e.type === 'workflow' || Boolean(e.label))
          .map((e) => e.sourceNodeId),
        downstreamIds: outgoing.map((e) => e.targetNodeId),
        requiresReviewGate,
        stepPrompt: node.stepPrompt?.trim() || '',
        failurePolicy,
      };

      steps.push(compiled);
      stepById[nid] = compiled;
    }
  }

  const hasParallelWave = waves.some((w) => w.stepIds.length > 1);
  const hasMultipleWaves = waves.length > 1;
  const executionMode: WorkflowExecutionPlan['executionMode'] =
    hasParallelWave && hasMultipleWaves
      ? 'hybrid'
      : hasParallelWave
        ? 'parallel'
        : 'sequential';

  return {
    ok: true,
    sessionId: options.sessionId,
    hasExplicitConnections,
    executionMode,
    hasReviewGates: steps.some((s) => s.requiresReviewGate),
    waves,
    steps,
    stepById,
  };
}

export function createInitialWorkflowRunState(options: {
  runId: string;
  plan: WorkflowExecutionPlan;
  rootGoal: string;
  startedAt?: string;
}): WorkflowRunState {
  const startedAt = options.startedAt || new Date().toISOString();
  const steps: Record<string, WorkflowStepRuntimeState> = {};
  for (const step of options.plan.steps) {
    steps[step.nodeId] = {
      nodeId: step.nodeId,
      runConversationId: null,
      status: 'pending',
      stageLabel: '',
      outputText: '',
      errorText: null,
      startedAt: null,
      completedAt: null,
      toolCount: 0,
      fileChangesCount: 0,
      modifiedFiles: [],
      pendingPermission: null,
      gateApproved: false,
    };
  }

  return {
    runId: options.runId,
    sessionId: options.plan.sessionId,
    rootGoal: options.rootGoal.trim(),
    status: 'running',
    startedAt,
    completedAt: null,
    plan: options.plan,
    steps,
  };
}

export function buildStepExecutionPrompt(options: {
  runState: WorkflowRunState;
  step: WorkflowCompiledStep;
  connections: WorkflowConnection[];
  customAgents: CustomAgentProfile[];
}): string {
  const { runState, step, connections, customAgents } = options;
  const lines: string[] = [];

  if (runState.rootGoal) {
    lines.push(`[WORKFLOW GOAL]\n${runState.rootGoal}`);
  }

  const matchedAgent =
    step.kind === 'agent'
      ? customAgents.find((a) => a.id === step.refId || a.name === step.agentName)
      : undefined;

  if (step.stepPrompt) {
    lines.push(`[STEP INSTRUCTION FOR ${step.title}]\n${step.stepPrompt}`);
  } else if (matchedAgent?.description) {
    lines.push(`[STEP ROLE: ${matchedAgent.name}]\n${matchedAgent.description}`);
  }

  if (step.dependsOn.length > 0) {
    const handoffSections: string[] = [];
    for (const upstreamId of step.dependsOn) {
      const upstreamStep = runState.plan.stepById[upstreamId];
      const upstreamState = runState.steps[upstreamId];
      const edge = connections.find(
        (c) => c.sourceNodeId === upstreamId && c.targetNodeId === step.nodeId
      );
      const edgeMode = edge?.type || 'dependency';
      const edgeNote = edge?.handoffTemplate?.trim() || edge?.label?.trim() || '';
      const upstreamTitle = upstreamStep?.title || upstreamId;
      const status = upstreamState?.status || 'unknown';
      const output = upstreamState?.outputText?.trim() || '(no textual output captured)';
      const files =
        upstreamState && upstreamState.modifiedFiles.length > 0
          ? `\nModified files: ${upstreamState.modifiedFiles.join(', ')}`
          : '';
      const errNote =
        status === 'failed' && upstreamState?.errorText
          ? `\nUpstream failure (${upstreamStep?.failurePolicy || 'halt'}): ${upstreamState.errorText}`
          : '';

      handoffSections.push(
        `--- Upstream: ${upstreamTitle} [${edgeMode}${edgeNote ? ` · ${edgeNote}` : ''}] (status: ${status}) ---\n${output.slice(0, 6000)}${files}${errNote}`
      );
    }
    lines.push(`[WORKFLOW HANDOFF FROM UPSTREAM NODES]\n${handoffSections.join('\n\n')}`);
  }

  if (lines.length === 0) {
    lines.push(`Execute workflow step for ${step.title}.`);
  }

  return lines.join('\n\n');
}

export interface ReadyWorkflowEvaluation {
  toPauseForReview: string[];
  toLaunch: string[];
}

export function evaluateReadyWorkflowSteps(runState: WorkflowRunState): ReadyWorkflowEvaluation {
  if (runState.status === 'stopped') {
    return { toPauseForReview: [], toLaunch: [] };
  }

  const toPauseForReview: string[] = [];
  const toLaunch: string[] = [];

  for (const step of runState.plan.steps) {
    const state = runState.steps[step.nodeId];
    if (!state || state.status !== 'pending') continue;

    let allDepsSatisfied = true;
    let blockedByUpstream = false;

    for (const depId of step.dependsOn) {
      const depState = runState.steps[depId];
      const depCompiled = runState.plan.stepById[depId];
      if (!depState) {
        allDepsSatisfied = false;
        break;
      }
      if (depState.status === 'completed') {
        continue;
      }
      if (depState.status === 'failed' && depCompiled?.failurePolicy === 'continue') {
        continue;
      }
      if (
        depState.status === 'failed' ||
        depState.status === 'blocked' ||
        depState.status === 'stopped'
      ) {
        blockedByUpstream = true;
        break;
      }
      allDepsSatisfied = false;
    }

    if (blockedByUpstream || !allDepsSatisfied) continue;

    if (step.requiresReviewGate && !state.gateApproved) {
      toPauseForReview.push(step.nodeId);
    } else {
      toLaunch.push(step.nodeId);
    }
  }

  return { toPauseForReview, toLaunch };
}

export function collectTransitiveDownstreamIds(
  plan: WorkflowExecutionPlan,
  startNodeId: string
): string[] {
  const visited = new Set<string>();
  const queue = [...(plan.stepById[startNodeId]?.downstreamIds || [])];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (visited.has(curr)) continue;
    visited.add(curr);
    for (const next of plan.stepById[curr]?.downstreamIds || []) {
      if (!visited.has(next)) queue.push(next);
    }
  }
  return Array.from(visited);
}

export function computeWorkflowRunStatus(
  runState: WorkflowRunState
): WorkflowRunState['status'] {
  if (runState.status === 'stopped') return 'stopped';
  const states = Object.values(runState.steps);
  if (states.length === 0) return 'completed';
  const hasRunning = states.some(
    (s) => s.status === 'running' || s.status === 'awaiting-permission'
  );
  const hasReview = states.some((s) => s.status === 'awaiting-review');
  const hasPending = states.some((s) => s.status === 'pending');
  const hasFailed = states.some((s) => s.status === 'failed');

  if (hasRunning) return 'running';
  if (hasReview) return 'paused-review';
  if (hasPending) return 'running';
  if (hasFailed) return 'failed';
  return 'completed';
}

export function applyWorkflowStepFailure(
  runState: WorkflowRunState,
  failedNodeId: string,
  errorText: string,
  completedAt = new Date().toISOString()
): WorkflowRunState {
  const step = runState.plan.stepById[failedNodeId];
  const nextSteps: Record<string, WorkflowStepRuntimeState> = {
    ...runState.steps,
    [failedNodeId]: {
      ...runState.steps[failedNodeId],
      status: 'failed',
      errorText,
      pendingPermission: null,
      completedAt,
    },
  };

  if (step && step.failurePolicy !== 'continue') {
    const downstream = collectTransitiveDownstreamIds(runState.plan, failedNodeId);
    for (const downId of downstream) {
      const existing = nextSteps[downId];
      if (existing && (existing.status === 'pending' || existing.status === 'awaiting-review')) {
        nextSteps[downId] = {
          ...existing,
          status: 'blocked',
          stageLabel: `Blocked by upstream failure: ${step.title}`,
        };
      }
    }
  }

  const draft: WorkflowRunState = {
    ...runState,
    steps: nextSteps,
  };
  const nextStatus = computeWorkflowRunStatus(draft);
  return {
    ...draft,
    status: nextStatus,
    completedAt: nextStatus === 'completed' || nextStatus === 'failed' ? completedAt : null,
  };
}

export function approveWorkflowReviewGate(
  runState: WorkflowRunState,
  nodeId: string
): WorkflowRunState {
  const curr = runState.steps[nodeId];
  if (!curr || curr.status !== 'awaiting-review') return runState;
  const nextSteps: Record<string, WorkflowStepRuntimeState> = {
    ...runState.steps,
    [nodeId]: {
      ...curr,
      status: 'pending',
      gateApproved: true,
      stageLabel: 'Review approved',
    },
  };
  return {
    ...runState,
    status: 'running',
    completedAt: null,
    steps: nextSteps,
  };
}

export function rejectWorkflowReviewGate(
  runState: WorkflowRunState,
  nodeId: string,
  reason = 'Review gate rejected by user'
): WorkflowRunState {
  const curr = runState.steps[nodeId];
  if (!curr) return runState;
  const now = new Date().toISOString();
  const nextSteps: Record<string, WorkflowStepRuntimeState> = {
    ...runState.steps,
    [nodeId]: {
      ...curr,
      status: 'failed',
      gateApproved: false,
      errorText: reason,
      completedAt: now,
    },
  };
  for (const downId of collectTransitiveDownstreamIds(runState.plan, nodeId)) {
    const existing = nextSteps[downId];
    if (existing && (existing.status === 'pending' || existing.status === 'awaiting-review')) {
      nextSteps[downId] = {
        ...existing,
        status: 'blocked',
        stageLabel: reason,
      };
    }
  }
  const draft: WorkflowRunState = { ...runState, steps: nextSteps };
  const nextStatus = computeWorkflowRunStatus(draft);
  return {
    ...draft,
    status: nextStatus,
    completedAt: nextStatus === 'failed' || nextStatus === 'completed' ? now : null,
  };
}

export function retryFailedWorkflowStepState(
  runState: WorkflowRunState,
  nodeId: string
): WorkflowRunState {
  const curr = runState.steps[nodeId];
  if (!curr || (curr.status !== 'failed' && curr.status !== 'stopped')) return runState;

  const downstream = collectTransitiveDownstreamIds(runState.plan, nodeId);
  const nextSteps: Record<string, WorkflowStepRuntimeState> = {
    ...runState.steps,
    [nodeId]: {
      ...curr,
      status: 'pending',
      errorText: null,
      outputText: '',
      runConversationId: null,
      startedAt: null,
      completedAt: null,
      toolCount: 0,
      fileChangesCount: 0,
      modifiedFiles: [],
      pendingPermission: null,
    },
  };

  for (const downId of downstream) {
    const downState = nextSteps[downId];
    if (downState && (downState.status === 'blocked' || downState.status === 'stopped')) {
      nextSteps[downId] = {
        ...downState,
        status: 'pending',
        stageLabel: '',
        errorText: null,
        completedAt: null,
      };
    }
  }

  return {
    ...runState,
    status: 'running',
    completedAt: null,
    steps: nextSteps,
  };
}
