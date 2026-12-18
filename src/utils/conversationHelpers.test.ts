import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeConversationRemoval,
  parseStoredConversations,
  persistConversationRemovalAtomic,
  pruneAgentMapForConversation,
  resolveActiveConversationId,
  StorageLike,
} from './conversationHelpers';
import { AgentMapDocument, ConversationSession } from '../types/studio';

function makeConv(id: string, title: string, subagentIds: string[] = []): ConversationSession {
  return {
    id,
    title,
    projectId: 'ws-current',
    claudeSessionId: null,
    requestedAgentName: null,
    createdAt: '10:00:00',
    updatedAt: 'Ready',
    messages: [],
    toolTrace: [],
    fileChanges: [],
    nativeSubagents: subagentIds.map((saId) => ({
      id: saId,
      name: `Subagent: ${saId}`,
      description: 'Observed subagent',
      status: 'completed',
      startedAt: '10:01:00',
    })),
    currentStage: 'Siaga',
    activeFile: null,
    runtimeStatus: 'disconnected',
    pendingPermission: null,
  };
}

function createMemoryStorage(initial: Record<string, string> = {}): {
  storage: StorageLike;
  data: Map<string, string>;
} {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    storage: {
      getItem: (key) => (data.has(key) ? data.get(key)! : null),
      setItem: (key, value) => {
        data.set(key, value);
      },
      removeItem: (key) => {
        data.delete(key);
      },
    },
  };
}

test('parseStoredConversations strictly returns [] for null, empty, non-array, or malformed JSON', () => {
  assert.deepEqual(parseStoredConversations(null, 'ws-current'), []);
  assert.deepEqual(parseStoredConversations('', 'ws-current'), []);
  assert.deepEqual(parseStoredConversations('[]', 'ws-current'), []);
  assert.deepEqual(parseStoredConversations('{}', 'ws-current'), []);
  assert.deepEqual(parseStoredConversations('{not valid json', 'ws-current'), []);
});

test('parseStoredConversations deduplicates by stable ID and never seeds mock conversations', () => {
  const raw = JSON.stringify([
    { id: 'c-1', title: 'First title', messages: [] },
    { id: 'c-1', title: 'Duplicate title', messages: [] },
    { id: 'c-2', title: 'Second title', messages: [] },
    null,
    'invalid-entry',
  ]);
  const parsed = parseStoredConversations(raw, 'ws-current');
  assert.equal(parsed.length, 2);
  assert.deepEqual(
    parsed.map((c) => ({ id: c.id, title: c.title })),
    [
      { id: 'c-1', title: 'First title' },
      { id: 'c-2', title: 'Second title' },
    ]
  );
  assert.equal(parsed[0].runtimeStatus, 'disconnected');
  assert.equal(parsed[0].pendingPermission, null);
});

test('resolveActiveConversationId returns null when empty and selects matching or first when non-empty', () => {
  assert.equal(resolveActiveConversationId([], 'c-1'), null);
  assert.equal(resolveActiveConversationId([], null), null);

  const list = [makeConv('c-1', 'One'), makeConv('c-2', 'Two')];
  assert.equal(resolveActiveConversationId(list, 'c-2'), 'c-2');
  assert.equal(resolveActiveConversationId(list, 'deleted-id'), 'c-1');
  assert.equal(resolveActiveConversationId(list, null), 'c-1');
});

test('computeConversationRemoval reaches [] and null when deleting the last conversation', () => {
  const only = makeConv('c-1', 'Last');
  const res = computeConversationRemoval([only], 'c-1', 'c-1');
  assert.equal(res.found, true);
  assert.equal(res.removed?.id, 'c-1');
  assert.deepEqual(res.nextConversations, []);
  assert.equal(res.nextActiveId, null);
});

test('computeConversationRemoval handles middle active, non-active, and missing IDs', () => {
  const list = [makeConv('c-1', 'A'), makeConv('c-2', 'B'), makeConv('c-3', 'C')];

  const mid = computeConversationRemoval(list, 'c-2', 'c-2');
  assert.equal(mid.found, true);
  assert.deepEqual(
    mid.nextConversations.map((c) => c.id),
    ['c-1', 'c-3']
  );
  assert.equal(mid.nextActiveId, 'c-1');

  const first = computeConversationRemoval(list, 'c-1', 'c-1');
  assert.equal(first.nextActiveId, 'c-2');

  const nonActive = computeConversationRemoval(list, 'c-1', 'c-3');
  assert.equal(nonActive.nextActiveId, 'c-1');

  const missing = computeConversationRemoval(list, 'c-2', 'does-not-exist');
  assert.equal(missing.found, false);
  assert.equal(missing.nextConversations.length, 3);
  assert.equal(missing.nextActiveId, 'c-2');

  const missingEmpty = computeConversationRemoval([], 'stale', 'does-not-exist');
  assert.equal(missingEmpty.found, false);
  assert.equal(missingEmpty.nextActiveId, null);
});

test('persistConversationRemovalAtomic writes both keys and removes activeKey when null', () => {
  const { storage, data } = createMemoryStorage({
    convs: JSON.stringify([makeConv('c-1', 'A')]),
    active: 'c-1',
  });
  persistConversationRemovalAtomic(
    storage,
    { conversationsKey: 'convs', activeKey: 'active' },
    [],
    null
  );
  assert.equal(data.get('convs'), '[]');
  assert.equal(data.has('active'), false);
});

test('persistConversationRemovalAtomic rolls back conversationsKey if the second storage write fails', () => {
  const initialRaw = JSON.stringify([makeConv('c-1', 'A'), makeConv('c-2', 'B')]);
  const { storage, data } = createMemoryStorage({
    convs: initialRaw,
    active: 'c-1',
  });
  const failingStorage: StorageLike = {
    getItem: storage.getItem,
    setItem: (key, value) => {
      if (key === 'active') {
        throw new Error('QuotaExceededError');
      }
      storage.setItem(key, value);
    },
    removeItem: (key) => {
      if (key === 'active') {
        throw new Error('QuotaExceededError');
      }
      storage.removeItem(key);
    },
  };

  assert.throws(
    () =>
      persistConversationRemovalAtomic(
        failingStorage,
        { conversationsKey: 'convs', activeKey: 'active' },
        [makeConv('c-2', 'B')],
        'c-2'
      ),
    /QuotaExceededError/
  );
  assert.equal(data.get('convs'), initialRaw);
  assert.equal(data.get('active'), 'c-1');
});

test('pruneAgentMapForConversation deletes target session, subagents, touching edges, and workspace only', () => {
  const doc: AgentMapDocument = {
    schemaVersion: 1,
    version: 3,
    updatedAt: '2026-01-01T00:00:00Z',
    updatedBy: 'ui',
    nodes: {
      'session:c-1': { nodeId: 'session:c-1', kind: 'session', refId: 'c-1', x: 0, y: 0, width: 264, height: 112 },
      'subagent:sa-1': { nodeId: 'subagent:sa-1', kind: 'subagent', refId: 'sa-1', x: 0, y: 160, width: 264, height: 112 },
      'session:c-2': { nodeId: 'session:c-2', kind: 'session', refId: 'c-2', x: 320, y: 0, width: 264, height: 112 },
      'agent:project:dev': { nodeId: 'agent:project:dev', kind: 'agent', refId: 'project:dev', x: 320, y: 160, width: 264, height: 112 },
    },
    connections: [
      { id: 'e1', sourceNodeId: 'session:c-1', targetNodeId: 'agent:project:dev', label: '', createdBy: 'user', createdAt: '2026-01-01T00:00:00Z' },
      { id: 'e2', sourceNodeId: 'subagent:sa-1', targetNodeId: 'agent:project:dev', label: '', createdBy: 'user', createdAt: '2026-01-01T00:00:00Z' },
      { id: 'e3', sourceNodeId: 'session:c-2', targetNodeId: 'agent:project:dev', label: '', createdBy: 'user', createdAt: '2026-01-01T00:00:00Z' },
    ],
    workspaces: {
      'c-1': { attachedAgentIds: ['project:dev'], nodes: {}, connections: [] },
      'c-2': { attachedAgentIds: ['project:dev'], nodes: {}, connections: [] },
    },
  };

  const pruned = pruneAgentMapForConversation(doc, 'c-1', ['sa-1']);
  assert.equal('session:c-1' in pruned.nodes, false);
  assert.equal('subagent:sa-1' in pruned.nodes, false);
  assert.equal('session:c-2' in pruned.nodes, true);
  assert.equal('agent:project:dev' in pruned.nodes, true);
  assert.deepEqual(
    pruned.connections.map((c) => c.id),
    ['e3']
  );
  assert.deepEqual(Object.keys(pruned.workspaces || {}), ['c-2']);

  // Calling prune again for an already-absent ID returns the same object reference (no-op)
  assert.equal(pruneAgentMapForConversation(pruned, 'c-1', ['sa-1']), pruned);
});
