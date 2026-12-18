import {
  AgentMapDocument,
  AgentMapViewport,
  ClipboardAgentBundle,
  ConversationSession,
  CustomAgentProfile,
  GraphNodeKind,
  GraphNodeLayout,
  NativeSubagentTrace,
  RuntimeTeammateTrace,
  SessionWorkspaceMap,
  WorkflowConnection,
  WorkflowFailurePolicy,
} from '../types/studio';
import { sanitizeAgentSlug } from './studioHelpers';

export const GRAPH_STEP_SIZE = 16;
export const MIN_GRAPH_ZOOM = 0.35;
export const MAX_GRAPH_ZOOM = 2.0;
export const DEFAULT_NODE_WIDTH = 272;
export const DEFAULT_NODE_HEIGHT = 128;

export interface GraphRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LiveGraphNode {
  nodeId: string;
  kind: GraphNodeKind;
  refId: string;
  title: string;
  subtitle: string;
  x: number;
  y: number;
  width: number;
  height: number;
  // Status differentiation
  profileAvailable?: boolean;
  enabled?: boolean;
  runtimeStatus?: ConversationSession['runtimeStatus'];
  subagentStatus?: NativeSubagentTrace['status'];
  teammateStatus?: RuntimeTeammateTrace['status'];
  teammateRole?: string;
  teamName?: string;
  parentSessionNodeId?: string;
  isActiveTab?: boolean;
  source?: CustomAgentProfile['source'];
  scope?: CustomAgentProfile['scope'];
  fileChangesCount?: number;
  toolTraceCount?: number;
  toolsPreview?: string;
  reviewGate?: boolean;
  stepPrompt?: string;
  failurePolicy?: WorkflowFailurePolicy;
  /** 1-based display-order index for Session Overview (never replaces refId/title). */
  displayIndex?: number;
}

export function sessionNodeId(convId: string): string {
  return `session:${convId}`;
}

export function subagentNodeId(saId: string): string {
  return `subagent:${saId}`;
}

export function teammateNodeId(tmId: string): string {
  return `teammate:${tmId}`;
}

export function agentNodeId(agentId: string): string {
  return `agent:${agentId}`;
}

export function snapToGrid(value: number, step = GRAPH_STEP_SIZE): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value / step) * step;
}

export function snapPointToGrid(
  point: { x: number; y: number },
  step = GRAPH_STEP_SIZE
): { x: number; y: number } {
  return {
    x: snapToGrid(point.x, step),
    y: snapToGrid(point.y, step),
  };
}

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(MIN_GRAPH_ZOOM, Math.min(MAX_GRAPH_ZOOM, Number(zoom.toFixed(3))));
}

export function screenToWorld(
  clientX: number,
  clientY: number,
  containerRect: { left: number; top: number },
  viewport: AgentMapViewport
): { x: number; y: number } {
  return {
    x: (clientX - containerRect.left - viewport.x) / viewport.zoom,
    y: (clientY - containerRect.top - viewport.y) / viewport.zoom,
  };
}

export function computeZoomAroundPointer(options: {
  viewport: AgentMapViewport;
  pointerLocalX: number;
  pointerLocalY: number;
  nextZoom: number;
}): AgentMapViewport {
  const clamped = clampZoom(options.nextZoom);
  const worldX = (options.pointerLocalX - options.viewport.x) / options.viewport.zoom;
  const worldY = (options.pointerLocalY - options.viewport.y) / options.viewport.zoom;
  return {
    zoom: clamped,
    x: Math.round(options.pointerLocalX - worldX * clamped),
    y: Math.round(options.pointerLocalY - worldY * clamped),
  };
}

export function normalizeMarqueeRect(
  start: { x: number; y: number },
  end: { x: number; y: number }
): GraphRect {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

export function rectsIntersect(a: GraphRect, b: GraphRect): boolean {
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  );
}

/**
 * Finds the nearest grid-snapped paste origin so none of the newly pasted nodes
 * overlap any existing node rectangle in the workspace (with minimal gap).
 */
export function findNonOverlappingPasteOrigin(options: {
  desiredOrigin: { x: number; y: number };
  offsets: Array<{ dx: number; dy: number; width?: number; height?: number }>;
  existingRects: readonly GraphRect[];
  step?: number;
  gap?: number;
  maxAttempts?: number;
}): { x: number; y: number } {
  const step = options.step ?? GRAPH_STEP_SIZE * 2;
  const gap = options.gap ?? 12;
  const maxAttempts = options.maxAttempts ?? 48;
  const baseX = snapToGrid(options.desiredOrigin.x);
  const baseY = snapToGrid(options.desiredOrigin.y);

  const overlapsAny = (ox: number, oy: number): boolean => {
    for (const off of options.offsets) {
      const w = off.width ?? DEFAULT_NODE_WIDTH;
      const h = off.height ?? DEFAULT_NODE_HEIGHT;
      const candidate: GraphRect = {
        x: snapToGrid(ox + off.dx) - gap,
        y: snapToGrid(oy + off.dy) - gap,
        width: w + gap * 2,
        height: h + gap * 2,
      };
      for (const existing of options.existingRects) {
        if (rectsIntersect(candidate, existing)) return true;
      }
    }
    return false;
  };

  if (!overlapsAny(baseX, baseY)) return { x: baseX, y: baseY };

  // Spiral/step outward diagonally and orthogonally until a clear slot is found
  for (let i = 1; i <= maxAttempts; i++) {
    const candidates = [
      { x: baseX + i * step, y: baseY + i * step },
      { x: baseX + i * (DEFAULT_NODE_WIDTH + 32), y: baseY },
      { x: baseX, y: baseY + i * (DEFAULT_NODE_HEIGHT + 48) },
      { x: baseX + i * (DEFAULT_NODE_WIDTH + 32), y: baseY + i * (DEFAULT_NODE_HEIGHT + 48) },
    ];
    for (const c of candidates) {
      const sx = snapToGrid(c.x);
      const sy = snapToGrid(c.y);
      if (!overlapsAny(sx, sy)) return { x: sx, y: sy };
    }
  }

  return { x: snapToGrid(baseX + step), y: snapToGrid(baseY + step) };
}

export function computeFitViewport(options: {
  nodes: Array<{ x: number; y: number; width: number; height: number }>;
  canvasWidth: number;
  canvasHeight: number;
  padding?: number;
}): AgentMapViewport {
  const pad = options.padding ?? 48;
  if (options.nodes.length === 0 || options.canvasWidth <= 0 || options.canvasHeight <= 0) {
    return { x: 24, y: 24, zoom: 1 };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const n of options.nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.width);
    maxY = Math.max(maxY, n.y + n.height);
  }

  const contentW = Math.max(120, maxX - minX);
  const contentH = Math.max(80, maxY - minY);
  const availW = Math.max(120, options.canvasWidth - pad * 2);
  const availH = Math.max(120, options.canvasHeight - pad * 2);
  const fitZoom = clampZoom(Math.min(1.05, availW / contentW, availH / contentH));

  const centerX = minX + contentW / 2;
  const centerY = minY + contentH / 2;

  return {
    zoom: fitZoom,
    x: Math.round(options.canvasWidth / 2 - centerX * fitZoom),
    y: Math.round(options.canvasHeight / 2 - centerY * fitZoom),
  };
}

export function generateUniqueAgentSlug(
  baseName: string,
  existingNames: Iterable<string>
): string {
  const existing = new Set(Array.from(existingNames, (s) => s.toLowerCase()));
  const cleanBase = sanitizeAgentSlug(baseName) || 'agent';
  if (!existing.has(cleanBase.toLowerCase())) return cleanBase;

  const copyBase = cleanBase.endsWith('-copy') ? cleanBase : `${cleanBase}-copy`;
  if (!existing.has(copyBase.toLowerCase())) return copyBase.slice(0, 64);

  let counter = 2;
  while (counter < 999) {
    const candidate = `${copyBase}-${counter}`.slice(0, 64);
    if (!existing.has(candidate.toLowerCase())) return candidate;
    counter++;
  }
  return `${copyBase}-${Date.now().toString(36)}`.slice(0, 64);
}

const SECRET_FIELD_PATTERN = /(api_?key|token|secret|password|credential|auth)/i;

function sanitizeExportedAgent(
  agent: CustomAgentProfile,
  layoutOffset?: { dx: number; dy: number }
): ClipboardAgentBundle['agents'][number] {
  return {
    name: agent.name,
    description: agent.description,
    // Keep instructions completely intact and never truncated or merged
    instructions: agent.instructions,
    tools: [...agent.tools],
    disallowedTools: [...agent.disallowedTools],
    ...(agent.model && !SECRET_FIELD_PATTERN.test(agent.model) ? { model: agent.model } : {}),
    ...(agent.permissionMode ? { permissionMode: agent.permissionMode } : {}),
    ...(agent.maxTurns ? { maxTurns: agent.maxTurns } : {}),
    scope: agent.scope,
    enabled: agent.enabled,
    sourceNodeId: agentNodeId(agent.id),
    ...(layoutOffset ? { layoutOffset } : {}),
  };
}

/**
 * Strips any unexpected credential-like fields and host filesystem paths before
 * exporting custom agent profiles as JSON.
 */
export function sanitizeAgentForJsonExport(
  agent: CustomAgentProfile
): Omit<CustomAgentProfile, 'filePath'> {
  return {
    id: agent.id,
    name: agent.name,
    description: agent.description,
    instructions: agent.instructions,
    tools: [...agent.tools],
    disallowedTools: [...agent.disallowedTools],
    ...(agent.model && !SECRET_FIELD_PATTERN.test(agent.model) ? { model: agent.model } : {}),
    ...(agent.permissionMode ? { permissionMode: agent.permissionMode } : {}),
    ...(agent.maxTurns ? { maxTurns: agent.maxTurns } : {}),
    scope: agent.scope,
    enabled: agent.enabled,
    source: agent.source,
  };
}

export function buildSingleAgentClipboardBundle(agent: CustomAgentProfile): ClipboardAgentBundle {
  return {
    bundleType: 'apl-cc-agent-bundle',
    schemaVersion: 1,
    copiedAt: new Date().toISOString(),
    agents: [sanitizeExportedAgent(agent, { dx: 0, dy: 0 })],
    connections: [],
  };
}

export function buildMultiAgentClipboardBundle(options: {
  agents: CustomAgentProfile[];
  layouts: Record<string, GraphNodeLayout>;
  connections: WorkflowConnection[];
}): ClipboardAgentBundle {
  if (options.agents.length === 0) {
    return {
      bundleType: 'apl-cc-agent-bundle',
      schemaVersion: 1,
      copiedAt: new Date().toISOString(),
      agents: [],
      connections: [],
    };
  }

  let anchorX = Infinity;
  let anchorY = Infinity;
  for (const ag of options.agents) {
    const pos = options.layouts[agentNodeId(ag.id)];
    if (pos) {
      anchorX = Math.min(anchorX, pos.x);
      anchorY = Math.min(anchorY, pos.y);
    }
  }
  if (!Number.isFinite(anchorX)) anchorX = 0;
  if (!Number.isFinite(anchorY)) anchorY = 0;

  const nodeToName = new Map<string, string>();
  const exportedAgents = options.agents.map((ag, idx) => {
    const nid = agentNodeId(ag.id);
    nodeToName.set(nid, ag.name);
    const pos = options.layouts[nid];
    const offset = pos
      ? { dx: snapToGrid(pos.x - anchorX), dy: snapToGrid(pos.y - anchorY) }
      : { dx: snapToGrid(idx * 288), dy: 0 };
    return sanitizeExportedAgent(ag, offset);
  });

  const internalConnections: ClipboardAgentBundle['connections'] = [];
  for (const conn of options.connections) {
    const sourceName = nodeToName.get(conn.sourceNodeId);
    const targetName = nodeToName.get(conn.targetNodeId);
    if (sourceName && targetName && sourceName !== targetName) {
      internalConnections.push({
        sourceName,
        targetName,
        type: conn.type || 'dependency',
        label: conn.label,
      });
    }
  }

  return {
    bundleType: 'apl-cc-agent-bundle',
    schemaVersion: 1,
    copiedAt: new Date().toISOString(),
    agents: exportedAgents,
    connections: internalConnections,
  };
}

export function parseClipboardAgentBundle(rawText: string): ClipboardAgentBundle | null {
  try {
    const parsed = JSON.parse(rawText) as Partial<ClipboardAgentBundle>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.bundleType !== 'apl-cc-agent-bundle' ||
      !Array.isArray(parsed.agents) ||
      parsed.agents.length === 0
    ) {
      return null;
    }

    const agents: ClipboardAgentBundle['agents'] = [];
    for (const rawAgent of parsed.agents) {
      if (!rawAgent || typeof rawAgent !== 'object') continue;
      const slug = sanitizeAgentSlug(String(rawAgent.name || ''));
      if (!slug) continue;
      agents.push({
        name: slug,
        description: String(rawAgent.description || ''),
        instructions: String(rawAgent.instructions || ''),
        tools: Array.isArray(rawAgent.tools) ? rawAgent.tools.map(String) : [],
        disallowedTools: Array.isArray(rawAgent.disallowedTools)
          ? rawAgent.disallowedTools.map(String)
          : [],
        model:
          typeof rawAgent.model === 'string' && !SECRET_FIELD_PATTERN.test(rawAgent.model)
            ? rawAgent.model
            : undefined,
        permissionMode: rawAgent.permissionMode,
        maxTurns: typeof rawAgent.maxTurns === 'number' ? rawAgent.maxTurns : undefined,
        scope: rawAgent.scope === 'user' ? 'user' : 'project',
        enabled: rawAgent.enabled !== false,
        layoutOffset:
          rawAgent.layoutOffset &&
          Number.isFinite(rawAgent.layoutOffset.dx) &&
          Number.isFinite(rawAgent.layoutOffset.dy)
            ? {
                dx: snapToGrid(rawAgent.layoutOffset.dx),
                dy: snapToGrid(rawAgent.layoutOffset.dy),
              }
            : undefined,
      });
    }

    if (agents.length === 0) return null;

    const connections = Array.isArray(parsed.connections)
      ? parsed.connections
          .filter(
            (c) =>
              c &&
              typeof c.sourceName === 'string' &&
              typeof c.targetName === 'string' &&
              c.sourceName !== c.targetName
          )
          .map((c) => ({
            sourceName: String(c.sourceName),
            targetName: String(c.targetName),
            type:
              c.type === 'dependency' || c.type === 'handoff' || c.type === 'workflow'
                ? c.type
                : 'dependency',
            label: typeof c.label === 'string' ? c.label : '',
          }))
      : [];

    return {
      bundleType: 'apl-cc-agent-bundle',
      schemaVersion: 1,
      copiedAt: String(parsed.copiedAt || new Date().toISOString()),
      agents,
      connections,
    };
  } catch {
    return null;
  }
}

export function buildDefaultLayouts(options: {
  conversations: ConversationSession[];
  customAgents: CustomAgentProfile[];
}): Record<string, GraphNodeLayout> {
  const nodes: Record<string, GraphNodeLayout> = {};

  options.conversations.forEach((sess, idx) => {
    const sid = sessionNodeId(sess.id);
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    nodes[sid] = {
      nodeId: sid,
      kind: 'session',
      refId: sess.id,
      x: snapToGrid(48 + col * 304),
      y: snapToGrid(48 + row * 144),
      width: DEFAULT_NODE_WIDTH,
      height: DEFAULT_NODE_HEIGHT,
    };

    sess.nativeSubagents.forEach((sa, sIdx) => {
      const subId = subagentNodeId(sa.id);
      nodes[subId] = {
        nodeId: subId,
        kind: 'subagent',
        refId: sa.id,
        x: snapToGrid(48 + sIdx * 288),
        y: snapToGrid(224),
        width: DEFAULT_NODE_WIDTH,
        height: DEFAULT_NODE_HEIGHT,
      };
    });
  });

  const hasSubagents = options.conversations.some((c) => c.nativeSubagents.length > 0);
  const sessionRows = Math.max(1, Math.ceil(options.conversations.length / 3));
  const agentBaseY = snapToGrid(48 + sessionRows * 144 + (hasSubagents ? 160 : 48));

  options.customAgents.forEach((agent, idx) => {
    const aid = agentNodeId(agent.id);
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    nodes[aid] = {
      nodeId: aid,
      kind: 'agent',
      refId: agent.id,
      x: snapToGrid(48 + col * 304),
      y: snapToGrid(agentBaseY + row * 144),
      width: DEFAULT_NODE_WIDTH,
      height: DEFAULT_NODE_HEIGHT,
    };
  });

  return nodes;
}

export function mergeWithAgentMapDocument(options: {
  doc: AgentMapDocument;
  conversations: ConversationSession[];
  customAgents: CustomAgentProfile[];
  activeConversationId: string;
}): {
  nodes: LiveGraphNode[];
  layouts: Record<string, GraphNodeLayout>;
} {
  const defaults = buildDefaultLayouts({
    conversations: options.conversations,
    customAgents: options.customAgents,
  });

  const mergedLayouts: Record<string, GraphNodeLayout> = {};
  const liveNodes: LiveGraphNode[] = [];

  for (const sess of options.conversations) {
    const nid = sessionNodeId(sess.id);
    const persisted = options.doc.nodes[nid];
    if (persisted?.hidden) continue;
    const base = defaults[nid];
    const layout: GraphNodeLayout = persisted
      ? {
          ...persisted,
          x: snapToGrid(persisted.x),
          y: snapToGrid(persisted.y),
          width: persisted.width || DEFAULT_NODE_WIDTH,
          height: persisted.height || DEFAULT_NODE_HEIGHT,
        }
      : base;
    mergedLayouts[nid] = layout;
    liveNodes.push({
      nodeId: nid,
      kind: 'session',
      refId: sess.id,
      title: sess.title,
      subtitle: sess.currentStage,
      x: layout.x,
      y: layout.y,
      width: layout.width,
      height: layout.height,
      runtimeStatus: sess.runtimeStatus,
      isActiveTab: sess.id === options.activeConversationId,
      fileChangesCount: sess.fileChanges.length,
      toolTraceCount: sess.toolTrace.length,
    });

    for (const sa of sess.nativeSubagents) {
      const subId = subagentNodeId(sa.id);
      const subPersisted = options.doc.nodes[subId];
      if (subPersisted?.hidden) continue;
      const subBase = defaults[subId];
      const subLayout: GraphNodeLayout = subPersisted
        ? {
            ...subPersisted,
            x: snapToGrid(subPersisted.x),
            y: snapToGrid(subPersisted.y),
            width: subPersisted.width || DEFAULT_NODE_WIDTH,
            height: subPersisted.height || DEFAULT_NODE_HEIGHT,
          }
        : subBase;
      mergedLayouts[subId] = subLayout;
      liveNodes.push({
        nodeId: subId,
        kind: 'subagent',
        refId: sa.id,
        title: sa.name,
        subtitle: sa.description,
        x: subLayout.x,
        y: subLayout.y,
        width: subLayout.width,
        height: subLayout.height,
        subagentStatus: sa.status,
        parentSessionNodeId: nid,
      });
    }
  }

  for (const agent of options.customAgents) {
    const nid = agentNodeId(agent.id);
    const persisted = options.doc.nodes[nid];
    if (persisted?.hidden) continue;
    const base = defaults[nid];
    const layout: GraphNodeLayout = persisted
      ? {
          ...persisted,
          x: snapToGrid(persisted.x),
          y: snapToGrid(persisted.y),
          width: persisted.width || DEFAULT_NODE_WIDTH,
          height: persisted.height || DEFAULT_NODE_HEIGHT,
        }
      : base;
    mergedLayouts[nid] = layout;
    liveNodes.push({
      nodeId: nid,
      kind: 'agent',
      refId: agent.id,
      title: agent.name,
      subtitle: agent.description,
      x: layout.x,
      y: layout.y,
      width: layout.width,
      height: layout.height,
      profileAvailable: true,
      enabled: agent.enabled,
      source: agent.source,
      scope: agent.scope,
      toolsPreview: agent.tools.join(', '),
    });
  }

  return { nodes: liveNodes, layouts: mergedLayouts };
}

export function buildSessionOverviewGraph(options: {
  doc: AgentMapDocument;
  conversations: ConversationSession[];
  activeConversationId: string;
}): {
  nodes: LiveGraphNode[];
  layouts: Record<string, GraphNodeLayout>;
} {
  if (options.conversations.length === 0) {
    return { nodes: [], layouts: {} };
  }

  const layouts: Record<string, GraphNodeLayout> = {};
  const nodes: LiveGraphNode[] = [];
  const seenIds = new Set<string>();

  options.conversations.forEach((sess) => {
    if (!sess.id || seenIds.has(sess.id)) return;
    seenIds.add(sess.id);
    const idx = nodes.length;
    const nid = sessionNodeId(sess.id);
    const persisted = options.doc.nodes?.[nid];
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const layout: GraphNodeLayout = persisted
      ? {
          nodeId: nid,
          kind: 'session',
          refId: sess.id,
          x: snapToGrid(persisted.x),
          y: snapToGrid(persisted.y),
          width: persisted.width || DEFAULT_NODE_WIDTH,
          height: persisted.height || DEFAULT_NODE_HEIGHT,
        }
      : {
          nodeId: nid,
          kind: 'session',
          refId: sess.id,
          x: snapToGrid(48 + col * 304),
          y: snapToGrid(48 + row * 144),
          width: DEFAULT_NODE_WIDTH,
          height: DEFAULT_NODE_HEIGHT,
        };

    layouts[nid] = layout;
    nodes.push({
      nodeId: nid,
      kind: 'session',
      refId: sess.id,
      title: sess.title,
      subtitle: sess.currentStage,
      x: layout.x,
      y: layout.y,
      width: layout.width,
      height: layout.height,
      runtimeStatus: sess.runtimeStatus,
      isActiveTab: sess.id === options.activeConversationId,
      fileChangesCount: sess.fileChanges.length,
      toolTraceCount: sess.toolTrace.length,
      displayIndex: idx + 1,
    });
  });

  return { nodes, layouts };
}

/**
 * Safely derives an isolated workspace snapshot from a legacy flat AgentMapDocument
 * (where `doc.workspaces` was not yet populated) without mutating or mixing sessions.
 */
function deriveLegacyWorkspaceForSession(
  doc: AgentMapDocument,
  session: ConversationSession
): SessionWorkspaceMap | undefined {
  if (doc.workspaces && Object.keys(doc.workspaces).length > 0) {
    return doc.workspaces[session.id];
  }

  const legacyNodes = doc.nodes || {};
  const legacyConns = doc.connections || [];
  const sid = sessionNodeId(session.id);
  const subIds = new Set(session.nativeSubagents.map((sa) => subagentNodeId(sa.id)));
  const wsNodes: Record<string, GraphNodeLayout> = {};
  const attachedAgentIds = new Set<string>();
  const sessionOwnedIds = new Set<string>([sid, ...subIds]);

  if (legacyNodes[sid] && !legacyNodes[sid].hidden) {
    wsNodes[sid] = legacyNodes[sid];
  }
  for (const subId of subIds) {
    if (legacyNodes[subId]) {
      wsNodes[subId] = legacyNodes[subId];
    }
  }

  // Only include legacy agents & connections strictly connected to THIS session
  // (or into the workspace when it is the sole session in a legacy flat doc).
  const legacySessionKeys = Object.keys(legacyNodes).filter((k) => k.startsWith('session:'));
  const isSingleLegacySession =
    legacySessionKeys.length <= 1 &&
    (legacySessionKeys.length === 0 || legacySessionKeys[0] === sid);

  const wsConnections: WorkflowConnection[] = [];
  if (isSingleLegacySession) {
    for (const [nid, layout] of Object.entries(legacyNodes)) {
      if (nid.startsWith('agent:') && !layout.hidden) {
        wsNodes[nid] = layout;
        attachedAgentIds.add(layout.refId || nid.slice(6));
      }
    }
    const allowedIds = new Set([
      ...sessionOwnedIds,
      ...Array.from(attachedAgentIds, (id) => agentNodeId(id)),
    ]);
    for (const conn of legacyConns) {
      if (allowedIds.has(conn.sourceNodeId) && allowedIds.has(conn.targetNodeId)) {
        wsConnections.push(conn);
      }
    }
  } else {
    for (const conn of legacyConns) {
      const touchesThis =
        sessionOwnedIds.has(conn.sourceNodeId) || sessionOwnedIds.has(conn.targetNodeId);
      const otherId = sessionOwnedIds.has(conn.sourceNodeId)
        ? conn.targetNodeId
        : conn.sourceNodeId;
      if (!touchesThis) continue;
      if (otherId.startsWith('session:') || (otherId.startsWith('subagent:') && !subIds.has(otherId))) {
        continue;
      }
      if (otherId.startsWith('agent:')) {
        const refId = legacyNodes[otherId]?.refId || otherId.slice(6);
        attachedAgentIds.add(refId);
        if (legacyNodes[otherId]) {
          wsNodes[otherId] = legacyNodes[otherId];
        }
      }
      wsConnections.push(conn);
    }
  }

  if (
    Object.keys(wsNodes).length === 0 &&
    attachedAgentIds.size === 0 &&
    wsConnections.length === 0 &&
    !doc.viewport
  ) {
    return undefined;
  }

  return {
    attachedAgentIds: Array.from(attachedAgentIds),
    nodes: wsNodes,
    connections: wsConnections,
    ...(doc.viewport ? { viewport: doc.viewport } : {}),
  };
}

/**
 * Remaps any old custom agent IDs (e.g. `local:dev` -> `project:dev` after syncing to disk)
 * inside per-session workspaces without touching other sessions.
 */
export function remapAgentIdInWorkspaces(
  doc: AgentMapDocument,
  fromAgentId: string,
  toAgentId: string
): AgentMapDocument {
  if (!doc.workspaces || fromAgentId === toAgentId) return doc;
  const fromNodeId = agentNodeId(fromAgentId);
  const toNodeId = agentNodeId(toAgentId);
  let changed = false;
  const nextWorkspaces: Record<string, SessionWorkspaceMap> = {};

  for (const [sid, ws] of Object.entries(doc.workspaces)) {
    const hasAttached = ws.attachedAgentIds.includes(fromAgentId);
    const hasNode = fromNodeId in ws.nodes;
    const hasConn = ws.connections.some(
      (c) => c.sourceNodeId === fromNodeId || c.targetNodeId === fromNodeId
    );
    if (!hasAttached && !hasNode && !hasConn) {
      nextWorkspaces[sid] = ws;
      continue;
    }
    changed = true;
    const nextAttached = Array.from(
      new Set(ws.attachedAgentIds.map((id) => (id === fromAgentId ? toAgentId : id)))
    );
    const nextNodes = { ...ws.nodes };
    if (hasNode) {
      const moved = nextNodes[fromNodeId];
      delete nextNodes[fromNodeId];
      if (!nextNodes[toNodeId]) {
        nextNodes[toNodeId] = { ...moved, nodeId: toNodeId, refId: toAgentId };
      }
    }
    const nextConnections = ws.connections.map((c) => ({
      ...c,
      sourceNodeId: c.sourceNodeId === fromNodeId ? toNodeId : c.sourceNodeId,
      targetNodeId: c.targetNodeId === fromNodeId ? toNodeId : c.targetNodeId,
    }));
    nextWorkspaces[sid] = {
      ...ws,
      attachedAgentIds: nextAttached,
      nodes: nextNodes,
      connections: nextConnections,
    };
  }

  return changed ? { ...doc, workspaces: nextWorkspaces } : doc;
}

export function buildSessionWorkspaceGraph(options: {
  doc: AgentMapDocument;
  session: ConversationSession | null | undefined;
  customAgents: CustomAgentProfile[];
}): {
  nodes: LiveGraphNode[];
  layouts: Record<string, GraphNodeLayout>;
  connections: WorkflowConnection[];
} {
  if (!options.session) {
    return { nodes: [], layouts: {}, connections: [] };
  }

  const sess = options.session;
  const ws =
    options.doc.workspaces?.[sess.id] ??
    deriveLegacyWorkspaceForSession(options.doc, sess);
  const wsNodes = ws?.nodes || {};
  const attachedSet = new Set(ws?.attachedAgentIds || []);

  const layouts: Record<string, GraphNodeLayout> = {};
  const nodes: LiveGraphNode[] = [];

  // 1. Root Main Claude Code Session node (scoped to selected session)
  const sid = sessionNodeId(sess.id);
  const persistedSess = wsNodes[sid];
  if (!persistedSess?.hidden) {
    const sessLayout: GraphNodeLayout = persistedSess
      ? {
          nodeId: sid,
          kind: 'session',
          refId: sess.id,
          x: snapToGrid(persistedSess.x),
          y: snapToGrid(persistedSess.y),
          width: Math.max(DEFAULT_NODE_WIDTH, persistedSess.width || DEFAULT_NODE_WIDTH),
          height: Math.max(DEFAULT_NODE_HEIGHT, persistedSess.height || DEFAULT_NODE_HEIGHT),
        }
      : {
          nodeId: sid,
          kind: 'session',
          refId: sess.id,
          x: snapToGrid(48),
          y: snapToGrid(48),
          width: DEFAULT_NODE_WIDTH,
          height: DEFAULT_NODE_HEIGHT,
        };
    layouts[sid] = sessLayout;
    nodes.push({
      nodeId: sid,
      kind: 'session',
      refId: sess.id,
      title: sess.title,
      subtitle: sess.currentStage,
      x: sessLayout.x,
      y: sessLayout.y,
      width: sessLayout.width,
      height: sessLayout.height,
      runtimeStatus: sess.runtimeStatus,
      isActiveTab: true,
      fileChangesCount: sess.fileChanges.length,
      toolTraceCount: sess.toolTrace.length,
      reviewGate: Boolean(persistedSess?.reviewGate),
      stepPrompt: persistedSess?.stepPrompt,
      failurePolicy: persistedSess?.failurePolicy || 'halt',
    });
  }

  // 2. Runtime Native Subagents observed strictly on THIS session
  sess.nativeSubagents.forEach((sa, idx) => {
    const subId = subagentNodeId(sa.id);
    const persistedSub = wsNodes[subId];
    if (persistedSub?.hidden) return;
    const subLayout: GraphNodeLayout = persistedSub
      ? {
          nodeId: subId,
          kind: 'subagent',
          refId: sa.id,
          x: snapToGrid(persistedSub.x),
          y: snapToGrid(persistedSub.y),
          width: Math.max(DEFAULT_NODE_WIDTH, persistedSub.width || DEFAULT_NODE_WIDTH),
          height: Math.max(DEFAULT_NODE_HEIGHT, persistedSub.height || DEFAULT_NODE_HEIGHT),
        }
      : {
          nodeId: subId,
          kind: 'subagent',
          refId: sa.id,
          x: snapToGrid(48 + idx * 336),
          y: snapToGrid(240),
          width: DEFAULT_NODE_WIDTH,
          height: DEFAULT_NODE_HEIGHT,
        };
    layouts[subId] = subLayout;
    nodes.push({
      nodeId: subId,
      kind: 'subagent',
      refId: sa.id,
      title: sa.name,
      subtitle: sa.description,
      x: subLayout.x,
      y: subLayout.y,
      width: subLayout.width,
      height: subLayout.height,
      subagentStatus: sa.status,
      parentSessionNodeId: sid,
    });
  });

  // 2b. Runtime Native Agent Teams Teammates observed strictly from Claude Code CLI
  const runtimeTeammates = Array.isArray(sess.teammates) ? sess.teammates : [];
  runtimeTeammates.forEach((tm, idx) => {
    const tmId = teammateNodeId(tm.id);
    const persistedTm = wsNodes[tmId];
    if (persistedTm?.hidden) return;
    const baseOffset = sess.nativeSubagents.length + idx;
    const tmLayout: GraphNodeLayout = persistedTm
      ? {
          nodeId: tmId,
          kind: 'teammate',
          refId: tm.id,
          x: snapToGrid(persistedTm.x),
          y: snapToGrid(persistedTm.y),
          width: Math.max(DEFAULT_NODE_WIDTH, persistedTm.width || DEFAULT_NODE_WIDTH),
          height: Math.max(DEFAULT_NODE_HEIGHT, persistedTm.height || DEFAULT_NODE_HEIGHT),
        }
      : {
          nodeId: tmId,
          kind: 'teammate',
          refId: tm.id,
          x: snapToGrid(48 + baseOffset * 336),
          y: snapToGrid(240),
          width: DEFAULT_NODE_WIDTH,
          height: DEFAULT_NODE_HEIGHT,
        };
    layouts[tmId] = tmLayout;
    nodes.push({
      nodeId: tmId,
      kind: 'teammate',
      refId: tm.id,
      title: tm.name,
      subtitle: tm.task || tm.role,
      x: tmLayout.x,
      y: tmLayout.y,
      width: tmLayout.width,
      height: tmLayout.height,
      teammateStatus: tm.status,
      teammateRole: tm.role,
      teamName: tm.teamName,
      parentSessionNodeId: sid,
    });
  });

  // 3. Custom Agent profiles explicitly attached/created for THIS session ONLY
  const hasRuntimeChildren = sess.nativeSubagents.length > 0 || runtimeTeammates.length > 0;
  const agentBaseY = hasRuntimeChildren ? 432 : 240;
  const sessionAgents = options.customAgents.filter((a) => attachedSet.has(a.id));
  sessionAgents.forEach((agent, idx) => {
    const aid = agentNodeId(agent.id);
    const persistedAg = wsNodes[aid];
    if (persistedAg?.hidden) return;
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const agLayout: GraphNodeLayout = persistedAg
      ? {
          nodeId: aid,
          kind: 'agent',
          refId: agent.id,
          x: snapToGrid(persistedAg.x),
          y: snapToGrid(persistedAg.y),
          width: Math.max(DEFAULT_NODE_WIDTH, persistedAg.width || DEFAULT_NODE_WIDTH),
          height: Math.max(DEFAULT_NODE_HEIGHT, persistedAg.height || DEFAULT_NODE_HEIGHT),
        }
      : {
          nodeId: aid,
          kind: 'agent',
          refId: agent.id,
          x: snapToGrid(48 + col * 336),
          y: snapToGrid(agentBaseY + row * 192),
          width: DEFAULT_NODE_WIDTH,
          height: DEFAULT_NODE_HEIGHT,
        };
    layouts[aid] = agLayout;
    nodes.push({
      nodeId: aid,
      kind: 'agent',
      refId: agent.id,
      title: agent.name,
      subtitle: agent.description,
      x: agLayout.x,
      y: agLayout.y,
      width: agLayout.width,
      height: agLayout.height,
      profileAvailable: true,
      enabled: agent.enabled,
      source: agent.source,
      scope: agent.scope,
      toolsPreview: agent.tools.join(', '),
      reviewGate: Boolean(persistedAg?.reviewGate),
      stepPrompt: persistedAg?.stepPrompt,
      failurePolicy: persistedAg?.failurePolicy || 'halt',
    });
  });

  const liveNodeIds = new Set(nodes.map((n) => n.nodeId));
  const connections = (ws?.connections || []).filter(
    (c) =>
      liveNodeIds.has(c.sourceNodeId) &&
      liveNodeIds.has(c.targetNodeId) &&
      c.sourceNodeId !== c.targetNodeId
  );

  return { nodes, layouts, connections };
}

export function isViewportShowingAnyNode(
  nodes: Array<{ x: number; y: number; width: number; height: number }>,
  viewport: AgentMapViewport,
  canvasWidth: number,
  canvasHeight: number
): boolean {
  if (nodes.length === 0 || canvasWidth <= 0 || canvasHeight <= 0 || viewport.zoom <= 0) {
    return true;
  }
  const margin = 16;
  return nodes.some((n) => {
    const left = n.x * viewport.zoom + viewport.x;
    const top = n.y * viewport.zoom + viewport.y;
    const right = left + n.width * viewport.zoom;
    const bottom = top + n.height * viewport.zoom;
    return (
      right >= margin &&
      left <= canvasWidth - margin &&
      bottom >= margin &&
      top <= canvasHeight - margin
    );
  });
}

export function wouldCreateCycle(
  connections: Array<{ sourceNodeId: string; targetNodeId: string }>,
  sourceNodeId: string,
  targetNodeId: string
): boolean {
  if (!sourceNodeId || !targetNodeId) return false;
  if (sourceNodeId === targetNodeId) return true;

  // Adding source -> target creates a cycle iff source is already reachable from target
  const adjacency = new Map<string, string[]>();
  for (const conn of connections) {
    const list = adjacency.get(conn.sourceNodeId);
    if (list) list.push(conn.targetNodeId);
    else adjacency.set(conn.sourceNodeId, [conn.targetNodeId]);
  }

  const visited = new Set<string>([targetNodeId]);
  const queue: string[] = [targetNodeId];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (curr === sourceNodeId) return true;
    const nexts = adjacency.get(curr) || [];
    for (const next of nexts) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

export function findNearestSpatialNodeId(
  nodes: Array<{ nodeId: string; x: number; y: number; width: number; height: number }>,
  currentId: string | null,
  direction: 'up' | 'down' | 'left' | 'right'
): string | null {
  if (nodes.length === 0) return null;
  if (!currentId) return nodes[0].nodeId;
  const current = nodes.find((n) => n.nodeId === currentId);
  if (!current) return nodes[0].nodeId;

  const cx = current.x + current.width / 2;
  const cy = current.y + current.height / 2;

  let bestId: string | null = null;
  let bestScore = Infinity;

  for (const candidate of nodes) {
    if (candidate.nodeId === currentId) continue;
    const nx = candidate.x + candidate.width / 2;
    const ny = candidate.y + candidate.height / 2;
    const dx = nx - cx;
    const dy = ny - cy;

    let primary = 0;
    let ortho = 0;
    if (direction === 'right') {
      if (dx <= 8) continue;
      primary = dx;
      ortho = Math.abs(dy);
    } else if (direction === 'left') {
      if (dx >= -8) continue;
      primary = -dx;
      ortho = Math.abs(dy);
    } else if (direction === 'down') {
      if (dy <= 8) continue;
      primary = dy;
      ortho = Math.abs(dx);
    } else {
      if (dy >= -8) continue;
      primary = -dy;
      ortho = Math.abs(dx);
    }

    const score = primary + ortho * 1.4;
    if (score < bestScore) {
      bestScore = score;
      bestId = candidate.nodeId;
    }
  }

  return bestId || currentId;
}
