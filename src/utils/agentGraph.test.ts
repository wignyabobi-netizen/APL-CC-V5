import test from 'node:test';
import assert from 'node:assert/strict';
import {
  agentNodeId,
  buildMultiAgentClipboardBundle,
  buildSessionOverviewGraph,
  buildSessionWorkspaceGraph,
  buildSingleAgentClipboardBundle,
  computeZoomAroundPointer,
  generateUniqueAgentSlug,
  GRAPH_STEP_SIZE,
  mergeWithAgentMapDocument,
  normalizeMarqueeRect,
  parseClipboardAgentBundle,
  rectsIntersect,
  remapAgentIdInWorkspaces,
  sanitizeAgentForJsonExport,
  sessionNodeId,
  snapToGrid,
} from './agentGraph';
import { AgentMapDocument, ConversationSession, CustomAgentProfile } from '../types/studio';

test('snapToGrid enforces discrete stepped grid coordinates without smoothing', () => {
  assert.equal(GRAPH_STEP_SIZE, 16);
  assert.equal(snapToGrid(0), 0);
  assert.equal(snapToGrid(7), 0);
  assert.equal(snapToGrid(9), 16);
  assert.equal(snapToGrid(31), 32);
  assert.equal(snapToGrid(-15), -16);
});

test('normalizeMarqueeRect and rectsIntersect select partially overlapping nodes accurately', () => {
  const marquee = normalizeMarqueeRect({ x: 300, y: 240 }, { x: 100, y: 120 });
  assert.deepEqual(marquee, { x: 100, y: 120, width: 200, height: 120 });

  // Partial overlap on bottom-right corner
  assert.equal(rectsIntersect(marquee, { x: 250, y: 210, width: 264, height: 112 }), true);
  // Completely outside
  assert.equal(rectsIntersect(marquee, { x: 400, y: 400, width: 264, height: 112 }), false);
});

test('computeZoomAroundPointer keeps world point under cursor stationary without changing node coordinates', () => {
  const next = computeZoomAroundPointer({
    viewport: { x: 100, y: 50, zoom: 1 },
    pointerLocalX: 400,
    pointerLocalY: 250,
    nextZoom: 1.5,
  });
  // Before zoom: world = (400 - 100)/1 = 300, (250 - 50)/1 = 200
  // After zoom 1.5: screen = 300*1.5 + next.x = 450 + (-50) = 400; 200*1.5 + (-50) = 250
  assert.equal(next.zoom, 1.5);
  assert.equal(Math.round(300 * next.zoom + next.x), 400);
  assert.equal(Math.round(200 * next.zoom + next.y), 250);
});

test('Single and multi-agent clipboard copy keeps separate un-truncated instructions and excludes secrets', () => {
  const longInstructionsA = 'FIRST LINE\n' + 'Analyze auth flows in detail. '.repeat(25);
  const longInstructionsB = 'SECOND LINE\n' + 'Write regression tests carefully. '.repeat(25);

  const agentA: CustomAgentProfile = {
    id: 'project:auditor',
    name: 'auditor',
    description: 'Security auditor',
    instructions: longInstructionsA,
    tools: ['Read', 'Grep'],
    disallowedTools: ['Bash'],
    scope: 'project',
    enabled: true,
    source: 'native-disk',
  };
  const agentB: CustomAgentProfile = {
    id: 'project:tester',
    name: 'tester',
    description: 'Test runner',
    instructions: longInstructionsB,
    tools: ['Read', 'Bash'],
    disallowedTools: [],
    scope: 'project',
    enabled: false,
    source: 'local-preset',
  };

  const single = buildSingleAgentClipboardBundle(agentA);
  assert.equal(single.agents.length, 1);
  assert.equal(single.agents[0].instructions, longInstructionsA);
  assert.equal(JSON.stringify(single).includes('sk-'), false);

  const multi = buildMultiAgentClipboardBundle({
    agents: [agentA, agentB],
    layouts: {
      [agentNodeId(agentA.id)]: {
        nodeId: agentNodeId(agentA.id),
        kind: 'agent',
        refId: agentA.id,
        x: 64,
        y: 128,
        width: 264,
        height: 112,
      },
      [agentNodeId(agentB.id)]: {
        nodeId: agentNodeId(agentB.id),
        kind: 'agent',
        refId: agentB.id,
        x: 400,
        y: 128,
        width: 264,
        height: 112,
      },
    },
    connections: [
      {
        id: 'conn-1',
        sourceNodeId: agentNodeId(agentA.id),
        targetNodeId: agentNodeId(agentB.id),
        label: 'verify',
        createdBy: 'user',
        createdAt: '2026-01-01T00:00:00Z',
      },
    ],
  });

  const roundTrip = parseClipboardAgentBundle(JSON.stringify(multi));
  assert.ok(roundTrip);
  assert.equal(roundTrip.agents.length, 2);
  // Instructions must remain completely distinct and untruncated
  assert.equal(roundTrip.agents[0].instructions, longInstructionsA);
  assert.equal(roundTrip.agents[1].instructions, longInstructionsB);
  assert.notEqual(roundTrip.agents[0].instructions, roundTrip.agents[1].instructions);
  assert.equal(roundTrip.connections.length, 1);
  assert.equal(roundTrip.connections[0].label, 'verify');

  // Unique non-colliding slug generation on Paste / Duplicate
  assert.equal(generateUniqueAgentSlug('auditor', ['auditor', 'tester']), 'auditor-copy');
  assert.equal(
    generateUniqueAgentSlug('auditor', ['auditor', 'auditor-copy']),
    'auditor-copy-2'
  );
});

test('mergeWithAgentMapDocument preserves persisted positions and distinguishes runtime nodes from custom agents', () => {
  const conv: ConversationSession = {
    id: 'conv-1',
    title: 'Chat 1',
    projectId: 'ws-current',
    claudeSessionId: null,
    createdAt: '10:00:00',
    updatedAt: 'Ready',
    messages: [],
    toolTrace: [],
    fileChanges: [],
    nativeSubagents: [
      {
        id: 'tool-sub-1',
        name: 'Subagent: Explore',
        description: 'Scan routes',
        status: 'running',
        startedAt: '10:01:00',
      },
    ],
    currentStage: 'Running',
    activeFile: null,
    runtimeStatus: 'running',
    pendingPermission: null,
  };
  const agent: CustomAgentProfile = {
    id: 'project:developer',
    name: 'developer',
    description: 'Dev profile',
    instructions: 'Build cleanly',
    tools: ['Read'],
    disallowedTools: [],
    scope: 'project',
    enabled: true,
    source: 'native-disk',
  };
  const doc: AgentMapDocument = {
    schemaVersion: 1,
    version: 2,
    updatedAt: '2026-01-01T00:00:00Z',
    updatedBy: 'claude-code',
    nodes: {
      [sessionNodeId('conv-1')]: {
        nodeId: sessionNodeId('conv-1'),
        kind: 'session',
        refId: 'conv-1',
        x: 160,
        y: 80,
        width: 264,
        height: 112,
      },
    },
    connections: [],
  };

  const merged = mergeWithAgentMapDocument({
    doc,
    conversations: [conv],
    customAgents: [agent],
    activeConversationId: 'conv-1',
  });

  const sessNode = merged.nodes.find((n) => n.kind === 'session');
  const subNode = merged.nodes.find((n) => n.kind === 'subagent');
  const agNode = merged.nodes.find((n) => n.kind === 'agent');
  assert.equal(sessNode?.x, 160);
  assert.equal(sessNode?.y, 80);
  assert.equal(subNode?.parentSessionNodeId, sessionNodeId('conv-1'));
  assert.equal(agNode?.profileAvailable, true);
  assert.equal(agNode?.enabled, true);
});

test('buildSessionOverviewGraph returns empty for 0 conversations, deduplicates IDs, sets displayIndex, and reflects renames', () => {
  const emptyDoc: AgentMapDocument = {
    schemaVersion: 1,
    version: 0,
    updatedAt: '2026-01-01T00:00:00Z',
    updatedBy: 'init',
    nodes: {},
    connections: [],
  };

  const empty = buildSessionOverviewGraph({
    doc: emptyDoc,
    conversations: [],
    activeConversationId: '',
  });
  assert.deepEqual(empty.nodes, []);
  assert.deepEqual(empty.layouts, {});

  const convA: ConversationSession = {
    id: 'conv-a',
    title: 'Fix auth bug',
    projectId: 'ws-current',
    claudeSessionId: null,
    createdAt: '10:00:00',
    updatedAt: 'Ready',
    messages: [],
    toolTrace: [],
    fileChanges: [],
    nativeSubagents: [],
    currentStage: 'Siaga',
    activeFile: null,
    runtimeStatus: 'idle',
    pendingPermission: null,
  };
  const convADup: ConversationSession = { ...convA, title: 'Duplicate ignored' };
  const convB: ConversationSession = { ...convA, id: 'conv-b', title: 'Add responsive sidebar' };

  const overview = buildSessionOverviewGraph({
    doc: emptyDoc,
    conversations: [convA, convADup, convB],
    activeConversationId: 'conv-b',
  });
  assert.equal(overview.nodes.length, 2);
  assert.equal(overview.nodes[0].refId, 'conv-a');
  assert.equal(overview.nodes[0].title, 'Fix auth bug');
  assert.equal(overview.nodes[0].displayIndex, 1);
  assert.equal(overview.nodes[1].refId, 'conv-b');
  assert.equal(overview.nodes[1].title, 'Add responsive sidebar');
  assert.equal(overview.nodes[1].displayIndex, 2);
  assert.equal(overview.nodes[1].isActiveTab, true);

  const renamed = buildSessionOverviewGraph({
    doc: emptyDoc,
    conversations: [{ ...convA, title: 'Auth bug fixed' }, convB],
    activeConversationId: 'conv-b',
  });
  assert.equal(renamed.nodes[0].title, 'Auth bug fixed');
});

test('buildSessionWorkspaceGraph strictly isolates Session A and Session B agents, subagents, layouts, and connections', () => {
  const agentA: CustomAgentProfile = {
    id: 'project:reviewer',
    name: 'reviewer',
    description: 'Code reviewer',
    instructions: 'Review PRs',
    tools: ['Read'],
    disallowedTools: [],
    scope: 'project',
    enabled: true,
    source: 'native-disk',
  };
  const agentB: CustomAgentProfile = {
    id: 'project:tester',
    name: 'tester',
    description: 'Test engineer',
    instructions: 'Run tests',
    tools: ['Bash'],
    disallowedTools: [],
    scope: 'project',
    enabled: false,
    source: 'native-disk',
  };
  const sessA: ConversationSession = {
    id: 'sess-a',
    title: 'Session A',
    projectId: 'ws-current',
    claudeSessionId: null,
    createdAt: '10:00:00',
    updatedAt: 'Ready',
    messages: [],
    toolTrace: [],
    fileChanges: [],
    nativeSubagents: [
      { id: 'sa-a', name: 'Subagent: A', description: 'Only A', status: 'running', startedAt: '10:01:00' },
    ],
    currentStage: 'Running',
    activeFile: null,
    runtimeStatus: 'running',
    pendingPermission: null,
  };
  const sessB: ConversationSession = {
    ...sessA,
    id: 'sess-b',
    title: 'Session B',
    runtimeStatus: 'idle',
    nativeSubagents: [
      { id: 'sa-b', name: 'Subagent: B', description: 'Only B', status: 'completed', startedAt: '10:02:00' },
    ],
  };

  const doc: AgentMapDocument = {
    schemaVersion: 1,
    version: 2,
    updatedAt: '2026-01-01T00:00:00Z',
    updatedBy: 'ui',
    nodes: {},
    connections: [],
    workspaces: {
      'sess-a': {
        attachedAgentIds: [agentA.id],
        nodes: {
          [sessionNodeId('sess-a')]: {
            nodeId: sessionNodeId('sess-a'),
            kind: 'session',
            refId: 'sess-a',
            x: 112,
            y: 64,
            width: 264,
            height: 112,
          },
        },
        connections: [
          {
            id: 'conn-a',
            sourceNodeId: sessionNodeId('sess-a'),
            targetNodeId: agentNodeId(agentA.id),
            label: 'review',
            createdBy: 'user',
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
      },
      'sess-b': {
        attachedAgentIds: [agentB.id],
        nodes: {},
        connections: [
          {
            id: 'conn-b',
            sourceNodeId: sessionNodeId('sess-b'),
            targetNodeId: agentNodeId(agentB.id),
            label: 'test',
            createdBy: 'user',
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
      },
    },
  };

  const graphA = buildSessionWorkspaceGraph({ doc, session: sessA, customAgents: [agentA, agentB] });
  const graphB = buildSessionWorkspaceGraph({ doc, session: sessB, customAgents: [agentA, agentB] });

  assert.deepEqual(
    graphA.nodes.map((n) => n.nodeId).sort(),
    ['agent:project:reviewer', 'session:sess-a', 'subagent:sa-a']
  );
  assert.equal(graphA.nodes.find((n) => n.kind === 'session')?.x, 112);
  assert.deepEqual(graphA.connections.map((c) => c.id), ['conn-a']);

  assert.deepEqual(
    graphB.nodes.map((n) => n.nodeId).sort(),
    ['agent:project:tester', 'session:sess-b', 'subagent:sa-b']
  );
  assert.equal(graphB.nodes.find((n) => n.kind === 'subagent')?.subagentStatus, 'completed');
  assert.equal(graphB.nodes.find((n) => n.kind === 'agent')?.enabled, false);
  assert.deepEqual(graphB.connections.map((c) => c.id), ['conn-b']);
});

test('buildSessionWorkspaceGraph safely falls back to legacy flat docs without mixing multiple sessions', () => {
  const agent1: CustomAgentProfile = {
    id: 'project:a1',
    name: 'a1',
    description: 'Agent 1',
    instructions: 'One',
    tools: [],
    disallowedTools: [],
    scope: 'project',
    enabled: true,
    source: 'native-disk',
  };
  const agent2: CustomAgentProfile = {
    ...agent1,
    id: 'project:a2',
    name: 'a2',
  };
  const sess1: ConversationSession = {
    id: 's1',
    title: 'S1',
    projectId: 'ws-current',
    claudeSessionId: null,
    createdAt: '10:00:00',
    updatedAt: 'Ready',
    messages: [],
    toolTrace: [],
    fileChanges: [],
    nativeSubagents: [],
    currentStage: 'Siaga',
    activeFile: null,
    runtimeStatus: 'idle',
    pendingPermission: null,
  };
  const sess2: ConversationSession = { ...sess1, id: 's2', title: 'S2' };

  // Single-session legacy flat doc preserves all legacy agents and connections
  const singleLegacy: AgentMapDocument = {
    schemaVersion: 1,
    version: 1,
    updatedAt: '2026-01-01T00:00:00Z',
    updatedBy: 'ui',
    nodes: {
      'session:s1': { nodeId: 'session:s1', kind: 'session', refId: 's1', x: 80, y: 80, width: 264, height: 112 },
      'agent:project:a1': { nodeId: 'agent:project:a1', kind: 'agent', refId: 'project:a1', x: 400, y: 80, width: 264, height: 112 },
    },
    connections: [
      { id: 'c1', sourceNodeId: 'session:s1', targetNodeId: 'agent:project:a1', label: 'go', createdBy: 'user', createdAt: '2026-01-01T00:00:00Z' },
    ],
  };
  const gSingle = buildSessionWorkspaceGraph({ doc: singleLegacy, session: sess1, customAgents: [agent1, agent2] });
  assert.deepEqual(gSingle.nodes.map((n) => n.nodeId).sort(), ['agent:project:a1', 'session:s1']);
  assert.deepEqual(gSingle.connections.map((c) => c.id), ['c1']);

  // Multi-session legacy flat doc only attaches agents directly connected to each session
  const multiLegacy: AgentMapDocument = {
    schemaVersion: 1,
    version: 1,
    updatedAt: '2026-01-01T00:00:00Z',
    updatedBy: 'ui',
    nodes: {
      'session:s1': { nodeId: 'session:s1', kind: 'session', refId: 's1', x: 0, y: 0, width: 264, height: 112 },
      'session:s2': { nodeId: 'session:s2', kind: 'session', refId: 's2', x: 0, y: 200, width: 264, height: 112 },
      'agent:project:a1': { nodeId: 'agent:project:a1', kind: 'agent', refId: 'project:a1', x: 300, y: 0, width: 264, height: 112 },
      'agent:project:a2': { nodeId: 'agent:project:a2', kind: 'agent', refId: 'project:a2', x: 300, y: 200, width: 264, height: 112 },
    },
    connections: [
      { id: 'c1', sourceNodeId: 'session:s1', targetNodeId: 'agent:project:a1', label: '', createdBy: 'user', createdAt: '2026-01-01T00:00:00Z' },
      { id: 'c2', sourceNodeId: 'session:s2', targetNodeId: 'agent:project:a2', label: '', createdBy: 'user', createdAt: '2026-01-01T00:00:00Z' },
    ],
  };
  const g1 = buildSessionWorkspaceGraph({ doc: multiLegacy, session: sess1, customAgents: [agent1, agent2] });
  const g2 = buildSessionWorkspaceGraph({ doc: multiLegacy, session: sess2, customAgents: [agent1, agent2] });
  assert.deepEqual(g1.nodes.map((n) => n.nodeId).sort(), ['agent:project:a1', 'session:s1']);
  assert.deepEqual(g2.nodes.map((n) => n.nodeId).sort(), ['agent:project:a2', 'session:s2']);
});

test('remapAgentIdInWorkspaces updates attachedAgentIds, nodes, and connections without touching unrelated sessions', () => {
  const doc: AgentMapDocument = {
    schemaVersion: 1,
    version: 1,
    updatedAt: '2026-01-01T00:00:00Z',
    updatedBy: 'ui',
    nodes: {},
    connections: [],
    workspaces: {
      s1: {
        attachedAgentIds: ['local:dev'],
        nodes: {
          'agent:local:dev': {
            nodeId: 'agent:local:dev',
            kind: 'agent',
            refId: 'local:dev',
            x: 160,
            y: 96,
            width: 264,
            height: 112,
          },
        },
        connections: [
          {
            id: 'e1',
            sourceNodeId: 'session:s1',
            targetNodeId: 'agent:local:dev',
            label: 'build',
            createdBy: 'user',
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
      },
      s2: {
        attachedAgentIds: ['project:other'],
        nodes: {},
        connections: [],
      },
    },
  };

  const remapped = remapAgentIdInWorkspaces(doc, 'local:dev', 'project:dev');
  assert.deepEqual(remapped.workspaces?.s1.attachedAgentIds, ['project:dev']);
  assert.equal('agent:local:dev' in (remapped.workspaces?.s1.nodes || {}), false);
  assert.equal(remapped.workspaces?.s1.nodes['agent:project:dev']?.refId, 'project:dev');
  assert.equal(remapped.workspaces?.s1.connections[0].targetNodeId, 'agent:project:dev');
  assert.equal(remapped.workspaces?.s2, doc.workspaces?.s2);
});

test('sanitizeAgentForJsonExport strips filePath and credential-like model values while preserving instructions', () => {
  const agent: CustomAgentProfile = {
    id: 'project:sec',
    name: 'sec',
    description: 'Security agent',
    instructions: 'Full multi-line instructions\nLine 2',
    tools: ['Read'],
    disallowedTools: ['Bash'],
    model: 'sk-secret-api_key-value',
    scope: 'project',
    enabled: true,
    source: 'native-disk',
    filePath: '/home/user/.claude/agents/sec.md',
  };
  const exported = sanitizeAgentForJsonExport(agent);
  assert.equal('filePath' in exported, false);
  assert.equal('model' in exported, false);
  assert.equal(exported.instructions, agent.instructions);

  const safe = sanitizeAgentForJsonExport({ ...agent, model: 'claude-sonnet-4-5' });
  assert.equal(safe.model, 'claude-sonnet-4-5');
});
