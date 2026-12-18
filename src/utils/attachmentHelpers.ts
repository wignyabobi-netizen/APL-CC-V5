import type { ChatAttachmentMeta } from '../types/studio';

export const MAX_ATTACHMENTS_PER_MESSAGE = 5;
export const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024; // 2 MB per file
export const MAX_TOTAL_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MB total
export const MAX_INLINE_TEXT_CHARS = 32_000;

const ALLOWED_EXTENSIONS = new Set([
  '.txt',
  '.md',
  '.markdown',
  '.json',
  '.yaml',
  '.yml',
  '.toml',
  '.xml',
  '.csv',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.c',
  '.cpp',
  '.h',
  '.hpp',
  '.cs',
  '.rb',
  '.php',
  '.sh',
  '.ps1',
  '.bat',
  '.sql',
  '.html',
  '.css',
  '.scss',
  '.log',
  '.env.example',
  '.diff',
  '.patch',
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
]);

const TEXT_EXTENSIONS = new Set(
  Array.from(ALLOWED_EXTENSIONS).filter(
    (ext) => !['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)
  )
);

export interface PendingLocalAttachment extends ChatAttachmentMeta {
  id: string;
  localPath?: string;
  textContent?: string;
  isText: boolean;
}

export function getFileExtension(filename: string): string {
  const lower = filename.trim().toLowerCase();
  if (lower.endsWith('.env.example')) return '.env.example';
  const dot = lower.lastIndexOf('.');
  return dot >= 0 ? lower.slice(dot) : '';
}

export function isTextAttachment(name: string, mimeType: string): boolean {
  const ext = getFileExtension(name);
  if (TEXT_EXTENSIONS.has(ext)) return true;
  if (mimeType.startsWith('text/')) return true;
  if (mimeType === 'application/json' || mimeType === 'application/xml') return true;
  return false;
}

export function validateAttachmentCandidate(
  candidate: { name: string; size: number; mimeType: string },
  existing: PendingLocalAttachment[]
): { ok: true } | { ok: false; reason: string } {
  if (existing.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
    return { ok: false, reason: `Maksimal ${MAX_ATTACHMENTS_PER_MESSAGE} file per pesan.` };
  }
  const name = candidate.name.trim();
  if (!name || name.length > 255) {
    return { ok: false, reason: 'Nama file tidak valid.' };
  }
  if (!Number.isFinite(candidate.size) || candidate.size < 0) {
    return { ok: false, reason: 'Ukuran file tidak valid.' };
  }
  if (candidate.size > MAX_ATTACHMENT_BYTES) {
    return { ok: false, reason: `${name} melebihi batas 2 MB.` };
  }
  const totalBytes = existing.reduce((sum, item) => sum + item.size, 0) + candidate.size;
  if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
    return { ok: false, reason: 'Total ukuran lampiran melebihi batas 5 MB.' };
  }
  const ext = getFileExtension(name);
  const allowedByExt = ALLOWED_EXTENSIONS.has(ext);
  const allowedByMime =
    candidate.mimeType.startsWith('text/') ||
    candidate.mimeType.startsWith('image/') ||
    candidate.mimeType === 'application/json' ||
    candidate.mimeType === 'application/pdf';
  if (!allowedByExt && !allowedByMime) {
    return { ok: false, reason: `Tipe file ${ext || '(tanpa ekstensi)'} tidak didukung.` };
  }
  return { ok: true };
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Formats validated local attachments into a structured prompt suffix while
 * keeping all files strictly on the user's machine (sent only to the local Bridge).
 */
export function composePromptWithAttachments(
  prompt: string,
  attachments: PendingLocalAttachment[]
): string {
  if (attachments.length === 0) return prompt;
  const blocks = attachments.map((att) => {
    const header = att.localPath
      ? `[Local file: ${att.name} (${formatByteSize(att.size)}) · path: ${att.localPath}]`
      : `[Local file: ${att.name} (${formatByteSize(att.size)})]`;
    if (att.isText && typeof att.textContent === 'string' && att.textContent.length > 0) {
      const clipped =
        att.textContent.length > MAX_INLINE_TEXT_CHARS
          ? `${att.textContent.slice(0, MAX_INLINE_TEXT_CHARS)}\n... [truncated]`
          : att.textContent;
      const lang = getFileExtension(att.name).replace(/^\./, '');
      return `${header}\n\`\`\`${lang}\n${clipped}\n\`\`\``;
    }
    return `${header}\n(Binary file kept locally on disk; reference via local path or inspect with Claude Code tools.)`;
  });
  return `${prompt.trim()}\n\n${blocks.join('\n\n')}`;
}
