import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPointOnNodeBorder,
  isStrictlyOrthogonal,
  orthogonalPointsToSvgPath,
  pathCollidesWithAnyNode,
  pathsOverlap,
  routeGraphEdges,
  RoutingEdgeInput,
  RoutingNode,
} from './orthogonalRouting';
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  findNearestSpatialNodeId,
  findNonOverlappingPasteOrigin,
  GRAPH_STEP_SIZE,
  GraphRect,
  rectsIntersect,
  wouldCreateCycle,
} from './agentGraph';

const W = DEFAULT_NODE_WIDTH;
const H = DEFAULT_NODE_HEIGHT;

function makeNode(nodeId: string, x: number, y: number, width = W, height = H): RoutingNode {
  return { nodeId, x, y, width, height };
}

function assertOnlyMhvCommands(svgPath: string): void {
  assert.ok(svgPath.length > 0, 'svgPath should not be empty');
  assert.match(
    svgPath,
    /^[MHV0-9.\-\s]+$/,
    `Expected strictly M/H/V orthogonal SVG path, got: ${svgPath}`
  );
  assert.equal(/[CQASTLZcqastlz]/.test(svgPath), false, `Disallowed SVG command in: ${svgPath}`);
}

test('Arrow direction strictly follows click order (A->B vs B->A) regardless of visual placement', () => {
  const left = makeNode('agent:project:left', 64, 160);
  const right = makeNode('agent:project:right', 512, 160);

  // Left -> Right
  const forward = routeGraphEdges(
    [left, right],
    [{ id: 'e-fwd', sourceNodeId: left.nodeId, targetNodeId: right.nodeId, kind: 'workflow' }],
    { mode: 'full' }
  );
  const eFwd = forward.edges['e-fwd'];
  assert.ok(eFwd);
  assert.equal(eFwd.sourceNodeId, left.nodeId);
  assert.equal(eFwd.targetNodeId, right.nodeId);
  assert.equal(isPointOnNodeBorder(eFwd.sourceAnchor, left, 0.5), true);
  assert.equal(isPointOnNodeBorder(eFwd.targetAnchor, right, 0.5), true);
  assert.deepEqual(eFwd.points[0], eFwd.sourceAnchor);
  assert.deepEqual(eFwd.points[eFwd.points.length - 1], eFwd.targetAnchor);
  assert.deepEqual(eFwd.arrowDirection, { dx: 1, dy: 0 });
  assert.equal(eFwd.hasConflict, false);

  // Right -> Left (visual order swapped — direction MUST NOT flip)
  const backward = routeGraphEdges(
    [left, right],
    [{ id: 'e-back', sourceNodeId: right.nodeId, targetNodeId: left.nodeId, kind: 'workflow' }],
    { mode: 'full' }
  );
  const eBack = backward.edges['e-back'];
  assert.ok(eBack);
  assert.equal(eBack.sourceNodeId, right.nodeId);
  assert.equal(eBack.targetNodeId, left.nodeId);
  assert.equal(isPointOnNodeBorder(eBack.sourceAnchor, right, 0.5), true);
  assert.equal(isPointOnNodeBorder(eBack.targetAnchor, left, 0.5), true);
  assert.deepEqual(eBack.arrowDirection, { dx: -1, dy: 0 });
  assert.equal(eBack.hasConflict, false);
});

test('Anchor selection chooses nearest facing side across all four cardinal directions', () => {
  const center = makeNode('session:s1', 480, 320);
  const east = makeNode('agent:project:east', 960, 320);
  const west = makeNode('agent:project:west', 0, 320);
  const south = makeNode('agent:project:south', 480, 608);
  const north = makeNode('agent:project:north', 480, 32);

  const cases: Array<{
    target: RoutingNode;
    sourceSide: string;
    targetSide: string;
    arrow: { dx: number; dy: number };
  }> = [
    { target: east, sourceSide: 'right', targetSide: 'left', arrow: { dx: 1, dy: 0 } },
    { target: west, sourceSide: 'left', targetSide: 'right', arrow: { dx: -1, dy: 0 } },
    { target: south, sourceSide: 'bottom', targetSide: 'top', arrow: { dx: 0, dy: 1 } },
    { target: north, sourceSide: 'top', targetSide: 'bottom', arrow: { dx: 0, dy: -1 } },
  ];

  for (const tc of cases) {
    const res = routeGraphEdges(
      [center, tc.target],
      [{ id: `e-${tc.target.nodeId}`, sourceNodeId: center.nodeId, targetNodeId: tc.target.nodeId, kind: 'workflow' }],
      { mode: 'full' }
    );
    const routed = res.edges[`e-${tc.target.nodeId}`];
    assert.equal(routed.sourceSide, tc.sourceSide, `Expected sourceSide ${tc.sourceSide} for ${tc.target.nodeId}`);
    assert.equal(routed.targetSide, tc.targetSide, `Expected targetSide ${tc.targetSide} for ${tc.target.nodeId}`);
    assert.deepEqual(routed.arrowDirection, tc.arrow);
    assert.equal(isPointOnNodeBorder(routed.targetAnchor, tc.target, 0.5), true);
  }
});

test('Orthogonal path uses strictly horizontal/vertical segments and M/H/V SVG commands only', () => {
  const a = makeNode('agent:project:a', 64, 64);
  const b = makeNode('agent:project:b', 480, 304);
  const c = makeNode('agent:project:c', 896, 128);

  const res = routeGraphEdges(
    [a, b, c],
    [
      { id: 'e1', sourceNodeId: a.nodeId, targetNodeId: b.nodeId, kind: 'workflow' },
      { id: 'e2', sourceNodeId: b.nodeId, targetNodeId: c.nodeId, kind: 'workflow' },
    ],
    { mode: 'full' }
  );

  for (const edge of Object.values(res.edges)) {
    assert.equal(isStrictlyOrthogonal(edge.points), true, `Edge ${edge.id} is not strictly orthogonal`);
    assertOnlyMhvCommands(edge.svgPath);
    assert.equal(edge.svgPath, orthogonalPointsToSvgPath(edge.points));
  }
});

test('Obstacle avoidance routes orthogonally around a node blocking the direct path', () => {
  const a = makeNode('agent:project:research', 64, 240);
  const blocker = makeNode('agent:project:blocker', 464, 240);
  const b = makeNode('agent:project:tester', 864, 240);

  const nodes = [a, blocker, b];
  const res = routeGraphEdges(
    nodes,
    [{ id: 'e-around', sourceNodeId: a.nodeId, targetNodeId: b.nodeId, kind: 'workflow' }],
    { mode: 'full' }
  );

  const routed = res.edges['e-around'];
  assert.ok(routed);
  assert.equal(isStrictlyOrthogonal(routed.points), true);
  assertOnlyMhvCommands(routed.svgPath);
  assert.equal(pathCollidesWithAnyNode(routed.points, nodes), false, 'Path must not pass through blocker or endpoints');
  assert.equal(routed.hasConflict, false, `Unexpected conflict: ${routed.conflictReasons.join(', ')}`);
  assert.equal(res.conflicts.length, 0);
});

test('Edge overlap avoidance separates fan-out edges, mixed workflow/runtime edges, and colon nodeIds', () => {
  const session = makeNode('session:s1', 64, 256);
  const dev = makeNode('agent:project:dev', 512, 64);
  const rev = makeNode('agent:project:reviewer', 512, 256);
  const qa = makeNode('agent:project:qa', 512, 448);
  const sub = makeNode('subagent:explore:1', 512, 640);

  const nodes = [session, dev, rev, qa, sub];
  const edges: RoutingEdgeInput[] = [
    { id: 'w1', sourceNodeId: session.nodeId, targetNodeId: dev.nodeId, kind: 'workflow' },
    { id: 'w2', sourceNodeId: session.nodeId, targetNodeId: rev.nodeId, kind: 'workflow' },
    { id: 'w3', sourceNodeId: session.nodeId, targetNodeId: qa.nodeId, kind: 'workflow' },
    { id: 'r1', sourceNodeId: session.nodeId, targetNodeId: sub.nodeId, kind: 'runtime' },
  ];

  const res = routeGraphEdges(nodes, edges, { mode: 'full' });
  const routedList = Object.values(res.edges);
  assert.equal(routedList.length, 4);

  // Check anchors exiting the same side of session:s1 are distinct
  const rightAnchors = routedList.filter((e) => e.sourceSide === 'right').map((e) => `${e.sourceAnchor.x},${e.sourceAnchor.y}`);
  assert.equal(new Set(rightAnchors).size, rightAnchors.length, 'Edges sharing a source side must use distinct anchor offsets');

  // Pairwise non-overlap and zero node collision
  for (let i = 0; i < routedList.length; i++) {
    const ea = routedList[i];
    assert.equal(isStrictlyOrthogonal(ea.points), true);
    assertOnlyMhvCommands(ea.svgPath);
    assert.equal(pathCollidesWithAnyNode(ea.points, nodes), false, `Edge ${ea.id} hit a node`);
    for (let j = i + 1; j < routedList.length; j++) {
      const eb = routedList[j];
      assert.equal(
        pathsOverlap(ea.points, eb.points),
        false,
        `Edges ${ea.id} and ${eb.id} overlap collinearly`
      );
    }
  }
  assert.equal(res.conflicts.length, 0, `Unexpected conflicts: ${JSON.stringify(res.conflicts)}`);
});

test('Transitive DAG triangle (A->B, B->C, A->C) avoids obstacle B and overlapping segments', () => {
  const a = makeNode('agent:project:a', 64, 240);
  const b = makeNode('agent:project:b', 464, 240);
  const c = makeNode('agent:project:c', 864, 240);
  const nodes = [a, b, c];

  const res = routeGraphEdges(
    nodes,
    [
      { id: 'ab', sourceNodeId: a.nodeId, targetNodeId: b.nodeId, kind: 'workflow' },
      { id: 'bc', sourceNodeId: b.nodeId, targetNodeId: c.nodeId, kind: 'workflow' },
      { id: 'ac', sourceNodeId: a.nodeId, targetNodeId: c.nodeId, kind: 'workflow' },
    ],
    { mode: 'full' }
  );

  const list = Object.values(res.edges);
  for (const e of list) {
    assert.equal(pathCollidesWithAnyNode(e.points, nodes), false, `Edge ${e.id} collided with node`);
    assertOnlyMhvCommands(e.svgPath);
  }
  assert.equal(pathsOverlap(res.edges.ab.points, res.edges.ac.points), false, 'ab and ac must not overlap');
  assert.equal(pathsOverlap(res.edges.bc.points, res.edges.ac.points), false, 'bc and ac must not overlap');
  assert.equal(res.conflicts.length, 0, `Unexpected conflicts: ${JSON.stringify(res.conflicts)}`);
});

test('Cycle detection catches self-loops, 2-node cycles, 3-node cycles, and allows DAG diamonds', () => {
  // Self-loop
  assert.equal(wouldCreateCycle([], 'agent:a', 'agent:a'), true);

  // 2-node cycle
  const two = [{ sourceNodeId: 'agent:a', targetNodeId: 'agent:b' }];
  assert.equal(wouldCreateCycle(two, 'agent:b', 'agent:a'), true);
  assert.equal(wouldCreateCycle(two, 'agent:b', 'agent:c'), false);

  // 3-node cycle
  const chain = [
    { sourceNodeId: 'agent:a', targetNodeId: 'agent:b' },
    { sourceNodeId: 'agent:b', targetNodeId: 'agent:c' },
  ];
  assert.equal(wouldCreateCycle(chain, 'agent:c', 'agent:a'), true);

  // Valid DAG diamond: A->B, A->C, B->D, then adding C->D is NOT a cycle
  const diamond = [
    { sourceNodeId: 'agent:a', targetNodeId: 'agent:b' },
    { sourceNodeId: 'agent:a', targetNodeId: 'agent:c' },
    { sourceNodeId: 'agent:b', targetNodeId: 'agent:d' },
  ];
  assert.equal(wouldCreateCycle(diamond, 'agent:c', 'agent:d'), false);
  // Closing diamond back D->A IS a cycle
  assert.equal(wouldCreateCycle([...diamond, { sourceNodeId: 'agent:c', targetNodeId: 'agent:d' }], 'agent:d', 'agent:a'), true);
});

test('Rerouting updates dynamically after moving target node or sliding an obstacle into the corridor', () => {
  const a = makeNode('agent:project:a', 64, 240);
  const bRight = makeNode('agent:project:b', 512, 240);
  const initial = routeGraphEdges(
    [a, bRight],
    [{ id: 'e1', sourceNodeId: a.nodeId, targetNodeId: bRight.nodeId, kind: 'workflow' }],
    { mode: 'full' }
  );
  assert.equal(initial.edges.e1.sourceSide, 'right');
  assert.equal(initial.edges.e1.targetSide, 'left');

  // Move B below A
  const bBelow = makeNode('agent:project:b', 64, 528);
  const moved = routeGraphEdges(
    [a, bBelow],
    [{ id: 'e1', sourceNodeId: a.nodeId, targetNodeId: bBelow.nodeId, kind: 'workflow' }],
    { mode: 'full' }
  );
  assert.notEqual(moved.edges.e1.svgPath, initial.edges.e1.svgPath);
  assert.equal(moved.edges.e1.sourceSide, 'bottom');
  assert.equal(moved.edges.e1.targetSide, 'top');
  assert.equal(moved.edges.e1.hasConflict, false);

  // Slide obstacle C directly between A and B (when B is back on the right, farther away)
  const bFar = makeNode('agent:project:b', 864, 240);
  const cClear = makeNode('agent:project:c', 464, 600);
  const beforeSlide = routeGraphEdges(
    [a, bFar, cClear],
    [{ id: 'e1', sourceNodeId: a.nodeId, targetNodeId: bFar.nodeId, kind: 'workflow' }],
    { mode: 'full' }
  );
  const cBlocking = makeNode('agent:project:c', 464, 240);
  const afterSlide = routeGraphEdges(
    [a, bFar, cBlocking],
    [{ id: 'e1', sourceNodeId: a.nodeId, targetNodeId: bFar.nodeId, kind: 'workflow' }],
    { mode: 'full' }
  );
  assert.notEqual(afterSlide.edges.e1.svgPath, beforeSlide.edges.e1.svgPath);
  assert.equal(pathCollidesWithAnyNode(afterSlide.edges.e1.points, [a, bFar, cBlocking]), false);
  assert.equal(afterSlide.edges.e1.hasConflict, false);
});

test('Unroutable enclosed or stacked nodes report routing conflicts without silently moving nodes', () => {
  // 1. Target completely enclosed inside source — impossible to exit without penetrating source
  const outer = makeNode('agent:project:outer', 100, 100, 272, 128);
  const inner = makeNode('agent:project:inner', 150, 120, 100, 60);
  const snapOuter = { ...outer };
  const snapInner = { ...inner };

  const enclosedRes = routeGraphEdges(
    [outer, inner],
    [{ id: 'e-enclosed', sourceNodeId: outer.nodeId, targetNodeId: inner.nodeId, kind: 'workflow' }],
    { mode: 'full' }
  );
  assert.deepEqual(outer, snapOuter);
  assert.deepEqual(inner, snapInner);
  const enclosedEdge = enclosedRes.edges['e-enclosed'];
  assert.ok(enclosedEdge);
  assert.equal(isStrictlyOrthogonal(enclosedEdge.points), true);
  assertOnlyMhvCommands(enclosedEdge.svgPath);
  assert.equal(enclosedEdge.hasConflict, true);
  assert.ok(enclosedEdge.conflictReasons.includes('no-clear-path'));
  assert.ok(enclosedRes.conflicts.some((c) => c.edgeId === 'e-enclosed'));

  // 2. Identically stacked nodes — degenerate zero-length connection flagged as conflict
  const stackedA = makeNode('agent:project:sa', 100, 100);
  const stackedB = makeNode('agent:project:sb', 100, 100);
  const stackedRes = routeGraphEdges(
    [stackedA, stackedB],
    [{ id: 'e-stacked', sourceNodeId: stackedA.nodeId, targetNodeId: stackedB.nodeId, kind: 'workflow' }],
    { mode: 'full' }
  );
  assert.equal(stackedRes.edges['e-stacked'].hasConflict, true);
  assert.ok(stackedRes.edges['e-stacked'].conflictReasons.includes('no-clear-path'));

  // 3. Partially overlapping nodes — exterior route stays collision-free without moving either node
  const partA = makeNode('agent:project:pa', 100, 100);
  const partB = makeNode('agent:project:pb', 180, 140);
  const snapPA = { ...partA };
  const snapPB = { ...partB };
  const partRes = routeGraphEdges(
    [partA, partB],
    [{ id: 'e-partial', sourceNodeId: partA.nodeId, targetNodeId: partB.nodeId, kind: 'workflow' }],
    { mode: 'full' }
  );
  assert.deepEqual(partA, snapPA);
  assert.deepEqual(partB, snapPB);
  assert.equal(isStrictlyOrthogonal(partRes.edges['e-partial'].points), true);
  assert.equal(pathCollidesWithAnyNode(partRes.edges['e-partial'].points, [partA, partB]), false);
});

test('Fast drag mode still returns valid strictly orthogonal M/H/V geometry', () => {
  const a = makeNode('agent:project:a', 64, 160);
  const b = makeNode('agent:project:b', 480, 320);
  const res = routeGraphEdges(
    [a, b],
    [{ id: 'e-fast', sourceNodeId: a.nodeId, targetNodeId: b.nodeId, kind: 'workflow' }],
    { mode: 'fast' }
  );
  const routed = res.edges['e-fast'];
  assert.ok(routed);
  assert.equal(isStrictlyOrthogonal(routed.points), true);
  assertOnlyMhvCommands(routed.svgPath);
  assert.equal(isPointOnNodeBorder(routed.sourceAnchor, a, 0.5), true);
  assert.equal(isPointOnNodeBorder(routed.targetAnchor, b, 0.5), true);
});

test('findNonOverlappingPasteOrigin steps onto clear grid slots for repeated pastes', () => {
  const existing: GraphRect[] = [{ x: 64, y: 64, width: W, height: H }];
  const offsets = [{ dx: 0, dy: 0, width: W, height: H }];

  for (let i = 0; i < 4; i++) {
    const origin = findNonOverlappingPasteOrigin({
      desiredOrigin: { x: 64, y: 64 },
      offsets,
      existingRects: existing,
    });
    assert.equal(origin.x % GRAPH_STEP_SIZE, 0);
    assert.equal(origin.y % GRAPH_STEP_SIZE, 0);
    const placed: GraphRect = { x: origin.x, y: origin.y, width: W, height: H };
    for (const rect of existing) {
      assert.equal(rectsIntersect(placed, rect), false, `Paste #${i + 1} overlapped existing node`);
    }
    existing.push(placed);
  }
});

test('findNearestSpatialNodeId navigates cleanly in cardinal directions', () => {
  const nodes = [
    makeNode('center', 320, 320),
    makeNode('right', 720, 320),
    makeNode('left', 0, 320),
    makeNode('down', 320, 600),
    makeNode('up', 320, 40),
  ];
  assert.equal(findNearestSpatialNodeId(nodes, 'center', 'right'), 'right');
  assert.equal(findNearestSpatialNodeId(nodes, 'center', 'left'), 'left');
  assert.equal(findNearestSpatialNodeId(nodes, 'center', 'down'), 'down');
  assert.equal(findNearestSpatialNodeId(nodes, 'center', 'up'), 'up');
  assert.equal(findNearestSpatialNodeId(nodes, null, 'right'), 'center');
});
