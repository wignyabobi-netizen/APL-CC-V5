export type MessageSegment =
  | { type: 'text'; text: string }
  | { type: 'code'; language: string; code: string };

const FENCE_RE = /```([a-zA-Z0-9_+#.-]*)\r?\n([\s\S]*?)```/g;

/**
 * Splits a plain-text/Markdown chat message into alternating text and fenced
 * code segments for safe React rendering without raw HTML injection.
 */
export function parseMessageSegments(content: string): MessageSegment[] {
  if (!content) return [];
  const segments: MessageSegment[] = [];
  let lastIndex = 0;
  FENCE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = FENCE_RE.exec(content)) !== null) {
    if (match.index > lastIndex) {
      const before = content.slice(lastIndex, match.index);
      if (before) segments.push({ type: 'text', text: before });
    }
    const language = (match[1] || '').trim().toLowerCase();
    const code = match[2].replace(/\r?\n$/, '');
    segments.push({ type: 'code', language, code });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < content.length) {
    const rest = content.slice(lastIndex);
    if (rest) segments.push({ type: 'text', text: rest });
  }

  return segments;
}
