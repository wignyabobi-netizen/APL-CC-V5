export const NEW_CHAT_DRAFT_KEY = '__apl_cc_new_chat_draft__';

export const COMPOSER_MIN_ROWS = 2;
export const COMPOSER_MAX_COLLAPSED_ROWS = 4;
export const COMPOSER_DEFAULT_LINE_HEIGHT = 20;
export const COMPOSER_DEFAULT_PADDING_Y = 8;
export const COMPOSER_EXPANDED_VIEWPORT_RATIO = 0.68;
export const COMPOSER_VIEWPORT_CHROME_RESERVE = 190;
export const COMPOSER_OVERFLOW_TOLERANCE = 2;

export type ComposerDraftMap = Record<string, string>;

export type ComposerSelectionDirection = 'forward' | 'backward' | 'none';

export interface ComposerSelection {
  start: number;
  end: number;
  direction: ComposerSelectionDirection;
}

export interface ComposerMetricsInput {
  contentHeight: number;
  viewportHeight: number;
  isExpanded: boolean;
  lineHeight?: number;
  verticalPadding?: number;
  verticalBorder?: number;
}

export interface ComposerMetrics {
  collapsedMinHeight: number;
  collapsedMaxHeight: number;
  expandedMinHeight: number;
  expandedMaxHeight: number;
  height: number;
  maxHeight: number;
  isOverflowing: boolean;
  shouldScroll: boolean;
  showToggle: boolean;
}

/**
 * Resolves the stable draft bucket key for either a persisted conversation
 * or the unsaved New Chat draft state.
 */
export function getComposerDraftKey(conversationId?: string | null): string {
  if (typeof conversationId === 'string' && conversationId.trim().length > 0) {
    return conversationId;
  }
  return NEW_CHAT_DRAFT_KEY;
}

/**
 * Immutably updates a single session's draft entry without mutating or touching
 * any other session's draft. Never truncates text; removes empty keys cleanly.
 */
export function setComposerDraftValue(
  drafts: ComposerDraftMap,
  key: string,
  value: string
): ComposerDraftMap {
  if (value.length === 0) {
    if (!(key in drafts)) return drafts;
    const next = { ...drafts };
    delete next[key];
    return next;
  }
  if (drafts[key] === value) return drafts;
  return {
    ...drafts,
    [key]: value,
  };
}

/**
 * Computes target textarea height, overflow visibility, and internal scrolling
 * for both collapsed (max ~4 lines) and expanded (max ~68% viewport height) modes.
 */
export function computeComposerMetrics({
  contentHeight,
  viewportHeight,
  isExpanded,
  lineHeight = COMPOSER_DEFAULT_LINE_HEIGHT,
  verticalPadding = COMPOSER_DEFAULT_PADDING_Y,
  verticalBorder = 0,
}: ComposerMetricsInput): ComposerMetrics {
  const safeLineHeight =
    Number.isFinite(lineHeight) && lineHeight > 0 ? lineHeight : COMPOSER_DEFAULT_LINE_HEIGHT;
  const safePadding =
    Number.isFinite(verticalPadding) && verticalPadding >= 0
      ? verticalPadding
      : COMPOSER_DEFAULT_PADDING_Y;
  const safeBorder = Number.isFinite(verticalBorder) && verticalBorder >= 0 ? verticalBorder : 0;
  const safeContent = Number.isFinite(contentHeight) && contentHeight >= 0 ? contentHeight : 0;
  const safeViewport =
    Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800;

  const chrome = safePadding + safeBorder;
  const collapsedMinHeight = Math.ceil(safeLineHeight * COMPOSER_MIN_ROWS + chrome);
  const collapsedMaxHeight = Math.ceil(safeLineHeight * COMPOSER_MAX_COLLAPSED_ROWS + chrome);

  const isOverflowing = safeContent > collapsedMaxHeight + COMPOSER_OVERFLOW_TOLERANCE;

  const ratioCap = Math.round(safeViewport * COMPOSER_EXPANDED_VIEWPORT_RATIO);
  const chromeCap = Math.max(
    collapsedMaxHeight + Math.ceil(safeLineHeight * 2),
    Math.floor(safeViewport - COMPOSER_VIEWPORT_CHROME_RESERVE)
  );
  const expandedMaxHeight = Math.max(collapsedMaxHeight, Math.min(ratioCap, chromeCap));
  const expandedMinHeight = Math.min(
    expandedMaxHeight,
    Math.max(collapsedMaxHeight, collapsedMaxHeight + Math.ceil(safeLineHeight * 4.5))
  );

  if (isExpanded) {
    const height = Math.max(expandedMinHeight, Math.min(Math.ceil(safeContent), expandedMaxHeight));
    return {
      collapsedMinHeight,
      collapsedMaxHeight,
      expandedMinHeight,
      expandedMaxHeight,
      height,
      maxHeight: expandedMaxHeight,
      isOverflowing,
      shouldScroll: safeContent > expandedMaxHeight + COMPOSER_OVERFLOW_TOLERANCE,
      showToggle: true,
    };
  }

  const height = Math.max(collapsedMinHeight, Math.min(Math.ceil(safeContent), collapsedMaxHeight));
  return {
    collapsedMinHeight,
    collapsedMaxHeight,
    expandedMinHeight,
    expandedMaxHeight,
    height,
    maxHeight: collapsedMaxHeight,
    isOverflowing,
    shouldScroll: isOverflowing,
    showToggle: isOverflowing,
  };
}

/**
 * Clamps a textarea selection/caret snapshot safely within the current text length.
 */
export function clampSelectionRange(
  textLength: number,
  start: number | null | undefined,
  end: number | null | undefined,
  direction?: ComposerSelectionDirection
): ComposerSelection {
  const safeLen = Number.isFinite(textLength) && textLength > 0 ? Math.floor(textLength) : 0;
  const clamp = (val: number | null | undefined) => {
    if (typeof val !== 'number' || !Number.isFinite(val)) return safeLen;
    return Math.max(0, Math.min(safeLen, Math.floor(val)));
  };
  const nextStart = clamp(start);
  const nextEnd = Math.max(nextStart, clamp(end));
  const nextDirection: ComposerSelectionDirection =
    direction === 'forward' || direction === 'backward' || direction === 'none'
      ? direction
      : 'none';
  return { start: nextStart, end: nextEnd, direction: nextDirection };
}

export const COMPOSER_DRAFTS_STORAGE_KEY = 'apl_cc_composer_drafts_v1';
export const MAX_PERSISTED_DRAFTS = 100;
export const MAX_SINGLE_DRAFT_CHARS = 200_000;

export function loadPersistedComposerDrafts(
  storage?: Pick<Storage, 'getItem'> | null
): ComposerDraftMap {
  if (!storage) return {};
  try {
    const raw = storage.getItem(COMPOSER_DRAFTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: ComposerDraftMap = {};
    let count = 0;
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (count >= MAX_PERSISTED_DRAFTS) break;
      if (typeof k === 'string' && k.length > 0 && k.length <= 200 && typeof v === 'string' && v.length > 0) {
        out[k] = v.length > MAX_SINGLE_DRAFT_CHARS ? v.slice(0, MAX_SINGLE_DRAFT_CHARS) : v;
        count += 1;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function savePersistedComposerDrafts(
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null | undefined,
  drafts: ComposerDraftMap
): boolean {
  if (!storage) return false;
  try {
    const entries = Object.entries(drafts)
      .filter(([, v]) => typeof v === 'string' && v.length > 0)
      .slice(-MAX_PERSISTED_DRAFTS)
      .map(([k, v]) => [k, v.length > MAX_SINGLE_DRAFT_CHARS ? v.slice(0, MAX_SINGLE_DRAFT_CHARS) : v]);
    if (entries.length === 0) {
      storage.removeItem(COMPOSER_DRAFTS_STORAGE_KEY);
      return true;
    }
    storage.setItem(COMPOSER_DRAFTS_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
    return true;
  } catch {
    return false;
  }
}

