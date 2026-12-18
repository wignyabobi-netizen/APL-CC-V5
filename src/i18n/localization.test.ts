import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FORBIDDEN_INDONESIAN_TERMS,
  GLOSSARY_TERMS,
  STUDIO_GLOSSARY,
  findForbiddenIndonesianTerms,
  formatTemplate,
  getDictionary,
  loadSavedLanguage,
} from './index';
import { en } from './locales/en';
import { id } from './locales/id';
import { DEFAULT_SETTINGS } from '../data/mockStudioData';

function collectLeaves(
  obj: unknown,
  prefix = '',
  out: Record<string, string> = {}
): Record<string, string> {
  if (typeof obj === 'string') {
    out[prefix] = obj;
    return out;
  }
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => {
      collectLeaves(item, `${prefix}[${idx}]`, out);
    });
    return out;
  }
  if (obj && typeof obj === 'object') {
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      collectLeaves(value, prefix ? `${prefix}.${key}` : key, out);
    }
  }
  return out;
}

function extractPlaceholders(value: string): string[] {
  const matches = value.match(/\{\{(\w+)\}\}/g) || [];
  return Array.from(new Set(matches)).sort();
}

test('id and en dictionaries have identical leaf keys and non-empty strings', () => {
  const idLeaves = collectLeaves(id);
  const enLeaves = collectLeaves(en);

  const idKeys = Object.keys(idLeaves).sort();
  const enKeys = Object.keys(enLeaves).sort();

  const missingInId = enKeys.filter((k) => !(k in idLeaves));
  const extraInId = idKeys.filter((k) => !(k in enLeaves));

  assert.deepEqual(missingInId, [], `Missing keys in id.ts: ${missingInId.join(', ')}`);
  assert.deepEqual(extraInId, [], `Extra keys in id.ts: ${extraInId.join(', ')}`);
  assert.ok(idKeys.length > 100, 'Expected substantial translation dictionary');

  for (const key of idKeys) {
    assert.ok(idLeaves[key].trim().length > 0, `Empty string in id.${key}`);
    assert.ok(enLeaves[key].trim().length > 0, `Empty string in en.${key}`);
  }
});

test('id and en preserve identical {{placeholder}} sets for every entry', () => {
  const idLeaves = collectLeaves(id);
  const enLeaves = collectLeaves(en);

  for (const key of Object.keys(enLeaves)) {
    const enVars = extractPlaceholders(enLeaves[key]);
    const idVars = extractPlaceholders(idLeaves[key]);
    assert.deepEqual(
      idVars,
      enVars,
      `Placeholder mismatch at "${key}": id=${JSON.stringify(idVars)} vs en=${JSON.stringify(enVars)}`
    );
  }
});

test('Indonesian dictionary contains zero forbidden stiff/over-translated terms', () => {
  assert.ok(FORBIDDEN_INDONESIAN_TERMS.length > 20);
  assert.ok(STUDIO_GLOSSARY.length > 20);

  const idLeaves = collectLeaves(id);
  const violations: string[] = [];

  for (const [key, value] of Object.entries(idLeaves)) {
    const hits = findForbiddenIndonesianTerms(value);
    if (hits.length > 0) {
      violations.push(`${key}: [${hits.join(', ')}] -> "${value}"`);
    }
  }

  assert.deepEqual(violations, [], `Forbidden terms found in id.ts:\n${violations.join('\n')}`);
});

test('English dictionary has zero Indonesian leakage', () => {
  const indonesianLeakPattern =
    /\b(bahasa|pengaturan|simpan|hapus|batal|obrolan|peta agen|berkas|ruang kerja|siaga|berjalan|terhubung|terputus|gagal|berhasil|belum|sedang|tambahkan|pilih|percakapan|riwayat)\b/i;
  const allowKeys = new Set(['settings.languageId']);
  const enLeaves = collectLeaves(en);
  const leaks: string[] = [];

  for (const [key, value] of Object.entries(enLeaves)) {
    if (allowKeys.has(key)) continue;
    const match = value.match(indonesianLeakPattern);
    if (match) {
      leaks.push(`${key}: "${match[0]}" -> "${value}"`);
    }
  }

  assert.deepEqual(leaks, [], `Indonesian leakage found in en.ts:\n${leaks.join('\n')}`);
});

test('Core glossary labels match in Indonesian locale', () => {
  assert.equal(id.nav.history, GLOSSARY_TERMS.chatHistory);
  assert.equal(id.nav.newChat, GLOSSARY_TERMS.newChat);
  assert.equal(id.nav.settings, GLOSSARY_TERMS.settings);
  assert.equal(id.nav.agentMap, GLOSSARY_TERMS.agentMap);
  assert.equal(id.common.refresh, GLOSSARY_TERMS.refresh);
  assert.equal(id.common.paste, GLOSSARY_TERMS.paste);
  assert.equal(id.common.copy, GLOSSARY_TERMS.copy);
  assert.equal(id.common.undo, GLOSSARY_TERMS.undo);
  assert.equal(id.common.save, GLOSSARY_TERMS.save);
  assert.equal(id.common.delete, GLOSSARY_TERMS.delete);
  assert.equal(id.common.loading, GLOSSARY_TERMS.loading);
  assert.equal(id.topbar.activityOffline, GLOSSARY_TERMS.offline);
  assert.equal(id.topbar.activityRunning, GLOSSARY_TERMS.running);
  assert.equal(id.agentMap.badgeIdle, GLOSSARY_TERMS.idle);
  assert.equal(id.agentMap.redoAction, GLOSSARY_TERMS.redo);
});

test('formatTemplate, loadSavedLanguage (SSR-safe), and getDictionary work properly', () => {
  assert.equal(formatTemplate('Hello {{name}} ({{count}})', { name: 'Studio', count: 3 }), 'Hello Studio (3)');
  assert.equal(formatTemplate('Missing {{var}}', {}), 'Missing ');
  assert.equal(formatTemplate('Static label'), 'Static label');
  assert.equal(loadSavedLanguage(), 'id');
  assert.equal(getDictionary('id').nav.history, 'Riwayat Chat');
  assert.equal(getDictionary('en').nav.history, 'Chat History');
});

test('DEFAULT_SETTINGS preserves CLAUDE_CODE_EFFORT_LEVEL=max', () => {
  assert.equal(DEFAULT_SETTINGS.effortLevel, 'max');
});
