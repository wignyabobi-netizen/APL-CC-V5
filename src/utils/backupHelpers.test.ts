import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStudioBackupBundle,
  formatConversationAsMarkdown,
  parseStudioBackupBundle,
  summarizeBackupBundle,
} from './backupHelpers.ts';
import { DEFAULT_SETTINGS } from '../data/mockStudioData.ts';
import type { ConversationSession } from '../types/studio.ts';

test('backup bundle strips secrets, computes verifiable checksum, rejects tampering, and summarizes restore preview', () => {
  const bundle = buildStudioBackupBundle({
    language: 'id',
    settings: {
      ...DEFAULT_SETTINGS,
      bridgeToken: 'secret-bridge-token-xyz',
      freeLlmApiKey: 'sk-ant-secret-xyz',
    },
    conversations: [
      {
        id: 'conv-1',
        title: 'Audit',
        projectId: 'ws-1',
        claudeSessionId: null,
        createdAt: '10:00:00',
        updatedAt: '10:00',
        messages: [],
        toolTrace: [],
        fileChanges: [],
        nativeSubagents: [],
        currentStage: 'Idle',
        activeFile: null,
        runtimeStatus: 'idle',
        pendingPermission: null,
      },
    ],
  });
  assert.equal(bundle.app, 'APL-CC-V4');
  assert.ok(bundle.checksum && bundle.checksum.startsWith('fnv1a64:'));

  const json = JSON.stringify(bundle);
  assert.ok(!json.includes('secret-bridge-token-xyz'));
  assert.ok(!json.includes('sk-ant-secret-xyz'));

  const valid = parseStudioBackupBundle(json);
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.checksumVerified, true);
    const preview = summarizeBackupBundle(valid.bundle, valid.checksumVerified);
    assert.equal(preview.conversationCount, 1);
    assert.equal(preview.settingsIncluded, true);
    assert.equal(preview.secretsExcluded, true);
    assert.equal(preview.checksumVerified, true);
  }

  // Tampering with checksum-signed bundle (either field edit or secret injection) must fail verification
  const tamperedField = JSON.stringify({
    ...bundle,
    settings: { ...bundle.settings, localBridgeUrl: 'http://127.0.0.1:9999' },
  });
  assert.equal(parseStudioBackupBundle(tamperedField).ok, false);

  const tamperedSecret = JSON.stringify({
    ...bundle,
    settings: { ...bundle.settings, bridgeToken: 'injected' },
  });
  assert.equal(parseStudioBackupBundle(tamperedSecret).ok, false);

  // Legacy unsigned bundle without checksum still strips any injected secrets (and accepts APL-CC-V3 header)
  const { checksum: _removed, ...unsignedBundle } = bundle;
  const legacyInjected = JSON.stringify({
    ...unsignedBundle,
    app: 'APL-CC-V3',
    settings: { ...bundle.settings, bridgeToken: 'injected', freeLlmApiKey: 'injected2' },
  });
  const parsedLegacy = parseStudioBackupBundle(legacyInjected);
  assert.equal(parsedLegacy.ok, true);
  if (parsedLegacy.ok) {
    assert.equal(parsedLegacy.checksumVerified, false);
    assert.equal(parsedLegacy.bundle.app, 'APL-CC-V3');
    assert.equal(parsedLegacy.bundle.settings?.bridgeToken, '');
    assert.equal(parsedLegacy.bundle.settings?.freeLlmApiKey, '');
  }

  const bad = parseStudioBackupBundle('{not-json');
  assert.equal(bad.ok, false);
});

test('formatConversationAsMarkdown exports headings, timestamps, and code blocks', () => {
  const conv: ConversationSession = {
    id: 'conv-1',
    title: 'Fix Build',
    projectId: 'ws-1',
    claudeSessionId: 'sess-99',
    createdAt: '10:00:00',
    updatedAt: '10:01',
    messages: [
      { id: 'm1', role: 'user', timestamp: '10:00:01', content: 'Please fix build' },
      {
        id: 'm2',
        role: 'assistant',
        timestamp: '10:00:05',
        content: 'Updated config:',
        codeBlock: { language: 'ts', filePath: 'vite.config.ts', code: 'export default {};' },
      },
    ],
    toolTrace: [],
    fileChanges: [],
    nativeSubagents: [],
    currentStage: 'Idle',
    activeFile: null,
    runtimeStatus: 'idle',
    pendingPermission: null,
  };
  const md = formatConversationAsMarkdown(conv);
  assert.match(md, /^# Fix Build/);
  assert.match(md, /sess-99/);
  assert.match(md, /```ts\nexport default \{\};\n```/);
});
