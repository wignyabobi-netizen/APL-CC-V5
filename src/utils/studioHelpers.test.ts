import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  buildClaudeCliArgsPreview,
  classifyProviderProbe,
  computePopupPosition,
  extractAgentMention,
  getNextChatTitle,
  isValidHttpUrl,
  normalizeEndpointUrl,
  normalizeLegacyChatTitle,
  normalizeLegacyTimeLabel,
  parseClaudeNdjsonEvent,
  sanitizeAgentSlug,
} from './studioHelpers';
import {
  isPrivateOrLoopbackIp,
  stripFrontmatter,
  validateSafeDiscoveryUrl,
} from './webSecurity';
import { createDiscoveryRouter } from '../../server';

test('normalizeEndpointUrl trims whitespace and validates HTTP/HTTPS URLs', () => {
  assert.equal(normalizeEndpointUrl('  http://127.0.0.1:47120/// '), 'http://127.0.0.1:47120');
  assert.equal(isValidHttpUrl('http://127.0.0.1:47120'), true);
  assert.equal(isValidHttpUrl('https://gateway.example.com/v1'), true);
  assert.equal(isValidHttpUrl('ftp://127.0.0.1:47120'), false);
  assert.equal(isValidHttpUrl(''), false);
});

test('getNextChatTitle, sanitizeAgentSlug, and extractAgentMention behave predictably', () => {
  assert.equal(getNextChatTitle(['Chat 1', 'Chat 2']), 'Chat 3');
  assert.equal(getNextChatTitle(['Tugas 1', 'Task 4']), 'Chat 5');
  assert.equal(normalizeLegacyChatTitle('Tugas 2', 1), 'Chat 2');
  assert.equal(normalizeLegacyTimeLabel('Aktif'), 'Active');
  assert.equal(sanitizeAgentSlug(' Code Reviewer #1 '), 'code-reviewer-1');
  assert.deepEqual(extractAgentMention('@code-reviewer Audit server.ts'), {
    agentName: 'code-reviewer',
    cleanPrompt: 'Audit server.ts',
  });
  assert.deepEqual(extractAgentMention('Inspect this repo'), {
    agentName: null,
    cleanPrompt: 'Inspect this repo',
  });
});

test('buildClaudeCliArgsPreview constructs official single-session CLI arguments with resume and optional agent', () => {
  const fresh = buildClaudeCliArgsPreview({
    claudeSessionId: null,
    permissionMode: 'acceptEdits',
    effortLevel: 'high',
    model: 'Claude Sonnet 4.5 (200K context)',
    bareMode: false,
  });
  assert.equal(
    fresh,
    'claude -p "<prompt>" --output-format stream-json --verbose --permission-mode acceptEdits --effort high --model "Claude Sonnet 4.5"'
  );

  const withAgent = buildClaudeCliArgsPreview({
    claudeSessionId: 'sess_abc123',
    permissionMode: 'plan',
    effortLevel: 'max',
    model: 'Claude Opus 4.6 (1M context)',
    bareMode: true,
    agentName: 'code-reviewer',
  });
  assert.equal(withAgent.includes('--resume sess_abc123'), true);
  assert.equal(withAgent.includes('--agent code-reviewer'), true);
  assert.equal(withAgent.includes('--bare'), true);
});

test('classifyProviderProbe separates Anthropic-compatible gateways from OpenAI-only endpoints', () => {
  assert.equal(
    classifyProviderProbe({ hasApiKey: false, modelsStatus: 200, messagesStatus: 200 }),
    'unconfigured'
  );
  assert.equal(
    classifyProviderProbe({ hasApiKey: true, modelsStatus: 200, messagesStatus: 200 }),
    'compatible'
  );
  assert.equal(
    classifyProviderProbe({ hasApiKey: true, modelsStatus: 200, messagesStatus: 404 }),
    'openai-incompatible'
  );
});

test('parseClaudeNdjsonEvent parses partial deltas, Edit file diffs, tool_use, control_request, and Task subagents', () => {
  const partialParsed = parseClaudeNdjsonEvent(
    {
      type: 'stream_event',
      event: {
        type: 'content_block_delta',
        delta: { type: 'text_delta', text: 'Checking ' },
      },
    },
    '12:00:00'
  );
  assert.deepEqual(partialParsed.partialTextDeltas, ['Checking ']);

  const editParsed = parseClaudeNdjsonEvent(
    {
      type: 'assistant',
      session_id: 'sess_real_01',
      message: {
        content: [
          {
            type: 'tool_use',
            id: 'toolu_edit_1',
            name: 'Edit',
            input: {
              file_path: 'src/App.tsx',
              old_string: 'const a = 1;',
              new_string: 'const a = 2;',
            },
          },
        ],
      },
    },
    '12:00:01'
  );
  assert.equal(editParsed.sessionId, 'sess_real_01');
  assert.equal(editParsed.fileChanges.length, 1);
  assert.equal(editParsed.fileChanges[0].fileName, 'App.tsx');
  assert.equal(editParsed.fileChanges[0].beforeText, 'const a = 1;');
  assert.equal(editParsed.fileChanges[0].afterText, 'const a = 2;');

  const subagentParsed = parseClaudeNdjsonEvent(
    {
      type: 'assistant',
      message: {
        content: [
          {
            type: 'tool_use',
            id: 'toolu_2',
            name: 'Task',
            input: { subagent_type: 'Explore', description: 'Check API routes' },
          },
        ],
      },
    },
    '12:00:05'
  );
  assert.equal(subagentParsed.nativeSubagents.length, 1);
  assert.equal(subagentParsed.nativeSubagents[0].name, 'Subagent: Explore');

  const permParsed = parseClaudeNdjsonEvent(
    {
      type: 'control_request',
      request_id: 'req_99',
      request: {
        tool_name: 'Bash',
        input: { command: 'npm test' },
      },
    },
    '12:00:08'
  );
  assert.equal(permParsed.permissionRequest?.requestId, 'req_99');
  assert.equal(permParsed.permissionRequest?.commandOrPath, 'npm test');
});

test('webSecurity blocks SSRF targets (private IPs, localhost, HTTP, unallowlisted hosts) and parses SKILL frontmatter', () => {
  assert.equal(isPrivateOrLoopbackIp('127.0.0.1'), true);
  assert.equal(isPrivateOrLoopbackIp('169.254.169.254'), true);
  assert.equal(isPrivateOrLoopbackIp('10.0.0.5'), true);
  assert.equal(isPrivateOrLoopbackIp('::ffff:192.168.1.10'), true);
  assert.equal(isPrivateOrLoopbackIp('140.82.121.4'), false);

  assert.equal(validateSafeDiscoveryUrl('http://api.github.com/repos').valid, false);
  assert.equal(validateSafeDiscoveryUrl('https://127.0.0.1/secret').valid, false);
  assert.equal(validateSafeDiscoveryUrl('https://metadata.google.internal/').valid, false);
  assert.equal(validateSafeDiscoveryUrl('https://evil.example.org/payload').valid, false);
  assert.equal(validateSafeDiscoveryUrl('https://api.github.com/repos/anthropics/skills').valid, true);

  const parsed = stripFrontmatter(
    '---\nname: pdf-toolkit\ndescription: Extract text from PDFs\n---\n\n# Instructions\nRun checks cleanly.'
  );
  assert.equal(parsed.frontmatter.name, 'pdf-toolkit');
  assert.equal(parsed.frontmatter.description, 'Extract text from PDFs');
  assert.equal(parsed.body.includes('# Instructions'), true);
});

test('discovery router rejects SSRF URLs on /doc and /skill-detail with HTTP 400', async () => {
  const app = express();
  app.use('/api/discovery', createDiscoveryRouter());
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    const ssrfDoc = await fetch(
      `${base}/api/discovery/doc?url=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}`
    );
    assert.equal(ssrfDoc.status, 400);

    const badSkill = await fetch(
      `${base}/api/discovery/skill-detail?rawUrl=${encodeURIComponent('https://evil.example.com/SKILL.md')}`
    );
    assert.equal(badSkill.status, 400);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('computePopupPosition anchors near element on desktop, flips/clamps near viewport edges, and centers on mobile', () => {
  // Desktop left-side element -> opens to the right of anchor
  const rightSide = computePopupPosition({
    anchorRect: { top: 140, left: 220, right: 560, bottom: 260, width: 340, height: 120 },
    viewportWidth: 1440,
    viewportHeight: 900,
    popupWidth: 380,
    popupHeight: 460,
  });
  assert.equal(rightSide.mode, 'anchored');
  assert.equal(rightSide.placement, 'right');
  assert.equal(rightSide.left, 570);
  assert.equal(rightSide.top, 140);

  // Desktop far-right element -> flips to the left of anchor and clamps vertical overflow
  const leftFlip = computePopupPosition({
    anchorRect: { top: 720, left: 980, right: 1380, bottom: 840, width: 400, height: 120 },
    viewportWidth: 1440,
    viewportHeight: 900,
    popupWidth: 380,
    popupHeight: 460,
  });
  assert.equal(leftFlip.mode, 'anchored');
  assert.equal(leftFlip.placement, 'left');
  assert.equal(leftFlip.left, 590);
  assert.ok(leftFlip.top + 460 <= 900 - 12);
  assert.ok(leftFlip.top >= 12);

  // Mobile viewport -> centered within viewport bounds
  const mobileCentered = computePopupPosition({
    anchorRect: { top: 300, left: 20, right: 370, bottom: 420, width: 350, height: 120 },
    viewportWidth: 390,
    viewportHeight: 844,
    popupWidth: 380,
    popupHeight: 500,
  });
  assert.equal(mobileCentered.mode, 'centered');
  assert.equal(mobileCentered.placement, 'center');
  assert.ok(mobileCentered.left >= 12);
  assert.ok(mobileCentered.top >= 12);
});

