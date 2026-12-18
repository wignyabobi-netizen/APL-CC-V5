#!/usr/bin/env node
/**
 * Live smoke test for REAL installed Claude Code CLI Native Agent Teams.
 * Strictly refuses mock-claude-cli fixtures.
 * Usage:
 *   node scripts/smoke-native-agent-teams.mjs
 *   node scripts/smoke-native-agent-teams.mjs --require-live
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const bridge = require('../local-bridge/bridge.js');
const requireLive = process.argv.includes('--require-live');

async function main() {
  const caps = await bridge.inspectClaudeCapabilities(true);
  const auth = bridge.checkCliAuthStatus();

  console.log('=== Native Claude Code Agent Teams Smoke Check ===');
  console.log(`Platform         : ${process.platform}`);
  console.log(`CLI Available    : ${caps.available}`);
  console.log(`CLI Path         : ${caps.executablePath || '(none)'}`);
  console.log(`CLI Version      : ${caps.version || '(unknown)'}`);
  console.log(`PTY Backend      : ${caps.flags?.ptyBackend || '(none)'} (supported=${caps.flags?.interactivePtySupported})`);
  console.log(`Agent Teams Flag : ${caps.flags?.agentTeamsSupported} (${caps.flags?.agentTeamsReason || 'OK'})`);
  console.log(`CLI Auth         : ${auth.configured} (${auth.method})`);

  if (caps.executablePath && caps.executablePath.includes('mock-claude-cli')) {
    console.error('BLOCKED: CLAUDE_CLI_PATH menunjuk ke mock-claude-cli fixture. Smoke test ini hanya untuk CLI Claude Code asli.');
    process.exit(1);
  }

  if (!caps.available || !caps.flags?.interactivePtySupported || !caps.flags?.agentTeamsSupported) {
    const reason = caps.error || caps.flags?.agentTeamsReason || 'Claude Code CLI asli / PTY belum tersedia.';
    console.log(`STATUS: BLOCKED (${reason})`);
    process.exit(requireLive ? 1 : 0);
  }

  if (!auth.configured) {
    console.log('STATUS: BLOCKED (Autentikasi Claude Code CLI belum dikonfigurasi: login `claude` atau set ANTHROPIC_API_KEY).');
    process.exit(requireLive ? 1 : 0);
  }

  const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'apl-cc-live-teams-'));
  const token = `smoke-${Date.now()}-${Math.random().toString(16).slice(2)}`.padEnd(32, '0');
  const lockFile = path.join(tmpWs, 'bridge.lock');
  const handle = await bridge.startBridgeServer({ port: 0, token, lockFile, silent: true });
  const baseUrl = `http://${handle.host}:${handle.port}`;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const convId = `smoke-teams-${Date.now()}`;

  try {
    const tRes = await fetch(`${baseUrl}/session/${convId}/stream-ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    const { ticket } = await tRes.json();

    const events = [];
    const controller = new AbortController();
    const sseTask = (async () => {
      try {
        const res = await fetch(`${baseUrl}/session/${convId}/events?ticket=${encodeURIComponent(ticket)}`, {
          signal: controller.signal,
        });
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
          }
        }
      } catch {
        // Closed on abort
      }
    })();

    const prompt =
      'Create an Agent Team with 2 read-only teammates (planner and reviewer) using --teammate-mode in-process to inspect the current empty directory, report back, then exit cleanly.';
    const startRes = await fetch(`${baseUrl}/session/interactive/start`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        conversationId: convId,
        cwd: tmpWs,
        teammateMode: 'in-process',
        agentTeams: true,
        permissionMode: 'plan',
        prompt,
      }),
    });

    if (startRes.status !== 202) {
      const errText = await startRes.text();
      throw new Error(`Interactive Agent Teams start failed (${startRes.status}): ${errText}`);
    }

    // Wait up to 35s for real teammate/PTY events
    const deadline = Date.now() + 35_000;
    while (Date.now() < deadline) {
      if (events.some((e) => e.type === 'claude:teammate') || events.some((e) => e.type === 'session:completed')) {
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }

    await fetch(`${baseUrl}/session/${convId}/stop`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {});

    controller.abort();
    await sseTask;

    const ptyChunks = events.filter((e) => e.type === 'claude:pty_data').length;
    const teammates = events.filter((e) => e.type === 'claude:teammate').map((e) => e.teammate?.name);
    console.log(`PTY Chunks       : ${ptyChunks}`);
    console.log(`Teammates        : ${teammates.length > 0 ? teammates.join(', ') : '(none observed in 35s)'}`);

    if (ptyChunks === 0) {
      throw new Error('Tidak ada output PTY yang diterima dari CLI Claude Code asli.');
    }
    if (teammates.length === 0) {
      console.log('STATUS: PARTIAL (PTY interaktif berjalan, namun event teammate belum terbentuk dalam 35 detik).');
      process.exit(requireLive ? 1 : 0);
    }
    console.log('STATUS: PASS (Native Claude Code Agent Teams terverifikasi live).');
  } finally {
    await handle.stop();
    fs.rmSync(tmpWs, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Native Agent Teams Smoke Error:', err);
  process.exit(1);
});
