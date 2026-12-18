/**
 * Collision-aware orthogonal (90-degree) edge router for the Agent Map graph editor.
 *
 * Design principles:
 * - Strictly horizontal and vertical segments (SVG M / H / V only — no curves or diagonals).
 * - Automatic nearest/optimal anchor selection across all four sides (top, right, bottom, left).
 * - Multi-edge anchor spacing sorted by opposite endpoint so parallel/fan-out edges separate cleanly.
 * - Non-uniform Hanan-style visibility/escape grid + binary-heap A* search so routing stays fast
 *   even across large coordinate spans while avoiding every node rectangle with padding.
 * - Shared-segment overlap avoidance (separate lanes) and crossing minimization.
 * - Never silently moves nodes. When no conflict-free route exists (e.g. touching/overlapping nodes),
 *   returns a best-effort orthogonal fallback marked with `hasConflict: true` and a clear reason.
 */

export type PortSide = 'top' | 'right' | 'bottom' | 'left';

export interface RoutingPoint {
  x: number;
  y: number;
}

export interface RoutingNode {
  nodeId: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RoutingEdgeInput {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  kind: 'workflow' | 'runtime';
}

export type RoutingConflictReason = 'node-collision' | 'edge-overlap' | 'no-clear-path';

export interface RoutedEdge {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  kind: 'workflow' | 'runtime';
  sourceSide: PortSide;
  targetSide: PortSide;
  sourceAnchor: RoutingPoint;
  targetAnchor: RoutingPoint;
  /** Simplified strictly orthogonal vertex list starting on source border and ending on target border. */
  points: RoutingPoint[];
  /** SVG path string containing ONLY M, H, and V commands. */
  svgPath: string;
  /** Midpoint along the longest interior segment for non-overlapping edge labels. */
  labelPoint: RoutingPoint;
  /** Unit normal pointing into the target node along the final approaching segment. */
  arrowDirection: { dx: number; dy: number };
  hasConflict: boolean;
  conflictReasons: RoutingConflictReason[];
}

export interface RoutingConflict {
  edgeId: string;
  reasons: RoutingConflictReason[];
}

export interface RouteGraphOptions {
  /** 'fast' trims retries during active pointer drag; 'full' performs complete validation. */
  mode?: 'fast' | 'full';
  obstaclePadding?: number;
  stubLength?: number;
  laneSpacing?: number;
  portSpacing?: number;
  cornerMargin?: number;
}

export interface RouteGraphResult {
  edges: Record<string, RoutedEdge>;
  conflicts: RoutingConflict[];
}

interface OccupiedSegment {
  edgeId: string;
  orientation: 'h' | 'v';
  fixed: number;
  min: number;
  max: number;
}

const ALL_SIDES: readonly PortSide[] = ['top', 'right', 'bottom', 'left'];

const SIDE_NORMAL: Record<PortSide, { dx: number; dy: number }> = {
  top: { dx: 0, dy: -1 },
  right: { dx: 1, dy: 0 },
  bottom: { dx: 0, dy: 1 },
  left: { dx: -1, dy: 0 },
};

// Direction indices: 0=right, 1=left, 2=down, 3=up
type DirIndex = 0 | 1 | 2 | 3;

const DIR_FROM_SIDE: Record<PortSide, DirIndex> = {
  right: 0,
  left: 1,
  bottom: 2,
  top: 3,
};

const OPPOSITE_DIR: Record<DirIndex, DirIndex> = {
  0: 1,
  1: 0,
  2: 3,
  3: 2,
};

const EPS = 1e-3;
const DEFAULT_OBSTACLE_PADDING = 18;
const DEFAULT_STUB_LENGTH = 20;
const DEFAULT_LANE_SPACING = 10;
const DEFAULT_PORT_SPACING = 14;
const DEFAULT_CORNER_MARGIN = 18;

const TURN_PENALTY = 64;
const INITIAL_TURN_PENALTY = 24;
const FINAL_MISALIGN_PENALTY = 36;
const CROSSING_PENALTY = 260;
const OVERLAP_BASE_PENALTY = 4500;
const OVERLAP_PER_PX_PENALTY = 25;

function roundCoord(v: number): number {
  return Math.round(v * 2) / 2;
}

export function getSideOutwardNormal(side: PortSide): { dx: number; dy: number } {
  return SIDE_NORMAL[side];
}

export function getNodeCenter(node: RoutingNode): RoutingPoint {
  return {
    x: node.x + node.width / 2,
    y: node.y + node.height / 2,
  };
}

export function getSideMidpoint(node: RoutingNode, side: PortSide): RoutingPoint {
  switch (side) {
    case 'top':
      return { x: roundCoord(node.x + node.width / 2), y: roundCoord(node.y) };
    case 'bottom':
      return { x: roundCoord(node.x + node.width / 2), y: roundCoord(node.y + node.height) };
    case 'left':
      return { x: roundCoord(node.x), y: roundCoord(node.y + node.height / 2) };
    case 'right':
      return { x: roundCoord(node.x + node.width), y: roundCoord(node.y + node.height / 2) };
  }
}

export function getSideAnchorAtOffset(
  node: RoutingNode,
  side: PortSide,
  offsetFromCenter: number,
  cornerMargin = DEFAULT_CORNER_MARGIN
): RoutingPoint {
  if (side === 'top' || side === 'bottom') {
    const halfSpan = Math.max(0, node.width / 2 - cornerMargin);
    const clamped = Math.max(-halfSpan, Math.min(halfSpan, offsetFromCenter));
    return {
      x: roundCoord(node.x + node.width / 2 + clamped),
      y: roundCoord(side === 'top' ? node.y : node.y + node.height),
    };
  }
  const halfSpan = Math.max(0, node.height / 2 - cornerMargin);
  const clamped = Math.max(-halfSpan, Math.min(halfSpan, offsetFromCenter));
  return {
    x: roundCoord(side === 'left' ? node.x : node.x + node.width),
    y: roundCoord(node.y + node.height / 2 + clamped),
  };
}

function pointInsideRect(p: RoutingPoint, rect: RoutingNode, pad = 0): boolean {
  return (
    p.x > rect.x - pad + EPS &&
    p.x < rect.x + rect.width + pad - EPS &&
    p.y > rect.y - pad + EPS &&
    p.y < rect.y + rect.height + pad - EPS
  );
}

/**
 * Checks whether an axis-aligned segment intersects the open interior of a padded rectangle.
 * Segments that merely graze the outer boundary are permitted.
 */
function orthoSegmentHitsRect(
  a: RoutingPoint,
  b: RoutingPoint,
  rect: RoutingNode,
  pad = 0
): boolean {
  const left = rect.x - pad;
  const right = rect.x + rect.width + pad;
  const top = rect.y - pad;
  const bottom = rect.y + rect.height + pad;

  if (Math.abs(a.y - b.y) <= EPS) {
    // Horizontal
    const y = a.y;
    if (y <= top + EPS || y >= bottom - EPS) return false;
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    return maxX > left + EPS && minX < right - EPS;
  }
  if (Math.abs(a.x - b.x) <= EPS) {
    // Vertical
    const x = a.x;
    if (x <= left + EPS || x >= right - EPS) return false;
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    return maxY > top + EPS && minY < bottom - EPS;
  }
  return true;
}

/**
 * Quick line-box intersection for heuristic scoring of candidate port pairs.
 */
function segmentIntersectsRectBounds(
  a: RoutingPoint,
  b: RoutingPoint,
  rect: RoutingNode,
  pad = 6
): boolean {
  const minX = rect.x - pad;
  const maxX = rect.x + rect.width + pad;
  const minY = rect.y - pad;
  const maxY = rect.y + rect.height + pad;

  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const checks: Array<[number, number]> = [
    [-dx, a.x - minX],
    [dx, maxX - a.x],
    [-dy, a.y - minY],
    [dy, maxY - a.y],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) <= EPS) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

function estimateTurns(
  sStub: RoutingPoint,
  sSide: PortSide,
  tStub: RoutingPoint,
  tSide: PortSide
): number {
  const sn = SIDE_NORMAL[sSide];
  const tn = SIDE_NORMAL[tSide];
  const dx = tStub.x - sStub.x;
  const dy = tStub.y - sStub.y;

  const sForward = dx * sn.dx + dy * sn.dy;
  const tForward = -dx * tn.dx + -dy * tn.dy;

  // Directly facing each other
  if (sn.dx === -tn.dx && sn.dy === -tn.dy) {
    if (sForward >= -EPS && tForward >= -EPS) {
      const aligned = sn.dx !== 0 ? Math.abs(dy) <= EPS : Math.abs(dx) <= EPS;
      return aligned ? 0 : 2;
    }
    return 4;
  }
  // Same side (e.g. top -> top)
  if (sn.dx === tn.dx && sn.dy === tn.dy) {
    return 2;
  }
  // Perpendicular (L-shape vs wrap)
  if (sForward >= -EPS && tForward >= -EPS) {
    return 1;
  }
  return 3;
}

/**
 * Ranks all 16 (sourceSide, targetSide) port pairs by Manhattan distance,
 * outward alignment, estimated turn count, obstacle occlusion, and existing port load.
 */
export function rankPortPairs(
  source: RoutingNode,
  target: RoutingNode,
  allNodes: readonly RoutingNode[],
  stubLength = DEFAULT_STUB_LENGTH,
  portLoad?: Map<string, number>
): Array<{ sourceSide: PortSide; targetSide: PortSide; score: number }> {
  const others = allNodes.filter(
    (n) => n.nodeId !== source.nodeId && n.nodeId !== target.nodeId
  );
  const scored: Array<{ sourceSide: PortSide; targetSide: PortSide; score: number }> = [];

  for (const sourceSide of ALL_SIDES) {
    const sPt = getSideMidpoint(source, sourceSide);
    const sn = SIDE_NORMAL[sourceSide];
    const sStub = { x: sPt.x + sn.dx * stubLength, y: sPt.y + sn.dy * stubLength };

    for (const targetSide of ALL_SIDES) {
      const tPt = getSideMidpoint(target, targetSide);
      const tn = SIDE_NORMAL[targetSide];
      const tStub = { x: tPt.x + tn.dx * stubLength, y: tPt.y + tn.dy * stubLength };

      const manhattan = Math.abs(tStub.x - sStub.x) + Math.abs(tStub.y - sStub.y);
      const turns = estimateTurns(sStub, sourceSide, tStub, targetSide);

      let penalty = manhattan + turns * 48;

      // Penalize stubs pointing away from the opposite node center
      const sCenter = getNodeCenter(source);
      const tCenter = getNodeCenter(target);
      const vx = tCenter.x - sCenter.x;
      const vy = tCenter.y - sCenter.y;
      if (vx * sn.dx + vy * sn.dy < -source.width * 0.25) penalty += 140;
      if (-vx * tn.dx + -vy * tn.dy < -target.width * 0.25) penalty += 140;

      // Heavily penalize stubs that poke directly into any node box
      if (pointInsideRect(sStub, target, 2) || pointInsideRect(tStub, source, 2)) {
        penalty += 4000;
      }
      for (const obs of others) {
        if (pointInsideRect(sStub, obs, 2) || pointInsideRect(tStub, obs, 2)) {
          penalty += 6000;
        } else if (segmentIntersectsRectBounds(sStub, tStub, obs, 8)) {
          penalty += 220;
        }
      }

      // Mildly balance port usage across equidistant sides
      if (portLoad) {
        penalty += (portLoad.get(`${source.nodeId}:${sourceSide}`) || 0) * 18;
        penalty += (portLoad.get(`${target.nodeId}:${targetSide}`) || 0) * 18;
      }

      scored.push({ sourceSide, targetSide, score: penalty });
    }
  }

  scored.sort((a, b) => a.score - b.score);
  return scored;
}

/**
 * Removes duplicate and collinear interior vertices from an orthogonal polyline.
 */
export function simplifyOrthogonalPath(raw: readonly RoutingPoint[]): RoutingPoint[] {
  const deduped: RoutingPoint[] = [];
  for (const pt of raw) {
    const rounded = { x: roundCoord(pt.x), y: roundCoord(pt.y) };
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.abs(prev.x - rounded.x) > EPS || Math.abs(prev.y - rounded.y) > EPS) {
      deduped.push(rounded);
    }
  }

  if (deduped.length <= 2) return deduped;

  const out: RoutingPoint[] = [deduped[0]];
  for (let i = 1; i < deduped.length - 1; i++) {
    const a = out[out.length - 1];
    const b = deduped[i];
    const c = deduped[i + 1];
    const sameX = Math.abs(a.x - b.x) <= EPS && Math.abs(b.x - c.x) <= EPS;
    const sameY = Math.abs(a.y - b.y) <= EPS && Math.abs(b.y - c.y) <= EPS;
    if (sameX || sameY) continue;
    out.push(b);
  }
  out.push(deduped[deduped.length - 1]);
  return out;
}

/**
 * Serializes a strictly orthogonal point list using ONLY SVG M, H, and V commands.
 */
export function orthogonalPointsToSvgPath(points: readonly RoutingPoint[]): string {
  if (points.length === 0) return '';
  const parts: string[] = [`M ${points[0].x} ${points[0].y}`];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    if (Math.abs(curr.y - prev.y) <= EPS) {
      parts.push(`H ${curr.x}`);
    } else if (Math.abs(curr.x - prev.x) <= EPS) {
      parts.push(`V ${curr.y}`);
    } else {
      // Defensive: enforce 90-degree elbow if a non-orthogonal pair were ever passed
      parts.push(`H ${curr.x}`, `V ${curr.y}`);
    }
  }
  return parts.join(' ');
}

/**
 * Returns the midpoint of the longest interior segment (falling back to the longest segment overall)
 * so labels rest comfortably away from node borders and arrowheads.
 */
export function computePathLabelPoint(points: readonly RoutingPoint[]): RoutingPoint {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) return points[0];

  const startIdx = points.length >= 4 ? 1 : 0;
  const endIdx = points.length >= 4 ? points.length - 2 : points.length - 1;

  let bestLen = -1;
  let bestMid: RoutingPoint = {
    x: roundCoord((points[0].x + points[points.length - 1].x) / 2),
    y: roundCoord((points[0].y + points[points.length - 1].y) / 2),
  };

  for (let i = startIdx; i < endIdx; i++) {
    const a = points[i];
    const b = points[i + 1];
    const len = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    if (len > bestLen) {
      bestLen = len;
      bestMid = { x: roundCoord((a.x + b.x) / 2), y: roundCoord((a.y + b.y) / 2) };
    }
  }

  return bestMid;
}

/**
 * Verifies every consecutive segment in `points` is strictly horizontal or vertical.
 */
export function isStrictlyOrthogonal(points: readonly RoutingPoint[]): boolean {
  for (let i = 1; i < points.length; i++) {
    const dx = Math.abs(points[i].x - points[i - 1].x);
    const dy = Math.abs(points[i].y - points[i - 1].y);
    if (dx > EPS && dy > EPS) return false;
  }
  return true;
}

/**
 * Verifies whether a point lies exactly on the border perimeter of a node rectangle.
 */
export function isPointOnNodeBorder(point: RoutingPoint, node: RoutingNode, tol = 1): boolean {
  const onLeftOrRight =
    (Math.abs(point.x - node.x) <= tol || Math.abs(point.x - (node.x + node.width)) <= tol) &&
    point.y >= node.y - tol &&
    point.y <= node.y + node.height + tol;
  const onTopOrBottom =
    (Math.abs(point.y - node.y) <= tol || Math.abs(point.y - (node.y + node.height)) <= tol) &&
    point.x >= node.x - tol &&
    point.x <= node.x + node.width + tol;
  return onLeftOrRight || onTopOrBottom;
}

/**
 * Checks whether any segment of a routed path passes strictly inside any node rectangle.
 */
export function pathCollidesWithAnyNode(
  points: readonly RoutingPoint[],
  nodes: readonly RoutingNode[]
): boolean {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    for (const node of nodes) {
      if (orthoSegmentHitsRect(a, b, node, 0)) {
        return true;
      }
    }
  }
  return false;
}

function extractSegments(edgeId: string, points: readonly RoutingPoint[]): OccupiedSegment[] {
  const segs: OccupiedSegment[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (Math.abs(a.y - b.y) <= EPS) {
      const min = Math.min(a.x, b.x);
      const max = Math.max(a.x, b.x);
      if (max - min > EPS) {
        segs.push({ edgeId, orientation: 'h', fixed: a.y, min, max });
      }
    } else if (Math.abs(a.x - b.x) <= EPS) {
      const min = Math.min(a.y, b.y);
      const max = Math.max(a.y, b.y);
      if (max - min > EPS) {
        segs.push({ edgeId, orientation: 'v', fixed: a.x, min, max });
      }
    }
  }
  return segs;
}

/**
 * Checks whether two orthogonal paths share a collinear overlapping segment.
 */
export function pathsOverlap(
  aPoints: readonly RoutingPoint[],
  bPoints: readonly RoutingPoint[],
  fixedTolerance = 2.5,
  minOverlapLength = 2
): boolean {
  const segsA = extractSegments('a', aPoints);
  const segsB = extractSegments('b', bPoints);
  for (const sa of segsA) {
    for (const sb of segsB) {
      if (sa.orientation !== sb.orientation) continue;
      if (Math.abs(sa.fixed - sb.fixed) > fixedTolerance) continue;
      const overlap = Math.min(sa.max, sb.max) - Math.max(sa.min, sb.min);
      if (overlap > minOverlapLength) return true;
    }
  }
  return false;
}

function dedupeSorted(values: number[], minGap = 1): number[] {
  if (values.length === 0) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const out: number[] = [roundCoord(sorted[0])];
  for (let i = 1; i < sorted.length; i++) {
    const v = roundCoord(sorted[i]);
    if (v - out[out.length - 1] >= minGap) {
      out.push(v);
    }
  }
  return out;
}

function buildBaseGridCoordinates(
  nodes: readonly RoutingNode[],
  pad: number,
  lane: number,
  laneCount: number
): { baseXs: number[]; baseYs: number[] } {
  const xs: number[] = [];
  const ys: number[] = [];

  if (nodes.length === 0) {
    return { baseXs: [0], baseYs: [0] };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    maxX = Math.max(maxX, n.x + n.width);
    minY = Math.min(minY, n.y);
    maxY = Math.max(maxY, n.y + n.height);

    xs.push(n.x + n.width / 2);
    ys.push(n.y + n.height / 2);

    for (let k = 0; k < laneCount; k++) {
      const offset = pad + k * lane;
      xs.push(n.x - offset, n.x + n.width + offset);
      ys.push(n.y - offset, n.y + n.height + offset);
    }
  }

  // Add centered midpoint channels between non-overlapping consecutive node boundaries
  const leftSorted = [...nodes].sort((a, b) => a.x - b.x);
  for (let i = 0; i < leftSorted.length - 1; i++) {
    const rightEdge = leftSorted[i].x + leftSorted[i].width;
    const nextLeft = leftSorted[i + 1].x;
    if (nextLeft > rightEdge + 2) {
      const mid = (rightEdge + nextLeft) / 2;
      xs.push(mid);
      if (nextLeft - rightEdge >= lane * 3) {
        xs.push(mid - lane, mid + lane);
      }
    }
  }

  const topSorted = [...nodes].sort((a, b) => a.y - b.y);
  for (let i = 0; i < topSorted.length - 1; i++) {
    const bottomEdge = topSorted[i].y + topSorted[i].height;
    const nextTop = topSorted[i + 1].y;
    if (nextTop > bottomEdge + 2) {
      const mid = (bottomEdge + nextTop) / 2;
      ys.push(mid);
      if (nextTop - bottomEdge >= lane * 3) {
        ys.push(mid - lane, mid + lane);
      }
    }
  }

  // Outer perimeter escape lanes
  const outer = pad + (laneCount + 1) * lane;
  xs.push(minX - outer, maxX + outer, minX - outer - lane * 2, maxX + outer + lane * 2);
  ys.push(minY - outer, maxY + outer, minY - outer - lane * 2, maxY + outer + lane * 2);

  return { baseXs: xs, baseYs: ys };
}

class MinHeap {
  private keys: number[] = [];
  private scores: number[] = [];

  get size(): number {
    return this.keys.length;
  }

  push(key: number, score: number): void {
    this.keys.push(key);
    this.scores.push(score);
    let idx = this.keys.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.scores[parent] <= this.scores[idx]) break;
      this.swap(parent, idx);
      idx = parent;
    }
  }

  pop(): { key: number; score: number } | undefined {
    const len = this.keys.length;
    if (len === 0) return undefined;
    const topKey = this.keys[0];
    const topScore = this.scores[0];
    const lastKey = this.keys.pop()!;
    const lastScore = this.scores.pop()!;
    if (len > 1) {
      this.keys[0] = lastKey;
      this.scores[0] = lastScore;
      let idx = 0;
      while (true) {
        const left = idx * 2 + 1;
        const right = left + 1;
        let smallest = idx;
        if (left < this.keys.length && this.scores[left] < this.scores[smallest]) {
          smallest = left;
        }
        if (right < this.keys.length && this.scores[right] < this.scores[smallest]) {
          smallest = right;
        }
        if (smallest === idx) break;
        this.swap(idx, smallest);
        idx = smallest;
      }
    }
    return { key: topKey, score: topScore };
  }

  private swap(i: number, j: number): void {
    const tk = this.keys[i];
    this.keys[i] = this.keys[j];
    this.keys[j] = tk;
    const ts = this.scores[i];
    this.scores[i] = this.scores[j];
    this.scores[j] = ts;
  }
}

function findIndex(sorted: readonly number[], target: number): number {
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (Math.abs(sorted[mid] - target) <= EPS) return mid;
    if (sorted[mid] < target) lo = mid + 1;
    else hi = mid - 1;
  }
  // Return closest index
  if (lo >= sorted.length) return sorted.length - 1;
  if (lo === 0) return 0;
  return Math.abs(sorted[lo] - target) < Math.abs(sorted[lo - 1] - target) ? lo : lo - 1;
}

function evaluateSegmentPenalty(
  orientation: 'h' | 'v',
  fixed: number,
  min: number,
  max: number,
  occupiedH: readonly OccupiedSegment[],
  occupiedV: readonly OccupiedSegment[],
  fixedTolerance: number
): number {
  let penalty = 0;
  if (orientation === 'h') {
    for (const seg of occupiedH) {
      if (Math.abs(seg.fixed - fixed) <= fixedTolerance) {
        const overlap = Math.min(seg.max, max) - Math.max(seg.min, min);
        if (overlap > 1) {
          penalty += OVERLAP_BASE_PENALTY + overlap * OVERLAP_PER_PX_PENALTY;
        }
      }
    }
    for (const seg of occupiedV) {
      if (
        seg.fixed > min + EPS &&
        seg.fixed < max - EPS &&
        fixed > seg.min + EPS &&
        fixed < seg.max - EPS
      ) {
        penalty += CROSSING_PENALTY;
      }
    }
  } else {
    for (const seg of occupiedV) {
      if (Math.abs(seg.fixed - fixed) <= fixedTolerance) {
        const overlap = Math.min(seg.max, max) - Math.max(seg.min, min);
        if (overlap > 1) {
          penalty += OVERLAP_BASE_PENALTY + overlap * OVERLAP_PER_PX_PENALTY;
        }
      }
    }
    for (const seg of occupiedH) {
      if (
        seg.fixed > min + EPS &&
        seg.fixed < max - EPS &&
        fixed > seg.min + EPS &&
        fixed < seg.max - EPS
      ) {
        penalty += CROSSING_PENALTY;
      }
    }
  }
  return penalty;
}

interface AStarResult {
  points: RoutingPoint[];
  cost: number;
}

function runOrthogonalAStar(params: {
  start: RoutingPoint;
  goal: RoutingPoint;
  startDir: DirIndex;
  goalApproachDir: DirIndex;
  xs: readonly number[];
  ys: readonly number[];
  nodes: readonly RoutingNode[];
  sourceId: string;
  targetId: string;
  otherPad: number;
  endpointPad: number;
  occupiedH: readonly OccupiedSegment[];
  occupiedV: readonly OccupiedSegment[];
  maxExpansions: number;
}): AStarResult | null {
  const {
    start,
    goal,
    startDir,
    goalApproachDir,
    xs,
    ys,
    nodes,
    sourceId,
    targetId,
    otherPad,
    endpointPad,
    occupiedH,
    occupiedV,
    maxExpansions,
  } = params;

  const nx = xs.length;
  const ny = ys.length;
  if (nx === 0 || ny === 0) return null;

  const sx = findIndex(xs, start.x);
  const sy = findIndex(ys, start.y);
  const gx = findIndex(xs, goal.x);
  const gy = findIndex(ys, goal.y);

  const startPt = { x: xs[sx], y: ys[sy] };
  const goalPt = { x: xs[gx], y: ys[gy] };

  // Quick check: if start == goal, verify unobstructed
  if (sx === gx && sy === gy) {
    return { points: [startPt], cost: 0 };
  }

  const isBlocked = (ax: number, ay: number, bx: number, by: number): boolean => {
    const a = { x: ax, y: ay };
    const b = { x: bx, y: by };
    for (const n of nodes) {
      const pad = n.nodeId === sourceId || n.nodeId === targetId ? endpointPad : otherPad;
      if (orthoSegmentHitsRect(a, b, n, pad)) return true;
    }
    return false;
  };

  // Encode state: ((iy * nx + ix) * 4 + dir)
  const totalStates = nx * ny * 4;
  const gScore = new Float64Array(totalStates);
  gScore.fill(Infinity);
  const cameFrom = new Int32Array(totalStates);
  cameFrom.fill(-1);
  const closed = new Uint8Array(totalStates);

  const encode = (ix: number, iy: number, dir: DirIndex): number => (iy * nx + ix) * 4 + dir;
  const heuristic = (ix: number, iy: number): number =>
    Math.abs(xs[gx] - xs[ix]) + Math.abs(ys[gy] - ys[iy]);

  const open = new MinHeap();
  const startState = encode(sx, sy, startDir);
  gScore[startState] = 0;
  open.push(startState, heuristic(sx, sy));

  const dxs = [1, -1, 0, 0];
  const dys = [0, 0, 1, -1];
  const overlapTol = 4;

  let expansions = 0;
  let bestGoalState = -1;
  let bestGoalCost = Infinity;

  while (open.size > 0 && expansions < maxExpansions) {
    const current = open.pop()!;
    const state = current.key;
    if (closed[state]) continue;
    closed[state] = 1;
    expansions++;

    const dir = (state & 3) as DirIndex;
    const cell = state >> 2;
    const ix = cell % nx;
    const iy = (cell - ix) / nx;

    if (ix === gx && iy === gy) {
      const finalCost =
        gScore[state] + (dir === goalApproachDir ? 0 : FINAL_MISALIGN_PENALTY);
      if (finalCost < bestGoalCost) {
        bestGoalCost = finalCost;
        bestGoalState = state;
      }
      // Once optimal aligned arrival or no cheaper path possible, stop
      if (dir === goalApproachDir) break;
      continue;
    }

    const currG = gScore[state];
    if (currG >= bestGoalCost) continue;

    const ax = xs[ix];
    const ay = ys[iy];

    for (let nd = 0; nd < 4; nd++) {
      const nextDir = nd as DirIndex;
      // Avoid pointless 180-degree reversal except when leaving the very first cell
      if (nextDir === OPPOSITE_DIR[dir] && !(ix === sx && iy === sy)) continue;

      const nix = ix + dxs[nextDir];
      const niy = iy + dys[nextDir];
      if (nix < 0 || nix >= nx || niy < 0 || niy >= ny) continue;

      const nextState = encode(nix, niy, nextDir);
      if (closed[nextState]) continue;

      const bx = xs[nix];
      const by = ys[niy];
      if (isBlocked(ax, ay, bx, by)) continue;

      const isHoriz = nextDir === 0 || nextDir === 1;
      const dist = isHoriz ? Math.abs(bx - ax) : Math.abs(by - ay);
      let stepCost = dist;

      if (ix === sx && iy === sy) {
        if (nextDir !== startDir) {
          stepCost += nextDir === OPPOSITE_DIR[startDir] ? TURN_PENALTY * 2 : INITIAL_TURN_PENALTY;
        }
      } else if (nextDir !== dir) {
        stepCost += TURN_PENALTY;
      }

      stepCost += evaluateSegmentPenalty(
        isHoriz ? 'h' : 'v',
        isHoriz ? ay : ax,
        isHoriz ? Math.min(ax, bx) : Math.min(ay, by),
        isHoriz ? Math.max(ax, bx) : Math.max(ay, by),
        occupiedH,
        occupiedV,
        overlapTol
      );

      const tentativeG = currG + stepCost;
      if (tentativeG < gScore[nextState]) {
        gScore[nextState] = tentativeG;
        cameFrom[nextState] = state;
        open.push(nextState, tentativeG + heuristic(nix, niy));
      }
    }
  }

  if (bestGoalState === -1) return null;

  const reversed: RoutingPoint[] = [];
  let cursor = bestGoalState;
  while (cursor !== -1) {
    const cell = cursor >> 2;
    const ix = cell % nx;
    const iy = (cell - ix) / nx;
    reversed.push({ x: xs[ix], y: ys[iy] });
    cursor = cameFrom[cursor];
  }
  reversed.reverse();

  // Ensure exact endpoints if coordinate rounding snapped slightly
  if (reversed.length > 0) {
    if (Math.abs(reversed[0].x - startPt.x) > EPS || Math.abs(reversed[0].y - startPt.y) > EPS) {
      reversed.unshift(startPt);
    }
    const last = reversed[reversed.length - 1];
    if (Math.abs(last.x - goalPt.x) > EPS || Math.abs(last.y - goalPt.y) > EPS) {
      reversed.push(goalPt);
    }
  }

  return { points: reversed, cost: bestGoalCost };
}

/**
 * Generates a simple strictly-orthogonal fallback polyline when all collision-free A* passes fail
 * (for example, when two node boxes literally overlap with zero clearance).
 */
function buildOrthogonalFallback(
  sourceAnchor: RoutingPoint,
  sourceStub: RoutingPoint,
  targetStub: RoutingPoint,
  targetAnchor: RoutingPoint,
  sourceSide: PortSide,
  targetSide: PortSide
): RoutingPoint[] {
  const sHoriz = sourceSide === 'left' || sourceSide === 'right';
  const tHoriz = targetSide === 'left' || targetSide === 'right';

  if (sHoriz && tHoriz) {
    const midX = roundCoord((sourceStub.x + targetStub.x) / 2);
    return simplifyOrthogonalPath([
      sourceAnchor,
      sourceStub,
      { x: midX, y: sourceStub.y },
      { x: midX, y: targetStub.y },
      targetStub,
      targetAnchor,
    ]);
  }
  if (!sHoriz && !tHoriz) {
    const midY = roundCoord((sourceStub.y + targetStub.y) / 2);
    return simplifyOrthogonalPath([
      sourceAnchor,
      sourceStub,
      { x: sourceStub.x, y: midY },
      { x: targetStub.x, y: midY },
      targetStub,
      targetAnchor,
    ]);
  }
  if (sHoriz && !tHoriz) {
    return simplifyOrthogonalPath([
      sourceAnchor,
      sourceStub,
      { x: targetStub.x, y: sourceStub.y },
      targetStub,
      targetAnchor,
    ]);
  }
  return simplifyOrthogonalPath([
    sourceAnchor,
    sourceStub,
    { x: sourceStub.x, y: targetStub.y },
    targetStub,
    targetAnchor,
  ]);
}

function connectAnchorToStubOrthogonally(
  anchor: RoutingPoint,
  stub: RoutingPoint
): RoutingPoint[] {
  if (Math.abs(anchor.x - stub.x) <= EPS || Math.abs(anchor.y - stub.y) <= EPS) {
    return [anchor, stub];
  }
  return [anchor, { x: stub.x, y: anchor.y }, stub];
}

function routeSingleEdgeCandidate(params: {
  source: RoutingNode;
  target: RoutingNode;
  sourceSide: PortSide;
  targetSide: PortSide;
  sourceAnchor: RoutingPoint;
  targetAnchor: RoutingPoint;
  nodes: readonly RoutingNode[];
  baseXs: readonly number[];
  baseYs: readonly number[];
  stubLength: number;
  otherPad: number;
  occupiedH: readonly OccupiedSegment[];
  occupiedV: readonly OccupiedSegment[];
  maxExpansions: number;
  allowTightRetry: boolean;
}): { points: RoutingPoint[]; cost: number; isFallback: boolean } {
  const {
    source,
    target,
    sourceSide,
    targetSide,
    sourceAnchor,
    targetAnchor,
    nodes,
    baseXs,
    baseYs,
    stubLength,
    otherPad,
    occupiedH,
    occupiedV,
    maxExpansions,
    allowTightRetry,
  } = params;

  const sn = SIDE_NORMAL[sourceSide];
  const tn = SIDE_NORMAL[targetSide];
  const startDir = DIR_FROM_SIDE[sourceSide];
  const goalApproachDir = OPPOSITE_DIR[DIR_FROM_SIDE[targetSide]];

  const passes: Array<{ pad: number; stub: number; endpointPad: number }> = [
    { pad: otherPad, stub: stubLength, endpointPad: Math.max(4, Math.min(otherPad, stubLength - 2)) },
  ];
  if (allowTightRetry) {
    passes.push(
      { pad: 6, stub: Math.min(10, stubLength), endpointPad: 2 },
      { pad: 1, stub: 4, endpointPad: 0.5 }
    );
  }

  for (const pass of passes) {
    const sStub = {
      x: roundCoord(sourceAnchor.x + sn.dx * pass.stub),
      y: roundCoord(sourceAnchor.y + sn.dy * pass.stub),
    };
    const tStub = {
      x: roundCoord(targetAnchor.x + tn.dx * pass.stub),
      y: roundCoord(targetAnchor.y + tn.dy * pass.stub),
    };

    // If the stub itself plunges inside any node box, skip this pass
    let stubBlocked = false;
    for (const n of nodes) {
      if (
        orthoSegmentHitsRect(sourceAnchor, sStub, n, 0) ||
        orthoSegmentHitsRect(tStub, targetAnchor, n, 0)
      ) {
        stubBlocked = true;
        break;
      }
    }
    if (stubBlocked) continue;

    // For tight retries, inject tight escape coordinates right around nodes so narrow gaps open up
    const extraXs = [sStub.x, tStub.x];
    const extraYs = [sStub.y, tStub.y];
    if (pass.pad < otherPad) {
      for (const n of nodes) {
        const tightOff = pass.pad + 2;
        extraXs.push(n.x - tightOff, n.x + n.width + tightOff);
        extraYs.push(n.y - tightOff, n.y + n.height + tightOff);
      }
    }

    const xs = dedupeSorted([...baseXs, ...extraXs], 0.5);
    const ys = dedupeSorted([...baseYs, ...extraYs], 0.5);

    const res = runOrthogonalAStar({
      start: sStub,
      goal: tStub,
      startDir,
      goalApproachDir,
      xs,
      ys,
      nodes,
      sourceId: source.nodeId,
      targetId: target.nodeId,
      otherPad: pass.pad,
      endpointPad: pass.endpointPad,
      occupiedH,
      occupiedV,
      maxExpansions,
    });

    if (res && res.points.length > 0) {
      const assembled = simplifyOrthogonalPath([
        ...connectAnchorToStubOrthogonally(sourceAnchor, res.points[0]),
        ...res.points,
        ...connectAnchorToStubOrthogonally(res.points[res.points.length - 1], targetAnchor),
      ]);
      if (!pathCollidesWithAnyNode(assembled, nodes)) {
        // Small preference for the full-clearance pass over tight retries
        const tightnessPenalty = pass.pad < otherPad ? (otherPad - pass.pad) * 15 : 0;
        return { points: assembled, cost: res.cost + tightnessPenalty, isFallback: false };
      }
    }
  }

  const sStub = {
    x: roundCoord(sourceAnchor.x + sn.dx * stubLength),
    y: roundCoord(sourceAnchor.y + sn.dy * stubLength),
  };
  const tStub = {
    x: roundCoord(targetAnchor.x + tn.dx * stubLength),
    y: roundCoord(targetAnchor.y + tn.dy * stubLength),
  };
  return {
    points: buildOrthogonalFallback(sourceAnchor, sStub, tStub, targetAnchor, sourceSide, targetSide),
    cost: 1e9,
    isFallback: true,
  };
}

/**
 * Routes all edges (both workflow and runtime) in a workspace using collision-aware
 * orthogonal A* routing with per-side anchor distribution and lane separation.
 */
export function routeGraphEdges(
  nodes: readonly RoutingNode[],
  edges: readonly RoutingEdgeInput[],
  options: RouteGraphOptions = {}
): RouteGraphResult {
  const mode = options.mode ?? 'full';
  const obstaclePadding = options.obstaclePadding ?? DEFAULT_OBSTACLE_PADDING;
  const stubLength = options.stubLength ?? DEFAULT_STUB_LENGTH;
  const laneSpacing = options.laneSpacing ?? DEFAULT_LANE_SPACING;
  const portSpacing = options.portSpacing ?? DEFAULT_PORT_SPACING;
  const cornerMargin = options.cornerMargin ?? DEFAULT_CORNER_MARGIN;

  const nodeMap = new Map<string, RoutingNode>();
  for (const n of nodes) nodeMap.set(n.nodeId, n);

  const validEdges = edges.filter(
    (e) =>
      e.sourceNodeId !== e.targetNodeId &&
      nodeMap.has(e.sourceNodeId) &&
      nodeMap.has(e.targetNodeId)
  );

  if (validEdges.length === 0) {
    return { edges: {}, conflicts: [] };
  }

  // Deterministic order: route shorter edges first so longer edges gracefully route around them
  const orderedEdges = [...validEdges].sort((a, b) => {
    const sa = getNodeCenter(nodeMap.get(a.sourceNodeId)!);
    const ta = getNodeCenter(nodeMap.get(a.targetNodeId)!);
    const sb = getNodeCenter(nodeMap.get(b.sourceNodeId)!);
    const tb = getNodeCenter(nodeMap.get(b.targetNodeId)!);
    const da = Math.abs(ta.x - sa.x) + Math.abs(ta.y - sa.y);
    const db = Math.abs(tb.x - sb.x) + Math.abs(tb.y - sb.y);
    if (Math.abs(da - db) > EPS) return da - db;
    return a.id.localeCompare(b.id);
  });

  // Pass 1: choose primary optimal port side for each edge (used to compute anchor fan-out offsets)
  const portLoad = new Map<string, number>();
  const initialSides = new Map<string, { sourceSide: PortSide; targetSide: PortSide }>();
  const portBuckets = new Map<
    string,
    Array<{ edgeId: string; role: 'source' | 'target'; otherCoord: number }>
  >();

  const pushBucket = (
    nodeId: string,
    side: PortSide,
    edgeId: string,
    role: 'source' | 'target',
    otherNode: RoutingNode
  ) => {
    const key = `${nodeId}:${side}`;
    const otherCenter = getNodeCenter(otherNode);
    const otherCoord = side === 'top' || side === 'bottom' ? otherCenter.x : otherCenter.y;
    const list = portBuckets.get(key);
    if (list) list.push({ edgeId, role, otherCoord });
    else portBuckets.set(key, [{ edgeId, role, otherCoord }]);
    portLoad.set(key, (portLoad.get(key) || 0) + 1);
  };

  for (const edge of orderedEdges) {
    const s = nodeMap.get(edge.sourceNodeId)!;
    const t = nodeMap.get(edge.targetNodeId)!;
    const ranked = rankPortPairs(s, t, nodes, stubLength, portLoad);
    const best = ranked[0];
    initialSides.set(edge.id, { sourceSide: best.sourceSide, targetSide: best.targetSide });
    pushBucket(s.nodeId, best.sourceSide, edge.id, 'source', t);
    pushBucket(t.nodeId, best.targetSide, edge.id, 'target', s);
  }

  // Compute evenly distributed offsets per (nodeId, side), sorted by opposite endpoint coordinate
  const anchorOffsets = new Map<string, number>();
  const usedSideCounts = new Map<string, number>();
  for (const [bucketKey, items] of portBuckets.entries()) {
    const sep = bucketKey.lastIndexOf(':');
    const nodeId = bucketKey.slice(0, sep);
    const side = bucketKey.slice(sep + 1) as PortSide;
    const node = nodeMap.get(nodeId);
    if (!node) continue;
    usedSideCounts.set(bucketKey, items.length);
    items.sort((a, b) => {
      if (Math.abs(a.otherCoord - b.otherCoord) > EPS) return a.otherCoord - b.otherCoord;
      return `${a.edgeId}:${a.role}`.localeCompare(`${b.edgeId}:${b.role}`);
    });
    const span = Math.max(
      0,
      (side === 'top' || side === 'bottom' ? node.width : node.height) - cornerMargin * 2
    );
    const count = items.length;
    const step = count > 1 ? Math.min(portSpacing, span / (count - 1)) : 0;
    const startOffset = -((count - 1) * step) / 2;
    items.forEach((item, idx) => {
      anchorOffsets.set(`${item.edgeId}:${item.role}:${side}`, startOffset + idx * step);
    });
  }

  const getAlternateOffset = (node: RoutingNode, side: PortSide): number => {
    const existing = usedSideCounts.get(`${node.nodeId}:${side}`) || 0;
    if (existing === 0) return 0;
    const ring = Math.ceil(existing / 2);
    const sign = existing % 2 === 1 ? 1 : -1;
    const halfSpan = Math.max(
      0,
      (side === 'top' || side === 'bottom' ? node.width : node.height) / 2 - cornerMargin
    );
    return Math.max(-halfSpan, Math.min(halfSpan, sign * ring * portSpacing));
  };

  const laneCount = mode === 'fast' ? 2 : Math.min(6, Math.max(3, Math.ceil(validEdges.length / 2) + 2));
  const { baseXs, baseYs } = buildBaseGridCoordinates(nodes, obstaclePadding, laneSpacing, laneCount);
  const maxCandidates = mode === 'fast' ? 2 : 4;
  const maxExpansions = mode === 'fast' ? 3500 : 12000;

  const occupiedH: OccupiedSegment[] = [];
  const occupiedV: OccupiedSegment[] = [];
  const routedMap: Record<string, RoutedEdge> = {};
  const routedList: RoutedEdge[] = [];

  // Pass 2: route each edge via collision-aware A*
  for (const edge of orderedEdges) {
    const source = nodeMap.get(edge.sourceNodeId)!;
    const target = nodeMap.get(edge.targetNodeId)!;
    const primary = initialSides.get(edge.id)!;

    const ranked = rankPortPairs(source, target, nodes, stubLength);
    // Keep primary side pair first so distributed anchor offsets align
    const candidates: Array<{ sourceSide: PortSide; targetSide: PortSide }> = [primary];
    for (const pair of ranked) {
      if (candidates.length >= maxCandidates) break;
      if (pair.sourceSide === primary.sourceSide && pair.targetSide === primary.targetSide) continue;
      candidates.push({ sourceSide: pair.sourceSide, targetSide: pair.targetSide });
    }

    let bestResult: {
      sourceSide: PortSide;
      targetSide: PortSide;
      sourceAnchor: RoutingPoint;
      targetAnchor: RoutingPoint;
      points: RoutingPoint[];
      cost: number;
      isFallback: boolean;
    } | null = null;

    for (let cIdx = 0; cIdx < candidates.length; cIdx++) {
      const cand = candidates[cIdx];
      const sKey = `${edge.id}:source:${cand.sourceSide}`;
      const tKey = `${edge.id}:target:${cand.targetSide}`;
      const sOff = anchorOffsets.has(sKey)
        ? anchorOffsets.get(sKey)!
        : getAlternateOffset(source, cand.sourceSide);
      const tOff = anchorOffsets.has(tKey)
        ? anchorOffsets.get(tKey)!
        : getAlternateOffset(target, cand.targetSide);
      const sourceAnchor = getSideAnchorAtOffset(source, cand.sourceSide, sOff, cornerMargin);
      const targetAnchor = getSideAnchorAtOffset(target, cand.targetSide, tOff, cornerMargin);

      // Vary stub length slightly for edges sharing the same side so elbows never stack
      const sBucketIdx = Math.round(sOff / Math.max(1, portSpacing));
      const tBucketIdx = Math.round(tOff / Math.max(1, portSpacing));
      const effectiveStub = stubLength + Math.abs(sBucketIdx - tBucketIdx) * 4;

      const res = routeSingleEdgeCandidate({
        source,
        target,
        sourceSide: cand.sourceSide,
        targetSide: cand.targetSide,
        sourceAnchor,
        targetAnchor,
        nodes,
        baseXs,
        baseYs,
        stubLength: effectiveStub,
        otherPad: obstaclePadding,
        occupiedH,
        occupiedV,
        maxExpansions,
        allowTightRetry: mode === 'full' || cIdx === candidates.length - 1,
      });

      const candidateTotalCost = res.cost + (cIdx === 0 ? 0 : 120);
      if (!bestResult || candidateTotalCost < bestResult.cost) {
        bestResult = {
          sourceSide: cand.sourceSide,
          targetSide: cand.targetSide,
          sourceAnchor,
          targetAnchor,
          points: res.points,
          cost: candidateTotalCost,
          isFallback: res.isFallback,
        };
      }

      // If primary candidate is clean and has no overlap penalty, accept immediately
      if (!res.isFallback && res.cost < OVERLAP_BASE_PENALTY) {
        break;
      }
    }

    const chosen = bestResult!;
    if (!anchorOffsets.has(`${edge.id}:source:${chosen.sourceSide}`)) {
      const k = `${source.nodeId}:${chosen.sourceSide}`;
      usedSideCounts.set(k, (usedSideCounts.get(k) || 0) + 1);
    }
    if (!anchorOffsets.has(`${edge.id}:target:${chosen.targetSide}`)) {
      const k = `${target.nodeId}:${chosen.targetSide}`;
      usedSideCounts.set(k, (usedSideCounts.get(k) || 0) + 1);
    }
    const tn = SIDE_NORMAL[chosen.targetSide];
    const reasons: RoutingConflictReason[] = [];
    if (chosen.isFallback) reasons.push('no-clear-path');
    if (extractSegments(edge.id, chosen.points).length === 0) {
      if (!reasons.includes('no-clear-path')) reasons.push('no-clear-path');
    }
    if (pathCollidesWithAnyNode(chosen.points, nodes)) {
      if (!reasons.includes('node-collision')) reasons.push('node-collision');
    }

    const routed: RoutedEdge = {
      id: edge.id,
      sourceNodeId: edge.sourceNodeId,
      targetNodeId: edge.targetNodeId,
      kind: edge.kind,
      sourceSide: chosen.sourceSide,
      targetSide: chosen.targetSide,
      sourceAnchor: chosen.sourceAnchor,
      targetAnchor: chosen.targetAnchor,
      points: chosen.points,
      svgPath: orthogonalPointsToSvgPath(chosen.points),
      labelPoint: computePathLabelPoint(chosen.points),
      arrowDirection: { dx: -tn.dx === 0 ? 0 : -tn.dx, dy: -tn.dy === 0 ? 0 : -tn.dy },
      hasConflict: reasons.length > 0,
      conflictReasons: reasons,
    };

    routedMap[edge.id] = routed;
    routedList.push(routed);

    const segs = extractSegments(edge.id, chosen.points);
    for (const seg of segs) {
      if (seg.orientation === 'h') occupiedH.push(seg);
      else occupiedV.push(seg);
    }
  }

  // Pass 3: Pairwise edge-overlap detection (only in full mode or when checking conflicts)
  if (mode === 'full' && routedList.length > 1) {
    for (let i = 0; i < routedList.length; i++) {
      for (let j = i + 1; j < routedList.length; j++) {
        if (pathsOverlap(routedList[i].points, routedList[j].points)) {
          if (!routedList[i].conflictReasons.includes('edge-overlap')) {
            routedList[i].conflictReasons.push('edge-overlap');
            routedList[i].hasConflict = true;
          }
          if (!routedList[j].conflictReasons.includes('edge-overlap')) {
            routedList[j].conflictReasons.push('edge-overlap');
            routedList[j].hasConflict = true;
          }
        }
      }
    }
  }

  const conflicts: RoutingConflict[] = routedList
    .filter((r) => r.hasConflict)
    .map((r) => ({ edgeId: r.id, reasons: [...r.conflictReasons] }));

  return { edges: routedMap, conflicts };
}
