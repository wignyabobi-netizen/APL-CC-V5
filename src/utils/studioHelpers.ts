import {
  EffortLevel,
  FileChangeRecord,
  NativeSubagentTrace,
  PermissionMode,
  PermissionPromptRequest,
  PopupAnchorRect,
  ProviderCompatibility,
  ToolTraceItem,
} from '../types/studio';

export function normalizeEndpointUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function isValidHttpUrl(url: string): boolean {
  const clean = normalizeEndpointUrl(url);
  if (!clean) return false;
  try {
    const parsed = new URL(clean);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getNextChatTitle(existingTitles: string[]): string {
  const usedNums = existingTitles
    .map((title) => {
      const m = /^(?:Chat|Sesi|Task|Tugas)\s+(\d+)$/i.exec(title.trim());
      return m ? Number(m[1]) : 0;
    })
    .filter((n) => n > 0);

  const nextNum =
    usedNums.length > 0
      ? Math.max(...usedNums, existingTitles.length) + 1
      : existingTitles.length + 1;

  return `Chat ${nextNum}`;
}

export function normalizeLegacyChatTitle(
  title: string | undefined,
  index: number
): string {
  if (!title || !title.trim()) {
    return `Chat ${index + 1}`;
  }
  const trimmed = title.trim();
  const legacyMatch = /^(?:Tugas|Task)\s+(\d+)$/i.exec(trimmed);
  if (legacyMatch) {
    return `Chat ${legacyMatch[1]}`;
  }
  return trimmed;
}

export function normalizeLegacyTimeLabel(label: string | undefined): string {
  if (!label) return 'Ready';
  const map: Record<string, string> = {
    Aktif: 'Active',
    Baru: 'New',
    Kemarin: 'Yesterday',
  };
  return map[label] || label;
}

export function sanitizeAgentSlug(rawName: string): string {
  return rawName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function extractAgentMention(prompt: string): {
  agentName: string | null;
  cleanPrompt: string;
} {
  const match = /^@([a-zA-Z0-9_-]{1,64})\s+([\s\S]+)$/.exec(prompt.trim());
  if (!match) {
    return { agentName: null, cleanPrompt: prompt.trim() };
  }
  return {
    agentName: match[1],
    cleanPrompt: match[2].trim(),
  };
}

export function buildClaudeCliArgsPreview(options: {
  claudeSessionId: string | null;
  permissionMode: PermissionMode;
  effortLevel: EffortLevel;
  model: string;
  bareMode: boolean;
  agentName?: string | null;
}): string {
  const parts = ['claude', '-p', '"<prompt>"', '--output-format', 'stream-json', '--verbose'];
  if (options.claudeSessionId) {
    parts.push('--resume', options.claudeSessionId);
  }
  parts.push('--permission-mode', options.permissionMode);
  parts.push('--effort', options.effortLevel);
  const cleanModel = options.model.replace(/\s*\(.*?\)/g, '').trim();
  if (cleanModel) {
    parts.push('--model', `"${cleanModel}"`);
  }
  if (options.agentName) {
    parts.push('--agent', options.agentName);
  }
  if (options.bareMode) {
    parts.push('--bare');
  }
  return parts.join(' ');
}

export function classifyProviderProbe(probe: {
  hasApiKey: boolean;
  modelsStatus: number | null;
  messagesStatus: number | null;
}): ProviderCompatibility {
  if (!probe.hasApiKey) {
    return 'unconfigured';
  }
  if (
    probe.messagesStatus === 200 ||
    probe.messagesStatus === 400 ||
    probe.messagesStatus === 422
  ) {
    return 'compatible';
  }
  if (
    probe.modelsStatus === 200 &&
    (probe.messagesStatus === 404 ||
      probe.messagesStatus === 405 ||
      probe.messagesStatus === 501 ||
      probe.messagesStatus === null)
  ) {
    return 'openai-incompatible';
  }
  return 'unreachable';
}

export interface ParsedClaudeNdjsonDelta {
  sessionId?: string;
  runtimeModel?: string;
  partialTextDeltas: string[];
  assistantTextChunks: string[];
  toolStarts: ToolTraceItem[];
  toolCompletions: Array<{ id: string; isError: boolean; summary: string; resultText?: string }>;
  fileChanges: FileChangeRecord[];
  nativeSubagents: NativeSubagentTrace[];
  permissionRequest?: PermissionPromptRequest;
  activeFile?: string;
  stageLabel?: string;
  resultText?: string;
  isFinalResult?: boolean;
}

function extractTargetFile(input: Record<string, unknown> | undefined): string | undefined {
  if (!input) return undefined;
  const candidate =
    input.file_path ?? input.path ?? input.target_file ?? input.pattern;
  return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : undefined;
}

function baseFileName(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

function summarizeToolInput(
  toolName: string,
  input: Record<string, unknown> | undefined
): string {
  if (!input) return toolName;
  if (typeof input.command === 'string') return `${toolName}: ${input.command}`;
  if (typeof input.file_path === 'string') return `${toolName}: ${input.file_path}`;
  if (typeof input.path === 'string') return `${toolName}: ${input.path}`;
  if (typeof input.pattern === 'string') return `${toolName}: ${input.pattern}`;
  if (typeof input.description === 'string') return `${toolName}: ${input.description}`;
  return toolName;
}

function formatSafeInputSummary(input: Record<string, unknown> | undefined): string | undefined {
  if (!input) return undefined;
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (/(key|token|secret|password|auth)/i.test(k)) {
      clean[k] = '[REDACTED]';
    } else if (typeof v === 'string' && v.length > 500) {
      clean[k] = `${v.slice(0, 500)}…`;
    } else {
      clean[k] = v;
    }
  }
  return JSON.stringify(clean, null, 2);
}

function extractFileChangeFromTool(
  toolId: string,
  toolName: string,
  input: Record<string, unknown> | undefined,
  timestamp: string
): FileChangeRecord | null {
  if (!input) return null;
  const filePath = extractTargetFile(input);
  if (!filePath) return null;

  if (toolName === 'Edit' || toolName === 'MultiEdit' || toolName === 'StrReplace') {
    const oldStr =
      typeof input.old_string === 'string'
        ? input.old_string
        : Array.isArray(input.edits)
          ? String((input.edits[0] as Record<string, unknown>)?.old_string || '')
          : '';
    const newStr =
      typeof input.new_string === 'string'
        ? input.new_string
        : Array.isArray(input.edits)
          ? String((input.edits[0] as Record<string, unknown>)?.new_string || '')
          : '';
    return {
      id: `fc-${toolId}`,
      fileName: baseFileName(filePath),
      filePath,
      changeType: 'modified',
      summary: `Mengedit ${baseFileName(filePath)}`,
      beforeText: oldStr || undefined,
      afterText: newStr || undefined,
      status: 'pending',
      timestamp,
    };
  }

  if (toolName === 'Write' || toolName === 'CreateFile') {
    const content = typeof input.content === 'string' ? input.content : '';
    return {
      id: `fc-${toolId}`,
      fileName: baseFileName(filePath),
      filePath,
      changeType: 'created',
      summary: `Menulis ${baseFileName(filePath)}`,
      afterText: content.slice(0, 4000) || undefined,
      status: 'pending',
      timestamp,
    };
  }

  return null;
}

export function parseClaudeNdjsonEvent(
  event: Record<string, unknown>,
  timestamp: string
): ParsedClaudeNdjsonDelta {
  const delta: ParsedClaudeNdjsonDelta = {
    partialTextDeltas: [],
    assistantTextChunks: [],
    toolStarts: [],
    toolCompletions: [],
    fileChanges: [],
    nativeSubagents: [],
  };

  if (typeof event.session_id === 'string' && event.session_id.trim()) {
    delta.sessionId = event.session_id.trim();
  }

  const eventType = typeof event.type === 'string' ? event.type : '';

  // Support real token-level partial streaming when --include-partial-messages is active
  if (eventType === 'stream_event') {
    const inner = (event.event as Record<string, unknown>) || {};
    const innerDelta = (inner.delta as Record<string, unknown>) || {};
    if (inner.type === 'content_block_delta' && innerDelta.type === 'text_delta' && typeof innerDelta.text === 'string') {
      delta.partialTextDeltas.push(innerDelta.text);
      delta.stageLabel = 'Mengalirkan respons';
    }
    return delta;
  }

  if (eventType === 'system') {
    if (typeof event.model === 'string' && event.model.trim()) {
      delta.runtimeModel = event.model.trim();
    }
    if (event.subtype === 'init') {
      delta.stageLabel = 'Sesi Claude Code diinisialisasi';
    }
    return delta;
  }

  if (eventType === 'control_request') {
    const reqObj = (event.request as Record<string, unknown>) || {};
    const toolName =
      typeof reqObj.tool_name === 'string' ? reqObj.tool_name : 'Izin Tool';
    const input = (reqObj.input as Record<string, unknown>) || {};
    const commandOrPath =
      (typeof input.command === 'string' && input.command) ||
      extractTargetFile(input) ||
      JSON.stringify(input).slice(0, 120);

    delta.permissionRequest = {
      requestId:
        typeof event.request_id === 'string'
          ? event.request_id
          : `perm-${Date.now()}`,
      toolName,
      description: `Claude Code meminta izin untuk menjalankan ${toolName}`,
      commandOrPath,
    };
    delta.stageLabel = `Menunggu izin untuk ${toolName}`;
    return delta;
  }

  if (eventType === 'assistant') {
    const msg = (event.message as Record<string, unknown>) || {};
    if (typeof msg.model === 'string' && msg.model.trim()) {
      delta.runtimeModel = msg.model.trim();
    }
    const content = Array.isArray(msg.content) ? msg.content : [];

    for (const rawBlock of content) {
      if (!rawBlock || typeof rawBlock !== 'object') continue;
      const block = rawBlock as Record<string, unknown>;
      if (block.type === 'text' && typeof block.text === 'string') {
        delta.assistantTextChunks.push(block.text);
        delta.stageLabel = 'Menyusun respons';
      } else if (block.type === 'tool_use') {
        const toolName =
          typeof block.name === 'string' ? block.name : 'Tool';
        const input = (block.input as Record<string, unknown>) || undefined;
        const targetFile = extractTargetFile(input);
        const toolId =
          typeof block.id === 'string'
            ? block.id
            : `tool-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

        delta.toolStarts.push({
          id: toolId,
          toolName,
          targetFile,
          summary: summarizeToolInput(toolName, input),
          inputSummary: formatSafeInputSummary(input),
          status: 'running',
          timestamp,
        });

        const fileChange = extractFileChangeFromTool(toolId, toolName, input, timestamp);
        if (fileChange) {
          delta.fileChanges.push(fileChange);
        }

        if (targetFile) {
          delta.activeFile = targetFile;
        }
        delta.stageLabel = `Menjalankan ${toolName}${targetFile ? ` pada ${targetFile}` : ''}`;

        // Surface native subagents strictly when Claude CLI actually emits Task / Agent tool calls
        if (toolName === 'Task' || toolName === 'Agent') {
          const desc =
            typeof input?.description === 'string'
              ? input.description
              : typeof input?.subagent_type === 'string'
                ? input.subagent_type
                : 'Subagent bawaan Claude Code';
          delta.nativeSubagents.push({
            id: toolId,
            name:
              typeof input?.subagent_type === 'string'
                ? `Subagent: ${input.subagent_type}`
                : 'Subagent Bawaan',
            description: desc,
            status: 'running',
            startedAt: timestamp,
          });
        }
      }
    }
    return delta;
  }

  if (eventType === 'user') {
    const msg = (event.message as Record<string, unknown>) || {};
    const content = Array.isArray(msg.content) ? msg.content : [];
    for (const rawBlock of content) {
      if (!rawBlock || typeof rawBlock !== 'object') continue;
      const block = rawBlock as Record<string, unknown>;
      if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
        const resultText =
          typeof block.content === 'string'
            ? block.content.slice(0, 1200)
            : Array.isArray(block.content)
              ? block.content
                  .map((item) =>
                    typeof (item as Record<string, unknown>)?.text === 'string'
                      ? (item as Record<string, unknown>).text
                      : ''
                  )
                  .join('\n')
                  .slice(0, 1200)
              : undefined;

        delta.toolCompletions.push({
          id: block.tool_use_id,
          isError: Boolean(block.is_error),
          summary: block.is_error ? 'Tool mengembalikan error' : 'Selesai',
          resultText,
        });
      }
    }
    return delta;
  }

  if (eventType === 'result') {
    delta.isFinalResult = true;
    delta.stageLabel = event.is_error ? 'Selesai dengan error' : 'Selesai';
    if (typeof event.result === 'string' && event.result.trim()) {
      delta.resultText = event.result;
    }
    return delta;
  }

  return delta;
}

export interface ComputedPopupPosition {
  mode: 'anchored' | 'centered';
  top: number;
  left: number;
  maxHeight: number;
  placement: 'right' | 'left' | 'bottom' | 'top' | 'center';
}

function clampCoord(value: number, min: number, max: number): number {
  if (max <= min) return min;
  return Math.max(min, Math.min(value, max));
}

export function computePopupPosition(options: {
  anchorRect: PopupAnchorRect | null;
  viewportWidth: number;
  viewportHeight: number;
  popupWidth: number;
  popupHeight: number;
  margin?: number;
  gap?: number;
  mobileBreakpoint?: number;
}): ComputedPopupPosition {
  const margin = options.margin ?? 12;
  const gap = options.gap ?? 10;
  const mobileBreakpoint = options.mobileBreakpoint ?? 768;
  const vw = Math.max(240, options.viewportWidth);
  const vh = Math.max(240, options.viewportHeight);
  const maxHeight = Math.max(220, vh - margin * 2);
  const effectiveWidth = Math.min(options.popupWidth, vw - margin * 2);
  const effectiveHeight = Math.min(options.popupHeight, maxHeight);

  if (!options.anchorRect || vw < mobileBreakpoint) {
    return {
      mode: 'centered',
      placement: 'center',
      left: clampCoord(Math.round((vw - effectiveWidth) / 2), margin, vw - margin - effectiveWidth),
      top: clampCoord(Math.round((vh - effectiveHeight) / 2), margin, vh - margin - effectiveHeight),
      maxHeight,
    };
  }

  const a = options.anchorRect;
  const maxLeft = vw - margin - effectiveWidth;
  const maxTop = vh - margin - effectiveHeight;

  // 1. Try placing to the right of the clicked element
  if (a.right + gap + effectiveWidth <= vw - margin) {
    return {
      mode: 'anchored',
      placement: 'right',
      left: Math.round(a.right + gap),
      top: Math.round(clampCoord(a.top, margin, maxTop)),
      maxHeight,
    };
  }

  // 2. Try placing to the left of the clicked element
  if (a.left - gap - effectiveWidth >= margin) {
    return {
      mode: 'anchored',
      placement: 'left',
      left: Math.round(a.left - gap - effectiveWidth),
      top: Math.round(clampCoord(a.top, margin, maxTop)),
      maxHeight,
    };
  }

  // 3. Try placing below the clicked element
  if (a.bottom + gap + effectiveHeight <= vh - margin) {
    return {
      mode: 'anchored',
      placement: 'bottom',
      left: Math.round(clampCoord(a.left, margin, maxLeft)),
      top: Math.round(a.bottom + gap),
      maxHeight,
    };
  }

  // 4. Try placing above the clicked element
  if (a.top - gap - effectiveHeight >= margin) {
    return {
      mode: 'anchored',
      placement: 'top',
      left: Math.round(clampCoord(a.left, margin, maxLeft)),
      top: Math.round(a.top - gap - effectiveHeight),
      maxHeight,
    };
  }

  // 5. Tight viewport fallback: stay near the anchor edge with more space, clamped strictly inside viewport
  const spaceRight = vw - a.right;
  const spaceLeft = a.left;
  const preferredLeft =
    spaceRight >= spaceLeft ? a.right + gap : a.left - gap - effectiveWidth;

  return {
    mode: 'anchored',
    placement: spaceRight >= spaceLeft ? 'right' : 'left',
    left: Math.round(clampCoord(preferredLeft, margin, maxLeft)),
    top: Math.round(clampCoord(a.top, margin, maxTop)),
    maxHeight,
  };
}

