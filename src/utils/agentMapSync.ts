import type { AgentMapSaveStatus } from '../types/studio';

export interface AgentMapSyncState {
  localRevision: number;
  serverRevision: number;
  serverVersion: number;
  dirty: boolean;
  inFlight: boolean;
  status: AgentMapSaveStatus;
  lastError: string | null;
}

export function createInitialAgentMapSyncState(
  initialVersion = 0,
  wasDirty = false
): AgentMapSyncState {
  const safeVersion = Number.isFinite(initialVersion) && initialVersion >= 0 ? Math.floor(initialVersion) : 0;
  return {
    localRevision: wasDirty ? 1 : 0,
    serverRevision: 0,
    serverVersion: safeVersion,
    dirty: wasDirty,
    inFlight: false,
    status: wasDirty ? 'pending-sync' : 'saved',
    lastError: null,
  };
}

export function markLocalAgentMapEdit(state: AgentMapSyncState): AgentMapSyncState {
  return {
    ...state,
    localRevision: state.localRevision + 1,
    dirty: true,
    status: state.status === 'conflict' ? 'conflict' : 'pending-sync',
    lastError: null,
  };
}

export function beginAgentMapFlush(
  state: AgentMapSyncState,
  force = false
): { state: AgentMapSyncState; flushedRevision: number; expectedVersion: number | undefined } | null {
  if (state.inFlight) return null;
  if (!force && !state.dirty) return null;
  if (!force && state.status === 'conflict') return null;
  return {
    state: {
      ...state,
      inFlight: true,
      lastError: null,
    },
    flushedRevision: state.localRevision,
    expectedVersion: force ? undefined : state.serverVersion,
  };
}

export function completeAgentMapFlushSuccess(
  state: AgentMapSyncState,
  flushedRevision: number,
  newServerVersion: number
): AgentMapSyncState {
  const stillDirty = state.localRevision > flushedRevision;
  return {
    ...state,
    serverRevision: Math.max(state.serverRevision, flushedRevision),
    serverVersion: Number.isFinite(newServerVersion) ? newServerVersion : state.serverVersion,
    dirty: stillDirty,
    inFlight: false,
    status: stillDirty ? 'pending-sync' : 'saved',
    lastError: null,
  };
}

export function completeAgentMapFlushConflict(
  state: AgentMapSyncState,
  diskVersion: number
): AgentMapSyncState {
  return {
    ...state,
    serverVersion: Number.isFinite(diskVersion) ? diskVersion : state.serverVersion,
    dirty: true,
    inFlight: false,
    status: 'conflict',
    lastError: 'AGENT_MAP_CONFLICT',
  };
}

export function completeAgentMapFlushFailure(
  state: AgentMapSyncState,
  error: string,
  offline: boolean
): AgentMapSyncState {
  return {
    ...state,
    dirty: true,
    inFlight: false,
    status: offline ? 'pending-sync' : 'failed',
    lastError: error || 'Sync failed',
  };
}

export function applyRemoteAgentMapDocument(
  state: AgentMapSyncState,
  remoteVersion: number
): AgentMapSyncState {
  return {
    ...state,
    serverVersion: Number.isFinite(remoteVersion) ? remoteVersion : state.serverVersion,
    serverRevision: state.localRevision,
    dirty: false,
    inFlight: false,
    status: 'saved',
    lastError: null,
  };
}

export function shouldScheduleFollowUpFlush(state: AgentMapSyncState): boolean {
  return !state.inFlight && state.dirty && state.status !== 'conflict';
}
