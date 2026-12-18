import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const bridge = require('../local-bridge/bridge.js');
const { resolveClaudeCli, parseNpmCmdShim, buildSpawnSpec } = require('../local-bridge/cliResolver.js');
const { createBridgeLogger, maskToken } = require('../local-bridge/logger.js');

const FIXTURE_CLI = path.resolve('tests/fixtures/mock-claude-cli.mjs');

async function readSseUntil(url, predicate, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const events = [];
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      return { status: res.status, events };
    }
    const reader = res.body.getReader();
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
        const parsed = JSON.parse(line.slice(6));
        events.push(parsed);
        if (predicate(parsed, events)) {
          controller.abort();
          return { status: res.status, events };
        }
      }
    }
    return { status: res.status, events };
  } catch (err) {
    if (err && err.name === 'AbortError') return { status: 200, events };
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

test('buildClaudeCliArgs preserves -p when --input-format stream-json is enabled and blocks flag-like model names', () => {
  const { args, useInputStreamJson } = bridge.buildClaudeCliArgs({
    prompt: 'hello world',
    claudeSessionId: 'sess-123',
    permissionMode: 'acceptEdits',
    effortLevel: 'max',
    model: 'claude-sonnet-4-5',
    bareMode: false,
    agentName: 'developer',
    capabilities: {
      flags: {
        outputStreamJson: true,
        inputStreamJson: true,
        includePartialMessages: true,
        verbose: true,
        resume: true,
        permissionMode: true,
        effortFlag: true,
        modelFlag: true,
        bareFlag: true,
        agentFlag: true,
      },
    },
  });
  assert.equal(useInputStreamJson, true);
  assert.equal(args[0], '-p');
  assert.ok(args.includes('--input-format'));
  assert.ok(args.includes('--output-format'));
  assert.ok(args.includes('--include-partial-messages'));
  assert.ok(args.includes('--effort'));
  assert.ok(args.includes('max'));
  assert.ok(args.includes('--agent'));
  assert.ok(args.includes('developer'));
  // Prompt is sent via stdin, not duplicated on argv
  assert.ok(!args.includes('hello world'));

  const badModel = bridge.buildClaudeCliArgs({
    prompt: 'hi',
    model: '--dangerously-skip-permissions',
    capabilities: { flags: { inputStreamJson: false, modelFlag: true } },
  });
  assert.ok(!badModel.args.includes('--model'));
  assert.ok(!badModel.args.includes('--dangerously-skip-permissions'));
});

test('cliResolver parses npm Windows .cmd shim into direct node script without cmd.exe and handles spaces in path', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apl cc shim '));
  try {
    const pkgDir = path.join(tmp, 'node_modules', '@anthropic-ai', 'claude-code');
    fs.mkdirSync(pkgDir, { recursive: true });
    const cliJs = path.join(pkgDir, 'cli.js');
    fs.writeFileSync(cliJs, '// cli', 'utf8');
    const cmdPath = path.join(tmp, 'claude.cmd');
    fs.writeFileSync(
      cmdPath,
      '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n',
      'utf8'
    );

    const parsed = parseNpmCmdShim(cmdPath);
    assert.ok(parsed);
    assert.equal(parsed.exists, true);
    assert.equal(parsed.scriptPath, cliJs);

    const resolved = resolveClaudeCli({ overridePath: cmdPath, platform: 'win32' });
    assert.equal(resolved.found, true);
    assert.equal(resolved.kind, 'cmd-shim-resolved');
    const spec = buildSpawnSpec(resolved, ['-p', '--output-format', 'stream-json'], { platform: 'win32' });
    assert.equal(spec.shell, false);
    assert.equal(spec.args[0], cliJs);

    const missing = resolveClaudeCli({ overridePath: path.join(tmp, 'does-not-exist.exe'), platform: 'win32' });
    assert.equal(missing.found, false);
    assert.match(missing.error, /tidak ditemukan/i);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('logger redacts bridge tokens, Bearer headers, API keys, and query parameters', () => {
  const token = 'supersecretbridgetoken1234567890abcdef';
  const logger = createBridgeLogger({ secrets: [token], silent: true });
  assert.equal(maskToken(token), 'supe...cdef');
  const line = logger.info(
    `Auth Bearer ${token} url=http://127.0.0.1/x?token=${token}&ticket=abc key=sk-ant-api03-secretvalue123456789`
  );
  assert.ok(!line.includes(token));
  assert.ok(!line.includes('sk-ant-api03-secretvalue'));
});

test('buildClaudeEnv enforces selected CLAUDE_CODE_EFFORT_LEVEL=max overriding parent env and strips bridge tokens', () => {
  const prevEffort = process.env.CLAUDE_CODE_EFFORT_LEVEL;
  const prevToken = process.env.CLAUDE_BRIDGE_TOKEN;
  const prevSession = process.env.CLAUDE_BRIDGE_SESSION_TOKEN;
  process.env.CLAUDE_CODE_EFFORT_LEVEL = 'medium';
  process.env.CLAUDE_BRIDGE_TOKEN = 'secret-perm-token';
  process.env.CLAUDE_BRIDGE_SESSION_TOKEN = 'secret-sess-token';
  try {
    const maxEnv = bridge.buildClaudeEnv({ effortLevel: 'max' });
    assert.equal(maxEnv.CLAUDE_CODE_EFFORT_LEVEL, 'max');
    assert.equal(maxEnv.CLAUDE_BRIDGE_TOKEN, undefined);
    assert.equal(maxEnv.CLAUDE_BRIDGE_SESSION_TOKEN, undefined);
  } finally {
    if (prevEffort === undefined) delete process.env.CLAUDE_CODE_EFFORT_LEVEL;
    else process.env.CLAUDE_CODE_EFFORT_LEVEL = prevEffort;
    if (prevToken === undefined) delete process.env.CLAUDE_BRIDGE_TOKEN;
    else process.env.CLAUDE_BRIDGE_TOKEN = prevToken;
    if (prevSession === undefined) delete process.env.CLAUDE_BRIDGE_SESSION_TOKEN;
    else process.env.CLAUDE_BRIDGE_SESSION_TOKEN = prevSession;
  }
});

test('Bridge enforces header-only auth, ephemeral sessionToken, single-use SSE tickets, and full CLI lifecycle with fixture executable', async () => {
  const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'apl-cc-int-ws-'));
  const lockFile = path.join(tmpWs, 'bridge.lock');
  const token = 'test-bridge-token-0123456789abcdef0123456789abcdef';
  const sessionToken = 'test-session-token-fedcba9876543210fedcba9876543210';
  const prevCli = process.env.CLAUDE_CLI_PATH;
  process.env.CLAUDE_CLI_PATH = FIXTURE_CLI;

  const handle = await bridge.startBridgeServer({
    port: 0,
    token,
    sessionToken,
    lockFile,
    silent: true,
    ticketTtlMs: 3000,
  });
  const baseUrl = `http://${handle.host}:${handle.port}`;
  const authHeaders = { Authorization: `Bearer ${token}` };
  const sessionHeaders = { Authorization: `Bearer ${sessionToken}` };

  try {
    // 1. Long-lived token in query string is rejected on standard endpoints & SSE
    const qAgents = await fetch(`${baseUrl}/agents?token=${encodeURIComponent(token)}`);
    assert.equal(qAgents.status, 401);
    const qSse = await fetch(`${baseUrl}/session/conv-1/events?token=${encodeURIComponent(token)}`);
    assert.equal(qSse.status, 401);

    // 2. Single-use ticket bound to conv-1 works once, rejected for wrong conv and on reuse
    const tRes = await fetch(`${baseUrl}/session/conv-1/stream-ticket`, { method: 'POST', headers: authHeaders });
    assert.equal(tRes.status, 200);
    const { ticket } = await tRes.json();

    const wrongConv = await fetch(`${baseUrl}/session/conv-2/events?ticket=${encodeURIComponent(ticket)}`);
    assert.equal(wrongConv.status, 401);

    const tRes2 = await fetch(`${baseUrl}/session/conv-1/stream-ticket`, { method: 'POST', headers: authHeaders });
    const { ticket: ticket2 } = await tRes2.json();

    // 3. Open SSE and send first prompt to fixture CLI
    const ssePromise = readSseUntil(
      `${baseUrl}/session/conv-1/events?ticket=${encodeURIComponent(ticket2)}`,
      (ev) => ev.type === 'session:completed'
    );
    await new Promise((r) => setTimeout(r, 80));

    // Reuse of already-consumed ticket2 must fail with 401
    const reuseRes = await fetch(`${baseUrl}/session/conv-1/events?ticket=${encodeURIComponent(ticket2)}`);
    assert.equal(reuseRes.status, 401);

    const sendRes = await fetch(`${baseUrl}/session/send`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: 'conv-1',
        prompt: 'Hello native bridge',
        cwd: tmpWs,
        effortLevel: 'max',
      }),
    });
    assert.equal(sendRes.status, 202);

    const { events } = await ssePromise;
    const initEv = events.find((e) => e.type === 'claude:event' && e.event?.type === 'system');
    assert.ok(initEv, 'Expected system init event');
    assert.equal(initEv.event.effort, 'max');
    assert.equal(initEv.event.hasBridgeTokenEnv, false, 'Child process must NOT inherit CLAUDE_BRIDGE_TOKEN');

    const completedEv = events.find((e) => e.type === 'session:completed');
    assert.equal(completedEv.exitCode, 0);
    assert.equal(completedEv.sessionId, 'sess-fixture-1001');

    // 4. Follow-up with --resume
    const { ticket: tResume } = await (
      await fetch(`${baseUrl}/session/conv-1/stream-ticket`, { method: 'POST', headers: authHeaders })
    ).json();
    const resumeSse = readSseUntil(
      `${baseUrl}/session/conv-1/events?ticket=${encodeURIComponent(tResume)}`,
      (ev) => ev.type === 'session:completed'
    );
    await new Promise((r) => setTimeout(r, 60));
    await fetch(`${baseUrl}/session/send`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: 'conv-1',
        prompt: 'Second turn',
        cwd: tmpWs,
        claudeSessionId: 'sess-fixture-1001',
      }),
    });
    const resumeOut = await resumeSse;
    const resultEv = resumeOut.events.find((e) => e.type === 'claude:event' && e.event?.type === 'result');
    assert.match(resultEv.event.result, /Resumed sess-fixture-1001: Second turn/);

    // 5. Permission control_request -> POST /permission -> control_response
    const { ticket: tPerm } = await (
      await fetch(`${baseUrl}/session/conv-perm/stream-ticket`, { method: 'POST', headers: authHeaders })
    ).json();
    const permSse = readSseUntil(
      `${baseUrl}/session/conv-perm/events?ticket=${encodeURIComponent(tPerm)}`,
      (ev) => {
        if (ev.type === 'claude:event' && ev.event?.type === 'control_request') {
          void fetch(`${baseUrl}/session/conv-perm/permission`, {
            method: 'POST',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ requestId: ev.event.request_id, allow: true }),
          });
        }
        return ev.type === 'session:completed';
      }
    );
    await new Promise((r) => setTimeout(r, 60));
    await fetch(`${baseUrl}/session/send`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: 'conv-perm', prompt: '__PERMISSION__', cwd: tmpWs }),
    });
    const permOut = await permSse;
    const permResult = permOut.events.find((e) => e.type === 'claude:event' && e.event?.type === 'result');
    assert.match(permResult.event.result, /Permission perm-req-42: allow/);

    // 6. Hang + stop kills child cleanly and clears activeRuns
    const { ticket: tHang } = await (
      await fetch(`${baseUrl}/session/conv-hang/stream-ticket`, { method: 'POST', headers: authHeaders })
    ).json();
    const hangSse = readSseUntil(
      `${baseUrl}/session/conv-hang/events?ticket=${encodeURIComponent(tHang)}`,
      (ev) => {
        if (ev.type === 'claude:event' && ev.event?.type === 'stream_event') {
          void fetch(`${baseUrl}/session/conv-hang/stop`, { method: 'POST', headers: authHeaders });
        }
        return ev.type === 'session:completed';
      }
    );
    await new Promise((r) => setTimeout(r, 60));
    await fetch(`${baseUrl}/session/send`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: 'conv-hang', prompt: '__HANG__', cwd: tmpWs }),
    });
    const hangOut = await hangSse;
    assert.ok(hangOut.events.some((e) => e.type === 'session:stopped'));
    assert.equal(handle.bridge.activeRuns.size, 0);

    // 7. Non-zero exit code & stderr
    const { ticket: tFail } = await (
      await fetch(`${baseUrl}/session/conv-fail/stream-ticket`, { method: 'POST', headers: authHeaders })
    ).json();
    const failSse = readSseUntil(
      `${baseUrl}/session/conv-fail/events?ticket=${encodeURIComponent(tFail)}`,
      (ev) => ev.type === 'session:completed'
    );
    await new Promise((r) => setTimeout(r, 60));
    await fetch(`${baseUrl}/session/send`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: 'conv-fail', prompt: '__FAIL__', cwd: tmpWs }),
    });
    const failOut = await failSse;
    assert.ok(failOut.events.some((e) => e.type === 'claude:stderr' && e.text.includes('Simulated CLI failure')));
    const failDone = failOut.events.find((e) => e.type === 'session:completed');
    assert.equal(failDone.exitCode, 1);

    // 8. Ephemeral sessionToken authenticates /diagnostics & /diagnostics/logs cleanly without leaking permanent or session token
    const diagRes = await fetch(`${baseUrl}/diagnostics?cwd=${encodeURIComponent(tmpWs)}`, { headers: sessionHeaders });
    assert.equal(diagRes.status, 200);
    const diagText = await diagRes.text();
    assert.ok(!diagText.includes(token));
    assert.ok(!diagText.includes(sessionToken));
    const diagJson = JSON.parse(diagText);
    assert.equal(diagJson.workspace.readable, true);
    assert.equal(diagJson.workspace.writable, true);
    assert.equal(diagJson.ultraCode.runtimeVerified, true);
    assert.equal(diagJson.observedModel, 'claude-fixture-verified');

    const logsRes = await fetch(`${baseUrl}/diagnostics/logs`, { headers: sessionHeaders });
    assert.equal(logsRes.status, 200);
    const logsText = await logsRes.text();
    assert.ok(!logsText.includes(token));
    assert.ok(!logsText.includes(sessionToken));

    // 9. Root filesystem blocked as workspace
    const rootRes = await fetch(`${baseUrl}/agents?cwd=${encodeURIComponent(path.parse(tmpWs).root)}`, {
      headers: authHeaders,
    });
    assert.equal(rootRes.status, 400);

    // 10. Agent Map backup & restore
    const save1 = await fetch(`${baseUrl}/agent-map`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cwd: tmpWs,
        expectedVersion: 0,
        document: { schemaVersion: 1, nodes: {}, connections: [] },
      }),
    });
    assert.equal(save1.status, 200);
    const save2 = await fetch(`${baseUrl}/agent-map`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cwd: tmpWs,
        expectedVersion: 1,
        document: { schemaVersion: 1, nodes: {}, connections: [] },
      }),
    });
    assert.equal(save2.status, 200);
    const backupsRes = await fetch(`${baseUrl}/agent-map/backups?cwd=${encodeURIComponent(tmpWs)}`, {
      headers: authHeaders,
    });
    const { backups } = await backupsRes.json();
    assert.ok(backups.length >= 1);
    const restoreRes = await fetch(`${baseUrl}/agent-map/restore`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ cwd: tmpWs, backupName: backups[0].name }),
    });
    assert.equal(restoreRes.status, 200);
  } finally {
    await handle.stop();
    assert.equal(fs.existsSync(lockFile), false, 'Lockfile should be removed on shutdown');
    if (prevCli === undefined) delete process.env.CLAUDE_CLI_PATH;
    else process.env.CLAUDE_CLI_PATH = prevCli;
    fs.rmSync(tmpWs, { recursive: true, force: true });
  }
});

test('Agent Teams capability detection, version threshold (>= 2.1.32), and interactive CLI args omit -p', () => {
  assert.equal(bridge.isAgentTeamsVersionSupported('2.1.31 (Claude Code)'), false);
  assert.equal(bridge.isAgentTeamsVersionSupported('2.1.32 (Claude Code)'), true);
  assert.equal(bridge.isAgentTeamsVersionSupported('2.2.0'), true);

  const { args } = bridge.buildInteractiveClaudeCliArgs({
    prompt: 'Coordinate team audit',
    claudeSessionId: 'sess-teams-99',
    permissionMode: 'acceptEdits',
    effortLevel: 'max',
    model: 'claude-sonnet-4-5',
    teammateMode: 'in-process',
    capabilities: {
      flags: {
        teammateModeFlag: true,
        resume: true,
        permissionMode: true,
        effortFlag: true,
        modelFlag: true,
        agentFlag: true,
      },
    },
  });
  assert.ok(!args.includes('-p'));
  assert.ok(!args.includes('--print'));
  assert.ok(args.includes('--teammate-mode'));
  assert.ok(args.includes('in-process'));
  assert.ok(args.includes('--resume'));
  assert.ok(args.includes('sess-teams-99'));

  const env = bridge.buildClaudeEnv({ effortLevel: 'max', agentTeams: true });
  assert.equal(env.CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS, '1');
  assert.equal(env.CLAUDE_BRIDGE_TOKEN, undefined);
});

test('Native interactive Agent Teams PTY lifecycle: TTY spawn without -p, teammate streaming, permission, resize, stop, and resume', async () => {
  const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'apl-cc-teams-'));
  const lockFile = path.join(tmpWs, 'bridge.lock');
  const token = 'test-bridge-teams-token-0123456789abcdef01234567';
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
    // 1. Capabilities report Agent Teams & PTY backend
    const detailsRes = await fetch(`${baseUrl}/health/details?refresh=1`, { headers: authHeaders });
    assert.equal(detailsRes.status, 200);
    const details = await detailsRes.json();
    assert.equal(details.capabilities.teammateModeFlag, true);
    assert.equal(details.capabilities.interactivePtySupported, true);
    assert.equal(details.capabilities.agentTeamsSupported, true);

    // 2. Start interactive Agent Teams session (NO -p)
    const { ticket } = await (
      await fetch(`${baseUrl}/session/conv-teams/stream-ticket`, { method: 'POST', headers: authHeaders })
    ).json();

    const ssePromise = readSseUntil(
      `${baseUrl}/session/conv-teams/events?ticket=${encodeURIComponent(ticket)}`,
      (ev, all) =>
        all.some((x) => x.type === 'claude:teammate' && x.teammate?.name === 'tester') &&
        all.some((x) => x.type === 'claude:interactive_permission'),
      6000
    );
    await new Promise((r) => setTimeout(r, 80));

    const startRes = await fetch(`${baseUrl}/session/interactive/start`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: 'conv-teams',
        cwd: tmpWs,
        teammateMode: 'in-process',
        agentTeams: true,
        prompt: 'hello coordinator',
      }),
    });
    assert.equal(startRes.status, 202);
    const startJson = await startRes.json();
    assert.equal(startJson.interactive, true);
    assert.equal(startJson.agentTeams, true);

    // Wait briefly for PTY initialization then interact
    await new Promise((r) => setTimeout(r, 150));
    const resizeRes = await fetch(`${baseUrl}/session/conv-teams/resize`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ cols: 140, rows: 42 }),
    });
    assert.equal(resizeRes.status, 200);
    assert.equal((await resizeRes.json()).resized, true);

    await fetch(`${baseUrl}/session/conv-teams/input`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'spawn' }),
    });
    await fetch(`${baseUrl}/session/conv-teams/input`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: '__TEAM_DISK__' }),
    });
    await fetch(`${baseUrl}/session/conv-teams/input`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: '__TEAM_PERMISSION__' }),
    });

    const { events } = await ssePromise;
    const ptyText = events
      .filter((e) => e.type === 'claude:pty_data')
      .map((e) => e.cleanText)
      .join('');
    assert.match(ptyText, /"isTTY":\s*true/);
    assert.match(ptyText, /"agentTeamsEnv":\s*true/);
    assert.match(ptyText, /"hasBridgeTokenEnv":\s*false/);
    assert.match(ptyText, /Coordinator received \(sess-teams-1002\): hello coordinator/);

    const teammateNames = events
      .filter((e) => e.type === 'claude:teammate')
      .map((e) => e.teammate?.name);
    assert.ok(teammateNames.includes('researcher'));
    assert.ok(teammateNames.includes('reviewer'));
    assert.ok(teammateNames.includes('tester'));

    const permEv = events.find((e) => e.type === 'claude:interactive_permission');
    assert.ok(permEv);
    const permReply = await fetch(`${baseUrl}/session/conv-teams/permission`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: permEv.permissionRequest.requestId, allow: true }),
    });
    assert.equal(permReply.status, 200);

    // 3. Stop cleanly and confirm activeRuns is cleared immediately after awaited teardown
    const stopRes = await fetch(`${baseUrl}/session/conv-teams/stop`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(stopRes.status, 200);
    assert.equal(handle.bridge.activeRuns.size, 0);

    // 4. Resume interactive session with claudeSessionId
    const { ticket: resumeTicket } = await (
      await fetch(`${baseUrl}/session/conv-teams/stream-ticket`, { method: 'POST', headers: authHeaders })
    ).json();
    const resumeSse = readSseUntil(
      `${baseUrl}/session/conv-teams/events?ticket=${encodeURIComponent(resumeTicket)}`,
      (ev) => ev.type === 'session:completed',
      4000
    );
    await new Promise((r) => setTimeout(r, 60));
    await fetch(`${baseUrl}/session/interactive/start`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: 'conv-teams',
        cwd: tmpWs,
        claudeSessionId: 'sess-teams-1002',
        agentTeams: true,
      }),
    });
    await new Promise((r) => setTimeout(r, 120));
    await fetch(`${baseUrl}/session/conv-teams/input`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'exit' }),
    });
    const resumeOut = await resumeSse;
    const resumedText = resumeOut.events
      .filter((e) => e.type === 'claude:pty_data')
      .map((e) => e.cleanText)
      .join('');
    assert.match(resumedText, /"resumed":\s*true/);
  } finally {
    await handle.stop();
    if (prevCli === undefined) delete process.env.CLAUDE_CLI_PATH;
    else process.env.CLAUDE_CLI_PATH = prevCli;
    fs.rmSync(tmpWs, { recursive: true, force: true });
  }
});

test('Single interactive Coordinator PTY session orchestrates parallel/sequential teammates cleanly and cleans temp workspace without EBUSY', async () => {
  const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'apl-cc-wf-'));
  const lockFile = path.join(tmpWs, 'bridge.lock');
  const token = 'test-bridge-wf-token-0123456789abcdef0123456789';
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
    const { ticket } = await (
      await fetch(`${baseUrl}/session/coord-wf/stream-ticket`, { method: 'POST', headers: authHeaders })
    ).json();
    const ssePromise = readSseUntil(
      `${baseUrl}/session/coord-wf/events?ticket=${encodeURIComponent(ticket)}`,
      (ev) => ev.type === 'session:completed',
      5000
    );
    await new Promise((r) => setTimeout(r, 60));

    // Single interactive Coordinator session with multi-line plan delivered safely via PTY stdin
    const multilinePlanPrompt = [
      'Coordinator Goal: Ship auth module',
      'Wave 1: planner, auditor',
      'Wave 2: worker (Review Gate)',
    ].join(' | ');
    const startRes = await fetch(`${baseUrl}/session/interactive/start`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: 'coord-wf',
        cwd: tmpWs,
        teammateMode: 'in-process',
        agentTeams: true,
        prompt: multilinePlanPrompt,
      }),
    });
    assert.equal(startRes.status, 202);
    assert.equal(handle.bridge.activeRuns.size, 1);

    await new Promise((r) => setTimeout(r, 150));
    await fetch(`${baseUrl}/session/coord-wf/input`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'spawn:planner' }),
    });
    await fetch(`${baseUrl}/session/coord-wf/input`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'spawn:auditor' }),
    });
    await fetch(`${baseUrl}/session/coord-wf/input`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'complete:planner' }),
    });
    await fetch(`${baseUrl}/session/coord-wf/input`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'complete:auditor' }),
    });
    await fetch(`${baseUrl}/session/coord-wf/input`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'exit' }),
    });

    const { events } = await ssePromise;
    const teammates = events
      .filter((e) => e.type === 'claude:teammate')
      .map((e) => `${e.teammate?.name}:${e.teammate?.status}`);
    assert.ok(teammates.includes('planner:running'));
    assert.ok(teammates.includes('auditor:running'));
    assert.ok(teammates.includes('planner:completed'));
    assert.ok(teammates.includes('auditor:completed'));

    const ptyText = events
      .filter((e) => e.type === 'claude:pty_data')
      .map((e) => e.cleanText)
      .join('');
    assert.match(ptyText, /Coordinator Goal: Ship auth module/);
  } finally {
    await handle.stop();
    if (prevCli === undefined) delete process.env.CLAUDE_CLI_PATH;
    else process.env.CLAUDE_CLI_PATH = prevCli;
    fs.rmSync(tmpWs, { recursive: true, force: true });
  }
});

