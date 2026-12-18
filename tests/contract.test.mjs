import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { startBridgeServer, BRIDGE_TOKEN } = require('../local-bridge/bridge.js');

async function startEphemeralBridge() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apl-cc-contract-'));
  const handle = await startBridgeServer({ port: 0, lockFile: false, silent: true });
  const baseUrl = `http://${handle.host}:${handle.port}`;
  const close = async () => {
    await handle.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };
  return { baseUrl, tmpDir, close };
}

test('Local Bridge HTTP API contract endpoints return expected JSON shapes', async () => {
  const { baseUrl, tmpDir, close } = await startEphemeralBridge();
  const authHeaders = { Authorization: `Bearer ${BRIDGE_TOKEN}` };
  try {
    // /health (unauthenticated minimal check)
    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 200);
    const healthJson = await health.json();
    assert.equal(healthJson.status, 'ok');
    assert.equal(healthJson.authRequired, true);
    assert.equal(healthJson.token, undefined);

    // Protected route without token -> 401
    const unauth = await fetch(`${baseUrl}/health/details`);
    assert.equal(unauth.status, 401);

    // ?token= query param rejected on standard routes -> 401
    const queryTok = await fetch(`${baseUrl}/health/details?token=${BRIDGE_TOKEN}`);
    assert.equal(queryTok.status, 401);

    // /health/details
    const details = await fetch(`${baseUrl}/health/details`, { headers: authHeaders });
    assert.equal(details.status, 200);
    const detailsJson = await details.json();
    assert.equal(detailsJson.status, 'ok');
    assert.equal(typeof detailsJson.claudeAvailable, 'boolean');

    // /diagnostics
    const diag = await fetch(
      `${baseUrl}/diagnostics?cwd=${encodeURIComponent(tmpDir)}`,
      { headers: authHeaders }
    );
    assert.equal(diag.status, 200);
    const diagJson = await diag.json();
    assert.equal(diagJson.tokenConfigured, true);
    assert.equal(typeof diagJson.tokenMask, 'string');
    assert.ok(!diagJson.tokenMask.includes(BRIDGE_TOKEN));
    assert.equal(typeof diagJson.cli.available, 'boolean');
    assert.equal(typeof diagJson.cliAuth.configured, 'boolean');
    assert.equal(diagJson.workspace.valid, true);

    // /diagnostics/logs
    const logs = await fetch(`${baseUrl}/diagnostics/logs`, { headers: authHeaders });
    assert.equal(logs.status, 200);
    const logsJson = await logs.json();
    assert.equal(logsJson.redacted, true);
    assert.ok(Array.isArray(logsJson.entries));

    // /ws/ticket
    const wsTicket = await fetch(`${baseUrl}/ws/ticket`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(wsTicket.status, 200);
    const wsTicketJson = await wsTicket.json();
    assert.equal(typeof wsTicketJson.ticket, 'string');
    assert.ok(wsTicketJson.ticket.length >= 16);

    // /session/:id/stream-ticket + single-use /session/:id/events
    const sTicket = await fetch(`${baseUrl}/session/conv-contract/stream-ticket`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(sTicket.status, 200);
    const sTicketJson = await sTicket.json();
    assert.equal(typeof sTicketJson.ticket, 'string');

    // Missing ticket -> 401
    const noTicketEv = await fetch(`${baseUrl}/session/conv-contract/events`);
    assert.equal(noTicketEv.status, 401);

    // /agent-map CRUD + backups
    const mapGet = await fetch(`${baseUrl}/agent-map?cwd=${encodeURIComponent(tmpDir)}`, {
      headers: authHeaders,
    });
    assert.equal(mapGet.status, 200);
    const mapGetJson = await mapGet.json();
    assert.ok(mapGetJson.document && typeof mapGetJson.document.version === 'number');

    const mapPost = await fetch(`${baseUrl}/agent-map`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cwd: tmpDir,
        expectedVersion: mapGetJson.document.version,
        document: mapGetJson.document,
      }),
    });
    assert.equal(mapPost.status, 200);
    const mapPostJson = await mapPost.json();
    assert.equal(mapPostJson.saved, true);
    assert.ok(mapPostJson.document.version >= mapGetJson.document.version + 1);

    const backups = await fetch(
      `${baseUrl}/agent-map/backups?cwd=${encodeURIComponent(tmpDir)}`,
      { headers: authHeaders }
    );
    assert.equal(backups.status, 200);
    const backupsJson = await backups.json();
    assert.ok(Array.isArray(backupsJson.backups));
  } finally {
    await close();
  }
});
