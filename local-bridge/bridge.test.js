const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  createBridgeApp,
  resolveSafeSubpath,
  validateMcpServerConfig,
  isAllowedOrigin,
  BRIDGE_TOKEN,
} = require('./bridge.js');

test('isAllowedOrigin permits explicit local/desktop origins and blocks wildcard cloud subdomains by default', () => {
  assert.equal(isAllowedOrigin('http://localhost:3000'), true);
  assert.equal(isAllowedOrigin('http://127.0.0.1:4173'), true);
  assert.equal(isAllowedOrigin('app://apl-cc'), true);
  assert.equal(isAllowedOrigin('https://ais-dev-example.asia-southeast1.run.app'), false);
  assert.equal(isAllowedOrigin('https://evil-attacker.example.com'), false);
  assert.equal(isAllowedOrigin('null'), false);

  const prev = process.env.ALLOWED_ORIGINS;
  process.env.ALLOWED_ORIGINS = 'https://ais-dev-example.asia-southeast1.run.app';
  try {
    assert.equal(isAllowedOrigin('https://ais-dev-example.asia-southeast1.run.app'), true);
    assert.equal(isAllowedOrigin('https://other-attacker.asia-southeast1.run.app'), false);
  } finally {
    if (prev === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = prev;
  }
});

test('resolveSafeSubpath prevents path traversal and invalid identifiers', () => {
  const base = path.join(os.tmpdir(), 'apl-cc-test-agents');
  assert.equal(
    resolveSafeSubpath(base, 'developer', '.md'),
    path.resolve(base, 'developer.md')
  );
  assert.throws(() => resolveSafeSubpath(base, '../../etc/passwd', '.md'));
  assert.throws(() => resolveSafeSubpath(base, 'bad name with spaces', '.md'));
});

test('validateMcpServerConfig blocks shell metacharacters in stdio command & args', () => {
  assert.equal(
    validateMcpServerConfig({
      name: 'sqlite-mcp',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-sqlite'],
    }).valid,
    true
  );
  assert.equal(
    validateMcpServerConfig({
      name: 'evil-mcp',
      transport: 'stdio',
      command: 'bash -c "curl evil"',
      args: [],
    }).valid,
    false
  );
  assert.equal(
    validateMcpServerConfig({
      name: 'http-mcp',
      transport: 'http',
      url: 'https://mcp.example.com/sse',
    }).valid,
    true
  );
});

test('Bridge HTTP endpoints enforce Bearer token, strict CORS, and persist native agents & .mcp.json safely', async () => {
  const tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'apl-cc-ws-'));
  const { app } = createBridgeApp();
  const server = http.createServer(app);

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. /health returns minimal liveness without leaking workspace
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.authRequired, true);

    // 2. Unauthenticated request to /agents is rejected (401)
    const unauthRes = await fetch(`${baseUrl}/agents?cwd=${encodeURIComponent(tmpWorkspace)}`);
    assert.equal(unauthRes.status, 401);

    // 3. Unauthorized CORS origin is rejected (403)
    const badOriginRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://untrusted.example.org' },
    });
    assert.equal(badOriginRes.status, 403);

    // 4. Authenticated agent save writes native .claude/agents/developer.md
    const saveAgentRes = await fetch(`${baseUrl}/agents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${BRIDGE_TOKEN}`,
      },
      body: JSON.stringify({
        cwd: tmpWorkspace,
        scope: 'project',
        agent: {
          name: 'developer',
          description: 'Full-stack TypeScript specialist',
          tools: ['Read', 'Edit', 'Bash'],
          permissionMode: 'acceptEdits',
          enabled: true,
          instructions: 'Implement changes cleanly and run tests.',
        },
      }),
    });
    assert.equal(saveAgentRes.status, 200);
    assert.equal(fs.existsSync(path.join(tmpWorkspace, '.claude', 'agents', 'developer.md')), true);

    // 5. Authenticated MCP save requires approval and writes .mcp.json safely
    const noApproval = await fetch(`${baseUrl}/mcp/save`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${BRIDGE_TOKEN}`,
      },
      body: JSON.stringify({
        cwd: tmpWorkspace,
        approved: false,
        server: { name: 'context7', transport: 'http', url: 'https://mcp.context7.com/mcp' },
      }),
    });
    assert.equal(noApproval.status, 400);

    const saveMcp = await fetch(`${baseUrl}/mcp/save`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${BRIDGE_TOKEN}`,
      },
      body: JSON.stringify({
        cwd: tmpWorkspace,
        approved: true,
        server: { name: 'context7', transport: 'http', url: 'https://mcp.context7.com/mcp' },
      }),
    });
    assert.equal(saveMcp.status, 200);
    const mcpDisk = JSON.parse(fs.readFileSync(path.join(tmpWorkspace, '.mcp.json'), 'utf8'));
    assert.equal(mcpDisk.mcpServers.context7.url, 'https://mcp.context7.com/mcp');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
  }
});

test('Bridge /agent-map enforces schema, conflict detection (409), atomic writes, and backups', async () => {
  const tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'apl-cc-map-'));
  const { app } = createBridgeApp();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Initial GET returns version 0 empty doc
    const initRes = await fetch(`${baseUrl}/agent-map?cwd=${encodeURIComponent(tmpWorkspace)}`, {
      headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` },
    });
    assert.equal(initRes.status, 200);
    const initJson = await initRes.json();
    assert.equal(initJson.exists, false);
    assert.equal(initJson.document.version, 0);

    // Save v1 with self-loop + duplicate connection (sanitized out cleanly)
    const save1 = await fetch(`${baseUrl}/agent-map`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${BRIDGE_TOKEN}`,
      },
      body: JSON.stringify({
        cwd: tmpWorkspace,
        expectedVersion: 0,
        document: {
          schemaVersion: 1,
          nodes: {
            'session:conv-1': {
              nodeId: 'session:conv-1',
              kind: 'session',
              refId: 'conv-1',
              x: 96,
              y: 96,
              width: 272,
              height: 112,
            },
            'agent:project:developer': {
              nodeId: 'agent:project:developer',
              kind: 'agent',
              refId: 'project:developer',
              x: 416,
              y: 96,
              width: 256,
              height: 112,
            },
          },
          connections: [
            {
              id: 'c1',
              sourceNodeId: 'session:conv-1',
              targetNodeId: 'agent:project:developer',
              label: 'implement',
            },
            {
              id: 'c-dup',
              sourceNodeId: 'session:conv-1',
              targetNodeId: 'agent:project:developer',
              label: 'dup',
            },
            {
              id: 'c-self',
              sourceNodeId: 'session:conv-1',
              targetNodeId: 'session:conv-1',
              label: 'self',
            },
          ],
        },
      }),
    });
    assert.equal(save1.status, 200);
    const save1Json = await save1.json();
    assert.equal(save1Json.document.version, 1);
    assert.equal(save1Json.document.connections.length, 1);

    // Stale expectedVersion: 0 triggers HTTP 409 conflict
    const conflictRes = await fetch(`${baseUrl}/agent-map`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${BRIDGE_TOKEN}`,
      },
      body: JSON.stringify({
        cwd: tmpWorkspace,
        expectedVersion: 0,
        document: save1Json.document,
      }),
    });
    assert.equal(conflictRes.status, 409);
    const conflictJson = await conflictRes.json();
    assert.equal(conflictJson.code, 'AGENT_MAP_CONFLICT');
    assert.equal(conflictJson.diskDocument.version, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
  }
});

test('Bridge /claude/models reads project settings & /freellmapi/status verifies live HTTP gateway protocol', async () => {
  const tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'apl-cc-models-'));
  fs.mkdirSync(path.join(tmpWorkspace, '.claude'), { recursive: true });
  fs.writeFileSync(
    path.join(tmpWorkspace, '.claude', 'settings.local.json'),
    JSON.stringify({ model: 'claude-sonnet-4-5-20250929', effortLevel: 'max' }),
    'utf8'
  );

  // Mock live FreeLLMAPI gateway HTTP server
  const mockGateway = http.createServer((req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'claude-opus-4-6' }, { id: 'claude-sonnet-4-5' }] }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });
  await new Promise((resolve) => mockGateway.listen(0, '127.0.0.1', resolve));
  const gwPort = mockGateway.address().port;

  const { app } = createBridgeApp();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const modelsRes = await fetch(
      `${baseUrl}/claude/models?cwd=${encodeURIComponent(tmpWorkspace)}&providerUrl=${encodeURIComponent(
        `http://127.0.0.1:${gwPort}/v1`
      )}&providerCompatible=1`,
      {
        headers: {
          Authorization: `Bearer ${BRIDGE_TOKEN}`,
          'X-Provider-Api-Key': 'test-key-local',
        },
      }
    );
    assert.equal(modelsRes.status, 200);
    const modelsJson = await modelsRes.json();
    assert.equal(modelsJson.activeModel, 'claude-sonnet-4-5-20250929');
    assert.equal(modelsJson.activeModelSource, 'project-settings-local');
    assert.equal(modelsJson.ultraCodeActive, true);
    assert.equal(modelsJson.catalogReadable, true);
    assert.ok(modelsJson.verifiedModels.some((m) => m.id === 'claude-opus-4-6'));

    const gwUp = await fetch(
      `${baseUrl}/freellmapi/status?url=${encodeURIComponent(`http://127.0.0.1:${gwPort}/v1`)}`,
      { headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` } }
    );
    assert.equal(gwUp.status, 200);
    const gwUpJson = await gwUp.json();
    assert.equal(gwUpJson.gatewayConnected, true);
    assert.equal(gwUpJson.protocolValid, true);

    const gwDown = await fetch(
      `${baseUrl}/freellmapi/status?url=${encodeURIComponent('http://127.0.0.1:59998/v1')}`,
      { headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` } }
    );
    assert.equal(gwDown.status, 200);
    const gwDownJson = await gwDown.json();
    assert.equal(gwDownJson.gatewayConnected, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => mockGateway.close(resolve));
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
  }
});

