import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  applyCoordinatorSessionCompleted,
  applyCoordinatorTeammateEvent,
  approveWorkflowReviewGate,
  buildCoordinatorGateApprovalPrompt,
  buildCoordinatorWorkflowPrompt,
  compileWorkflowExecutionPlan,
  createInitialWorkflowRunState,
  initializeCoordinatorRunSteps,
} from './workflowEngine';
import type { CustomAgentProfile, RuntimeTeammateTrace, WorkflowConnection } from '../types/studio';
import type { LiveGraphNode } from './agentGraph';

const require = createRequire(import.meta.url);
const bridge = require('../../local-bridge/bridge.js');
const FIXTURE_CLI = path.resolve('tests/fixtures/mock-claude-cli.mjs');

async function readSseStream(url: string, stopPredicate: (ev: Record<string, unknown>) => boolean, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const events: Array<Record<string, unknown>> = [];
  try {
    const res = await fetch(url, { signal: controller.signal });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const parts = buf.split('\n\n');
      buf = parts.pop() || '';
      for (const part of parts) {
        const line = part.trim();
        if (!line.startsWith('data: ')) continue;
        const parsed = JSON.parse(line.slice(6)) as Record<string, unknown>;
        events.push(parsed);
        if (stopPredicate(parsed)) {
          controller.abort();
          return events;
        }
      }
    }
    return events;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') return events;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

test('Unified Main Claude Coordinator runs entire compiled workflow over ONE interactive Agent Teams PTY session', async () => {
  const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'apl-cc-wf-coord-'));
  const lockFile = path.join(tmpWs, 'bridge.lock');
  const token = 'test-bridge-wf-ts-token-0123456789abcdef01234567';
  const prevCli = process.env.CLAUDE_CLI_PATH;
  process.env.CLAUDE_CLI_PATH = FIXTURE_CLI;

  const handle = await bridge.startBridgeServer({
    port: 0,
    token,
    lockFile,
    silent: true,
  });
  const baseUrl = `http://${handle.host}:${handle.port}`;
  const authHeaders = { Authorization: `Bearer ${token}` };

  try {
    const customAgents: CustomAgentProfile[] = [
      {
        id: 'local:planner',
        name: 'planner',
        description: 'Plan work',
        instructions: 'Design architecture plan',
        tools: ['Read'],
        disallowedTools: [],
        scope: 'project',
        enabled: true,
        source: 'local-preset',
      },
      {
        id: 'local:worker',
        name: 'worker',
        description: 'Build code',
        instructions: 'Implement feature safely',
        tools: ['Edit'],
        disallowedTools: [],
        scope: 'project',
        enabled: true,
        source: 'local-preset',
      },
    ];
    const nodes: LiveGraphNode[] = [
      { nodeId: 'agent:local:planner', kind: 'agent', refId: 'local:planner', title: 'planner', subtitle: '', x: 0, y: 0, width: 220, height: 120, enabled: true },
      { nodeId: 'agent:local:worker', kind: 'agent', refId: 'local:worker', title: 'worker', subtitle: '', x: 280, y: 0, width: 220, height: 120, enabled: true, reviewGate: true },
    ];
    const connections: WorkflowConnection[] = [
      {
        id: 'edge-1',
        sourceNodeId: 'agent:local:planner',
        targetNodeId: 'agent:local:worker',
        type: 'handoff',
        label: 'Plan->Code',
        createdBy: 'user',
        createdAt: new Date().toISOString(),
      },
    ];

    const plan = compileWorkflowExecutionPlan({ sessionId: 'conv-coord-wf', nodes, connections, customAgents });
    assert.equal(plan.ok, true);

    const coordinatorPrompt = buildCoordinatorWorkflowPrompt({
      plan,
      rootGoal: 'Build feature safely',
      connections,
      customAgents,
    });
    assert.match(coordinatorPrompt, /MAIN CLAUDE COORDINATOR DIRECTIVE/);

    let run = initializeCoordinatorRunSteps(
      createInitialWorkflowRunState({
        runId: 'wfr-coord-ts',
        plan,
        rootGoal: 'Build feature safely',
        coordinatorConversationId: 'conv-coord-wf',
      })
    );
    // Step 0 starts running; Step 1 waits behind Review Gate
    assert.equal(run.steps['agent:local:planner'].status, 'running');
    assert.equal(run.steps['agent:local:worker'].status, 'pending');

    const tRes = await fetch(`${baseUrl}/session/conv-coord-wf/stream-ticket`, {
      method: 'POST',
      headers: authHeaders,
    });
    const { ticket } = (await tRes.json()) as { ticket: string };
    const ssePromise = readSseStream(
      `${baseUrl}/session/conv-coord-wf/events?ticket=${encodeURIComponent(ticket)}`,
      (ev) => ev.type === 'session:completed'
    );
    await new Promise((r) => setTimeout(r, 60));

    // Launch ONE interactive Main Claude Coordinator session (NO -p!)
    const startRes = await fetch(`${baseUrl}/session/interactive/start`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: 'conv-coord-wf',
        cwd: tmpWs,
        teammateMode: 'in-process',
        agentTeams: true,
        prompt: coordinatorPrompt.replace(/\n/g, ' | '),
      }),
    });
    assert.equal(startRes.status, 202);
    assert.equal(handle.bridge.activeRuns.size, 1);

    await new Promise((r) => setTimeout(r, 150));

    // Native teammate planner spawns and completes -> worker hits Review Gate!
    await fetch(`${baseUrl}/session/conv-coord-wf/input`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'spawn:planner' }),
    });
    await fetch(`${baseUrl}/session/conv-coord-wf/input`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'complete:planner' }),
    });
    await new Promise((r) => setTimeout(r, 150));

    // Approve gate -> send approval prompt into the SAME interactive Coordinator session
    const gatePrompt = buildCoordinatorGateApprovalPrompt({
      runState: run,
      step: plan.stepById['agent:local:worker'],
    });
    await fetch(`${baseUrl}/session/conv-coord-wf/input`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: gatePrompt.replace(/\n/g, ' ') }),
    });
    await fetch(`${baseUrl}/session/conv-coord-wf/input`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'spawn:worker' }),
    });
    await fetch(`${baseUrl}/session/conv-coord-wf/input`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'complete:worker' }),
    });
    await fetch(`${baseUrl}/session/conv-coord-wf/input`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'exit' }),
    });

    const events = await ssePromise;
    // Replay actual observed native claude:teammate runtime events into workflowEngine
    for (const ev of events) {
      if (ev.type === 'claude:teammate' && ev.teammate) {
        const res = applyCoordinatorTeammateEvent(run, ev.teammate as RuntimeTeammateTrace);
        run = res.nextState;
        if (res.newlyPausedGateIds.includes('agent:local:worker')) {
          run = approveWorkflowReviewGate(run, 'agent:local:worker');
        }
      } else if (ev.type === 'session:completed') {
        run = applyCoordinatorSessionCompleted(run, (ev.exitCode as number) ?? 0);
      }
    }

    assert.equal(run.steps['agent:local:planner'].status, 'completed');
    assert.equal(run.steps['agent:local:planner'].matchedTeammateName, 'planner');
    assert.equal(run.steps['agent:local:worker'].status, 'completed');
    assert.equal(run.steps['agent:local:worker'].matchedTeammateName, 'worker');
    assert.equal(run.status, 'completed');
  } finally {
    await handle.stop();
    if (prevCli === undefined) delete process.env.CLAUDE_CLI_PATH;
    else process.env.CLAUDE_CLI_PATH = prevCli;
    fs.rmSync(tmpWs, { recursive: true, force: true });
  }
});
