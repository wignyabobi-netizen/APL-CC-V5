#!/usr/bin/env node
/**
 * Isolated test fixture executable mimicking Claude Code CLI stdout/stdin NDJSON
 * and interactive PTY Agent Teams contract strictly for automated integration tests.
 * NEVER shipped or invoked in production.
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const args = process.argv.slice(2);

if (args.includes('--version')) {
  process.stdout.write('2.1.40-fixture (Claude Code)\n');
  process.exit(0);
}

if (args.includes('--help')) {
  process.stdout.write(
    [
      'Usage: claude [options] [prompt]',
      'Options:',
      '  -p, --print                     Print response and exit',
      '  --output-format <format>        Output format (text, json, stream-json)',
      '  --input-format <format>         Input format (text, stream-json)',
      '  --include-partial-messages      Include partial message chunks',
      '  --verbose                       Verbose output',
      '  --resume <sessionId>            Resume an existing session',
      '  --permission-mode <mode>        Permission mode',
      '  --effort <level>                Effort level (low, medium, high, max)',
      '  --model <model>                 Model name',
      '  --agent <name>                  Agent name',
      '  --teammate-mode <mode>          Teammate display mode (auto, in-process, tmux)',
      '  --bare                          Minimal startup',
      'Commands:',
      '  plugin                          Manage plugins',
      '  mcp                             Manage MCP servers',
    ].join('\n') + '\n'
  );
  process.exit(0);
}

const hasPrint = args.includes('-p') || args.includes('--print');
const hasInputStream =
  args.includes('--input-format') && args[args.indexOf('--input-format') + 1] === 'stream-json';
const resumeIdx = args.indexOf('--resume');
const resumedId = resumeIdx >= 0 ? args[resumeIdx + 1] : null;
const agentIdx = args.indexOf('--agent');
const activeAgentName = agentIdx >= 0 ? args[agentIdx + 1] : null;
const teammateModeIdx = args.indexOf('--teammate-mode');
const teammateMode = teammateModeIdx >= 0 ? args[teammateModeIdx + 1] : null;
const sessionId = resumedId || (hasPrint ? 'sess-fixture-1001' : 'sess-teams-1002');

if (hasInputStream && !hasPrint) {
  process.stderr.write('Error: --input-format stream-json requires -p (--print).\n');
  process.exit(2);
}

function emit(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function handlePrompt(promptText) {
  emit({
    type: 'system',
    subtype: 'init',
    session_id: sessionId,
    cwd: process.cwd(),
    tools: ['Read', 'Edit'],
    model: 'claude-fixture-verified',
    effort: process.env.CLAUDE_CODE_EFFORT_LEVEL || null,
    agent: activeAgentName,
    hasBridgeTokenEnv: Boolean(process.env.CLAUDE_BRIDGE_TOKEN),
  });

  if (promptText.includes('__FAIL__')) {
    process.stderr.write('Simulated CLI failure stderr\n');
    emit({ type: 'result', subtype: 'error', is_error: true, result: 'Fixture failed', session_id: sessionId });
    process.exit(1);
    return;
  }

  if (promptText.includes('__HANG__')) {
    // Stay open until terminated by stop/shutdown
    emit({
      type: 'stream_event',
      session_id: sessionId,
      event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Waiting...' } },
    });
    return;
  }

  if (promptText.includes('__PERMISSION__')) {
    emit({
      type: 'control_request',
      request_id: 'perm-req-42',
      session_id: sessionId,
      request: {
        subtype: 'can_use_tool',
        tool_name: 'Bash',
        input: { command: 'echo hi' },
      },
    });
    return;
  }

  const agentTag = activeAgentName ? `[agent=${activeAgentName}] ` : '';
  const reply = resumedId
    ? `${agentTag}Resumed ${resumedId}: ${promptText}`
    : `${agentTag}Echo: ${promptText}`;

  emit({
    type: 'stream_event',
    session_id: sessionId,
    event: { type: 'content_block_delta', delta: { type: 'text_delta', text: reply } },
  });
  emit({
    type: 'assistant',
    session_id: sessionId,
    message: { role: 'assistant', content: [{ type: 'text', text: reply }] },
  });
  emit({
    type: 'result',
    subtype: 'success',
    session_id: sessionId,
    result: reply,
    is_error: false,
  });
  process.exit(0);
}

process.on('SIGTERM', () => {
  process.exit(143);
});

if (hasInputStream) {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (msg.type === 'user') {
      const blocks = msg.message?.content || [];
      const text = blocks.map((b) => (typeof b === 'string' ? b : b.text || '')).join('');
      handlePrompt(text);
    } else if (msg.type === 'control_response') {
      const reply = `Permission ${msg.request_id}: ${msg.behavior}`;
      emit({
        type: 'assistant',
        session_id: sessionId,
        message: { role: 'assistant', content: [{ type: 'text', text: reply }] },
      });
      emit({ type: 'result', subtype: 'success', session_id: sessionId, result: reply, is_error: false });
      process.exit(0);
    }
  });
} else if (!hasPrint) {
  // Interactive Agent Teams PTY session (no -p)
  emit({
    type: 'interactive_init',
    session_id: sessionId,
    isTTY: Boolean(process.stdout.isTTY),
    agentTeamsEnv: process.env.CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS === '1',
    teammateMode,
    resumed: Boolean(resumedId),
    hasBridgeTokenEnv: Boolean(process.env.CLAUDE_BRIDGE_TOKEN),
  });

  let awaitingPermission = false;
  const processInteractiveLine = (rawLine) => {
    const text = rawLine.trim();
    if (!text) return;
    if (awaitingPermission) {
      awaitingPermission = false;
      process.stdout.write(`Permission answer: ${text}\n`);
      return;
    }
    if (text === 'spawn') {
      process.stdout.write('Spawned teammate researcher - Audit authentication flow\n');
      process.stdout.write('Spawned teammate reviewer - Review API validation\n');
      process.stdout.write('Teammate researcher completed - Auth audit summary ready\n');
      return;
    }
    if (text.startsWith('spawn:')) {
      const name = text.slice(6).trim();
      process.stdout.write(`Spawned teammate ${name} - Executing node ${name}\n`);
      return;
    }
    if (text.startsWith('complete:')) {
      const name = text.slice(9).trim();
      process.stdout.write(`Teammate ${name} completed - Deliverable ready for ${name}\n`);
      return;
    }
    if (text === '__TEAM_DISK__') {
      const teamDir = path.join(process.cwd(), '.claude', 'teams', 'alpha');
      const taskDir = path.join(process.cwd(), '.claude', 'tasks', 'alpha');
      fs.mkdirSync(teamDir, { recursive: true });
      fs.mkdirSync(taskDir, { recursive: true });
      fs.writeFileSync(
        path.join(teamDir, 'config.json'),
        JSON.stringify({
          name: 'alpha',
          members: [
            { name: 'team-lead', agentType: 'coordinator', status: 'running' },
            { name: 'tester', agentType: 'qa', task: 'Run test suite', status: 'running' },
          ],
        }),
        'utf8'
      );
      fs.writeFileSync(
        path.join(taskDir, '1.json'),
        JSON.stringify({
          id: '1',
          owner: 'tester',
          subject: 'Run test suite',
          activeForm: 'Running test suite',
          status: 'in_progress',
        }),
        'utf8'
      );
      return;
    }
    if (text === '__TEAM_PERMISSION__') {
      awaitingPermission = true;
      process.stdout.write('Allow Bash (npm test)? [y/n]\n');
      return;
    }
    if (text === 'exit' || text === 'quit') {
      process.exit(0);
    }
    process.stdout.write(`Coordinator received (${sessionId}): ${text}\n`);
  };

  // Optional initial positional prompt passed without -p
  const trailingArgs = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (
      a === '--teammate-mode' ||
      a === '--resume' ||
      a === '--permission-mode' ||
      a === '--effort' ||
      a === '--model' ||
      a === '--agent'
    ) {
      i += 1;
      continue;
    }
    if (a.startsWith('-')) continue;
    trailingArgs.push(a);
  }
  if (trailingArgs.length > 0) {
    processInteractiveLine(trailingArgs.join(' '));
  }

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', processInteractiveLine);
} else {
  const pIdx = args.indexOf('-p');
  const prompt = pIdx >= 0 ? args[pIdx + 1] || '' : '';
  handlePrompt(prompt);
}
