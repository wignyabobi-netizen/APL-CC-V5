import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPOSER_DRAFTS_STORAGE_KEY,
  loadPersistedComposerDrafts,
  savePersistedComposerDrafts,
} from './composerHelpers.ts';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

test('composer drafts persist across reloads, isolate sessions, and recover from corrupted JSON', () => {
  const storage = createMemoryStorage();
  assert.deepEqual(loadPersistedComposerDrafts(storage), {});

  savePersistedComposerDrafts(storage, {
    'conv-a': 'Draft A',
    'conv-b': 'Draft B',
    empty: '',
  });
  const loaded = loadPersistedComposerDrafts(storage);
  assert.deepEqual(loaded, { 'conv-a': 'Draft A', 'conv-b': 'Draft B' });

  savePersistedComposerDrafts(storage, {});
  assert.equal(storage.getItem(COMPOSER_DRAFTS_STORAGE_KEY), null);

  storage.setItem(COMPOSER_DRAFTS_STORAGE_KEY, '{corrupt');
  assert.deepEqual(loadPersistedComposerDrafts(storage), {});
});
