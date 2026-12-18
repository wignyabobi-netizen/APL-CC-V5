import type {
  AgentMapDocument,
  AppLanguage,
  ConversationSession,
  CustomAgentProfile,
  StudioSettings,
} from '../types/studio';
import { stripSecretsFromSettings } from './secretStorage';

export type BackupAppId = 'APL-CC-V4' | 'APL-CC-V3';

export interface StudioBackupBundle {
  schemaVersion: 1;
  app: BackupAppId;
  exportedAt: string;
  secretsExcluded: true;
  checksum?: string;
  language?: AppLanguage;
  settings?: StudioSettings;
  conversations?: ConversationSession[];
  customAgents?: CustomAgentProfile[];
  agentMapDoc?: AgentMapDocument;
}

export interface BackupRestorePreview {
  exportedAt: string;
  language?: AppLanguage;
  settingsIncluded: boolean;
  conversationCount: number;
  customAgentCount: number;
  hasAgentMap: boolean;
  secretsExcluded: boolean;
  checksumVerified: boolean;
}

function stableChecksumInput(bundle: Omit<StudioBackupBundle, 'checksum'>): string {
  const payload: Record<string, unknown> = {
    schemaVersion: bundle.schemaVersion,
    app: bundle.app,
    exportedAt: bundle.exportedAt,
    secretsExcluded: bundle.secretsExcluded,
  };
  if (bundle.language !== undefined) payload.language = bundle.language;
  if (bundle.settings !== undefined) payload.settings = stripSecretsFromSettings(bundle.settings);
  if (bundle.conversations !== undefined) payload.conversations = bundle.conversations;
  if (bundle.customAgents !== undefined) payload.customAgents = bundle.customAgents;
  if (bundle.agentMapDoc !== undefined) payload.agentMapDoc = bundle.agentMapDoc;
  return JSON.stringify(payload);
}

/**
 * Computes a deterministic 64-bit FNV-1a hex digest over the canonical backup payload
 * (without relying on async WebCrypto so it executes synchronously in browser & Node tests).
 */
export function computeBackupChecksum(bundle: Omit<StudioBackupBundle, 'checksum'>): string {
  const text = stableChecksumInput(bundle);
  let h1 = 0xcbf29ce484222325n;
  let h2 = 0x9e3779b97f4a7c15n;
  const fnvPrime = 0x100000001b3n;
  const mask64 = 0xffffffffffffffffn;
  for (let i = 0; i < text.length; i += 1) {
    const code = BigInt(text.charCodeAt(i));
    h1 ^= code;
    h1 = (h1 * fnvPrime) & mask64;
    h2 ^= (code + BigInt(i)) & mask64;
    h2 = (h2 * fnvPrime) & mask64;
  }
  return `fnv1a64:${h1.toString(16).padStart(16, '0')}${h2.toString(16).padStart(16, '0')}`;
}

export function buildStudioBackupBundle(input: {
  settings?: StudioSettings;
  conversations?: ConversationSession[];
  customAgents?: CustomAgentProfile[];
  agentMapDoc?: AgentMapDocument;
  language?: AppLanguage;
}): StudioBackupBundle {
  const unsigned: Omit<StudioBackupBundle, 'checksum'> = {
    schemaVersion: 1,
    app: 'APL-CC-V4',
    exportedAt: new Date().toISOString(),
    secretsExcluded: true,
    ...(input.language ? { language: input.language } : {}),
    ...(input.settings ? { settings: stripSecretsFromSettings(input.settings) } : {}),
    ...(input.conversations ? { conversations: input.conversations } : {}),
    ...(input.customAgents ? { customAgents: input.customAgents } : {}),
    ...(input.agentMapDoc ? { agentMapDoc: input.agentMapDoc } : {}),
  };
  return {
    ...unsigned,
    checksum: computeBackupChecksum(unsigned),
  };
}

export function parseStudioBackupBundle(
  rawJson: string
): { ok: true; bundle: StudioBackupBundle; checksumVerified: boolean } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Format backup tidak valid.' };
    }
    const appHeader = parsed.app;
    if (parsed.schemaVersion !== 1 || (appHeader !== 'APL-CC-V4' && appHeader !== 'APL-CC-V3')) {
      return { ok: false, error: 'Versi atau header file backup tidak dikenali.' };
    }
    const bundle: StudioBackupBundle = {
      schemaVersion: 1,
      app: appHeader,
      exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
      secretsExcluded: true,
    };
    if (parsed.language === 'id' || parsed.language === 'en') {
      bundle.language = parsed.language;
    }
    if (parsed.settings && typeof parsed.settings === 'object' && !Array.isArray(parsed.settings)) {
      bundle.settings = stripSecretsFromSettings(parsed.settings as StudioSettings);
    }
    if (Array.isArray(parsed.conversations)) {
      bundle.conversations = parsed.conversations.filter(
        (c): c is ConversationSession =>
          Boolean(c && typeof c === 'object' && typeof (c as ConversationSession).id === 'string')
      );
    }
    if (Array.isArray(parsed.customAgents)) {
      bundle.customAgents = parsed.customAgents.filter(
        (a): a is CustomAgentProfile =>
          Boolean(a && typeof a === 'object' && typeof (a as CustomAgentProfile).name === 'string')
      );
    }
    if (
      parsed.agentMapDoc &&
      typeof parsed.agentMapDoc === 'object' &&
      !Array.isArray(parsed.agentMapDoc) &&
      (parsed.agentMapDoc as AgentMapDocument).nodes &&
      Array.isArray((parsed.agentMapDoc as AgentMapDocument).connections)
    ) {
      bundle.agentMapDoc = parsed.agentMapDoc as AgentMapDocument;
    }

    let checksumVerified = false;
    if (typeof parsed.checksum === 'string' && parsed.checksum.trim()) {
      const rawSettings = parsed.settings as Record<string, unknown> | undefined;
      if (
        rawSettings &&
        ((typeof rawSettings.bridgeToken === 'string' && rawSettings.bridgeToken.length > 0) ||
          (typeof rawSettings.freeLlmApiKey === 'string' && rawSettings.freeLlmApiKey.length > 0))
      ) {
        return {
          ok: false,
          error: 'File backup yang terverifikasi checksum tidak boleh dimodifikasi dengan field secret.',
        };
      }
      const expected = computeBackupChecksum({
        schemaVersion: 1,
        app: appHeader,
        exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : bundle.exportedAt,
        secretsExcluded: true,
        ...(parsed.language === 'id' || parsed.language === 'en' ? { language: parsed.language } : {}),
        ...(parsed.settings && typeof parsed.settings === 'object' && !Array.isArray(parsed.settings)
          ? { settings: parsed.settings as StudioSettings }
          : {}),
        ...(Array.isArray(parsed.conversations)
          ? { conversations: parsed.conversations as ConversationSession[] }
          : {}),
        ...(Array.isArray(parsed.customAgents)
          ? { customAgents: parsed.customAgents as CustomAgentProfile[] }
          : {}),
        ...(bundle.agentMapDoc ? { agentMapDoc: parsed.agentMapDoc as AgentMapDocument } : {}),
      });
      if (parsed.checksum.trim() !== expected) {
        return {
          ok: false,
          error: 'Checksum file backup tidak cocok. File mungkin rusak atau telah diubah secara tidak sah.',
        };
      }
      bundle.checksum = parsed.checksum.trim();
      checksumVerified = true;
    }

    return { ok: true, bundle, checksumVerified };
  } catch {
    return { ok: false, error: 'File JSON backup rusak atau tidak dapat dibaca.' };
  }
}

export function summarizeBackupBundle(
  bundle: StudioBackupBundle,
  checksumVerified = Boolean(bundle.checksum)
): BackupRestorePreview {
  return {
    exportedAt: bundle.exportedAt,
    language: bundle.language,
    settingsIncluded: Boolean(bundle.settings),
    conversationCount: Array.isArray(bundle.conversations) ? bundle.conversations.length : 0,
    customAgentCount: Array.isArray(bundle.customAgents) ? bundle.customAgents.length : 0,
    hasAgentMap: Boolean(bundle.agentMapDoc),
    secretsExcluded: bundle.secretsExcluded === true,
    checksumVerified,
  };
}

export function formatConversationAsMarkdown(conv: ConversationSession): string {
  const lines: string[] = [
    `# ${conv.title || 'Chat'}`,
    '',
    `- **ID:** \`${conv.id}\``,
    `- **Created:** ${conv.createdAt}`,
    ...(conv.claudeSessionId ? [`- **Claude Session:** \`${conv.claudeSessionId}\``] : []),
    ...(conv.requestedAgentName ? [`- **Agent:** \`@${conv.requestedAgentName}\``] : []),
    '',
    '---',
    '',
  ];

  for (const msg of conv.messages) {
    const roleLabel =
      msg.role === 'user' ? 'User' : msg.role === 'assistant' ? 'Claude' : 'System';
    lines.push(`## ${roleLabel} (${msg.timestamp})${msg.isError ? ' — Error' : ''}`);
    lines.push('');
    if (msg.attachments && msg.attachments.length > 0) {
      lines.push(
        `> Attachments: ${msg.attachments.map((a) => `${a.name} (${a.size} B)`).join(', ')}`
      );
      lines.push('');
    }
    if (msg.content) {
      lines.push(msg.content);
      lines.push('');
    }
    if (msg.codeBlock && msg.codeBlock.code) {
      if (msg.codeBlock.filePath) {
        lines.push(`*${msg.codeBlock.filePath}*`);
      }
      lines.push(`\`\`\`${msg.codeBlock.language || ''}`);
      lines.push(msg.codeBlock.code);
      lines.push('```');
      lines.push('');
    }
  }

  return lines.join('\n');
}

export function triggerTextDownload(filename: string, content: string, mimeType = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
