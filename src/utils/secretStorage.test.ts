import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractLegacySecrets,
  maskSecretValue,
  stripSecretsFromSettings,
} from './secretStorage.ts';
import { DEFAULT_SETTINGS } from '../data/mockStudioData.ts';

test('stripSecretsFromSettings removes bridgeToken and freeLlmApiKey without mutating original', () => {
  const input = {
    ...DEFAULT_SETTINGS,
    bridgeToken: 'abcdef1234567890abcdef1234567890',
    freeLlmApiKey: 'sk-ant-secret-key-999999',
  };
  const stripped = stripSecretsFromSettings(input);
  assert.equal(stripped.bridgeToken, '');
  assert.equal(stripped.freeLlmApiKey, '');
  assert.equal(stripped.localBridgeUrl, input.localBridgeUrl);
  assert.equal(input.bridgeToken, 'abcdef1234567890abcdef1234567890');
});

test('extractLegacySecrets detects and extracts stored plaintext secrets', () => {
  const found = extractLegacySecrets({ bridgeToken: '  tok123  ', freeLlmApiKey: '' });
  assert.equal(found.hadLegacySecrets, true);
  assert.equal(found.bridgeToken, 'tok123');
  assert.equal(found.freeLlmApiKey, '');

  const none = extractLegacySecrets({ bridgeToken: '', freeLlmApiKey: '   ' });
  assert.equal(none.hadLegacySecrets, false);
});

test('maskSecretValue obscures short and long secrets', () => {
  assert.equal(maskSecretValue(''), '');
  assert.equal(maskSecretValue('short'), '••••••••');
  assert.equal(maskSecretValue('abcd12345678wxyz'), 'abcd••••wxyz');
});
