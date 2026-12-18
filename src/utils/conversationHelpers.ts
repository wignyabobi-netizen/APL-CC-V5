import { AgentMapDocument, ConversationSession } from '../types/studio';
import { normalizeLegacyChatTitle, normalizeLegacyTimeLabel } from './studioHelpers';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * Parses persisted conversations from storage.
 * - Empty storage, empty array, or malformed JSON strictly returns [].
 * - Deduplicates by stable conversation ID (keeping first occurrence).
 * - Never fabricates or seeds default/demo conversations.
 */
export function parseStoredConversations(
  raw: string | null,
  defaultProjectId: string
): ConversationSession[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return [];

    const seenIds = new Set<string>();
    const result: ConversationSession[] = [];

    for (let idx = 0; idx < parsed.length; idx++) {
      const item = parsed[idx];
      if (!item || typeof item !== 'object') continue;
      const c = item as Partial<ConversationSession>;
      const id =
        typeof c.id === 'string' && c.id.trim() ? c.id.trim() : `conv-${idx + 1}`;
      if (seenIds.has(id)) continue;
      seenIds.add(id);

      result.push({
        id,
        title: normalizeLegacyChatTitle(c.title, result.length),
        projectId:
          typeof c.projectId === 'string' && c.projectId.trim()
            ? c.projectId
            : defaultProjectId,
        claudeSessionId:
          typeof c.claudeSessionId === 'string' && c.claudeSessionId.trim()
            ? c.claudeSessionId.trim()
            : null,
        requestedAgentName:
          typeof c.requestedAgentName === 'string' && c.requestedAgentName.trim()
            ? c.requestedAgentName.trim()
            : null,
        createdAt: normalizeLegacyTimeLabel(c.createdAt || 'Baru'),
        updatedAt: normalizeLegacyTimeLabel(c.updatedAt || 'Siap'),
        messages: Array.isArray(c.messages) ? c.messages : [],
        toolTrace: Array.isArray(c.toolTrace) ? c.toolTrace : [],
        fileChanges: Array.isArray(c.fileChanges) ? c.fileChanges : [],
        nativeSubagents: Array.isArray(c.nativeSubagents) ? c.nativeSubagents : [],
        currentStage:
          typeof c.currentStage === 'string' && c.currentStage
            ? c.currentStage
            : 'Siaga · Siap menerima prompt',
        activeFile: typeof c.activeFile === 'string' ? c.activeFile : null,
        runtimeStatus: 'disconnected',
        pendingPermission: null,
      });
    }

    return result;
  } catch {
    return [];
  }
}

export function resolveActiveConversationId(
  list: ConversationSession[],
  savedId: string | null
): string | null {
  if (list.length === 0) return null;
  if (savedId && list.some((c) => c.id === savedId)) {
    return savedId;
  }
  return list[0]?.id ?? null;
}

export interface RemoveConversationResult {
  found: boolean;
  removed: ConversationSession | null;
  nextConversations: ConversationSession[];
  nextActiveId: string | null;
}

/**
 * Computes next conversations & active ID after removing `convId`.
 * Guarantees `nextActiveId === null` whenever the list becomes empty.
 */
export function computeConversationRemoval(
  conversations: ConversationSession[],
  activeConversationId: string | null,
  convId: string
): RemoveConversationResult {
  const idx = conversations.findIndex((c) => c.id === convId);
  if (idx === -1) {
    return {
      found: false,
      removed: null,
      nextConversations: conversations,
      nextActiveId:
        conversations.length === 0
          ? null
          : activeConversationId && conversations.some((c) => c.id === activeConversationId)
            ? activeConversationId
            : null,
    };
  }

  const removed = conversations[idx];
  const nextConversations = conversations.filter((c) => c.id !== convId);
  let nextActiveId: string | null;
  if (nextConversations.length === 0) {
    nextActiveId = null;
  } else if (activeConversationId === convId) {
    nextActiveId = nextConversations[Math.max(0, idx - 1)].id;
  } else {
    nextActiveId = activeConversationId;
  }

  return { found: true, removed, nextConversations, nextActiveId };
}

/**
 * Atomically writes conversations & active conversation ID to storage.
 * If the second write fails, restores the previous values so storage stays consistent.
 */
export function persistConversationRemovalAtomic(
  storage: StorageLike,
  keys: { conversationsKey: string; activeKey: string },
  nextConversations: ConversationSession[],
  nextActiveId: string | null
): void {
  let prevConversationsRaw: string | null = null;
  let prevActiveRaw: string | null = null;
  try {
    prevConversationsRaw = storage.getItem(keys.conversationsKey);
    prevActiveRaw = storage.getItem(keys.activeKey);
  } catch {
    // Proceed; subsequent setItem will throw if storage is unavailable
  }

  storage.setItem(keys.conversationsKey, JSON.stringify(nextConversations));
  try {
    if (nextActiveId) {
      storage.setItem(keys.activeKey, nextActiveId);
    } else {
      storage.removeItem(keys.activeKey);
    }
  } catch (err) {
    try {
      if (prevConversationsRaw !== null) {
        storage.setItem(keys.conversationsKey, prevConversationsRaw);
      } else {
        storage.removeItem(keys.conversationsKey);
      }
      if (prevActiveRaw !== null) {
        storage.setItem(keys.activeKey, prevActiveRaw);
      } else {
        storage.removeItem(keys.activeKey);
      }
    } catch {
      // Best-effort rollback
    }
    throw err;
  }
}

/**
 * Removes all references to a deleted conversation from an AgentMapDocument
 * without touching any other session's workspace or global custom agent profiles.
 */
export function pruneAgentMapForConversation(
  doc: AgentMapDocument,
  convId: string,
  subagentIds: string[] = []
): AgentMapDocument {
  const removedNodeIds = new Set<string>([`session:${convId}`]);
  for (const saId of subagentIds) {
    if (saId) removedNodeIds.add(`subagent:${saId}`);
  }

  const nextNodes = { ...doc.nodes };
  let nodesChanged = false;
  for (const nid of removedNodeIds) {
    if (nid in nextNodes) {
      delete nextNodes[nid];
      nodesChanged = true;
    }
  }

  const nextConnections = doc.connections.filter(
    (c) => !removedNodeIds.has(c.sourceNodeId) && !removedNodeIds.has(c.targetNodeId)
  );
  const connsChanged = nextConnections.length !== doc.connections.length;

  let nextWorkspaces = doc.workspaces;
  let workspacesChanged = false;
  if (doc.workspaces && convId in doc.workspaces) {
    nextWorkspaces = { ...doc.workspaces };
    delete nextWorkspaces[convId];
    workspacesChanged = true;
  }

  if (!nodesChanged && !connsChanged && !workspacesChanged) {
    return doc;
  }

  return {
    ...doc,
    nodes: nextNodes,
    connections: nextConnections,
    ...(nextWorkspaces ? { workspaces: nextWorkspaces } : {}),
  };
}
