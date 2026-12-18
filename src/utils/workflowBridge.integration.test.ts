import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  applyWorkflowStepFailure,
  approveWorkflowReviewGate,
  buildStepExecutionPrompt,
  compileWorkflowExecutionPlan,
  computeWorkflowRunStatus,
  createInitialWorkflowRunState,
  evaluateReadyWorkflowSteps,
  retryFailedWorkflowStepState,
  sanitizeWorkflowRunConversationId,
} from './workflowEngine';
import type { CustomAgentProfile, WorkflowConnection } from '../types/studio';
import type { LiveGraphNode } from './agentGraph';

const require = createRequire(import.meta.url);
const bridge = require('../../local-bridge/bridge.js');
const FIXTURE_CLI = path.resolve('tests/fixtures/mock-claude-cli.mjs');

async function readSseUntil(url: string, predicate: (ev: Record<string, unknown>) => boolean, timeoutMs = 4000) {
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
        if (predicate(parsed)) {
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

test('workflowEngine compiles DAG and executes steps via Local Bridge with handoff, gate, failure, and retry', async () => {
  const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'apl-cc-wf-ts-'));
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

  async function executeBridgeStep(stepConvId: string, prompt: string, agentName: string | null) {
    const tRes = await fetch(`${baseUrl}/session/${stepConvId}/stream-ticket`, {
      method: 'POST',
      headers: authHeaders,
    });
    const { ticket } = (await tRes.json()) as { ticket: string };
    const sse = readSseUntil(
      `${baseUrl}/session/${stepConvId}/events?ticket=${encodeURIComponent(ticket)}`,
      (ev) => ev.type === 'session:completed'
    );
    await new Promise((r) => setTimeout(r, 50));
    const sendRes = await fetch(`${baseUrl}/session/send`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: stepConvId, prompt, cwd: tmpWs, agentName: agentName || undefined }),
    });
    assert.equal(sendRes.status, 202);
    const events = await sse;
    const done = events.find((e) => e.type === 'session:completed') as { exitCode?: number } | undefined;
    const resultEv = events.find(
      (e) => e.type === 'claude:event' && (e.event as { type?: string })?.type === 'result'
    ) as { event?: { result?: string } } | undefined;
    return { exitCode: done?.exitCode ?? 1, output: resultEv?.event?.result || '' };
  }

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

    const plan = compileWorkflowExecutionPlan({ sessionId: 'conv-wf', nodes, connections, customAgents });
    assert.equal(plan.ok, true);
    assert.equal(plan.waves.length, 2);

    let run = createInitialWorkflowRunState({ runId: 'wfr-ts1', plan, rootGoal: 'Build feature' });
    const ev0 = evaluateReadyWorkflowSteps(run);
    assert.deepEqual(ev0.toLaunch, ['agent:local:planner']);

    const out0 = await executeBridgeStep(
      sanitizeWorkflowRunConversationId(run.runId, 'agent:local:planner', 1),
      buildStepExecutionPrompt({ runState: run, step: plan.stepById['agent:local:planner'], connections, customAgents }),
      'planner'
    );
    assert.equal(out0.exitCode, 0);
    run = {
      ...run,
      steps: {
        ...run.steps,
        'agent:local:planner': { ...run.steps['agent:local:planner'], status: 'completed', outputText: out0.output },
      },
    };

    const ev1 = evaluateReadyWorkflowSteps(run);
    assert.deepEqual(ev1.toPauseForReview, ['agent:local:worker']);
    run = {
      ...run,
      steps: {
        ...run.steps,
        'agent:local:worker': { ...run.steps['agent:local:worker'], status: 'awaiting-review' },
      },
    };
    assert.equal(computeWorkflowRunStatus(run), 'paused-review');

    run = approveWorkflowReviewGate(run, 'agent:local:worker');
    const ev2 = evaluateReadyWorkflowSteps(run);
    assert.deepEqual(ev2.toLaunch, ['agent:local:worker']);

    // Simulate failure & retry recovery
    run = applyWorkflowStepFailure(run, 'agent:local:worker', 'Transient error');
    assert.equal(run.status, 'failed');
    run = retryFailedWorkflowStepState(run, 'agent:local:worker');
    const evRetry = evaluateReadyWorkflowSteps(run);
    assert.deepEqual(evRetry.toLaunch, ['agent:local:worker']);

    const out1 = await executeBridgeStep(
      sanitizeWorkflowRunConversationId(run.runId, 'agent:local:worker', 2),
      buildStepExecutionPrompt({ runState: run, step: plan.stepById['agent:local:worker'], connections, customAgents }),
      'worker'
    );
    assert.equal(out1.exitCode, 0);
    assert.match(out1.output, /\[agent=planner\] Echo:/);
    assert.match(out1.output, /\[agent=worker\] Echo:/);
  } finally {
    await handle.stop();
    if (prevCli === undefined) delete process.env.CLAUDE_CLI_PATH;
    else process.env.CLAUDE_CLI_PATH = prevCli;
    fs.rmSync(tmpWs, { recursive: true, force: true });
  }
});
