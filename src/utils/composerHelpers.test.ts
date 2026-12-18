import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampSelectionRange,
  COMPOSER_DEFAULT_LINE_HEIGHT,
  COMPOSER_DEFAULT_PADDING_Y,
  type ComposerDraftMap,
  computeComposerMetrics,
  getComposerDraftKey,
  NEW_CHAT_DRAFT_KEY,
  setComposerDraftValue,
} from './composerHelpers';

test('single short paragraph stays compact (2–4 rows) without expand toggle or scrollbar', () => {
  // 2 rows: 2 * 20 + 8 = 48
  const twoLines = computeComposerMetrics({
    contentHeight: 48,
    viewportHeight: 900,
    isExpanded: false,
  });
  assert.equal(twoLines.height, 48);
  assert.equal(twoLines.isOverflowing, false);
  assert.equal(twoLines.shouldScroll, false);
  assert.equal(twoLines.showToggle, false);

  // 4 rows: 4 * 20 + 8 = 88 (exact collapsed max)
  const fourLines = computeComposerMetrics({
    contentHeight: 88,
    viewportHeight: 900,
    isExpanded: false,
  });
  assert.equal(fourLines.height, 88);
  assert.equal(fourLines.isOverflowing, false);
  assert.equal(fourLines.shouldScroll, false);
  assert.equal(fourLines.showToggle, false);

  // 1px subpixel jitter still stays non-overflowing
  const jitter = computeComposerMetrics({
    contentHeight: 89,
    viewportHeight: 900,
    isExpanded: false,
  });
  assert.equal(jitter.isOverflowing, false);
  assert.equal(jitter.showToggle, false);
});

test('multi-paragraph text exceeding 4 rows caps collapsed height and shows expand toggle', () => {
  const tenLines = computeComposerMetrics({
    contentHeight: 10 * COMPOSER_DEFAULT_LINE_HEIGHT + COMPOSER_DEFAULT_PADDING_Y,
    viewportHeight: 900,
    isExpanded: false,
  });
  assert.equal(tenLines.height, 88);
  assert.equal(tenLines.maxHeight, 88);
  assert.equal(tenLines.isOverflowing, true);
  assert.equal(tenLines.shouldScroll, true);
  assert.equal(tenLines.showToggle, true);
});

test('expanded mode fits multi-paragraph content comfortably up to ~68% viewport height', () => {
  const medium = computeComposerMetrics({
    contentHeight: 340,
    viewportHeight: 900,
    isExpanded: true,
  });
  assert.equal(medium.expandedMaxHeight, 612); // 68% of 900
  assert.equal(medium.height, 340);
  assert.equal(medium.shouldScroll, false);
  assert.equal(medium.showToggle, true);

  // Very long text (e.g. 80 lines) caps at 68% viewport height and enables internal scroll
  const huge = computeComposerMetrics({
    contentHeight: 1608,
    viewportHeight: 900,
    isExpanded: true,
  });
  assert.equal(huge.height, 612);
  assert.equal(huge.shouldScroll, true);
  assert.equal(huge.showToggle, true);
});

test('expanded mode stays safely inside short mobile viewports without overflowing page', () => {
  const mobileKeyboard = computeComposerMetrics({
    contentHeight: 900,
    viewportHeight: 400,
    isExpanded: true,
  });
  // Leaves room for TopBar & composer footer (400 - 190 = 210 < 68% of 400 = 272)
  assert.equal(mobileKeyboard.expandedMaxHeight, 210);
  assert.equal(mobileKeyboard.height, 210);
  assert.equal(mobileKeyboard.shouldScroll, true);
  assert.ok(mobileKeyboard.height > mobileKeyboard.collapsedMaxHeight);
});

test('repeated expand and collapse transitions return deterministic dimensions', () => {
  const contentHeight = 460;
  const viewportHeight = 860;
  const collapsedA = computeComposerMetrics({ contentHeight, viewportHeight, isExpanded: false });
  const expandedA = computeComposerMetrics({ contentHeight, viewportHeight, isExpanded: true });
  const collapsedB = computeComposerMetrics({ contentHeight, viewportHeight, isExpanded: false });
  const expandedB = computeComposerMetrics({ contentHeight, viewportHeight, isExpanded: true });

  assert.deepEqual(collapsedA, collapsedB);
  assert.deepEqual(expandedA, expandedB);
  assert.equal(collapsedA.height, 88);
  assert.equal(expandedA.height, 460);
});

test('collapse button remains visible when user deletes text down to 1 line while expanded', () => {
  const shrunkWhileExpanded = computeComposerMetrics({
    contentHeight: 48,
    viewportHeight: 900,
    isExpanded: true,
  });
  assert.equal(shrunkWhileExpanded.isOverflowing, false);
  assert.equal(shrunkWhileExpanded.showToggle, true);
  assert.equal(shrunkWhileExpanded.shouldScroll, false);
});

test('draft map isolates sessions and preserves exact long text without truncation', () => {
  const keyA = getComposerDraftKey('conv-a');
  const keyB = getComposerDraftKey('conv-b');
  const keyNew = getComposerDraftKey(null);
  assert.equal(keyNew, NEW_CHAT_DRAFT_KEY);
  assert.notEqual(keyA, keyB);
  assert.notEqual(keyA, keyNew);

  const longDraftA = Array.from({ length: 12 }, (_, i) => `Paragraf ${i + 1}: isi lengkap.`).join(
    '\n\n'
  );
  const draftB = '  Draft khusus sesi B dengan spasi awal & akhir  ';

  let drafts: ComposerDraftMap = {};
  drafts = setComposerDraftValue(drafts, keyA, longDraftA);
  drafts = setComposerDraftValue(drafts, keyB, draftB);
  drafts = setComposerDraftValue(drafts, keyNew, 'Draft New Chat');

  // Switch between sessions: each retains its exact text
  assert.equal(drafts[keyA], longDraftA);
  assert.equal(drafts[keyB], draftB);
  assert.equal(drafts[keyNew], 'Draft New Chat');

  // Referential stability when unchanged
  assert.equal(setComposerDraftValue(drafts, keyA, longDraftA), drafts);

  // Clearing one session (e.g. after sending or deleting) does not disturb others
  const afterClearA = setComposerDraftValue(drafts, keyA, '');
  assert.equal(keyA in afterClearA, false);
  assert.equal(afterClearA[keyB], draftB);
  assert.equal(afterClearA[keyNew], 'Draft New Chat');

  // Clearing an already absent key returns the same reference
  assert.equal(setComposerDraftValue(afterClearA, keyA, ''), afterClearA);
});

test('clampSelectionRange preserves caret and selection ranges safely', () => {
  assert.deepEqual(clampSelectionRange(120, 42, 42, 'forward'), {
    start: 42,
    end: 42,
    direction: 'forward',
  });
  assert.deepEqual(clampSelectionRange(120, 15, 64, 'backward'), {
    start: 15,
    end: 64,
    direction: 'backward',
  });
  assert.deepEqual(clampSelectionRange(10, -5, 999), {
    start: 0,
    end: 10,
    direction: 'none',
  });
  assert.deepEqual(clampSelectionRange(0, null, undefined), {
    start: 0,
    end: 0,
    direction: 'none',
  });
});
