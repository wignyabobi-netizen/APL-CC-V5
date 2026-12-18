import assert from 'node:assert/strict';
import test from 'node:test';
import { CustomAgentProfile, WorkflowConnection } from '../types/studio';
import { LiveGraphNode } from './agentGraph';
import {
  applyWorkflowStepFailure,
  approveWorkflowReviewGate,
  buildStepExecutionPrompt,
  compileWorkflowExecutionPlan,
  createInitialWorkflowRunState,
  evaluateReadyWorkflowSteps,
  rejectWorkflowReviewGate,
  retryFailedWorkflowStepState,
  sanitizeWorkflowRunConversationId,
} from './workflowEngine';

const AGENTS: CustomAgentProfile[] = [
  {
    id: 'project:architect',
    name: 'architect',
    description: 'Design system architecture',
    instructions: 'Produce architecture plan',
    tools: ['Read'],
    disallowedTools: [],
    scope: 'project',
    enabled: true,
    source: 'native-disk',
  },
  {
    id: 'project:backend',
    name: 'backend',
    description: 'Implement API endpoints',
    instructions: 'Write backend code',
    tools: ['Read', 'Edit'],
    disallowedTools: [],
    scope: 'project',
    enabled: true,
    source: 'native-disk',
  },
  {
    id: 'project:frontend',
    name: 'frontend',
    description: 'Implement UI views',
    instructions: 'Write frontend code',
    tools: ['Read', 'Edit'],
    disallowedTools: [],
    scope: 'project',
    enabled: true,
    source: 'native-disk',
  },
  {
    id: 'project:reviewer',
    name: 'reviewer',
    description: 'Review all changes',
    instructions: 'Audit diff and report issues',
    tools: ['Read'],
    disallowedTools: [],
    scope: 'project',
    enabled: true,
    source: 'native-disk',
  },
];

const NODES: LiveGraphNode[] = [
  {
    nodeId: 'session:conv-1',
    kind: 'session',
    refId: 'conv-1',
    title: 'Main Session',
    subtitle: 'Coordinator',
    x: 48,
    y: 48,
    width: 272,
    height: 128,
  },
  {
    nodeId: 'agent:project:architect',
    kind: 'agent',
    refId: 'project:architect',
    title: 'architect',
    subtitle: 'Design',
    x: 48,
    y: 240,
    width: 272,
    height: 128,
    enabled: true,
  },
  {
    nodeId: 'agent:project:backend',
    kind: 'agent',
    refId: 'project:backend',
    title: 'backend',
    subtitle: 'API',
    x: 400,
    y: 240,
    width: 272,
    height: 128,
    enabled: true,
  },
  {
    nodeId: 'agent:project:frontend',
    kind: 'agent',
    refId: 'project:frontend',
    title: 'frontend',
    subtitle: 'UI',
    x: 400,
    y: 400,
    width: 272,
    height: 128,
    enabled: true,
  },
  {
    nodeId: 'agent:project:reviewer',
    kind: 'agent',
    refId: 'project:reviewer',
    title: 'reviewer',
    subtitle: 'Review',
    x: 752,
    y: 320,
    width: 272,
    height: 128,
    enabled: true,
  },
];

test('compileWorkflowExecutionPlan builds sequential, parallel fan-out/join, and changes plan when edges change', () => {
  // 1. Hybrid diamond DAG: architect -> [backend, frontend] (parallel) -> reviewer
  const hybridConnections: WorkflowConnection[] = [
    {
      id: 'e1',
      sourceNodeId: 'agent:project:architect',
      targetNodeId: 'agent:project:backend',
      type: 'handoff',
      label: 'API spec',
      createdBy: 'user',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'e2',
      sourceNodeId: 'agent:project:architect',
      targetNodeId: 'agent:project:frontend',
      type: 'handoff',
      label: 'UI spec',
      createdBy: 'user',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'e3',
      sourceNodeId: 'agent:project:backend',
      targetNodeId: 'agent:project:reviewer',
      type: 'handoff',
      label: 'API PR',
      reviewGate: true,
      createdBy: 'user',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'e4',
      sourceNodeId: 'agent:project:frontend',
      targetNodeId: 'agent:project:reviewer',
      type: 'handoff',
      label: 'UI PR',
      createdBy: 'user',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ];

  const hybridPlan = compileWorkflowExecutionPlan({
    sessionId: 'conv-1',
    nodes: NODES,
    connections: hybridConnections,
    customAgents: AGENTS,
  });

  assert.equal(hybridPlan.ok, true);
  assert.equal(hybridPlan.executionMode, 'hybrid');
  assert.equal(hybridPlan.hasReviewGates, true);
  assert.equal(hybridPlan.waves.length, 3);
  assert.deepEqual(hybridPlan.waves[0].stepIds, ['agent:project:architect']);
  assert.equal(hybridPlan.waves[0].executionMode, 'sequential');
  assert.deepEqual(hybridPlan.waves[1].stepIds, [
    'agent:project:backend',
    'agent:project:frontend',
  ]);
  assert.equal(hybridPlan.waves[1].executionMode, 'parallel');
  assert.deepEqual(hybridPlan.waves[2].stepIds, ['agent:project:reviewer']);
  assert.equal(hybridPlan.stepById['agent:project:reviewer'].requiresReviewGate, true);
  assert.deepEqual(hybridPlan.stepById['agent:project:reviewer'].dependsOn, [
    'agent:project:backend',
    'agent:project:frontend',
  ]);

  // 2. Rewiring connections into strict sequential chain changes compiled execution plan directly
  const seqConnections: WorkflowConnection[] = [
    hybridConnections[0],
    {
      id: 'e-seq-2',
      sourceNodeId: 'agent:project:backend',
      targetNodeId: 'agent:project:frontend',
      type: 'dependency',
      label: 'seq',
      createdBy: 'user',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ];
  const seqPlan = compileWorkflowExecutionPlan({
    sessionId: 'conv-1',
    nodes: NODES,
    connections: seqConnections,
    customAgents: AGENTS,
  });
  assert.equal(seqPlan.ok, true);
  assert.equal(seqPlan.executionMode, 'sequential');
  assert.equal(seqPlan.waves.length, 3);
  assert.equal(seqPlan.steps.length, 3);
  assert.equal(seqPlan.stepById['agent:project:reviewer'], undefined);
});

test('workflowEngine handles handoff prompts, review gate pause/approve/reject, failure propagation, and retry', () => {
  const connections: WorkflowConnection[] = [
    {
      id: 'c1',
      sourceNodeId: 'agent:project:architect',
      targetNodeId: 'agent:project:backend',
      type: 'handoff',
      label: 'Spec',
      createdBy: 'user',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'c2',
      sourceNodeId: 'agent:project:backend',
      targetNodeId: 'agent:project:reviewer',
      type: 'handoff',
      label: 'Code',
      reviewGate: true,
      createdBy: 'user',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ];

  const plan = compileWorkflowExecutionPlan({
    sessionId: 'conv-1',
    nodes: NODES,
    connections,
    customAgents: AGENTS,
  });
  let run = createInitialWorkflowRunState({
    runId: 'run-1',
    plan,
    rootGoal: 'Build REST endpoint',
  });

  // Step 1 ready
  assert.deepEqual(evaluateReadyWorkflowSteps(run), {
    toPauseForReview: [],
    toLaunch: ['agent:project:architect'],
  });

  // Complete architect, check handoff prompt into backend
  run = {
    ...run,
    steps: {
      ...run.steps,
      'agent:project:architect': {
        ...run.steps['agent:project:architect'],
        status: 'completed',
        outputText: 'Schema: GET /api/items returns JSON list.',
        modifiedFiles: ['docs/spec.md'],
      },
    },
  };
  assert.deepEqual(evaluateReadyWorkflowSteps(run), {
    toPauseForReview: [],
    toLaunch: ['agent:project:backend'],
  });

  const backendPrompt = buildStepExecutionPrompt({
    runState: run,
    step: plan.stepById['agent:project:backend'],
    connections,
    customAgents: AGENTS,
  });
  assert.match(backendPrompt, /Build REST endpoint/);
  assert.match(backendPrompt, /WORKFLOW HANDOFF FROM UPSTREAM NODES/);
  assert.match(backendPrompt, /GET \/api\/items returns JSON list/);
  assert.match(backendPrompt, /docs\/spec\.md/);

  // Failure on backend blocks reviewer; retry restores pending without losing architect output
  run = applyWorkflowStepFailure(run, 'agent:project:backend', 'Syntax error');
  assert.equal(run.status, 'failed');
  assert.equal(run.steps['agent:project:reviewer'].status, 'blocked');

  run = retryFailedWorkflowStepState(run, 'agent:project:backend');
  assert.equal(run.status, 'running');
  assert.equal(run.steps['agent:project:backend'].status, 'pending');
  assert.equal(run.steps['agent:project:reviewer'].status, 'pending');
  assert.equal(run.steps['agent:project:architect'].status, 'completed');

  // Complete backend -> reviewer pauses for review gate
  run = {
    ...run,
    steps: {
      ...run.steps,
      'agent:project:backend': {
        ...run.steps['agent:project:backend'],
        status: 'completed',
        outputText: 'Implemented routes',
      },
    },
  };
  assert.deepEqual(evaluateReadyWorkflowSteps(run), {
    toPauseForReview: ['agent:project:reviewer'],
    toLaunch: [],
  });

  run = {
    ...run,
    status: 'paused-review',
    steps: {
      ...run.steps,
      'agent:project:reviewer': {
        ...run.steps['agent:project:reviewer'],
        status: 'awaiting-review',
      },
    },
  };

  run = approveWorkflowReviewGate(run, 'agent:project:reviewer');
  assert.deepEqual(evaluateReadyWorkflowSteps(run), {
    toPauseForReview: [],
    toLaunch: ['agent:project:reviewer'],
  });

  // Reject path marks failed cleanly
  const rejected = rejectWorkflowReviewGate(
    {
      ...run,
      steps: {
        ...run.steps,
        'agent:project:reviewer': {
          ...run.steps['agent:project:reviewer'],
          status: 'awaiting-review',
          gateApproved: false,
        },
      },
    },
    'agent:project:reviewer',
    'Missing unit tests'
  );
  assert.equal(rejected.status, 'failed');
  assert.equal(rejected.steps['agent:project:reviewer'].errorText, 'Missing unit tests');
});

test('compileWorkflowExecutionPlan detects cycles and sanitizes bridge run IDs', () => {
  const cyclic: WorkflowConnection[] = [
    {
      id: 'c1',
      sourceNodeId: 'agent:project:architect',
      targetNodeId: 'agent:project:backend',
      type: 'dependency',
      label: '',
      createdBy: 'user',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'c2',
      sourceNodeId: 'agent:project:backend',
      targetNodeId: 'agent:project:architect',
      type: 'dependency',
      label: '',
      createdBy: 'user',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ];
  const plan = compileWorkflowExecutionPlan({
    sessionId: 'conv-1',
    nodes: NODES,
    connections: cyclic,
    customAgents: AGENTS,
  });
  assert.equal(plan.ok, false);
  assert.equal(plan.errorCode, 'CYCLE_DETECTED');

  const safeId = sanitizeWorkflowRunConversationId('run:123', 'agent:project:architect', 1);
  assert.match(safeId, /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/);
});

test('Main Claude Coordinator workflow compiles full plan and synchronizes strictly from native Agent Teams runtime events', async () => {
  const engine = await import('./workflowEngine');
  const fsMod = await import('node:fs');
  const pathMod = await import('node:path');

  const connections: WorkflowConnection[] = [
    {
      id: 'c1',
      sourceNodeId: 'agent:project:architect',
      targetNodeId: 'agent:project:backend',
      type: 'handoff',
      label: 'Design->API',
      createdBy: 'user',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'c2',
      sourceNodeId: 'agent:project:architect',
      targetNodeId: 'agent:project:frontend',
      type: 'handoff',
      label: 'Design->UI',
      createdBy: 'user',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'c3',
      sourceNodeId: 'agent:project:backend',
      targetNodeId: 'agent:project:reviewer',
      type: 'handoff',
      label: 'Backend->Review',
      reviewGate: true,
      createdBy: 'user',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'c4',
      sourceNodeId: 'agent:project:frontend',
      targetNodeId: 'agent:project:reviewer',
      type: 'handoff',
      label: 'Frontend->Review',
      createdBy: 'user',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ];

  const plan = engine.compileWorkflowExecutionPlan({
    sessionId: 'conv-coord-1',
    nodes: NODES,
    connections,
    customAgents: AGENTS,
  });

  const coordPrompt = engine.buildCoordinatorWorkflowPrompt({
    plan,
    rootGoal: 'Ship full-stack feature via native Agent Teams',
    connections,
    customAgents: AGENTS,
  });
  assert.match(coordPrompt, /\[MAIN CLAUDE COORDINATOR DIRECTIVE\]/);
  assert.match(coordPrompt, /teammateName=architect/);
  assert.match(coordPrompt, /PARALLEL/);
  assert.match(coordPrompt, /REVIEW GATE: WAIT FOR APPROVAL/);

  let run = engine.initializeCoordinatorRunSteps(
    engine.createInitialWorkflowRunState({
      runId: 'wfr-coord',
      plan,
      rootGoal: 'Ship full-stack feature',
      coordinatorConversationId: 'conv-coord-1',
    })
  );
  // Dispatching prompt MUST NOT mark steps completed
  assert.equal(run.steps['agent:project:architect'].status, 'running');
  assert.equal(run.steps['agent:project:backend'].status, 'pending');
  assert.equal(run.steps['agent:project:reviewer'].status, 'pending');

  // Native teammate events progress wave 0 -> parallel wave 1 -> pause at reviewer gate
  run = engine.applyCoordinatorTeammateEvent(run, {
    id: 'tm-architect',
    name: 'architect',
    role: 'architect',
    task: 'Completed schema specification',
    status: 'completed',
    startedAt: '10:00:01',
    source: 'claude-code-runtime',
  }).nextState;
  assert.equal(run.steps['agent:project:architect'].status, 'completed');
  assert.equal(run.steps['agent:project:backend'].status, 'running');
  assert.equal(run.steps['agent:project:frontend'].status, 'running');

  run = engine.applyCoordinatorTeammateEvent(run, {
    id: 'tm-backend',
    name: 'backend',
    role: 'backend',
    task: 'Built API routes',
    status: 'completed',
    startedAt: '10:00:02',
    source: 'claude-code-runtime',
  }).nextState;
  // Reviewer still waits for frontend before triggering gate
  assert.equal(run.steps['agent:project:reviewer'].status, 'pending');

  const gateRes = engine.applyCoordinatorTeammateEvent(run, {
    id: 'tm-frontend',
    name: 'frontend',
    role: 'frontend',
    task: 'Built React view',
    status: 'completed',
    startedAt: '10:00:03',
    source: 'claude-code-runtime',
  });
  run = gateRes.nextState;
  assert.deepEqual(gateRes.newlyPausedGateIds, ['agent:project:reviewer']);
  assert.equal(run.steps['agent:project:reviewer'].status, 'awaiting-review');
  assert.equal(run.status, 'paused-review');

  // Approve gate -> reviewer finishes cleanly
  run = approveWorkflowReviewGate(run, 'agent:project:reviewer');
  run = engine.applyCoordinatorTeammateEvent(run, {
    id: 'tm-reviewer',
    name: 'reviewer',
    role: 'reviewer',
    task: 'LGTM',
    status: 'completed',
    startedAt: '10:00:05',
    source: 'claude-code-runtime',
  }).nextState;
  assert.equal(run.steps['agent:project:reviewer'].status, 'completed');
  assert.equal(run.status, 'completed');

  // Ensure StudioContext no longer executes per-node -p workflows via /session/send
  const ctxSrc = fsMod.readFileSync(
    pathMod.resolve(process.cwd(), 'src', 'context', 'StudioContext.tsx'),
    'utf8'
  );
  assert.doesNotMatch(ctxSrc, /launchWorkflowStep/);
  assert.doesNotMatch(ctxSrc, /workflowStepEsRef/);
});

