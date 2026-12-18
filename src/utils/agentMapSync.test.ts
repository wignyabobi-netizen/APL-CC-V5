import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRemoteAgentMapDocument,
  beginAgentMapFlush,
  completeAgentMapFlushConflict,
  completeAgentMapFlushFailure,
  completeAgentMapFlushSuccess,
  createInitialAgentMapSyncState,
  markLocalAgentMapEdit,
  shouldScheduleFollowUpFlush,
} from './agentMapSync.ts';

test('agentMapSync coalesces concurrent edits and only reports saved when latest revision is persisted', () => {
  let state = createInitialAgentMapSyncState(2, false);
  assert.equal(state.status, 'saved');

  // Edit 1
  state = markLocalAgentMapEdit(state);
  assert.equal(state.localRevision, 1);
  assert.equal(state.status, 'pending-sync');

  const flush1 = beginAgentMapFlush(state);
  assert.ok(flush1);
  assert.equal(flush1.expectedVersion, 2);
  assert.equal(flush1.flushedRevision, 1);
  state = flush1.state;

  // Edit 2 arrives while flush 1 is still in flight
  state = markLocalAgentMapEdit(state);
  assert.equal(state.localRevision, 2);
  assert.equal(beginAgentMapFlush(state), null, 'Must serialize concurrent writes');

  // Flush 1 completes -> serverVersion advances to 3, but localRevision 2 is still dirty!
  state = completeAgentMapFlushSuccess(state, flush1.flushedRevision, 3);
  assert.equal(state.serverVersion, 3);
  assert.equal(state.dirty, true);
  assert.equal(state.status, 'pending-sync');
  assert.equal(shouldScheduleFollowUpFlush(state), true);

  // Flush 2 sends expectedVersion 3
  const flush2 = beginAgentMapFlush(state);
  assert.ok(flush2);
  assert.equal(flush2.expectedVersion, 3);
  state = completeAgentMapFlushSuccess(flush2.state, flush2.flushedRevision, 4);
  assert.equal(state.dirty, false);
  assert.equal(state.status, 'saved');
  assert.equal(state.serverVersion, 4);
});

test('agentMapSync transitions honestly to conflict, pending-sync (offline), and failed (server error)', () => {
  let state = markLocalAgentMapEdit(createInitialAgentMapSyncState(1, false));
  const f1 = beginAgentMapFlush(state)!;
  state = completeAgentMapFlushConflict(f1.state, 5);
  assert.equal(state.status, 'conflict');
  assert.equal(state.serverVersion, 5);
  assert.equal(beginAgentMapFlush(state, false), null, 'Must block non-forced flush during conflict');

  // Reload remote clears conflict
  state = applyRemoteAgentMapDocument(state, 5);
  assert.equal(state.status, 'saved');
  assert.equal(state.dirty, false);

  // Offline failure keeps pending-sync
  state = markLocalAgentMapEdit(state);
  const f2 = beginAgentMapFlush(state)!;
  state = completeAgentMapFlushFailure(f2.state, 'Network', true);
  assert.equal(state.status, 'pending-sync');
  assert.equal(state.dirty, true);

  // Online HTTP 500 reports failed
  const f3 = beginAgentMapFlush(state)!;
  state = completeAgentMapFlushFailure(f3.state, 'HTTP 500', false);
  assert.equal(state.status, 'failed');
});
