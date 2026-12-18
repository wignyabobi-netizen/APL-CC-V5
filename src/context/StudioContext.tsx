import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  DEFAULT_SETTINGS,
  OPTIONAL_AGENT_PRESETS,
  WORKSPACES,
} from '../data/mockStudioData';
import {
  AgentMapDocument,
  AgentMapSaveStatus,
  AppLanguage,
  BridgeCapabilities,
  BridgeDiagnosticsReport,
  BridgeStatus,
  ChatAttachmentMeta,
  ChatMessage,
  ClaudeRuntimeStatus,
  CliModelDiscoveryState,
  ConversationSession,
  CustomAgentProfile,
  EffortLevel,
  FileChangeRecord,
  FreeLlmGatewayStatus,
  LocalMcpServerItem,
  LocalPluginItem,
  LocalSkillItem,
  McpTestResult,
  NavTab,
  OnlineMcpResult,
  OnlinePluginResult,
  OnlineSkillResult,
  PermissionMode,
  PopupAnchorRect,
  ProviderCompatibility,
  RightInspectorTarget,
  RuntimeTeammateTrace,
  StudioSettings,
  WorkflowConnection,
  WorkflowExecutionPlan,
  WorkflowRunState,
  WorkspaceItem,
} from '../types/studio';
import type { AsyncButtonState } from '../components/ui/MotionButton';
import type { ToastTone } from '../components/ui/motionSystem';
import {
  formatLocaleTime,
  formatLocaleTimeWithSeconds,
  formatTemplate,
  getDictionary,
  loadSavedLanguage,
  saveLanguagePreference,
  type TranslationDictionary,
} from '../i18n';
import {
  ComposerDraftMap,
  loadPersistedComposerDrafts,
  savePersistedComposerDrafts,
  setComposerDraftValue,
} from '../utils/composerHelpers';
import {
  clearPersistedSecrets,
  extractLegacySecrets,
  getSecretStorageMode,
  loadPersistedSecret,
  savePersistedSecret,
  stripSecretsFromSettings,
  type SecretStorageMode,
} from '../utils/secretStorage';
import {
  applyRemoteAgentMapDocument,
  beginAgentMapFlush,
  completeAgentMapFlushConflict,
  completeAgentMapFlushFailure,
  completeAgentMapFlushSuccess,
  createInitialAgentMapSyncState,
  markLocalAgentMapEdit,
  shouldScheduleFollowUpFlush,
  type AgentMapSyncState,
} from '../utils/agentMapSync';
import {
  buildStudioBackupBundle,
  formatConversationAsMarkdown,
  parseStudioBackupBundle,
  triggerTextDownload,
} from '../utils/backupHelpers';
import { getDesktopApi } from '../types/desktop';
import {
  agentNodeId,
  buildMultiAgentClipboardBundle,
  buildSessionWorkspaceGraph,
  buildSingleAgentClipboardBundle,
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  findNonOverlappingPasteOrigin,
  generateUniqueAgentSlug,
  GraphRect,
  parseClipboardAgentBundle,
  remapAgentIdInWorkspaces,
  sanitizeAgentForJsonExport,
  snapToGrid,
} from '../utils/agentGraph';
import {
  applyWorkflowStepFailure,
  approveWorkflowReviewGate,
  buildStepExecutionPrompt,
  compileWorkflowExecutionPlan,
  computeWorkflowRunStatus,
  createInitialWorkflowRunState,
  evaluateReadyWorkflowSteps,
  rejectWorkflowReviewGate,
  retryFailedWorkflowStepState,
  sanitizeWorkflowRunConversationId,
} from '../utils/workflowEngine';
import {
  computeConversationRemoval,
  parseStoredConversations,
  persistConversationRemovalAtomic,
  pruneAgentMapForConversation,
  resolveActiveConversationId,
} from '../utils/conversationHelpers';
import {
  classifyProviderProbe,
  extractAgentMention,
  getNextChatTitle,
  isValidHttpUrl,
  normalizeEndpointUrl,
  parseClaudeNdjsonEvent,
  sanitizeAgentSlug,
} from '../utils/studioHelpers';

const STORAGE_KEY_SETTINGS = 'claude_code_studio_settings_v2';
const STORAGE_KEY_CONVERSATIONS = 'claude_code_conversations_v2';
const STORAGE_KEY_ACTIVE_CONV = 'claude_code_active_conv_v2';
const STORAGE_KEY_AGENTS = 'claude_code_custom_agents_v2';
const STORAGE_KEY_SIDEBAR_COLLAPSED = 'apl_cc_sidebar_collapsed_v1';
const STORAGE_KEY_AGENT_MAP = 'apl_cc_agent_map_local_v1';
const STORAGE_KEY_AGENT_MAP_DIRTY = 'apl_cc_agent_map_dirty_v1';
const STORAGE_KEY_ONBOARDING_DONE = 'apl_cc_onboarding_done_v1';

function loadInitialAgentMapDirty(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY_AGENT_MAP_DIRTY) === '1';
  } catch {
    return false;
  }
}

const DEFAULT_AGENT_MAP_DOC: AgentMapDocument = {
  schemaVersion: 1,
  version: 0,
  updatedAt: new Date().toISOString(),
  updatedBy: 'init',
  nodes: {},
  connections: [],
};

function loadInitialAgentMap(): AgentMapDocument {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_AGENT_MAP);
    if (!raw) return DEFAULT_AGENT_MAP_DOC;
    const parsed = JSON.parse(raw) as Partial<AgentMapDocument>;
    if (parsed && typeof parsed === 'object' && parsed.nodes && Array.isArray(parsed.connections)) {
      return {
        schemaVersion: 1,
        version: typeof parsed.version === 'number' ? parsed.version : 0,
        updatedAt: parsed.updatedAt || new Date().toISOString(),
        updatedBy: parsed.updatedBy === 'claude-code' || parsed.updatedBy === 'ui' ? parsed.updatedBy : 'init',
        ...(parsed.viewport ? { viewport: parsed.viewport } : {}),
        ...(parsed.overviewViewport ? { overviewViewport: parsed.overviewViewport } : {}),
        nodes: parsed.nodes,
        connections: parsed.connections,
        ...(parsed.workspaces && typeof parsed.workspaces === 'object'
          ? { workspaces: parsed.workspaces }
          : {}),
      };
    }
  } catch {
    // ignore
  }
  return DEFAULT_AGENT_MAP_DOC;
}

const INTERACTIVE_MODE_CYCLE: PermissionMode[] = [
  'default',
  'acceptEdits',
  'plan',
  'auto',
];

function createEmptyConversation(
  id: string,
  title: string,
  projectId: string
): ConversationSession {
  const nowTime = new Date().toTimeString().slice(0, 8);
  return {
    id,
    title,
    projectId,
    claudeSessionId: null,
    requestedAgentName: null,
    createdAt: nowTime,
    updatedAt: 'Siap',
    messages: [],
    toolTrace: [],
    fileChanges: [],
    nativeSubagents: [],
    currentStage: 'Siaga · Siap menerima prompt',
    activeFile: null,
    runtimeStatus: 'disconnected',
    pendingPermission: null,
  };
}

function loadInitialConversations(): ConversationSession[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_CONVERSATIONS);
    return parseStoredConversations(raw, WORKSPACES[0].id);
  } catch {
    return [];
  }
}

function loadInitialActiveConversationId(list: ConversationSession[]): string | null {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY_ACTIVE_CONV);
    return resolveActiveConversationId(list, saved);
  } catch {
    return resolveActiveConversationId(list, null);
  }
}

function loadInitialSettings(): {
  settings: StudioSettings;
  legacySecrets: { bridgeToken: string; freeLlmApiKey: string; hadLegacySecrets: boolean };
} {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_SETTINGS);
    if (!raw) {
      return {
        settings: DEFAULT_SETTINGS,
        legacySecrets: { bridgeToken: '', freeLlmApiKey: '', hadLegacySecrets: false },
      };
    }
    const parsed = JSON.parse(raw) as Partial<StudioSettings>;
    const legacySecrets = extractLegacySecrets(parsed);
    const merged: StudioSettings = {
      ...DEFAULT_SETTINGS,
      ...parsed,
      localBridgeUrl: parsed.localBridgeUrl || DEFAULT_SETTINGS.localBridgeUrl,
      // Keep any migrated legacy secret in React memory for the active session only;
      // the scrubbed settings object is written back without plaintext secrets.
      bridgeToken: legacySecrets.bridgeToken,
      freeLlmApiUrl: parsed.freeLlmApiUrl || DEFAULT_SETTINGS.freeLlmApiUrl,
      freeLlmApiKey: legacySecrets.freeLlmApiKey,
      freeLlmAppPath: typeof parsed.freeLlmAppPath === 'string' ? parsed.freeLlmAppPath : '',
      primaryModel: typeof parsed.primaryModel === 'string' ? parsed.primaryModel : '',
      customWorkspacePath:
        typeof parsed.customWorkspacePath === 'string' ? parsed.customWorkspacePath : '',
      permissionRules: {
        allow: Array.isArray(parsed.permissionRules?.allow)
          ? parsed.permissionRules.allow
          : DEFAULT_SETTINGS.permissionRules.allow,
        ask: Array.isArray(parsed.permissionRules?.ask)
          ? parsed.permissionRules.ask
          : DEFAULT_SETTINGS.permissionRules.ask,
        deny: Array.isArray(parsed.permissionRules?.deny)
          ? parsed.permissionRules.deny
          : DEFAULT_SETTINGS.permissionRules.deny,
      },
    };
    if (legacySecrets.hadLegacySecrets) {
      try {
        window.localStorage.setItem(
          STORAGE_KEY_SETTINGS,
          JSON.stringify(stripSecretsFromSettings(merged))
        );
      } catch {
        // Ignore storage errors
      }
    }
    return { settings: merged, legacySecrets };
  } catch {
    return {
      settings: DEFAULT_SETTINGS,
      legacySecrets: { bridgeToken: '', freeLlmApiKey: '', hadLegacySecrets: false },
    };
  }
}

function loadInitialAgents(): CustomAgentProfile[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_AGENTS);
    if (raw === null) return OPTIONAL_AGENT_PRESETS;
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed as CustomAgentProfile[];
    }
  } catch {
    // Ignore malformed storage and fall back to default presets
  }
  return OPTIONAL_AGENT_PRESETS;
}

function loadInitialSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY_SIDEBAR_COLLAPSED) === '1';
  } catch {
    return false;
  }
}

export interface ConfirmDialogRequest {
  title: string;
  message: React.ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
}

export interface StudioContextValue {
  // Bilingual localization ('id' | 'en')
  language: AppLanguage;
  setLanguage: (lang: AppLanguage) => void;
  t: TranslationDictionary;
  tf: (template: string, vars?: Record<string, string | number>) => string;
  formatTime: (dateInput?: string | number | Date) => string;
  formatTimeSeconds: (dateInput?: string | number | Date) => string;

  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  sidebarCollapsed: boolean;
  toggleSidebarCollapsed: () => void;
  inspectorTarget: RightInspectorTarget;
  inspectorAnchorRect: PopupAnchorRect | null;
  setInspectorTarget: (
    target: RightInspectorTarget,
    sourceEl?: HTMLElement | null,
    anchorEl?: HTMLElement | null
  ) => void;
  closeInspector: () => void;
  workspaces: WorkspaceItem[];
  activeWorkspace: WorkspaceItem;
  selectWorkspace: (ws: WorkspaceItem) => void;
  effectiveWorkspacePath: string;
  // Single-session conversations
  conversations: ConversationSession[];
  activeConversationId: string | null;
  activeConversation: ConversationSession | undefined;
  startNewChatDraft: () => void;
  createConversation: (options?: {
    silent?: boolean;
    initialTitle?: string;
    stayOnTab?: boolean;
    requestedAgentName?: string | null;
  }) => ConversationSession;
  selectConversation: (convId: string) => void;
  renameConversation: (convId: string, newTitle: string) => void;
  deleteConversation: (convId: string) => void;
  clearConversationContext: (convId: string) => void;
  setConversationRequestedAgent: (convId: string, agentName: string | null) => void;
  subscribeComposerDrafts: (listener: () => void) => () => void;
  getComposerDraftsSnapshot: () => ComposerDraftMap;
  setComposerDraft: (sessionKey: string, value: string) => void;
  // Execution & Bridge controls
  sendPromptToClaude: (
    convId: string,
    prompt: string,
    options?: {
      overrideConv?: ConversationSession;
      displayContent?: string;
      attachments?: ChatAttachmentMeta[];
      replaceErrorMessageId?: string;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  retryFailedMessage: (convId: string, errorMessageId: string) => Promise<{ ok: boolean; error?: string }>;
  submitDraftPrompt: (
    prompt: string,
    options?: {
      requestedAgentName?: string | null;
      displayContent?: string;
      attachments?: ChatAttachmentMeta[];
    }
  ) => Promise<{ ok: boolean; error?: string; conversation?: ConversationSession }>;
  stopActiveRun: (convId: string) => Promise<void>;
  respondToPermission: (convId: string, requestId: string, allow: boolean) => Promise<void>;
  // Interactive Agent Teams PTY controls
  startInteractiveAgentTeamsSession: (
    convId: string,
    initialPrompt?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  sendInteractiveInput: (convId: string, input: string, appendEnter?: boolean) => Promise<boolean>;
  resizeInteractiveTerminal: (convId: string, cols: number, rows: number) => Promise<void>;
  // Agent Map Workflow Execution Engine
  workflowRuns: Record<string, WorkflowRunState>;
  compileSessionWorkflow: (sessionId: string) => WorkflowExecutionPlan;
  startWorkflowRun: (sessionId: string, rootGoal?: string) => Promise<{ ok: boolean; error?: string }>;
  approveWorkflowGate: (sessionId: string, nodeId: string) => Promise<void>;
  rejectWorkflowGate: (sessionId: string, nodeId: string) => void;
  retryWorkflowStep: (sessionId: string, nodeId: string) => Promise<void>;
  stopWorkflowRun: (sessionId: string) => Promise<void>;
  respondToWorkflowStepPermission: (
    sessionId: string,
    nodeId: string,
    requestId: string,
    allow: boolean
  ) => Promise<void>;
  // Custom Agents (Optional profiles)
  customAgents: CustomAgentProfile[];
  agentsSyncing: boolean;
  refreshAgents: () => Promise<void>;
  saveAgentProfile: (agent: CustomAgentProfile) => Promise<boolean>;
  deleteAgentProfile: (agent: CustomAgentProfile) => Promise<void>;
  toggleAgentEnabled: (agent: CustomAgentProfile) => Promise<void>;
  importAgentsJson: (jsonText: string) => { imported: number; error?: string };
  exportAgentsJson: (agentIds?: string[]) => string;
  // Shared Agent Graph Editor state & actions
  agentMapDoc: AgentMapDocument;
  agentMapSyncing: boolean;
  agentMapSaveStatus: AgentMapSaveStatus;
  agentMapError: string | null;
  agentMapConflict: AgentMapDocument | null;
  agentMapCanUndo: boolean;
  agentMapCanRedo: boolean;
  agentMapConnectIntentNodeId: string | null;
  setAgentMapConnectIntentNodeId: (nodeId: string | null) => void;
  refreshAgentMap: () => Promise<void>;
  commitAgentMapChange: (
    updater: (prev: AgentMapDocument) => AgentMapDocument,
    options?: {
      force?: boolean;
      pushUndo?: boolean;
      historyGroupKey?: string;
      agentsBeforeSnapshot?: CustomAgentProfile[];
    }
  ) => Promise<void>;
  saveAgentMapExplicit: () => Promise<boolean>;
  attachAgentToWorkspace: (
    sessionId: string,
    agentId: string,
    pos?: { x: number; y: number }
  ) => Promise<void>;
  resolveAgentMapConflict: (mode: 'reload' | 'overwrite') => Promise<void>;
  undoAgentMap: () => Promise<void>;
  redoAgentMap: () => Promise<void>;
  copySingleAgentToClipboard: (agent: CustomAgentProfile) => Promise<void>;
  copySelectedAgentsToClipboard: (
    agentIds: string[],
    selectedNodeIds: string[],
    sessionId?: string | null
  ) => Promise<boolean>;
  cutSelectedNodes: (
    agentIds: string[],
    selectedNodeIds: string[],
    sessionId?: string | null
  ) => Promise<void>;
  pasteAgentsFromClipboard: (
    explicitJson?: string,
    targetPos?: { x: number; y: number },
    sessionId?: string | null
  ) => Promise<CustomAgentProfile[]>;
  duplicateSelectedAgents: (
    agentIds: string[],
    sessionId?: string | null
  ) => Promise<CustomAgentProfile[]>;
  deleteSelectedGraphNodes: (
    agentIds: string[],
    nodeIds: string[],
    sessionId?: string | null
  ) => Promise<void>;
  // Settings & Claude Code CLI configuration
  settings: StudioSettings;
  updateSettings: (next: StudioSettings) => void;
  resetSettings: () => void;
  selectPermissionMode: (mode: PermissionMode) => void;
  selectEffortLevel: (effort: EffortLevel) => void;
  selectPrimaryModel: (model: string, allowCustomCliFlag?: boolean) => Promise<void>;
  toggleBareMode: () => void;
  // Native CLI Model Sync
  cliModelState: CliModelDiscoveryState;
  refreshCliModels: () => Promise<void>;
  // Local Bridge & CLI Runtime Status
  bridgeStatus: BridgeStatus;
  bridgeAuthError: boolean;
  bridgeCheckState: AsyncButtonState;
  bridgeError: string | null;
  claudeCliAvailable: boolean;
  claudeCliVersion: string | null;
  claudeCliError: string | null;
  claudeCliPath: string | null;
  claudeCliAuthConfigured: boolean | null;
  bridgeCapabilities: BridgeCapabilities | null;
  lastBridgeCheckAt: string | null;
  diagnosticsReport: BridgeDiagnosticsReport | null;
  diagnosticsLoading: boolean;
  refreshDiagnostics: () => Promise<BridgeDiagnosticsReport | null>;
  downloadRedactedLogs: () => Promise<boolean>;
  secretStorageMode: SecretStorageMode;
  testLocalBridge: (urlOverride?: string, tokenOverride?: string) => Promise<boolean>;
  // Desktop Modals & Data Management
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  diagnosticsModalOpen: boolean;
  setDiagnosticsModalOpen: (open: boolean) => void;
  aboutModalOpen: boolean;
  setAboutModalOpen: (open: boolean) => void;
  dismissOnboarding: () => void;
  exportBackupJson: (settingsOnly?: boolean) => void;
  importBackupJson: (rawJson: string) => { ok: boolean; error?: string };
  exportConversationMarkdown: (convId?: string | null) => void;
  // FreeLLMAPI Gateway Compatibility Evaluation + Live Status + Desktop Launcher
  providerCompatibility: ProviderCompatibility;
  providerCheckState: AsyncButtonState;
  providerEvaluationMessage: string | null;
  freeLlmModalOpen: boolean;
  setFreeLlmModalOpen: (open: boolean) => void;
  saveFreeLlmConfig: (url: string, apiKey: string) => void;
  evaluateFreeLlmApi: (urlOverride?: string, keyOverride?: string) => Promise<boolean>;
  freeLlmGatewayStatus: FreeLlmGatewayStatus;
  refreshFreeLlmGatewayStatus: () => Promise<void>;
  openFreeLlmApp: () => Promise<void>;
  // Online & Local Skills
  onlineSkills: OnlineSkillResult[];
  skillsLoading: boolean;
  skillsLoadingMore: boolean;
  skillsError: string | null;
  skillsPage: number;
  skillsHasMore: boolean;
  skillsFetchedAt: string | null;
  skillsCached: boolean;
  fetchOnlineSkills: (query?: string, page?: number, refresh?: boolean) => Promise<void>;
  localSkills: LocalSkillItem[];
  localSkillsLoading: boolean;
  refreshLocalSkills: () => Promise<void>;
  installOnlineSkill: (skill: OnlineSkillResult, scope?: 'project' | 'user') => Promise<{ ok: boolean; message: string }>;
  toggleLocalSkill: (skill: LocalSkillItem) => Promise<void>;
  uninstallLocalSkill: (skill: LocalSkillItem) => Promise<void>;
  // Online & Local Plugins
  onlinePlugins: OnlinePluginResult[];
  pluginsLoading: boolean;
  pluginsLoadingMore: boolean;
  pluginsError: string | null;
  pluginsPage: number;
  pluginsHasMore: boolean;
  pluginsFetchedAt: string | null;
  pluginsCached: boolean;
  fetchOnlinePlugins: (query?: string, category?: string, page?: number, refresh?: boolean) => Promise<void>;
  localPlugins: LocalPluginItem[];
  localPluginsLoading: boolean;
  pluginsCliSupported: boolean;
  pluginsCliOutput: string;
  refreshLocalPlugins: () => Promise<void>;
  runPluginAction: (
    action: 'install' | 'uninstall' | 'update' | 'enable' | 'disable' | 'marketplace-add',
    target: string,
    approvedMarketplace?: boolean
  ) => Promise<{ ok: boolean; message: string }>;
  // Online & Local MCP
  onlineMcpServers: OnlineMcpResult[];
  mcpLoading: boolean;
  mcpLoadingMore: boolean;
  mcpError: string | null;
  mcpNextCursor: string | null;
  mcpFetchedAt: string | null;
  mcpCached: boolean;
  fetchOnlineMcp: (query?: string, transport?: string, cursor?: string, refresh?: boolean) => Promise<void>;
  localMcpServers: LocalMcpServerItem[];
  localMcpLoading: boolean;
  mcpCliOutput: string;
  mcpTestResults: Record<string, McpTestResult>;
  refreshLocalMcp: () => Promise<void>;
  saveMcpServer: (payload: {
    name: string;
    transport: 'stdio' | 'http' | 'sse';
    command?: string;
    args?: string[];
    env?: Record<string, string>;
    url?: string;
    headers?: Record<string, string>;
  }) => Promise<{ ok: boolean; message: string }>;
  toggleMcpServer: (name: string) => Promise<void>;
  deleteMcpServer: (name: string) => Promise<void>;
  testMcpServer: (name: string) => Promise<McpTestResult>;
  // Confirmation Dialog
  confirmDialog: ConfirmDialogRequest | null;
  requestConfirmation: (req: ConfirmDialogRequest) => void;
  closeConfirmation: () => void;
  // Toast
  toastMessage: string | null;
  toastTone: ToastTone;
  toastKey: number;
  showToast: (msg: string, tone?: ToastTone) => void;
}

const StudioContext = createContext<StudioContextValue | null>(null);

export const StudioProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [language, setLanguageState] = useState<AppLanguage>(loadSavedLanguage);
  const t = getDictionary(language);
  const languageRef = useRef<AppLanguage>(language);
  languageRef.current = language;
  const tRef = useRef<TranslationDictionary>(t);
  tRef.current = t;
  const tf = useCallback(
    (template: string, vars?: Record<string, string | number>) => formatTemplate(template, vars),
    []
  );
  const formatTime = useCallback(
    (dateInput?: string | number | Date) => formatLocaleTime(language, dateInput),
    [language]
  );
  const formatTimeSeconds = useCallback(
    (dateInput?: string | number | Date) => formatLocaleTimeWithSeconds(language, dateInput),
    [language]
  );

  const [activeTab, setActiveTab] = useState<NavTab>('chat');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    loadInitialSidebarCollapsed
  );
  const [inspectorTarget, setInspectorTargetState] =
    useState<RightInspectorTarget>(null);
  const [inspectorAnchorRect, setInspectorAnchorRect] =
    useState<PopupAnchorRect | null>(null);
  const inspectorTriggerRef = useRef<HTMLElement | null>(null);
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceItem>(WORKSPACES[0]);
  const [initialConversations] = useState<ConversationSession[]>(loadInitialConversations);
  const [conversations, setConversations] =
    useState<ConversationSession[]>(initialConversations);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(() =>
    loadInitialActiveConversationId(initialConversations)
  );
  const [customAgents, setCustomAgents] =
    useState<CustomAgentProfile[]>(loadInitialAgents);
  const [agentsSyncing, setAgentsSyncing] = useState(false);

  // Shared Agent Map Document & Real Undo/Redo Stacks
  const [agentMapDoc, setAgentMapDoc] = useState<AgentMapDocument>(loadInitialAgentMap);
  const [agentMapSyncing, setAgentMapSyncing] = useState(false);
  const [agentMapSaveStatus, setAgentMapSaveStatus] = useState<AgentMapSaveStatus>(() =>
    loadInitialAgentMapDirty() ? 'pending-sync' : 'saved'
  );
  const [agentMapError, setAgentMapError] = useState<string | null>(null);
  const [agentMapConflict, setAgentMapConflict] = useState<AgentMapDocument | null>(null);
  const [agentMapUndoStack, setAgentMapUndoStack] = useState<
    Array<{ doc: AgentMapDocument; agents: CustomAgentProfile[] }>
  >([]);
  const [agentMapRedoStack, setAgentMapRedoStack] = useState<
    Array<{ doc: AgentMapDocument; agents: CustomAgentProfile[] }>
  >([]);
  const [workflowRuns, setWorkflowRuns] = useState<Record<string, WorkflowRunState>>({});
  const workflowRunsRef = useRef<Record<string, WorkflowRunState>>({});
  workflowRunsRef.current = workflowRuns;
  const workflowStepEsRef = useRef<Map<string, EventSource>>(new Map());
  const workflowStepAttemptsRef = useRef<Map<string, number>>(new Map());
  const launchWorkflowStepRef = useRef<
    ((sessionId: string, run: WorkflowRunState, nodeId: string) => Promise<void>) | null
  >(null);
  const agentMapUndoStackRef = useRef(agentMapUndoStack);
  agentMapUndoStackRef.current = agentMapUndoStack;
  const agentMapRedoStackRef = useRef(agentMapRedoStack);
  agentMapRedoStackRef.current = agentMapRedoStack;
  const lastHistoryGroupRef = useRef<{ key: string; ts: number } | null>(null);
  const [agentMapConnectIntentNodeId, setAgentMapConnectIntentNodeId] = useState<string | null>(null);
  const internalClipboardRef = useRef<string | null>(null);

  // Always-fresh refs to eliminate stale-closure overwrites & delete/send races
  const conversationsRef = useRef<ConversationSession[]>(conversations);
  conversationsRef.current = conversations;
  const activeConversationIdRef = useRef<string | null>(activeConversationId);
  activeConversationIdRef.current = activeConversationId;
  const customAgentsRef = useRef<CustomAgentProfile[]>(customAgents);
  customAgentsRef.current = customAgents;
  const agentMapDocRef = useRef<AgentMapDocument>(agentMapDoc);
  agentMapDocRef.current = agentMapDoc;
  const agentMapSyncRef = useRef<AgentMapSyncState>(
    createInitialAgentMapSyncState(agentMapDoc.version, loadInitialAgentMapDirty())
  );
  const agentMapForcePendingRef = useRef(false);
  const inspectorTargetRef = useRef<RightInspectorTarget>(inspectorTarget);
  inspectorTargetRef.current = inspectorTarget;
  const deletedConversationIdsRef = useRef<Set<string>>(new Set());
  const sendAbortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const inFlightSendKeysRef = useRef<Set<string>>(new Set());
  const composerDraftsRef = useRef<ComposerDraftMap>(
    loadPersistedComposerDrafts(typeof window !== 'undefined' ? window.localStorage : null)
  );
  const composerDraftListenersRef = useRef<Set<() => void>>(new Set());
  const draftPersistTimerRef = useRef<number | null>(null);

  const flushComposerDraftsToStorage = useCallback(() => {
    if (draftPersistTimerRef.current !== null) {
      window.clearTimeout(draftPersistTimerRef.current);
      draftPersistTimerRef.current = null;
    }
    if (typeof window !== 'undefined') {
      savePersistedComposerDrafts(window.localStorage, composerDraftsRef.current);
    }
  }, []);

  useEffect(() => {
    const onBeforeUnload = () => {
      flushComposerDraftsToStorage();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      flushComposerDraftsToStorage();
    };
  }, [flushComposerDraftsToStorage]);

  const subscribeComposerDrafts = useCallback((listener: () => void) => {
    composerDraftListenersRef.current.add(listener);
    return () => {
      composerDraftListenersRef.current.delete(listener);
    };
  }, []);

  const getComposerDraftsSnapshot = useCallback(() => composerDraftsRef.current, []);

  const setComposerDraft = useCallback(
    (sessionKey: string, value: string) => {
      const next = setComposerDraftValue(composerDraftsRef.current, sessionKey, value);
      if (next === composerDraftsRef.current) return;
      composerDraftsRef.current = next;
      composerDraftListenersRef.current.forEach((listener) => listener());
      if (value.length === 0) {
        flushComposerDraftsToStorage();
      } else {
        if (draftPersistTimerRef.current !== null) {
          window.clearTimeout(draftPersistTimerRef.current);
        }
        draftPersistTimerRef.current = window.setTimeout(() => {
          flushComposerDraftsToStorage();
        }, 220);
      }
    },
    [flushComposerDraftsToStorage]
  );
  const commitAgentMapChangeRef = useRef<
    | ((
        updater: (prev: AgentMapDocument) => AgentMapDocument,
        options?: {
          force?: boolean;
          pushUndo?: boolean;
          historyGroupKey?: string;
          agentsBeforeSnapshot?: CustomAgentProfile[];
        }
      ) => Promise<void>)
    | null
  >(null);

  const [initialSettingsBundle] = useState(loadInitialSettings);
  const [settings, setSettings] = useState<StudioSettings>(initialSettingsBundle.settings);
  const settingsRef = useRef<StudioSettings>(settings);
  settingsRef.current = settings;
  const secretStorageMode: SecretStorageMode = getSecretStorageMode();

  // Local Bridge & Claude CLI State
  const [bridgeStatus, setBridgeStatus] = useState<BridgeStatus>('untested');
  const bridgeStatusRef = useRef<BridgeStatus>(bridgeStatus);
  bridgeStatusRef.current = bridgeStatus;
  const [bridgeAuthError, setBridgeAuthError] = useState(false);
  const [bridgeCheckState, setBridgeCheckState] =
    useState<AsyncButtonState>('idle');
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [claudeCliAvailable, setClaudeCliAvailable] = useState(false);
  const [claudeCliVersion, setClaudeCliVersion] = useState<string | null>(null);
  const [claudeCliError, setClaudeCliError] = useState<string | null>(null);
  const [claudeCliPath, setClaudeCliPath] = useState<string | null>(null);
  const [claudeCliAuthConfigured, setClaudeCliAuthConfigured] = useState<boolean | null>(null);
  const [bridgeCapabilities, setBridgeCapabilities] =
    useState<BridgeCapabilities | null>(null);
  const [lastBridgeCheckAt, setLastBridgeCheckAt] = useState<string | null>(null);
  const [diagnosticsReport, setDiagnosticsReport] = useState<BridgeDiagnosticsReport | null>(null);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);

  // Desktop Modals
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [diagnosticsModalOpen, setDiagnosticsModalOpen] = useState<boolean>(() => {
    try {
      const desktop = getDesktopApi();
      return Boolean(desktop && window.localStorage.getItem(STORAGE_KEY_ONBOARDING_DONE) !== '1');
    } catch {
      return false;
    }
  });
  const [aboutModalOpen, setAboutModalOpen] = useState(false);

  // Real CLI Model Discovery State (never uses fake/static lists)
  const [cliModelState, setCliModelState] = useState<CliModelDiscoveryState>({
    activeModel: null,
    activeModelSource: null,
    activeModelVerified: false,
    runtimeObservedModel: null,
    verifiedModels: [],
    catalogReadable: false,
    limitationReason: null,
    effortLevelEnv: null,
    ultraCodeActive: false,
    lastSyncedAt: null,
    syncing: false,
  });

  // FreeLLMAPI Provider Compatibility State & Live Desktop Status
  const [providerCompatibility, setProviderCompatibility] =
    useState<ProviderCompatibility>(() =>
      initialSettingsBundle.settings.freeLlmApiKey.trim() ? 'untested' : 'unconfigured'
    );
  const [providerCheckState, setProviderCheckState] =
    useState<AsyncButtonState>('idle');
  const [providerEvaluationMessage, setProviderEvaluationMessage] = useState<
    string | null
  >(null);
  const [freeLlmModalOpen, setFreeLlmModalOpen] = useState(false);
  const [freeLlmGatewayStatus, setFreeLlmGatewayStatus] = useState<FreeLlmGatewayStatus>(() => ({
    gatewayConnected: false,
    endpoint: initialSettingsBundle.settings.freeLlmApiUrl,
    httpStatus: null,
    protocolValid: false,
    detectedAppPath: null,
    platform: null,
    lastCheckedAt: null,
    launching: false,
    error: null,
  }));

  // Online Discovery & Local Extension States
  const [onlineSkills, setOnlineSkills] = useState<OnlineSkillResult[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillsLoadingMore, setSkillsLoadingMore] = useState(false);
  const [skillsError, setSkillsError] = useState<string | null>(null);
  const [skillsPage, setSkillsPage] = useState(1);
  const [skillsHasMore, setSkillsHasMore] = useState(false);
  const [skillsFetchedAt, setSkillsFetchedAt] = useState<string | null>(null);
  const [skillsCached, setSkillsCached] = useState(false);
  const [localSkills, setLocalSkills] = useState<LocalSkillItem[]>([]);
  const [localSkillsLoading, setLocalSkillsLoading] = useState(false);

  const [onlinePlugins, setOnlinePlugins] = useState<OnlinePluginResult[]>([]);
  const [pluginsLoading, setPluginsLoading] = useState(false);
  const [pluginsLoadingMore, setPluginsLoadingMore] = useState(false);
  const [pluginsError, setPluginsError] = useState<string | null>(null);
  const [pluginsPage, setPluginsPage] = useState(1);
  const [pluginsHasMore, setPluginsHasMore] = useState(false);
  const [pluginsFetchedAt, setPluginsFetchedAt] = useState<string | null>(null);
  const [pluginsCached, setPluginsCached] = useState(false);
  const [localPlugins, setLocalPlugins] = useState<LocalPluginItem[]>([]);
  const [localPluginsLoading, setLocalPluginsLoading] = useState(false);
  const [pluginsCliSupported, setPluginsCliSupported] = useState(false);
  const [pluginsCliOutput, setPluginsCliOutput] = useState('');

  const [onlineMcpServers, setOnlineMcpServers] = useState<OnlineMcpResult[]>([]);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [mcpLoadingMore, setMcpLoadingMore] = useState(false);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [mcpNextCursor, setMcpNextCursor] = useState<string | null>(null);
  const [mcpFetchedAt, setMcpFetchedAt] = useState<string | null>(null);
  const [mcpCached, setMcpCached] = useState(false);
  const [localMcpServers, setLocalMcpServers] = useState<LocalMcpServerItem[]>([]);
  const [localMcpLoading, setLocalMcpLoading] = useState(false);
  const [mcpCliOutput, setMcpCliOutput] = useState('');
  const [mcpTestResults, setMcpTestResults] = useState<Record<string, McpTestResult>>({});

  const skillsReqSeqRef = useRef(0);
  const skillsAbortRef = useRef<AbortController | null>(null);
  const skillsAppendInFlightRef = useRef<string | null>(null);

  const pluginsReqSeqRef = useRef(0);
  const pluginsAbortRef = useRef<AbortController | null>(null);
  const pluginsAppendInFlightRef = useRef<string | null>(null);

  const mcpReqSeqRef = useRef(0);
  const mcpAbortRef = useRef<AbortController | null>(null);
  const mcpAppendInFlightRef = useRef<string | null>(null);

  const [confirmDialog, setConfirmDialog] =
    useState<ConfirmDialogRequest | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastTone, setToastTone] = useState<ToastTone>('success');
  const [toastKey, setToastKey] = useState<number>(0);

  const toastTimerRef = useRef<number | null>(null);
  const bridgeBtnTimerRef = useRef<number | null>(null);
  const providerBtnTimerRef = useRef<number | null>(null);
  const eventSourcesRef = useRef<Map<string, EventSource>>(new Map());

  const showToast = useCallback((msg: string, tone: ToastTone = 'success') => {
    setToastMessage(msg);
    setToastTone(tone);
    setToastKey((prev) => prev + 1);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 3200);
  }, []);

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_KEY_SIDEBAR_COLLAPSED, next ? '1' : '0');
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  const closeInspector = useCallback(() => {
    setInspectorTargetState(null);
    setInspectorAnchorRect(null);
    const restoreEl = inspectorTriggerRef.current;
    inspectorTriggerRef.current = null;
    if (restoreEl) {
      window.requestAnimationFrame(() => {
        if (restoreEl.isConnected) {
          restoreEl.focus();
        }
      });
    }
  }, []);

  const setInspectorTarget = useCallback(
    (
      target: RightInspectorTarget,
      sourceEl?: HTMLElement | null,
      anchorEl?: HTMLElement | null
    ) => {
      if (!target) {
        closeInspector();
        return;
      }

      if (sourceEl) {
        const measureEl = anchorEl || sourceEl;
        const rect = measureEl.getBoundingClientRect();
        setInspectorAnchorRect({
          top: rect.top,
          left: rect.left,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        });
        inspectorTriggerRef.current = sourceEl;
      } else if (sourceEl === null) {
        setInspectorAnchorRect(null);
        inspectorTriggerRef.current = null;
      } else {
        setInspectorTargetState((curr) => {
          if (!curr) {
            setInspectorAnchorRect(null);
            inspectorTriggerRef.current = null;
          }
          return target;
        });
        return;
      }

      setInspectorTargetState(target);
    },
    [closeInspector]
  );

  const effectiveWorkspacePath =
    settings.customWorkspacePath.trim() || activeWorkspace.directory;

  const bridgeFetch = useCallback(
    async (
      pathAndQuery: string,
      init: RequestInit = {},
      urlOverride?: string,
      tokenOverride?: string
    ): Promise<Response> => {
      const cleanUrl = normalizeEndpointUrl(urlOverride ?? settings.localBridgeUrl);
      const token = (tokenOverride ?? settings.bridgeToken).trim();
      const headers = new Headers(init.headers);
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      const res = await fetch(`${cleanUrl}${pathAndQuery}`, {
        ...init,
        headers,
      });
      if (res.status === 401) {
        setBridgeAuthError(true);
      }
      return res;
    },
    [settings.bridgeToken, settings.localBridgeUrl]
  );

  // Persist local states
  useEffect(() => {
    if (
      activeConversationId !== null &&
      !conversations.some((c) => c.id === activeConversationId)
    ) {
      setActiveConversationId(conversations.length > 0 ? conversations[0].id : null);
    }
  }, [conversations, activeConversationId]);

  const storageWarnedRef = useRef(false);

  const reportStorageWriteFailure = useCallback(() => {
    if (storageWarnedRef.current) return;
    storageWarnedRef.current = true;
    showToast(
      languageRef.current === 'en'
        ? 'Could not persist local data (browser storage full or blocked).'
        : 'Gagal menyimpan data lokal (penyimpanan penuh atau diblokir).',
      'error'
    );
  }, [showToast]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY_CONVERSATIONS, JSON.stringify(conversations));
    } catch {
      reportStorageWriteFailure();
    }
  }, [conversations, reportStorageWriteFailure]);

  useEffect(() => {
    try {
      if (activeConversationId) {
        window.localStorage.setItem(STORAGE_KEY_ACTIVE_CONV, activeConversationId);
      } else {
        window.localStorage.removeItem(STORAGE_KEY_ACTIVE_CONV);
      }
    } catch {
      reportStorageWriteFailure();
    }
  }, [activeConversationId, reportStorageWriteFailure]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY_AGENTS, JSON.stringify(customAgents));
    } catch {
      reportStorageWriteFailure();
    }
  }, [customAgents, reportStorageWriteFailure]);

  useEffect(() => {
    try {
      // Never write bridgeToken or freeLlmApiKey plaintext to localStorage
      window.localStorage.setItem(
        STORAGE_KEY_SETTINGS,
        JSON.stringify(stripSecretsFromSettings(settings))
      );
    } catch {
      reportStorageWriteFailure();
    }
  }, [settings, reportStorageWriteFailure]);

  // Hydrate secrets & managed Bridge endpoint when running inside Electron desktop shell
  useEffect(() => {
    const desktop = getDesktopApi();
    if (!desktop) return;
    let cancelled = false;
    void (async () => {
      try {
        const [bridgeInfo, managedToken, storedFreeLlmKey] = await Promise.all([
          desktop.bridge.getInfo().catch(() => null),
          desktop.bridge.getToken().catch(() => null),
          loadPersistedSecret('freeLlmApiKey'),
          desktop.setLanguage?.(languageRef.current).catch(() => null),
        ]);
        if (cancelled) return;
        const legacy = initialSettingsBundle.legacySecrets;
        const resolvedBridgeToken = managedToken || legacy.bridgeToken || '';
        const resolvedFreeLlmKey = storedFreeLlmKey || legacy.freeLlmApiKey || '';

        if (legacy.freeLlmApiKey && !storedFreeLlmKey) {
          const saveRes = await savePersistedSecret('freeLlmApiKey', legacy.freeLlmApiKey);
          if (!saveRes.ok && saveRes.error && !cancelled) {
            showToast(saveRes.error, 'error');
          }
        }

        if (bridgeInfo?.authError) {
          setBridgeError(bridgeInfo.authError);
          showToast(bridgeInfo.authError, 'error');
        } else if (bridgeInfo && bridgeInfo.safeStorageAvailable === false) {
          const errMsg =
            languageRef.current === 'en'
              ? 'OS encryption (safeStorage) is unavailable; secrets remain in memory only for this session.'
              : 'Enkripsi OS (safeStorage) tidak tersedia; rahasia hanya disimpan di memori sesi ini tanpa fallback plaintext.';
          setBridgeError(errMsg);
          showToast(errMsg, 'warning');
        }

        setSettings((prev) => ({
          ...prev,
          ...(bridgeInfo?.url ? { localBridgeUrl: bridgeInfo.url } : {}),
          bridgeToken: resolvedBridgeToken,
          freeLlmApiKey: resolvedFreeLlmKey,
        }));
      } catch (err) {
        if (!cancelled) {
          showToast(
            err instanceof Error
              ? err.message
              : 'Gagal memuat status desktop bridge.',
            'error'
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialSettingsBundle.legacySecrets, showToast]);

  useEffect(() => {
    if (!settings.freeLlmApiKey.trim()) {
      setProviderCompatibility('unconfigured');
    } else if (providerCompatibility === 'unconfigured') {
      setProviderCompatibility('untested');
    }
  }, [settings.freeLlmApiKey, providerCompatibility]);

  useEffect(() => {
    const map = eventSourcesRef.current;
    const controllers = sendAbortControllersRef.current;
    return () => {
      map.forEach((es) => es.close());
      map.clear();
      controllers.forEach((ctrl) => ctrl.abort());
      controllers.clear();
    };
  }, []);

  // Shift+Tab cycles interactive Claude Code modes strictly inside Chat view (never hijacking Tab navigation elsewhere)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeTab !== 'chat') return;
      if (e.shiftKey && e.key === 'Tab') {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        e.preventDefault();
        setSettings((prev) => {
          const idx = INTERACTIVE_MODE_CYCLE.indexOf(prev.permissionPolicy);
          const next = INTERACTIVE_MODE_CYCLE[(idx + 1) % INTERACTIVE_MODE_CYCLE.length];
          const label = t.modes[next]?.shortLabel || next;
          showToast(`Shift+Tab · ${label}`, 'info');
          return { ...prev, permissionPolicy: next };
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, showToast, t.modes]);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const setLanguage = useCallback(
    (nextLang: AppLanguage) => {
      setLanguageState(nextLang);
      saveLanguagePreference(nextLang);
      document.documentElement.lang = nextLang;
      const desktop = getDesktopApi();
      void desktop?.setLanguage?.(nextLang).catch(() => null);
      const nextDict = getDictionary(nextLang);
      showToast(nextDict.toasts.languageChanged, 'info');
    },
    [showToast]
  );

  const updateSettings = useCallback(
    (next: StudioSettings) => {
      const normalized: StudioSettings = {
        ...next,
        localBridgeUrl: normalizeEndpointUrl(next.localBridgeUrl),
        freeLlmApiUrl: normalizeEndpointUrl(next.freeLlmApiUrl),
        bridgeToken: next.bridgeToken.trim(),
        freeLlmAppPath: (next.freeLlmAppPath || '').trim(),
      };
      setSettings(normalized);
      void savePersistedSecret('freeLlmApiKey', normalized.freeLlmApiKey.trim());
      showToast(t.toasts.settingsSaved);
    },
    [showToast, t.toasts.settingsSaved]
  );

  const resetSettings = useCallback(() => {
    const desktop = getDesktopApi();
    setSettings(DEFAULT_SETTINGS);
    void clearPersistedSecrets();
    if (desktop) {
      void Promise.all([
        desktop.bridge.getInfo().catch(() => null),
        desktop.bridge.getToken().catch(() => null),
      ]).then(([info, tok]) => {
        setSettings((prev) => ({
          ...prev,
          ...(info?.url ? { localBridgeUrl: info.url } : {}),
          ...(tok ? { bridgeToken: tok } : {}),
        }));
      });
    }
    setBridgeStatus('untested');
    setBridgeAuthError(false);
    setBridgeCheckState('idle');
    setBridgeError(null);
    setClaudeCliAvailable(false);
    setClaudeCliVersion(null);
    setClaudeCliError(null);
    setClaudeCliPath(null);
    setClaudeCliAuthConfigured(null);
    setBridgeCapabilities(null);
    setLastBridgeCheckAt(null);
    setProviderCompatibility('unconfigured');
    setProviderCheckState('idle');
    setProviderEvaluationMessage(null);
    setLocalSkills([]);
    setLocalPlugins([]);
    setLocalMcpServers([]);
    try {
      window.localStorage.removeItem(STORAGE_KEY_SETTINGS);
    } catch {
      // Ignore
    }
    showToast(t.toasts.settingsReset);
  }, [showToast, t.toasts.settingsReset]);

  const selectPermissionMode = useCallback(
    (mode: PermissionMode) => {
      setSettings((prev) => ({ ...prev, permissionPolicy: mode }));
      const modeText = t.modes[mode]?.shortLabel || mode;
      showToast(`${t.chat.permissionModeAria}: ${modeText}`);
    },
    [showToast, t.chat.permissionModeAria, t.modes]
  );

  const selectEffortLevel = useCallback(
    (effort: EffortLevel) => {
      setSettings((prev) => ({ ...prev, effortLevel: effort }));
      showToast(`--effort ${effort}`);
    },
    [showToast]
  );

  const refreshCliModels = useCallback(async () => {
    if (bridgeStatus !== 'connected') {
      setCliModelState((prev) => ({
        ...prev,
        syncing: false,
        catalogReadable: false,
        limitationReason: t.topbar.modelCliUnverified,
      }));
      return;
    }

    setCliModelState((prev) => ({ ...prev, syncing: true }));
    try {
      const params = new URLSearchParams();
      if (effectiveWorkspacePath && effectiveWorkspacePath !== '.') {
        params.set('cwd', effectiveWorkspacePath);
      }
      if (settings.freeLlmApiUrl) {
        params.set('providerUrl', settings.freeLlmApiUrl);
      }
      if (providerCompatibility === 'compatible') {
        params.set('providerCompatible', '1');
      }
      const headers: Record<string, string> = {};
      if (settings.freeLlmApiKey.trim()) {
        headers['X-Provider-Api-Key'] = settings.freeLlmApiKey.trim();
      }
      const res = await bridgeFetch(`/claude/models?${params.toString()}`, {
        method: 'GET',
        headers,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        activeModel?: string | null;
        activeModelSource?: string | null;
        activeModelVerified?: boolean;
        verifiedModels?: CliModelDiscoveryState['verifiedModels'];
        catalogReadable?: boolean;
        limitationReason?: string | null;
        effortLevelEnv?: string | null;
        ultraCodeActive?: boolean;
        checkedAt?: string;
      };

      const verifiedList = Array.isArray(data.verifiedModels) ? data.verifiedModels : [];
      const active = data.activeModel || null;

      setCliModelState((prev) => ({
        ...prev,
        activeModel: active,
        activeModelSource: data.activeModelSource || null,
        activeModelVerified: Boolean(data.activeModelVerified),
        verifiedModels: verifiedList,
        catalogReadable: Boolean(data.catalogReadable),
        limitationReason: data.limitationReason || null,
        effortLevelEnv: data.effortLevelEnv || null,
        ultraCodeActive: Boolean(data.ultraCodeActive),
        lastSyncedAt: data.checkedAt || new Date().toISOString(),
        syncing: false,
      }));

      // Synchronize primaryModel only with verified CLI model or leave empty for native CLI default
      if (active) {
        setSettings((prev) =>
          prev.primaryModel === active ? prev : { ...prev, primaryModel: active }
        );
      } else if (
        settings.primaryModel &&
        !verifiedList.some((m) => m.id === settings.primaryModel)
      ) {
        setSettings((prev) => ({ ...prev, primaryModel: '' }));
      }
    } catch (err) {
      setCliModelState((prev) => ({
        ...prev,
        syncing: false,
        limitationReason:
          err instanceof Error ? err.message : t.topbar.modelCliUnverified,
      }));
      showToast(
        tf(t.toasts.modelSyncError, {
          error: err instanceof Error ? err.message : tRef.current.runtime.genericError,
        })
      );
    }
  }, [
    bridgeFetch,
    bridgeStatus,
    effectiveWorkspacePath,
    providerCompatibility,
    settings.freeLlmApiKey,
    settings.freeLlmApiUrl,
    settings.primaryModel,
    showToast,
    t.toasts.modelSyncError,
    t.topbar.modelCliUnverified,
    tf,
  ]);

  const selectPrimaryModel = useCallback(
    async (model: string, allowCustomCliFlag = false) => {
      const cleanModel = model.trim();
      if (!cleanModel) {
        setSettings((prev) => ({ ...prev, primaryModel: '' }));
        return;
      }

      if (bridgeStatus === 'connected') {
        try {
          const res = await bridgeFetch('/claude/model', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: cleanModel,
              cwd: effectiveWorkspacePath !== '.' ? effectiveWorkspacePath : undefined,
              providerUrl: settings.freeLlmApiUrl,
              providerApiKey: settings.freeLlmApiKey,
              providerCompatible: providerCompatibility === 'compatible',
              allowCustomCliFlag,
            }),
          });
          if (!res.ok) {
            const body = (await res.json().catch(() => ({}))) as { error?: string };
            showToast(body.error || tf(t.toasts.modelUnavailableError, { model: cleanModel }), 'error');
            return;
          }
          const data = (await res.json()) as {
            appliedModel: string;
            source?: string;
            verified?: boolean;
          };
          setSettings((prev) => ({ ...prev, primaryModel: data.appliedModel }));
          setCliModelState((prev) => ({
            ...prev,
            activeModel: data.appliedModel,
            activeModelSource: data.source || 'cli-flag-override',
            activeModelVerified: Boolean(data.verified),
          }));
          showToast(tf(t.toasts.modelSelected, { model: data.appliedModel }));
          return;
        } catch (err) {
          showToast(
            tf(t.toasts.modelSyncError, {
              error: err instanceof Error ? err.message : tRef.current.runtime.networkError,
            })
          );
          return;
        }
      }

      showToast(tf(t.toasts.modelUnavailableError, { model: cleanModel }), 'warning');
    },
    [
      bridgeFetch,
      bridgeStatus,
      effectiveWorkspacePath,
      providerCompatibility,
      settings.freeLlmApiKey,
      settings.freeLlmApiUrl,
      showToast,
      t.toasts.modelSelected,
      t.toasts.modelSyncError,
      t.toasts.modelUnavailableError,
      tf,
    ]
  );

  const toggleBareMode = useCallback(() => {
    setSettings((prev) => {
      const nextBare = !prev.bareMode;
      showToast(nextBare ? '--bare ON' : '--bare OFF');
      return { ...prev, bareMode: nextBare };
    });
  }, [showToast]);

  // =========================================================================
  // LOCAL BRIDGE SYNC: AGENTS, SKILLS, PLUGINS, MCP
  // =========================================================================
  const cwdParam =
    effectiveWorkspacePath && effectiveWorkspacePath !== '.'
      ? `?cwd=${encodeURIComponent(effectiveWorkspacePath)}`
      : '';

  const refreshAgents = useCallback(async () => {
    if (bridgeStatus !== 'connected') return;
    setAgentsSyncing(true);
    try {
      const res = await bridgeFetch(`/agents${cwdParam}`);
      if (res.ok) {
        const data = (await res.json()) as {
          agents?: Array<Omit<CustomAgentProfile, 'source'>>;
        };
        const diskAgents: CustomAgentProfile[] = (data.agents || []).map((a) => ({
          ...a,
          source: 'native-disk',
        }));
        const diskByKey = new Map(diskAgents.map((d) => [`${d.scope}:${d.name}`, d]));
        const remaps: Array<[string, string]> = [];
        for (const p of customAgentsRef.current) {
          if (p.source === 'local-preset') {
            const match = diskByKey.get(`${p.scope}:${p.name}`);
            if (match && match.id !== p.id) {
              remaps.push([p.id, match.id]);
            }
          }
        }
        setCustomAgents((prev) => {
          const remainingLocal = prev.filter(
            (p) => p.source === 'local-preset' && !diskByKey.has(`${p.scope}:${p.name}`)
          );
          return [...diskAgents, ...remainingLocal];
        });
        if (remaps.length > 0 && commitAgentMapChangeRef.current) {
          let preview = agentMapDocRef.current;
          for (const [fromId, toId] of remaps) {
            preview = remapAgentIdInWorkspaces(preview, fromId, toId);
          }
          if (preview !== agentMapDocRef.current) {
            void commitAgentMapChangeRef.current(
              (prevDoc) => {
                let nextDoc = prevDoc;
                for (const [fromId, toId] of remaps) {
                  nextDoc = remapAgentIdInWorkspaces(nextDoc, fromId, toId);
                }
                return nextDoc;
              },
              { pushUndo: false }
            );
          }
        }
      }
    } catch {
      // Ignore network hiccup
    } finally {
      setAgentsSyncing(false);
    }
  }, [bridgeFetch, bridgeStatus, cwdParam]);

  const refreshLocalSkills = useCallback(async () => {
    if (bridgeStatus !== 'connected') {
      setLocalSkills([]);
      return;
    }
    setLocalSkillsLoading(true);
    try {
      const res = await bridgeFetch(`/skills${cwdParam}`);
      if (res.ok) {
        const data = (await res.json()) as { skills?: LocalSkillItem[] };
        setLocalSkills(data.skills || []);
      }
    } catch {
      // Ignore
    } finally {
      setLocalSkillsLoading(false);
    }
  }, [bridgeFetch, bridgeStatus, cwdParam]);

  const refreshLocalPlugins = useCallback(async () => {
    if (bridgeStatus !== 'connected') {
      setLocalPlugins([]);
      return;
    }
    setLocalPluginsLoading(true);
    try {
      const res = await bridgeFetch(`/plugins${cwdParam}`);
      if (res.ok) {
        const data = (await res.json()) as {
          plugins?: LocalPluginItem[];
          cliSupported?: boolean;
          cliListOutput?: string;
        };
        setLocalPlugins(data.plugins || []);
        setPluginsCliSupported(Boolean(data.cliSupported));
        setPluginsCliOutput(data.cliListOutput || '');
      }
    } catch {
      // Ignore
    } finally {
      setLocalPluginsLoading(false);
    }
  }, [bridgeFetch, bridgeStatus, cwdParam]);

  const refreshLocalMcp = useCallback(async () => {
    if (bridgeStatus !== 'connected') {
      setLocalMcpServers([]);
      return;
    }
    setLocalMcpLoading(true);
    try {
      const res = await bridgeFetch(`/mcp${cwdParam}`);
      if (res.ok) {
        const data = (await res.json()) as {
          servers?: LocalMcpServerItem[];
          cliListOutput?: string;
        };
        setLocalMcpServers(data.servers || []);
        setMcpCliOutput(data.cliListOutput || '');
      }
    } catch {
      // Ignore
    } finally {
      setLocalMcpLoading(false);
    }
  }, [bridgeFetch, bridgeStatus, cwdParam]);

  const testLocalBridge = useCallback(
    async (urlOverride?: string, tokenOverride?: string): Promise<boolean> => {
      const cleanUrl = normalizeEndpointUrl(urlOverride ?? settings.localBridgeUrl);
      const token = (tokenOverride ?? settings.bridgeToken).trim();

      if (!isValidHttpUrl(cleanUrl)) {
        const msg = tRef.current.runtime.bridgeInvalidUrl;
        setBridgeStatus('disconnected');
        setBridgeAuthError(false);
        setBridgeCheckState('error');
        setBridgeError(msg);
        setClaudeCliAvailable(false);
        setClaudeCliVersion(null);
        setBridgeCapabilities(null);
        showToast(msg);
        return false;
      }

      if (urlOverride && cleanUrl !== settings.localBridgeUrl) {
        setSettings((prev) => ({ ...prev, localBridgeUrl: cleanUrl }));
      }
      if (tokenOverride !== undefined && token !== settings.bridgeToken) {
        setSettings((prev) => ({ ...prev, bridgeToken: token }));
      }

      if (bridgeBtnTimerRef.current) {
        window.clearTimeout(bridgeBtnTimerRef.current);
      }
      setBridgeCheckState('loading');
      setBridgeError(null);
      setBridgeAuthError(false);
      setLastBridgeCheckAt(new Date().toTimeString().slice(0, 8));

      try {
        const healthRes = await fetch(`${cleanUrl}/health`, {
          method: 'GET',
          signal: AbortSignal.timeout(3000),
        });

        if (!healthRes.ok) {
          throw new Error(tf(tRef.current.runtime.bridgeHttpError, { status: healthRes.status }));
        }

        const detailsRes = await bridgeFetch(
          '/health/details?refresh=1',
          { method: 'GET', signal: AbortSignal.timeout(4000) },
          cleanUrl,
          token
        );

        if (detailsRes.status === 401) {
          const msg = tRef.current.runtime.bridgeAuthRejected;
          setBridgeStatus('disconnected');
          setBridgeAuthError(true);
          setBridgeCheckState('error');
          setBridgeError(msg);
          setClaudeCliAvailable(false);
          setClaudeCliVersion(null);
          setBridgeCapabilities(null);
          showToast(tRef.current.runtime.bridgeTokenRequired, 'warning');
          return false;
        }

        if (!detailsRes.ok) {
          throw new Error(tf(tRef.current.runtime.bridgeDiagnosticsHttpError, { status: detailsRes.status }));
        }

        const data = (await detailsRes.json()) as {
          claudeAvailable?: boolean;
          claudeVersion?: string | null;
          claudeError?: string | null;
          claudeExecutablePath?: string | null;
          claudeAuth?: { configured?: boolean; method?: string };
          capabilities?: BridgeCapabilities;
        };

        const cliOk = Boolean(data.claudeAvailable);
        setBridgeStatus('connected');
        setBridgeAuthError(false);
        setBridgeCheckState('success');
        setBridgeError(null);
        setClaudeCliAvailable(cliOk);
        setClaudeCliVersion(data.claudeVersion || null);
        setClaudeCliError(data.claudeError || null);
        setClaudeCliPath(data.claudeExecutablePath || null);
        setClaudeCliAuthConfigured(
          data.claudeAuth && typeof data.claudeAuth.configured === 'boolean'
            ? data.claudeAuth.configured
            : null
        );
        setBridgeCapabilities(data.capabilities || null);

        setConversations((prev) =>
          prev.map((c) => ({
            ...c,
            runtimeStatus:
              c.runtimeStatus === 'running' || c.runtimeStatus === 'awaiting-permission'
                ? c.runtimeStatus
                : cliOk
                  ? 'idle'
                  : 'disconnected',
          }))
        );

        showToast(
          cliOk
            ? tf(t.runtime.bridgeConnectedCli, { version: data.claudeVersion || t.topbar.claudeCliReady })
            : t.runtime.bridgeAuthNoCli
        );

        bridgeBtnTimerRef.current = window.setTimeout(() => {
          setBridgeCheckState('idle');
        }, 2500);
        return true;
      } catch (err) {
        const reason =
          err instanceof DOMException && err.name === 'AbortError'
            ? t.runtime.bridgeTimeout
            : err instanceof Error
              ? err.message
              : t.runtime.bridgeStopped;
        const errMsg = tf(t.runtime.bridgeUnreachable, { url: cleanUrl, reason });
        setBridgeStatus('disconnected');
        setBridgeCheckState('error');
        setBridgeError(errMsg);
        setClaudeCliAvailable(false);
        setClaudeCliVersion(null);
        setBridgeCapabilities(null);
        showToast(t.runtime.bridgeOfflineToast, 'warning');
      }

      bridgeBtnTimerRef.current = window.setTimeout(() => {
        setBridgeCheckState('idle');
      }, 2800);
      return false;
    },
    [bridgeFetch, settings.bridgeToken, settings.localBridgeUrl, showToast, t, tf]
  );

  // FreeLLMAPI Live Gateway Check & Desktop Launcher
  const refreshFreeLlmGatewayStatus = useCallback(async () => {
    const endpoint = normalizeEndpointUrl(settings.freeLlmApiUrl) || 'http://127.0.0.1:31415/v1';
    if (bridgeStatus === 'connected') {
      try {
        const params = new URLSearchParams({ url: endpoint });
        if (settings.freeLlmAppPath.trim()) {
          params.set('appPath', settings.freeLlmAppPath.trim());
        }
        const headers: Record<string, string> = {};
        if (settings.freeLlmApiKey.trim()) {
          headers['X-Provider-Api-Key'] = settings.freeLlmApiKey.trim();
        }
        const res = await bridgeFetch(`/freellmapi/status?${params.toString()}`, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(3500),
        });
        if (res.ok) {
          const data = (await res.json()) as Partial<FreeLlmGatewayStatus>;
          setFreeLlmGatewayStatus((prev) => ({
            ...prev,
            gatewayConnected: Boolean(data.gatewayConnected),
            endpoint: data.endpoint || endpoint,
            httpStatus: data.httpStatus ?? null,
            protocolValid: Boolean(data.protocolValid),
            detectedAppPath: data.detectedAppPath || null,
            platform: data.platform || null,
            lastCheckedAt: data.lastCheckedAt || new Date().toISOString(),
            error: data.error || null,
          }));
          return;
        }
      } catch {
        // Fall through cleanly
      }
    }

    setFreeLlmGatewayStatus((prev) => ({
      ...prev,
      gatewayConnected: false,
      endpoint,
      protocolValid: false,
      lastCheckedAt: new Date().toISOString(),
      error:
        bridgeStatus === 'connected'
          ? tRef.current.runtime.gatewayUnreachable
          : tRef.current.runtime.bridgeDisconnectedShort,
    }));
  }, [bridgeFetch, bridgeStatus, settings.freeLlmApiKey, settings.freeLlmApiUrl, settings.freeLlmAppPath]);

  const openFreeLlmApp = useCallback(async () => {
    if (bridgeStatus !== 'connected') {
      showToast(t.toasts.bridgeOfflineLaunch, 'warning');
      return;
    }
    setFreeLlmGatewayStatus((prev) => ({ ...prev, launching: true }));
    try {
      const res = await bridgeFetch('/freellmapi/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customAppPath: settings.freeLlmAppPath.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        opened?: boolean;
        error?: string;
      };
      if (!res.ok || !data.opened) {
        showToast(tf(t.toasts.freeLlmOpenError, { error: data.error || `HTTP ${res.status}` }), 'error');
      } else {
        showToast(t.toasts.freeLlmOpened);
        window.setTimeout(() => {
          void refreshFreeLlmGatewayStatus();
        }, 1200);
      }
    } catch (err) {
      showToast(
        tf(t.toasts.freeLlmOpenError, {
          error: err instanceof Error ? err.message : tRef.current.runtime.genericError,
        })
      );
    } finally {
      setFreeLlmGatewayStatus((prev) => ({ ...prev, launching: false }));
    }
  }, [
    bridgeFetch,
    bridgeStatus,
    refreshFreeLlmGatewayStatus,
    settings.freeLlmAppPath,
    showToast,
    t.toasts.bridgeOfflineLaunch,
    t.toasts.freeLlmOpenError,
    t.toasts.freeLlmOpened,
    tf,
  ]);

  // Agent Map (.claude/agent-map.json) Load / Commit / Serialized Queue / Conflict / Undo
  const writeAgentMapLocalCache = useCallback((doc: AgentMapDocument, dirty: boolean) => {
    try {
      window.localStorage.setItem(STORAGE_KEY_AGENT_MAP, JSON.stringify(doc));
      window.localStorage.setItem(STORAGE_KEY_AGENT_MAP_DIRTY, dirty ? '1' : '0');
    } catch {
      // ignore
    }
  }, []);

  const updateAgentMapSyncState = useCallback(
    (next: AgentMapSyncState) => {
      agentMapSyncRef.current = next;
      setAgentMapSaveStatus(next.status);
      setAgentMapSyncing(next.inFlight);
      writeAgentMapLocalCache(agentMapDocRef.current, next.dirty);
    },
    [writeAgentMapLocalCache]
  );

  const flushAgentMapQueue = useCallback(
    async (forceOverride = false): Promise<boolean> => {
      if (forceOverride) {
        agentMapForcePendingRef.current = true;
      }
      if (bridgeStatusRef.current !== 'connected') {
        if (agentMapSyncRef.current.dirty && agentMapSyncRef.current.status !== 'conflict') {
          updateAgentMapSyncState({
            ...agentMapSyncRef.current,
            status: 'pending-sync',
            inFlight: false,
          });
        }
        return false;
      }

      const useForce = agentMapForcePendingRef.current;
      const started = beginAgentMapFlush(agentMapSyncRef.current, useForce);
      if (!started) {
        return agentMapSyncRef.current.status === 'saved';
      }
      agentMapForcePendingRef.current = false;
      updateAgentMapSyncState(started.state);

      const docSnapshot = agentMapDocRef.current;
      try {
        const res = await bridgeFetch('/agent-map', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cwd: effectiveWorkspacePath !== '.' ? effectiveWorkspacePath : undefined,
            expectedVersion: started.expectedVersion,
            force: useForce,
            document: docSnapshot,
          }),
        });

        if (res.status === 409) {
          const conflictBody = (await res.json().catch(() => ({}))) as {
            diskDocument?: AgentMapDocument;
          };
          const diskVersion = conflictBody.diskDocument?.version ?? started.state.serverVersion;
          updateAgentMapSyncState(
            completeAgentMapFlushConflict(agentMapSyncRef.current, diskVersion)
          );
          if (conflictBody.diskDocument) {
            setAgentMapConflict(conflictBody.diskDocument);
          }
          setAgentMapError('AGENT_MAP_CONFLICT');
          return false;
        }

        if (!res.ok) {
          const errMsg = `HTTP ${res.status}`;
          updateAgentMapSyncState(
            completeAgentMapFlushFailure(agentMapSyncRef.current, errMsg, false)
          );
          setAgentMapError(errMsg);
          return false;
        }

        const saved = (await res.json()) as { document?: AgentMapDocument };
        const newVersion = saved.document?.version ?? (started.state.serverVersion + 1);
        const completed = completeAgentMapFlushSuccess(
          agentMapSyncRef.current,
          started.flushedRevision,
          newVersion
        );
        // Only overwrite the active in-memory doc if no newer local edit happened while in flight
        if (saved.document && !completed.dirty) {
          agentMapDocRef.current = saved.document;
          setAgentMapDoc(saved.document);
        } else if (saved.document) {
          agentMapDocRef.current = { ...agentMapDocRef.current, version: newVersion };
        }
        setAgentMapConflict(null);
        setAgentMapError(null);
        updateAgentMapSyncState(completed);

        if (shouldScheduleFollowUpFlush(completed) && bridgeStatusRef.current === 'connected') {
          return await flushAgentMapQueue(agentMapForcePendingRef.current);
        }
        return !completed.dirty && completed.status === 'saved';
      } catch (err) {
        const offline = bridgeStatusRef.current !== 'connected' || !navigator.onLine;
        const msg = err instanceof Error ? err.message : tRef.current.runtime.agentMapSyncFailed;
        updateAgentMapSyncState(
          completeAgentMapFlushFailure(agentMapSyncRef.current, msg, offline)
        );
        setAgentMapError(offline ? null : msg);
        return false;
      }
    },
    [bridgeFetch, effectiveWorkspacePath, updateAgentMapSyncState]
  );

  const persistAgentMapToBridge = useCallback(
    async (_docToSave: AgentMapDocument, force = false): Promise<boolean> => {
      return await flushAgentMapQueue(force);
    },
    [flushAgentMapQueue]
  );

  const refreshAgentMap = useCallback(async () => {
    if (bridgeStatus !== 'connected') {
      setAgentMapError(null);
      return;
    }
    if (agentMapSyncRef.current.inFlight) return;
    setAgentMapSyncing(true);
    setAgentMapError(null);
    try {
      const res = await bridgeFetch(`/agent-map${cwdParam}`);
      if (!res.ok) {
        setAgentMapError(`HTTP ${res.status}`);
        return;
      }
      const data = (await res.json()) as {
        exists?: boolean;
        document?: AgentMapDocument;
      };
      if (data.document) {
        const sync = agentMapSyncRef.current;
        if (data.document.version > sync.serverVersion) {
          if (sync.dirty && data.document.updatedBy !== 'init') {
            updateAgentMapSyncState(
              completeAgentMapFlushConflict(sync, data.document.version)
            );
            setAgentMapConflict(data.document);
          } else {
            agentMapDocRef.current = data.document;
            setAgentMapDoc(data.document);
            setAgentMapConflict(null);
            updateAgentMapSyncState(
              applyRemoteAgentMapDocument(sync, data.document.version)
            );
          }
        } else if (sync.dirty) {
          // Server is at or behind our known version — flush queued local edits cleanly
          void flushAgentMapQueue(false);
        } else {
          updateAgentMapSyncState(
            applyRemoteAgentMapDocument(sync, data.document.version)
          );
        }
      }
    } catch (err) {
      setAgentMapError(err instanceof Error ? err.message : tRef.current.runtime.agentMapSyncFailed);
    } finally {
      setAgentMapSyncing(agentMapSyncRef.current.inFlight);
    }
  }, [bridgeFetch, bridgeStatus, cwdParam, flushAgentMapQueue, updateAgentMapSyncState]);

  const commitAgentMapChange = useCallback(
    async (
      updater: (prev: AgentMapDocument) => AgentMapDocument,
      options: {
        force?: boolean;
        pushUndo?: boolean;
        historyGroupKey?: string;
        agentsBeforeSnapshot?: CustomAgentProfile[];
      } = { pushUndo: true }
    ) => {
      const prevDoc = agentMapDocRef.current;
      if (options.pushUndo !== false) {
        const now = Date.now();
        const groupKey = options.historyGroupKey;
        const lastGroup = lastHistoryGroupRef.current;
        const reuseGroup =
          Boolean(groupKey) &&
          lastGroup !== null &&
          lastGroup.key === groupKey &&
          now - lastGroup.ts < 850;

        if (!reuseGroup) {
          const agentsSnapshot = options.agentsBeforeSnapshot ?? customAgentsRef.current;
          const nextUndo = [
            ...agentMapUndoStackRef.current.slice(-39),
            { doc: prevDoc, agents: agentsSnapshot },
          ];
          agentMapUndoStackRef.current = nextUndo;
          setAgentMapUndoStack(nextUndo);
        }
        lastHistoryGroupRef.current = groupKey ? { key: groupKey, ts: now } : null;
        agentMapRedoStackRef.current = [];
        setAgentMapRedoStack([]);
      }
      const nextDoc: AgentMapDocument = {
        ...updater(prevDoc),
        schemaVersion: 1,
        updatedAt: new Date().toISOString(),
        updatedBy: 'ui',
      };
      agentMapDocRef.current = nextDoc;
      setAgentMapDoc(nextDoc);
      updateAgentMapSyncState(markLocalAgentMapEdit(agentMapSyncRef.current));
      await flushAgentMapQueue(Boolean(options.force));
    },
    [flushAgentMapQueue, updateAgentMapSyncState]
  );
  commitAgentMapChangeRef.current = commitAgentMapChange;

  const saveAgentMapExplicit = useCallback(async (): Promise<boolean> => {
    writeAgentMapLocalCache(agentMapDocRef.current, true);
    if (!agentMapSyncRef.current.dirty) {
      agentMapSyncRef.current = markLocalAgentMapEdit(agentMapSyncRef.current);
    }
    const savedOnServer = await flushAgentMapQueue(false);
    if (savedOnServer) {
      showToast(t.toasts.graphSaved, 'success');
      return true;
    }
    if (bridgeStatusRef.current !== 'connected') {
      showToast(t.toasts.graphSavedLocalPending || t.toasts.graphSaved, 'info');
    } else if (agentMapSyncRef.current.status === 'conflict') {
      showToast(t.toasts.graphConflict || 'Konflik versi Agent Map.', 'warning');
    } else {
      showToast(t.toasts.graphSaveFailed || 'Gagal menyimpan Agent Map ke Bridge.', 'error');
    }
    return false;
  }, [flushAgentMapQueue, showToast, t.toasts, writeAgentMapLocalCache]);

  const resolveAgentMapConflict = useCallback(
    async (mode: 'reload' | 'overwrite') => {
      if (mode === 'reload' && agentMapConflict) {
        agentMapDocRef.current = agentMapConflict;
        setAgentMapDoc(agentMapConflict);
        setAgentMapConflict(null);
        setAgentMapError(null);
        updateAgentMapSyncState(
          applyRemoteAgentMapDocument(agentMapSyncRef.current, agentMapConflict.version)
        );
        return;
      }
      if (mode === 'overwrite') {
        agentMapSyncRef.current = markLocalAgentMapEdit({
          ...agentMapSyncRef.current,
          status: 'pending-sync',
        });
        await flushAgentMapQueue(true);
      }
    },
    [agentMapConflict, flushAgentMapQueue, updateAgentMapSyncState]
  );

  const undoAgentMap = useCallback(async () => {
    const undoStack = agentMapUndoStackRef.current;
    if (undoStack.length === 0) return;
    lastHistoryGroupRef.current = null;
    const prevSnapshot = undoStack[undoStack.length - 1];
    const currentDoc = agentMapDocRef.current;
    const currentAgents = customAgentsRef.current;
    const nextUndo = undoStack.slice(0, -1);
    const nextRedo = [
      ...agentMapRedoStackRef.current.slice(-39),
      { doc: currentDoc, agents: currentAgents },
    ];
    agentMapUndoStackRef.current = nextUndo;
    agentMapRedoStackRef.current = nextRedo;
    setAgentMapUndoStack(nextUndo);
    setAgentMapRedoStack(nextRedo);
    agentMapDocRef.current = prevSnapshot.doc;
    customAgentsRef.current = prevSnapshot.agents;
    setAgentMapDoc(prevSnapshot.doc);
    setCustomAgents(prevSnapshot.agents);
    try {
      window.localStorage.setItem(STORAGE_KEY_AGENTS, JSON.stringify(prevSnapshot.agents));
    } catch {
      // ignore
    }
    updateAgentMapSyncState(markLocalAgentMapEdit(agentMapSyncRef.current));
    await persistAgentMapToBridge(prevSnapshot.doc, true);
    showToast(t.toasts.undoneGraphAction, 'info');
  }, [persistAgentMapToBridge, showToast, t.toasts.undoneGraphAction, updateAgentMapSyncState]);

  const redoAgentMap = useCallback(async () => {
    const redoStack = agentMapRedoStackRef.current;
    if (redoStack.length === 0) return;
    lastHistoryGroupRef.current = null;
    const nextSnapshot = redoStack[redoStack.length - 1];
    const currentDoc = agentMapDocRef.current;
    const currentAgents = customAgentsRef.current;
    const nextRedo = redoStack.slice(0, -1);
    const nextUndo = [
      ...agentMapUndoStackRef.current.slice(-39),
      { doc: currentDoc, agents: currentAgents },
    ];
    agentMapRedoStackRef.current = nextRedo;
    agentMapUndoStackRef.current = nextUndo;
    setAgentMapRedoStack(nextRedo);
    setAgentMapUndoStack(nextUndo);
    agentMapDocRef.current = nextSnapshot.doc;
    customAgentsRef.current = nextSnapshot.agents;
    setAgentMapDoc(nextSnapshot.doc);
    setCustomAgents(nextSnapshot.agents);
    try {
      window.localStorage.setItem(STORAGE_KEY_AGENTS, JSON.stringify(nextSnapshot.agents));
    } catch {
      // ignore
    }
    updateAgentMapSyncState(markLocalAgentMapEdit(agentMapSyncRef.current));
    await persistAgentMapToBridge(nextSnapshot.doc, true);
    showToast(t.toasts.redoneGraphAction, 'info');
  }, [persistAgentMapToBridge, showToast, t.toasts.redoneGraphAction, updateAgentMapSyncState]);

  // When Bridge connects, sync disk agents / skills / plugins / mcp / models / gateway / agent-map
  useEffect(() => {
    if (bridgeStatus === 'connected') {
      void refreshAgents();
      void refreshLocalSkills();
      void refreshLocalPlugins();
      void refreshLocalMcp();
      void refreshCliModels();
      void refreshFreeLlmGatewayStatus();
      void refreshAgentMap();
    } else {
      void refreshFreeLlmGatewayStatus();
    }
  }, [
    bridgeStatus,
    refreshAgentMap,
    refreshAgents,
    refreshCliModels,
    refreshFreeLlmGatewayStatus,
    refreshLocalMcp,
    refreshLocalPlugins,
    refreshLocalSkills,
  ]);

  // Periodic lightweight polling + window focus sync for FreeLLMAPI status & shared .claude/agent-map.json
  useEffect(() => {
    const onFocus = () => {
      void refreshFreeLlmGatewayStatus();
      if (bridgeStatus === 'connected') {
        void refreshAgentMap();
        void refreshCliModels();
      }
    };
    window.addEventListener('focus', onFocus);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshFreeLlmGatewayStatus();
        if (bridgeStatus === 'connected' && activeTab === 'agent-map') {
          void refreshAgentMap();
        }
      }
    }, 15000);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.clearInterval(interval);
    };
  }, [activeTab, bridgeStatus, refreshAgentMap, refreshCliModels, refreshFreeLlmGatewayStatus]);

  // =========================================================================
  // ONLINE WEB DISCOVERY (SKILLS, PLUGINS, MCP) — FIXED PAGINATION & RESET
  // =========================================================================
  const fetchOnlineSkills = useCallback(
    async (query = '', page = 1, refresh = false) => {
      const cleanQuery = query.trim();
      const append = page > 1 && !refresh;
      const appendKey = `${cleanQuery.toLowerCase()}:p${page}`;

      if (append) {
        if (skillsAppendInFlightRef.current === appendKey) return;
        skillsAppendInFlightRef.current = appendKey;
        setSkillsLoadingMore(true);
      } else {
        skillsAbortRef.current?.abort();
        skillsAppendInFlightRef.current = null;
        setOnlineSkills([]);
        setSkillsPage(1);
        setSkillsHasMore(false);
        setSkillsLoading(true);
      }

      const seq = ++skillsReqSeqRef.current;
      const controller = new AbortController();
      skillsAbortRef.current = controller;
      setSkillsError(null);

      try {
        const params = new URLSearchParams({ page: String(page), lang: languageRef.current });
        if (cleanQuery) params.set('q', cleanQuery);
        if (refresh) params.set('refresh', '1');
        const res = await fetch(`/api/discovery/skills?${params.toString()}`, {
          signal: controller.signal,
        });
        const data = (await res.json()) as {
          items?: OnlineSkillResult[];
          hasMore?: boolean;
          fetchedAt?: string;
          cached?: boolean;
          cachedAt?: string;
          error?: string;
        };
        if (seq !== skillsReqSeqRef.current) return;
        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        const incoming = data.items || [];
        setOnlineSkills((prev) => {
          if (!append) return incoming;
          const seen = new Set(prev.map((item) => item.id));
          return [...prev, ...incoming.filter((item) => !seen.has(item.id))];
        });
        setSkillsPage(page);
        setSkillsHasMore(Boolean(data.hasMore) && incoming.length > 0);
        setSkillsFetchedAt(data.cachedAt || data.fetchedAt || new Date().toISOString());
        setSkillsCached(Boolean(data.cached));
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== skillsReqSeqRef.current) return;
        setSkillsError(
          err instanceof Error ? err.message : tRef.current.runtime.skillsLoadFailed
        );
      } finally {
        if (skillsAppendInFlightRef.current === appendKey) {
          skillsAppendInFlightRef.current = null;
        }
        if (seq === skillsReqSeqRef.current) {
          setSkillsLoading(false);
          setSkillsLoadingMore(false);
        }
      }
    },
    []
  );

  const installOnlineSkill = useCallback(
    async (
      skill: OnlineSkillResult,
      scope: 'project' | 'user' = 'project'
    ): Promise<{ ok: boolean; message: string }> => {
      if (bridgeStatus !== 'connected') {
        const message = tRef.current.runtime.skillInstallBridgeMissing;
        showToast(message);
        return { ok: false, message };
      }
      try {
        const res = await bridgeFetch('/skills/install', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cwd: effectiveWorkspacePath !== '.' ? effectiveWorkspacePath : undefined,
            slug: skill.slug,
            rawSkillUrl: skill.rawSkillUrl,
            scope,
            approved: true,
          }),
        });
        const data = (await res.json()) as { installed?: boolean; path?: string; error?: string };
        if (!res.ok) {
          return { ok: false, message: data.error || `HTTP ${res.status}` };
        }
        await refreshLocalSkills();
        const message = formatTemplate(tRef.current.runtime.skillInstalled, {
          slug: skill.slug,
          path: data.path || '',
        });
        showToast(message);
        return { ok: true, message };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : tRef.current.runtime.skillInstallFailed,
        };
      }
    },
    [bridgeFetch, bridgeStatus, effectiveWorkspacePath, refreshLocalSkills, showToast]
  );

  const toggleLocalSkill = useCallback(
    async (skill: LocalSkillItem) => {
      if (bridgeStatus !== 'connected') return;
      const res = await bridgeFetch(`/skills/${encodeURIComponent(skill.slug)}/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cwd: effectiveWorkspacePath !== '.' ? effectiveWorkspacePath : undefined,
          scope: skill.scope,
        }),
      });
      if (res.ok) {
        await refreshLocalSkills();
        showToast(
          formatTemplate(
            skill.enabled
              ? tRef.current.runtime.skillToggledDisabled
              : tRef.current.runtime.skillToggledEnabled,
            { name: skill.name }
          )
        );
      }
    },
    [bridgeFetch, bridgeStatus, effectiveWorkspacePath, refreshLocalSkills, showToast]
  );

  const uninstallLocalSkill = useCallback(
    async (skill: LocalSkillItem) => {
      if (bridgeStatus !== 'connected') return;
      const params = new URLSearchParams({ scope: skill.scope });
      if (effectiveWorkspacePath !== '.') params.set('cwd', effectiveWorkspacePath);
      const res = await bridgeFetch(
        `/skills/${encodeURIComponent(skill.slug)}?${params.toString()}`,
        { method: 'DELETE' }
      );
      if (res.ok) {
        await refreshLocalSkills();
        showToast(formatTemplate(tRef.current.runtime.skillDeleted, { name: skill.name }));
      }
    },
    [bridgeFetch, bridgeStatus, effectiveWorkspacePath, refreshLocalSkills, showToast]
  );

  const fetchOnlinePlugins = useCallback(
    async (query = '', category = 'all', page = 1, refresh = false) => {
      const cleanQuery = query.trim();
      const append = page > 1 && !refresh;
      const appendKey = `${cleanQuery.toLowerCase()}:${category}:p${page}`;

      if (append) {
        if (pluginsAppendInFlightRef.current === appendKey) return;
        pluginsAppendInFlightRef.current = appendKey;
        setPluginsLoadingMore(true);
      } else {
        pluginsAbortRef.current?.abort();
        pluginsAppendInFlightRef.current = null;
        setOnlinePlugins([]);
        setPluginsPage(1);
        setPluginsHasMore(false);
        setPluginsLoading(true);
      }

      const seq = ++pluginsReqSeqRef.current;
      const controller = new AbortController();
      pluginsAbortRef.current = controller;
      setPluginsError(null);

      try {
        const params = new URLSearchParams({ page: String(page), category, lang: languageRef.current });
        if (cleanQuery) params.set('q', cleanQuery);
        if (refresh) params.set('refresh', '1');
        const res = await fetch(`/api/discovery/plugins?${params.toString()}`, {
          signal: controller.signal,
        });
        const data = (await res.json()) as {
          items?: OnlinePluginResult[];
          hasMore?: boolean;
          fetchedAt?: string;
          cached?: boolean;
          cachedAt?: string;
          error?: string;
        };
        if (seq !== pluginsReqSeqRef.current) return;
        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        const incoming = data.items || [];
        setOnlinePlugins((prev) => {
          if (!append) return incoming;
          const seen = new Set(prev.map((item) => item.id));
          return [...prev, ...incoming.filter((item) => !seen.has(item.id))];
        });
        setPluginsPage(page);
        setPluginsHasMore(Boolean(data.hasMore) && incoming.length > 0);
        setPluginsFetchedAt(data.cachedAt || data.fetchedAt || new Date().toISOString());
        setPluginsCached(Boolean(data.cached));
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== pluginsReqSeqRef.current) return;
        setPluginsError(
          err instanceof Error ? err.message : tRef.current.runtime.pluginsLoadFailed
        );
      } finally {
        if (pluginsAppendInFlightRef.current === appendKey) {
          pluginsAppendInFlightRef.current = null;
        }
        if (seq === pluginsReqSeqRef.current) {
          setPluginsLoading(false);
          setPluginsLoadingMore(false);
        }
      }
    },
    []
  );

  const runPluginAction = useCallback(
    async (
      action: 'install' | 'uninstall' | 'update' | 'enable' | 'disable' | 'marketplace-add',
      target: string,
      approvedMarketplace = false
    ): Promise<{ ok: boolean; message: string }> => {
      if (bridgeStatus !== 'connected') {
        return {
          ok: false,
          message: t.plugins.connectBridgeNotice,
        };
      }
      try {
        const res = await bridgeFetch('/plugins/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cwd: effectiveWorkspacePath !== '.' ? effectiveWorkspacePath : undefined,
            action,
            target,
            approvedMarketplace,
          }),
        });
        const data = (await res.json()) as { ok?: boolean; output?: string; error?: string };
        if (!res.ok || !data.ok) {
          return { ok: false, message: data.error || `HTTP ${res.status}` };
        }
        await refreshLocalPlugins();
        const message =
          data.output || formatTemplate(tRef.current.runtime.pluginActionComplete, { action });
        showToast(message);
        return { ok: true, message };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : tRef.current.runtime.pluginCommandFailed,
        };
      }
    },
    [bridgeFetch, bridgeStatus, effectiveWorkspacePath, refreshLocalPlugins, showToast, t.plugins.connectBridgeNotice]
  );

  const fetchOnlineMcp = useCallback(
    async (query = '', transport = 'all', cursor = '', refresh = false) => {
      const cleanQuery = query.trim();
      const append = Boolean(cursor) && !refresh;
      const appendKey = `${cleanQuery.toLowerCase()}:${transport}:${cursor}`;

      if (append) {
        if (mcpAppendInFlightRef.current === appendKey) return;
        mcpAppendInFlightRef.current = appendKey;
        setMcpLoadingMore(true);
      } else {
        mcpAbortRef.current?.abort();
        mcpAppendInFlightRef.current = null;
        setOnlineMcpServers([]);
        setMcpNextCursor(null);
        setMcpLoading(true);
      }

      const seq = ++mcpReqSeqRef.current;
      const controller = new AbortController();
      mcpAbortRef.current = controller;
      setMcpError(null);

      try {
        const params = new URLSearchParams({ transport, lang: languageRef.current });
        if (cleanQuery) params.set('q', cleanQuery);
        if (cursor) params.set('cursor', cursor);
        if (refresh) params.set('refresh', '1');
        const res = await fetch(`/api/discovery/mcp?${params.toString()}`, {
          signal: controller.signal,
        });
        const data = (await res.json()) as {
          items?: OnlineMcpResult[];
          nextCursor?: string | null;
          fetchedAt?: string;
          cached?: boolean;
          cachedAt?: string;
          error?: string;
        };
        if (seq !== mcpReqSeqRef.current) return;
        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        const incoming = data.items || [];
        setOnlineMcpServers((prev) => {
          if (!append) return incoming;
          const seen = new Set(prev.map((item) => item.name));
          return [...prev, ...incoming.filter((item) => !seen.has(item.name))];
        });
        setMcpNextCursor(
          data.nextCursor && data.nextCursor !== cursor && incoming.length > 0
            ? data.nextCursor
            : null
        );
        setMcpFetchedAt(data.cachedAt || data.fetchedAt || new Date().toISOString());
        setMcpCached(Boolean(data.cached));
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== mcpReqSeqRef.current) return;
        setMcpError(
          err instanceof Error ? err.message : tRef.current.runtime.mcpLoadFailed
        );
      } finally {
        if (mcpAppendInFlightRef.current === appendKey) {
          mcpAppendInFlightRef.current = null;
        }
        if (seq === mcpReqSeqRef.current) {
          setMcpLoading(false);
          setMcpLoadingMore(false);
        }
      }
    },
    []
  );

  const saveMcpServer = useCallback(
    async (payload: {
      name: string;
      transport: 'stdio' | 'http' | 'sse';
      command?: string;
      args?: string[];
      env?: Record<string, string>;
      url?: string;
      headers?: Record<string, string>;
    }): Promise<{ ok: boolean; message: string }> => {
      if (bridgeStatus !== 'connected') {
        return {
          ok: false,
          message: tRef.current.runtime.mcpSaveBridgeMissing,
        };
      }
      try {
        const res = await bridgeFetch('/mcp/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cwd: effectiveWorkspacePath !== '.' ? effectiveWorkspacePath : undefined,
            approved: true,
            server: payload,
          }),
        });
        const data = (await res.json()) as { saved?: boolean; path?: string; error?: string };
        if (!res.ok) {
          return { ok: false, message: data.error || `HTTP ${res.status}` };
        }
        await refreshLocalMcp();
        const message = formatTemplate(tRef.current.runtime.mcpSaved, {
          name: payload.name,
          path: data.path || '',
        });
        showToast(message);
        return { ok: true, message };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : t.runtime.mcpSaveFailed,
        };
      }
    },
    [bridgeFetch, bridgeStatus, effectiveWorkspacePath, refreshLocalMcp, showToast, t]
  );

  const toggleMcpServer = useCallback(
    async (name: string) => {
      if (bridgeStatus !== 'connected') return;
      const res = await bridgeFetch(`/mcp/${encodeURIComponent(name)}/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cwd: effectiveWorkspacePath !== '.' ? effectiveWorkspacePath : undefined,
        }),
      });
      if (res.ok) {
        await refreshLocalMcp();
        showToast(formatTemplate(tRef.current.runtime.mcpUpdated, { name }));
      }
    },
    [bridgeFetch, bridgeStatus, effectiveWorkspacePath, refreshLocalMcp, showToast]
  );

  const deleteMcpServer = useCallback(
    async (name: string) => {
      if (bridgeStatus !== 'connected') return;
      const res = await bridgeFetch(
        `/mcp/${encodeURIComponent(name)}${cwdParam}`,
        { method: 'DELETE' }
      );
      if (res.ok) {
        await refreshLocalMcp();
        showToast(formatTemplate(tRef.current.runtime.mcpDeleted, { name }));
      }
    },
    [bridgeFetch, bridgeStatus, cwdParam, refreshLocalMcp, showToast]
  );

  const testMcpServer = useCallback(
    async (name: string): Promise<McpTestResult> => {
      const testedAt = new Date().toTimeString().slice(0, 8);
      if (bridgeStatus !== 'connected') {
        const result: McpTestResult = {
          connected: false,
          tools: [],
          error: tRef.current.runtime.mcpBridgeDisconnected,
          testedAt,
        };
        setMcpTestResults((prev) => ({ ...prev, [name]: result }));
        return result;
      }
      try {
        const res = await bridgeFetch('/mcp/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cwd: effectiveWorkspacePath !== '.' ? effectiveWorkspacePath : undefined,
            name,
          }),
        });
        const data = (await res.json()) as {
          connected?: boolean;
          transport?: string;
          tools?: Array<{ name: string; description: string }>;
          error?: string;
        };
        const result: McpTestResult = {
          connected: Boolean(data.connected),
          transport: data.transport,
          tools: Array.isArray(data.tools) ? data.tools : [],
          error: data.error,
          testedAt,
        };
        setMcpTestResults((prev) => ({ ...prev, [name]: result }));
        showToast(
          result.connected
            ? formatTemplate(tRef.current.runtime.mcpTestOk, {
                name,
                count: result.tools.length,
              })
            : formatTemplate(tRef.current.runtime.mcpTestFailedToast, { name })
        );
        return result;
      } catch (err) {
        const result: McpTestResult = {
          connected: false,
          tools: [],
          error: err instanceof Error ? err.message : tRef.current.runtime.mcpTestFailed,
          testedAt,
        };
        setMcpTestResults((prev) => ({ ...prev, [name]: result }));
        return result;
      }
    },
    [bridgeFetch, bridgeStatus, effectiveWorkspacePath, showToast]
  );

  // =========================================================================
  // CUSTOM AGENT PROFILES (NATIVE .claude/agents/ + LOCAL DRAFTS)
  // =========================================================================
  const saveAgentProfile = useCallback(
    async (agent: CustomAgentProfile): Promise<boolean> => {
      const slug = sanitizeAgentSlug(agent.name);
      if (!slug) {
        showToast(tRef.current.runtime.agentNameRequired, 'warning');
        return false;
      }
      const normalized: CustomAgentProfile = {
        ...agent,
        name: slug,
        id: agent.id || `${agent.scope}:${slug}`,
      };

      let savedToDisk = false;
      let filePath = normalized.filePath;
      if (bridgeStatus === 'connected') {
        try {
          const res = await bridgeFetch('/agents', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              cwd: effectiveWorkspacePath !== '.' ? effectiveWorkspacePath : undefined,
              scope: normalized.scope,
              agent: normalized,
            }),
          });
          if (res.ok) {
            const data = (await res.json()) as { filePath?: string };
            savedToDisk = true;
            filePath = data.filePath;
          }
        } catch {
          // Keep local copy even if disk write fails
        }
      }

      const finalAgent: CustomAgentProfile = {
        ...normalized,
        filePath,
        source: savedToDisk ? 'native-disk' : normalized.source,
      };

      setCustomAgents((prev) => {
        const idx = prev.findIndex((a) => a.id === agent.id || (a.name === slug && a.scope === normalized.scope));
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = finalAgent;
          return next;
        }
        return [finalAgent, ...prev];
      });
      showToast(
        savedToDisk
          ? formatTemplate(tRef.current.runtime.agentSavedDisk, {
              slug,
              dir: normalized.scope === 'user' ? '~/.claude/agents/' : '.claude/agents/',
            })
          : formatTemplate(tRef.current.runtime.agentSavedLocal, { slug })
      );
      return true;
    },
    [bridgeFetch, bridgeStatus, effectiveWorkspacePath, showToast]
  );

  const deleteAgentProfile = useCallback(
    async (agent: CustomAgentProfile) => {
      if (bridgeStatus === 'connected' && agent.source === 'native-disk') {
        const params = new URLSearchParams({ scope: agent.scope });
        if (effectiveWorkspacePath !== '.') params.set('cwd', effectiveWorkspacePath);
        await bridgeFetch(
          `/agents/${encodeURIComponent(agent.name)}?${params.toString()}`,
          { method: 'DELETE' }
        ).catch(() => undefined);
      }
      setCustomAgents((prev) => prev.filter((a) => a.id !== agent.id));
      if (inspectorTarget?.kind === 'agent' && inspectorTarget.agentId === agent.id) {
        closeInspector();
      }
      showToast(formatTemplate(tRef.current.runtime.agentDeleted, { name: agent.name }));
    },
    [bridgeFetch, bridgeStatus, closeInspector, effectiveWorkspacePath, inspectorTarget, showToast]
  );

  const toggleAgentEnabled = useCallback(
    async (agent: CustomAgentProfile) => {
      await saveAgentProfile({ ...agent, enabled: !agent.enabled });
    },
    [saveAgentProfile]
  );

  const importAgentsJson = useCallback(
    (jsonText: string): { imported: number; error?: string } => {
      try {
        const parsed = JSON.parse(jsonText) as Partial<CustomAgentProfile>[];
        if (!Array.isArray(parsed)) {
          return { imported: 0, error: tRef.current.runtime.importJsonNotArray };
        }
        const validAgents: CustomAgentProfile[] = [];
        for (const item of parsed) {
          const slug = sanitizeAgentSlug(String(item.name || ''));
          if (!slug) continue;
          const scope = item.scope === 'user' ? 'user' : 'project';
          validAgents.push({
            id: `local:${slug}`,
            name: slug,
            description: String(item.description || tRef.current.runtime.importDefaultDesc),
            instructions: String(item.instructions || ''),
            tools: Array.isArray(item.tools) ? item.tools.map(String) : ['Read', 'Glob', 'Grep'],
            disallowedTools: Array.isArray(item.disallowedTools)
              ? item.disallowedTools.map(String)
              : [],
            model: typeof item.model === 'string' ? item.model : undefined,
            permissionMode: item.permissionMode,
            maxTurns: typeof item.maxTurns === 'number' ? item.maxTurns : undefined,
            scope,
            enabled: item.enabled !== false,
            source: 'local-preset',
          });
        }
        if (validAgents.length === 0) {
          return { imported: 0, error: tRef.current.runtime.importNoValidAgents };
        }
        setCustomAgents((prev) => {
          const byName = new Map(prev.map((a) => [a.name, a]));
          for (const imp of validAgents) byName.set(imp.name, imp);
          return Array.from(byName.values());
        });
        showToast(
          formatTemplate(tRef.current.runtime.importSuccess, { count: validAgents.length })
        );
        return { imported: validAgents.length };
      } catch (err) {
        return {
          imported: 0,
          error: err instanceof Error ? err.message : tRef.current.runtime.importInvalidJson,
        };
      }
    },
    [showToast]
  );

  const exportAgentsJson = useCallback(
    (agentIds?: string[]) => {
      const targetList =
        agentIds && agentIds.length > 0
          ? customAgents.filter((a) => agentIds.includes(a.id))
          : customAgents;
      return JSON.stringify(targetList.map(sanitizeAgentForJsonExport), null, 2);
    },
    [customAgents]
  );

  const attachAgentToWorkspace = useCallback(
    async (sessionId: string, agentId: string, pos?: { x: number; y: number }) => {
      if (!sessionId || !agentId) return;
      await commitAgentMapChange((prev) => {
        const currWs = prev.workspaces?.[sessionId] || {
          attachedAgentIds: [],
          nodes: {},
          connections: [],
        };
        const attachedSet = new Set(currWs.attachedAgentIds);
        attachedSet.add(agentId);

        const nid = agentNodeId(agentId);
        const nextNodes = { ...currWs.nodes };
        const existing = nextNodes[nid];
        if (pos || existing?.hidden) {
          nextNodes[nid] = {
            nodeId: nid,
            kind: 'agent',
            refId: agentId,
            x: snapToGrid(pos?.x ?? existing?.x ?? 48),
            y: snapToGrid(pos?.y ?? existing?.y ?? 240),
            width: Math.max(DEFAULT_NODE_WIDTH, existing?.width || DEFAULT_NODE_WIDTH),
            height: Math.max(DEFAULT_NODE_HEIGHT, existing?.height || DEFAULT_NODE_HEIGHT),
          };
        }

        return {
          ...prev,
          workspaces: {
            ...(prev.workspaces || {}),
            [sessionId]: {
              ...currWs,
              attachedAgentIds: Array.from(attachedSet),
              nodes: nextNodes,
            },
          },
        };
      });
    },
    [commitAgentMapChange]
  );

  // Graph Copy / Cut / Paste / Duplicate / Delete Operations
  const copySingleAgentToClipboard = useCallback(
    async (agent: CustomAgentProfile) => {
      const bundle = buildSingleAgentClipboardBundle(agent);
      const serialized = JSON.stringify(bundle, null, 2);
      internalClipboardRef.current = serialized;
      try {
        await navigator.clipboard?.writeText(serialized);
      } catch {
        // internalClipboardRef fallback always available
      }
      showToast(tf(t.toasts.copiedSingleAgent, { name: agent.name }));
    },
    [showToast, t.toasts.copiedSingleAgent, tf]
  );

  const copySelectedAgentsToClipboard = useCallback(
    async (
      agentIds: string[],
      _selectedNodeIds: string[],
      sessionId?: string | null
    ): Promise<boolean> => {
      const selected = customAgents.filter((a) => agentIds.includes(a.id));
      if (selected.length === 0) return false;
      const ws = sessionId ? agentMapDoc.workspaces?.[sessionId] : undefined;
      const bundle = buildMultiAgentClipboardBundle({
        agents: selected,
        layouts: ws ? ws.nodes : agentMapDoc.nodes,
        connections: ws ? ws.connections : agentMapDoc.connections,
      });
      const serialized = JSON.stringify(bundle, null, 2);
      internalClipboardRef.current = serialized;
      try {
        await navigator.clipboard?.writeText(serialized);
      } catch {
        // ignore clipboard permission issues
      }
      showToast(tf(t.toasts.copiedMultiAgents, { count: selected.length }));
      return true;
    },
    [
      agentMapDoc.connections,
      agentMapDoc.nodes,
      agentMapDoc.workspaces,
      customAgents,
      showToast,
      t.toasts.copiedMultiAgents,
      tf,
    ]
  );

  const pasteAgentsFromClipboard = useCallback(
    async (
      explicitJson?: string,
      targetPos?: { x: number; y: number },
      sessionId?: string | null
    ): Promise<CustomAgentProfile[]> => {
      let rawText = explicitJson || '';
      if (!rawText) {
        try {
          rawText = (await navigator.clipboard?.readText()) || '';
        } catch {
          rawText = '';
        }
      }
      if (!rawText || !parseClipboardAgentBundle(rawText)) {
        rawText = internalClipboardRef.current || '';
      }
      const bundle = parseClipboardAgentBundle(rawText);
      if (!bundle) {
        showToast(t.toasts.clipboardEmptyOrInvalid, 'warning');
        return [];
      }

      const agentsBefore = [...customAgentsRef.current];
      const existingNames = new Set(agentsBefore.map((a) => a.name));
      const desiredX = snapToGrid(targetPos?.x ?? 80);
      const desiredY = snapToGrid(targetPos?.y ?? 240);
      const nameMapping = new Map<string, CustomAgentProfile>();
      const createdAgents: CustomAgentProfile[] = [];

      for (let i = 0; i < bundle.agents.length; i++) {
        const src = bundle.agents[i];
        const uniqueSlug = generateUniqueAgentSlug(src.name, existingNames);
        existingNames.add(uniqueSlug);
        const created: CustomAgentProfile = {
          id: `${src.scope}:${uniqueSlug}:${Date.now().toString(36)}-${i}`,
          name: uniqueSlug,
          description: src.description,
          instructions: src.instructions, // strictly preserved verbatim per agent
          tools: [...src.tools],
          disallowedTools: [...src.disallowedTools],
          model: src.model,
          permissionMode: src.permissionMode,
          maxTurns: src.maxTurns,
          scope: src.scope,
          enabled: src.enabled,
          source: 'local-preset',
        };
        nameMapping.set(src.name, created);
        createdAgents.push(created);
      }

      // Persist all newly created agents without clobbering originals
      for (const created of createdAgents) {
        await saveAgentProfile(created);
      }

      const bundleOffsets = createdAgents.map((_, i) => {
        const src = bundle.agents[i];
        return {
          dx: src.layoutOffset?.dx ?? i * (DEFAULT_NODE_WIDTH + 48),
          dy: src.layoutOffset?.dy ?? 0,
          width: DEFAULT_NODE_WIDTH,
          height: DEFAULT_NODE_HEIGHT,
        };
      });

      const collectExistingRects = (
        nodesRecord: Record<string, { x: number; y: number; width: number; height: number; hidden?: boolean }>
      ): GraphRect[] => {
        const rects: GraphRect[] = [];
        for (const layout of Object.values(nodesRecord)) {
          if (layout.hidden) continue;
          rects.push({
            x: layout.x,
            y: layout.y,
            width: Math.max(DEFAULT_NODE_WIDTH, layout.width || DEFAULT_NODE_WIDTH),
            height: Math.max(DEFAULT_NODE_HEIGHT, layout.height || DEFAULT_NODE_HEIGHT),
          });
        }
        return rects;
      };

      await commitAgentMapChange(
        (prev) => {
          if (sessionId) {
            const currWs = prev.workspaces?.[sessionId] || {
              attachedAgentIds: [],
              nodes: {},
              connections: [],
            };
            const existingRects = collectExistingRects(currWs.nodes);
            if (!currWs.nodes[`session:${sessionId}`]) {
              existingRects.push({
                x: 48,
                y: 48,
                width: DEFAULT_NODE_WIDTH,
                height: DEFAULT_NODE_HEIGHT,
              });
            }
            const origin = findNonOverlappingPasteOrigin({
              desiredOrigin: { x: desiredX, y: desiredY },
              offsets: bundleOffsets,
              existingRects,
            });
            const attachedSet = new Set(currWs.attachedAgentIds);
            const nextNodes = { ...currWs.nodes };
            createdAgents.forEach((created, i) => {
              attachedSet.add(created.id);
              const off = bundleOffsets[i];
              const nid = agentNodeId(created.id);
              nextNodes[nid] = {
                nodeId: nid,
                kind: 'agent',
                refId: created.id,
                x: snapToGrid(origin.x + off.dx),
                y: snapToGrid(origin.y + off.dy),
                width: DEFAULT_NODE_WIDTH,
                height: DEFAULT_NODE_HEIGHT,
              };
            });
            const nextConns: WorkflowConnection[] = [...currWs.connections];
            for (const c of bundle.connections) {
              const sAg = nameMapping.get(c.sourceName);
              const tAg = nameMapping.get(c.targetName);
              if (sAg && tAg && sAg.id !== tAg.id) {
                nextConns.push({
                  id: `conn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
                  sourceNodeId: agentNodeId(sAg.id),
                  targetNodeId: agentNodeId(tAg.id),
                  type: c.type || 'dependency',
                  label: c.label,
                  createdBy: 'user',
                  createdAt: new Date().toISOString(),
                });
              }
            }
            return {
              ...prev,
              workspaces: {
                ...(prev.workspaces || {}),
                [sessionId]: {
                  ...currWs,
                  attachedAgentIds: Array.from(attachedSet),
                  nodes: nextNodes,
                  connections: nextConns,
                },
              },
            };
          }

          const origin = findNonOverlappingPasteOrigin({
            desiredOrigin: { x: desiredX, y: desiredY },
            offsets: bundleOffsets,
            existingRects: collectExistingRects(prev.nodes),
          });
          const nextNodes = { ...prev.nodes };
          createdAgents.forEach((created, i) => {
            const off = bundleOffsets[i];
            const nid = agentNodeId(created.id);
            nextNodes[nid] = {
              nodeId: nid,
              kind: 'agent',
              refId: created.id,
              x: snapToGrid(origin.x + off.dx),
              y: snapToGrid(origin.y + off.dy),
              width: DEFAULT_NODE_WIDTH,
              height: DEFAULT_NODE_HEIGHT,
            };
          });

          const nextConns: WorkflowConnection[] = [...prev.connections];
          for (const c of bundle.connections) {
            const sAg = nameMapping.get(c.sourceName);
            const tAg = nameMapping.get(c.targetName);
            if (sAg && tAg && sAg.id !== tAg.id) {
              nextConns.push({
                id: `conn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
                sourceNodeId: agentNodeId(sAg.id),
                targetNodeId: agentNodeId(tAg.id),
                type: c.type || 'dependency',
                label: c.label,
                createdBy: 'user',
                createdAt: new Date().toISOString(),
              });
            }
          }
          return { ...prev, nodes: nextNodes, connections: nextConns };
        },
        { pushUndo: true, agentsBeforeSnapshot: agentsBefore }
      );

      showToast(tf(t.toasts.pastedAgents, { count: createdAgents.length }));
      return createdAgents;
    },
    [
      commitAgentMapChange,
      saveAgentProfile,
      showToast,
      t.toasts.clipboardEmptyOrInvalid,
      t.toasts.pastedAgents,
      tf,
    ]
  );

  const duplicateSelectedAgents = useCallback(
    async (agentIds: string[], sessionId?: string | null): Promise<CustomAgentProfile[]> => {
      const selected = customAgentsRef.current.filter((a) => agentIds.includes(a.id));
      if (selected.length === 0) return [];
      const doc = agentMapDocRef.current;
      const ws = sessionId ? doc.workspaces?.[sessionId] : undefined;
      const layouts = ws ? ws.nodes : doc.nodes;
      const conns = ws ? ws.connections : doc.connections;
      const bundle = buildMultiAgentClipboardBundle({
        agents: selected,
        layouts,
        connections: conns,
      });
      const firstPos = layouts[agentNodeId(selected[0].id)];
      const pasted = await pasteAgentsFromClipboard(
        JSON.stringify(bundle),
        firstPos ? { x: firstPos.x + 32, y: firstPos.y + 32 } : undefined,
        sessionId
      );
      if (pasted.length > 0) {
        showToast(tf(t.toasts.duplicatedAgents, { count: pasted.length }));
      }
      return pasted;
    },
    [pasteAgentsFromClipboard, showToast, t.toasts.duplicatedAgents, tf]
  );

  const deleteSelectedGraphNodes = useCallback(
    async (agentIds: string[], nodeIds: string[], sessionId?: string | null) => {
      const nodeSet = new Set(nodeIds);
      const agentIdSet = new Set(agentIds);

      if (sessionId) {
        await commitAgentMapChange((prev) => {
          const currWs = prev.workspaces?.[sessionId] || {
            attachedAgentIds: [],
            nodes: {},
            connections: [],
          };
          const nextNodes = { ...currWs.nodes };
          for (const nid of nodeSet) {
            if (nid.startsWith('agent:')) {
              delete nextNodes[nid];
            } else {
              const existing = nextNodes[nid];
              if (existing) {
                nextNodes[nid] = { ...existing, hidden: true };
              } else if (nid.startsWith('session:')) {
                nextNodes[nid] = {
                  nodeId: nid,
                  kind: 'session',
                  refId: nid.slice(8),
                  x: 48,
                  y: 48,
                  width: 264,
                  height: 112,
                  hidden: true,
                };
              } else if (nid.startsWith('subagent:')) {
                nextNodes[nid] = {
                  nodeId: nid,
                  kind: 'subagent',
                  refId: nid.slice(9),
                  x: 48,
                  y: 224,
                  width: 264,
                  height: 112,
                  hidden: true,
                };
              }
            }
          }
          const nextConns = currWs.connections.filter(
            (c) => !nodeSet.has(c.sourceNodeId) && !nodeSet.has(c.targetNodeId)
          );
          const nextAttached = currWs.attachedAgentIds.filter((id) => !agentIdSet.has(id));
          return {
            ...prev,
            workspaces: {
              ...(prev.workspaces || {}),
              [sessionId]: {
                ...currWs,
                attachedAgentIds: nextAttached,
                nodes: nextNodes,
                connections: nextConns,
              },
            },
          };
        });
        return;
      }

      const agentsToDelete = customAgents.filter((a) => agentIds.includes(a.id));
      await commitAgentMapChange((prev) => {
        const nextNodes = { ...prev.nodes };
        for (const nid of nodeSet) {
          if (nid.startsWith('agent:')) {
            delete nextNodes[nid];
          } else {
            const existing = nextNodes[nid];
            if (existing) {
              nextNodes[nid] = { ...existing, hidden: true };
            } else if (nid.startsWith('session:')) {
              nextNodes[nid] = {
                nodeId: nid,
                kind: 'session',
                refId: nid.slice(8),
                x: 48,
                y: 48,
                width: 264,
                height: 112,
                hidden: true,
              };
            } else if (nid.startsWith('subagent:')) {
              nextNodes[nid] = {
                nodeId: nid,
                kind: 'subagent',
                refId: nid.slice(9),
                x: 48,
                y: 224,
                width: 264,
                height: 112,
                hidden: true,
              };
            }
          }
        }
        const nextConns = prev.connections.filter(
          (c) => !nodeSet.has(c.sourceNodeId) && !nodeSet.has(c.targetNodeId)
        );
        return { ...prev, nodes: nextNodes, connections: nextConns };
      });

      for (const ag of agentsToDelete) {
        await deleteAgentProfile(ag);
      }
    },
    [commitAgentMapChange, customAgents, deleteAgentProfile]
  );

  const cutSelectedNodes = useCallback(
    async (agentIds: string[], selectedNodeIds: string[], sessionId?: string | null) => {
      await copySelectedAgentsToClipboard(agentIds, selectedNodeIds, sessionId);
      await deleteSelectedGraphNodes(agentIds, selectedNodeIds, sessionId);
      showToast(tf(t.toasts.cutMultiAgents, { count: selectedNodeIds.length }));
    },
    [copySelectedAgentsToClipboard, deleteSelectedGraphNodes, showToast, t.toasts.cutMultiAgents, tf]
  );

  // =========================================================================
  // FREELMMAPI PROVIDER EVALUATION
  // =========================================================================
  const saveFreeLlmConfig = useCallback(
    (url: string, apiKey: string) => {
      const cleanUrl = normalizeEndpointUrl(url) || DEFAULT_SETTINGS.freeLlmApiUrl;
      const cleanKey = apiKey.trim();
      setSettings((prev) => ({
        ...prev,
        freeLlmApiUrl: cleanUrl,
        freeLlmApiKey: cleanKey,
      }));
      void savePersistedSecret('freeLlmApiKey', cleanKey);
      setProviderEvaluationMessage(null);
      if (!cleanKey) {
        setProviderCompatibility('unconfigured');
        showToast(tRef.current.runtime.providerSavedNoKey);
      } else {
        setProviderCompatibility('untested');
        showToast(tRef.current.runtime.providerSavedUntested);
      }
    },
    [showToast]
  );

  const evaluateFreeLlmApi = useCallback(
    async (urlOverride?: string, keyOverride?: string): Promise<boolean> => {
      const cleanUrl = normalizeEndpointUrl(urlOverride ?? settings.freeLlmApiUrl);
      const cleanKey = (keyOverride ?? settings.freeLlmApiKey).trim();

      if (!cleanKey) {
        setProviderCompatibility('unconfigured');
        setProviderCheckState('error');
        const msg = tRef.current.runtime.providerKeyEmpty;
        setProviderEvaluationMessage(msg);
        showToast(msg);
        return false;
      }

      if (!isValidHttpUrl(cleanUrl)) {
        setProviderCompatibility('unreachable');
        setProviderCheckState('error');
        const msg = tRef.current.runtime.providerUrlInvalid;
        setProviderEvaluationMessage(msg);
        showToast(msg);
        return false;
      }

      if (providerBtnTimerRef.current) {
        window.clearTimeout(providerBtnTimerRef.current);
      }
      setProviderCheckState('loading');
      setProviderEvaluationMessage(null);

      if (bridgeStatus === 'connected') {
        try {
          const res = await bridgeFetch('/provider/evaluate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: cleanUrl, apiKey: cleanKey }),
          });
          if (res.ok) {
            const data = (await res.json()) as {
              compatible: boolean;
              classification: ProviderCompatibility;
              message: string;
            };
            setProviderCompatibility(data.classification);
            setProviderEvaluationMessage(data.message);
            setProviderCheckState(data.compatible ? 'success' : 'error');
            showToast(
              data.compatible
                ? tRef.current.runtime.providerCompatibleShort
                : tRef.current.runtime.providerIncompatibleShort
            );
            providerBtnTimerRef.current = window.setTimeout(() => {
              setProviderCheckState('idle');
            }, 2800);
            return data.compatible;
          }
        } catch {
          // Fall through to direct browser probe
        }
      }

      const rootBase = cleanUrl.replace(/\/v1$/i, '');
      let modelsStatus: number | null = null;
      let messagesStatus: number | null = null;

      try {
        const modelsRes = await fetch(`${rootBase}/v1/models`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${cleanKey}` },
          signal: AbortSignal.timeout(3500),
        });
        modelsStatus = modelsRes.status;
      } catch {
        modelsStatus = null;
      }

      if (modelsStatus !== null) {
        try {
          const msgRes = await fetch(`${rootBase}/v1/messages`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-key': cleanKey,
              Authorization: `Bearer ${cleanKey}`,
              'anthropic-version': '2023-06-01',
            },
            body: JSON.stringify({
              model: 'claude-sonnet-4-5',
              max_tokens: 1,
              messages: [{ role: 'user', content: 'ping' }],
            }),
            signal: AbortSignal.timeout(4000),
          });
          messagesStatus = msgRes.status;
        } catch {
          messagesStatus = null;
        }
      }

      const classification = classifyProviderProbe({
        hasApiKey: Boolean(cleanKey),
        modelsStatus,
        messagesStatus,
      });

      setProviderCompatibility(classification);
      if (classification === 'compatible') {
        setProviderEvaluationMessage(
          tf(t.runtime.providerCompatibleMsg, { status: messagesStatus ?? '' })
        );
        setProviderCheckState('success');
        showToast(t.runtime.providerCompatibleToast);
      } else if (classification === 'openai-incompatible') {
        setProviderEvaluationMessage(t.runtime.providerOpenAiMsg);
        setProviderCheckState('error');
        showToast(t.runtime.providerOpenAiToast, 'warning');
      } else {
        setProviderEvaluationMessage(
          tf(t.runtime.providerUnreachableMsg, { url: rootBase })
        );
        setProviderCheckState('error');
        showToast(t.runtime.providerUnreachableToast, 'error');
      }

      providerBtnTimerRef.current = window.setTimeout(() => {
        setProviderCheckState('idle');
      }, 2800);
      return classification === 'compatible';
    },
    [bridgeFetch, bridgeStatus, settings.freeLlmApiKey, settings.freeLlmApiUrl, showToast, t, tf]
  );

  // =========================================================================
  // CONVERSATION & SINGLE CLAUDE CODE STREAMING
  // =========================================================================
  const selectWorkspace = useCallback(
    (ws: WorkspaceItem) => {
      setActiveWorkspace(ws);
      const wsName =
        ws.id === 'ws-current'
          ? t.workspaces.current
          : ws.id === 'ws-custom'
            ? t.workspaces.custom
            : ws.name;
      showToast(tf(t.toasts.workspaceSelected, { name: wsName }));
    },
    [showToast, t.toasts.workspaceSelected, t.workspaces.current, t.workspaces.custom, tf]
  );

  const startNewChatDraft = useCallback(() => {
    setActiveConversationId(null);
    setActiveTab('chat');
  }, []);

  const createConversation = useCallback(
    (options?: {
      silent?: boolean;
      initialTitle?: string;
      stayOnTab?: boolean;
      requestedAgentName?: string | null;
    }): ConversationSession => {
      const newId = `conv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const nextTitle =
        options?.initialTitle?.trim() ||
        getNextChatTitle(conversationsRef.current.map((c) => c.title));
      const created = createEmptyConversation(newId, nextTitle, activeWorkspace.id);
      created.requestedAgentName = options?.requestedAgentName ?? null;
      created.runtimeStatus =
        bridgeStatus === 'connected' && claudeCliAvailable ? 'idle' : 'disconnected';
      created.updatedAt = tRef.current.runtime.conversationReadyUpdatedAt;
      created.currentStage = tRef.current.runtime.conversationReadyStage;
      setConversations((prev) => {
        const next = [created, ...prev];
        conversationsRef.current = next;
        return next;
      });
      activeConversationIdRef.current = newId;
      setActiveConversationId(newId);
      if (!options?.stayOnTab) {
        setActiveTab('chat');
      }
      if (!options?.silent) {
        showToast(
          formatTemplate(tRef.current.toasts.conversationStarted, { title: nextTitle }),
          'info'
        );
      }
      return created;
    },
    [activeWorkspace.id, bridgeStatus, claudeCliAvailable, showToast]
  );

  const selectConversation = useCallback((convId: string) => {
    activeConversationIdRef.current = convId;
    setActiveConversationId(convId);
    setActiveTab('chat');
  }, []);

  const renameConversation = useCallback(
    (convId: string, newTitle: string) => {
      const trimmed = newTitle.trim();
      if (!trimmed) return;
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, title: trimmed } : c))
      );
      showToast(formatTemplate(tRef.current.toasts.conversationRenamed, { title: trimmed }));
    },
    [showToast]
  );

  const deleteConversation = useCallback(
    (convId: string) => {
      const removal = computeConversationRemoval(
        conversationsRef.current,
        activeConversationIdRef.current,
        convId
      );
      if (!removal.found) return;

      // Persist atomically FIRST; if storage fails, keep live streams and UI state intact
      try {
        persistConversationRemovalAtomic(
          window.localStorage,
          {
            conversationsKey: STORAGE_KEY_CONVERSATIONS,
            activeKey: STORAGE_KEY_ACTIVE_CONV,
          },
          removal.nextConversations,
          removal.nextActiveId
        );
      } catch (err) {
        showToast(
          err instanceof Error
            ? err.message
            : tRef.current.toasts.conversationDeleteStorageErr,
          'error'
        );
        return;
      }

      // Guard against late SSE events or in-flight /session/send responses
      deletedConversationIdsRef.current.add(convId);

      const inFlightCtrl = sendAbortControllersRef.current.get(convId);
      if (inFlightCtrl) {
        inFlightCtrl.abort();
        sendAbortControllersRef.current.delete(convId);
      }

      const existingEs = eventSourcesRef.current.get(convId);
      if (existingEs) {
        existingEs.close();
        eventSourcesRef.current.delete(convId);
      }

      if (bridgeStatus === 'connected') {
        void bridgeFetch(`/session/${encodeURIComponent(convId)}/stop`, {
          method: 'POST',
        }).catch(() => undefined);
      }

      const currInspector = inspectorTargetRef.current;
      if (
        currInspector &&
        'conversationId' in currInspector &&
        currInspector.conversationId === convId
      ) {
        closeInspector();
      }

      conversationsRef.current = removal.nextConversations;
      activeConversationIdRef.current = removal.nextActiveId;
      setConversations(removal.nextConversations);
      setActiveConversationId(removal.nextActiveId);

      const subagentIds = (removal.removed?.nativeSubagents || []).map((sa) => sa.id);
      const currentDoc = agentMapDocRef.current;
      if (pruneAgentMapForConversation(currentDoc, convId, subagentIds) !== currentDoc) {
        void commitAgentMapChange(
          (prev) => pruneAgentMapForConversation(prev, convId, subagentIds),
          { pushUndo: false }
        );
      }

      setComposerDraft(convId, '');
      showToast(tRef.current.toasts.conversationDeleted, 'info');
    },
    [bridgeFetch, bridgeStatus, closeInspector, commitAgentMapChange, setComposerDraft, showToast]
  );

  const clearConversationContext = useCallback(
    (convId: string) => {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === convId
            ? {
                ...c,
                claudeSessionId: null,
                messages: [],
                toolTrace: [],
                fileChanges: [],
                nativeSubagents: [],
                currentStage: tRef.current.runtime.stageContextCleared,
                activeFile: null,
                pendingPermission: null,
                updatedAt: tRef.current.runtime.updatedAtCleared,
              }
            : c
        )
      );
      showToast(tRef.current.runtime.toastContextCleared);
    },
    [showToast]
  );

  const setConversationRequestedAgent = useCallback(
    (convId: string, agentName: string | null) => {
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, requestedAgentName: agentName } : c))
      );
    },
    []
  );

  const updateConversation = useCallback(
    (convId: string, updater: (c: ConversationSession) => ConversationSession) => {
      if (deletedConversationIdsRef.current.has(convId)) return;
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? updater(c) : c))
      );
    },
    []
  );

  const createSessionSseHandler = useCallback(
    (params: {
      convId: string;
      es: EventSource;
      assistantMsgId: string;
      nowStr: string;
    }) => {
      const { convId, es, assistantMsgId, nowStr } = params;
      let receivedPartialTokens = false;

      return (evt: MessageEvent) => {
        if (deletedConversationIdsRef.current.has(convId)) {
          es.close();
          if (eventSourcesRef.current.get(convId) === es) {
            eventSourcesRef.current.delete(convId);
          }
          return;
        }
        try {
          const payload = JSON.parse(evt.data) as {
            type: string;
            event?: Record<string, unknown>;
            text?: string;
            message?: string;
            sessionId?: string | null;
            exitCode?: number | null;
            requestId?: string;
            allow?: boolean;
          };

          const ts = new Date().toTimeString().slice(0, 8);
          const dict = tRef.current;

          if (payload.type === 'claude:event' && payload.event) {
            const delta = parseClaudeNdjsonEvent(payload.event, ts);
            if (delta.partialTextDeltas.length > 0) {
              receivedPartialTokens = true;
            }
            if (delta.runtimeModel) {
              setCliModelState((prev) => ({
                ...prev,
                runtimeObservedModel: delta.runtimeModel || prev.runtimeObservedModel,
                activeModel: prev.activeModel || delta.runtimeModel || null,
                activeModelSource: prev.activeModelSource || 'cli-runtime',
                activeModelVerified: true,
              }));
            }

            updateConversation(convId, (c) => {
              let nextToolTrace = [...c.toolTrace];
              if (delta.toolStarts.length > 0) {
                nextToolTrace = [...nextToolTrace, ...delta.toolStarts];
              }
              if (delta.toolCompletions.length > 0) {
                nextToolTrace = nextToolTrace.map((item) => {
                  const done = delta.toolCompletions.find((dc) => dc.id === item.id);
                  if (!done) return item;
                  return {
                    ...item,
                    status: done.isError ? 'error' : 'completed',
                    resultSummary: done.resultText || done.summary,
                  };
                });
              }

              let nextFileChanges: FileChangeRecord[] = [...c.fileChanges];
              if (delta.fileChanges.length > 0) {
                nextFileChanges = [...nextFileChanges, ...delta.fileChanges];
              }
              if (delta.toolCompletions.length > 0) {
                nextFileChanges = nextFileChanges.map((fc) => {
                  const matchingToolId = fc.id.replace(/^fc-/, '');
                  const done = delta.toolCompletions.find(
                    (dc) => dc.id === matchingToolId
                  );
                  if (!done) return fc;
                  return {
                    ...fc,
                    status: done.isError ? 'error' : 'applied',
                  };
                });
              }

              let nextSubagents = [...c.nativeSubagents];
              if (delta.nativeSubagents.length > 0) {
                nextSubagents = [...nextSubagents, ...delta.nativeSubagents];
              }
              if (delta.toolCompletions.length > 0) {
                nextSubagents = nextSubagents.map((sa) => {
                  const done = delta.toolCompletions.find((dc) => dc.id === sa.id);
                  return done ? { ...sa, status: 'completed' } : sa;
                });
              }

              const nextMessages = c.messages.map((m) => {
                if (m.id !== assistantMsgId) return m;
                let nextText = m.content;
                if (delta.partialTextDeltas.length > 0) {
                  nextText = `${m.content}${delta.partialTextDeltas.join('')}`;
                } else if (!receivedPartialTokens && delta.assistantTextChunks.length > 0) {
                  nextText = `${m.content}${m.content ? '\n' : ''}${delta.assistantTextChunks.join('\n')}`;
                } else if (!m.content && delta.resultText) {
                  nextText = delta.resultText;
                }

                return {
                  ...m,
                  content: nextText,
                  toolTrace: nextToolTrace.filter((item) => item.timestamp >= nowStr),
                  fileChanges: nextFileChanges.filter((f) => f.timestamp >= nowStr),
                  nativeSubagents: nextSubagents.filter((s) => s.startedAt >= nowStr),
                };
              });

              const nextStatus: ClaudeRuntimeStatus = delta.permissionRequest
                ? 'awaiting-permission'
                : delta.isFinalResult
                  ? 'idle'
                  : c.runtimeStatus;

              return {
                ...c,
                claudeSessionId: delta.sessionId || c.claudeSessionId,
                messages: nextMessages,
                toolTrace: nextToolTrace,
                fileChanges: nextFileChanges,
                nativeSubagents: nextSubagents,
                activeFile: delta.activeFile || c.activeFile,
                currentStage: delta.stageLabel || c.currentStage,
                pendingPermission: delta.permissionRequest || c.pendingPermission,
                runtimeStatus: nextStatus,
              };
            });
          } else if (payload.type === 'claude:stdout' && payload.text) {
            updateConversation(convId, (c) => ({
              ...c,
              messages: c.messages.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      content: `${m.content}${m.content ? '\n' : ''}${payload.text}`,
                    }
                  : m
              ),
            }));
          } else if (payload.type === 'claude:stderr' && payload.text) {
            updateConversation(convId, (c) => ({
              ...c,
              currentStage: payload.text || c.currentStage,
            }));
          } else if (payload.type === 'claude:pty_data') {
            const chunkText =
              typeof (payload as { cleanText?: string }).cleanText === 'string'
                ? (payload as { cleanText?: string }).cleanText!
                : typeof (payload as { data?: string }).data === 'string'
                  ? (payload as { data?: string }).data!
                  : '';
            if (chunkText) {
              updateConversation(convId, (c) => {
                const nextPty = `${c.ptyOutput || ''}${chunkText}`.slice(-48_000);
                const nextMessages = c.messages.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, content: `${m.content}${chunkText}` }
                    : m
                );
                return {
                  ...c,
                  ptyActive: true,
                  ptyOutput: nextPty,
                  messages: nextMessages,
                };
              });
            }
          } else if (payload.type === 'claude:teammate') {
            const tm = (payload as { teammate?: RuntimeTeammateTrace }).teammate;
            if (tm && tm.id) {
              updateConversation(convId, (c) => {
                const existing = Array.isArray(c.teammates) ? c.teammates : [];
                const idx = existing.findIndex((item) => item.id === tm.id);
                const nextTeammates =
                  idx >= 0
                    ? existing.map((item, i) =>
                        i === idx ? { ...item, ...tm, lastActivity: ts } : item
                      )
                    : [...existing, { ...tm, lastActivity: ts }];
                return {
                  ...c,
                  teammates: nextTeammates,
                  currentStage: `${tm.name}: ${tm.task || tm.status}`,
                };
              });
            }
          } else if (payload.type === 'claude:interactive_permission') {
            const permReq = (
              payload as { permissionRequest?: ConversationSession['pendingPermission'] }
            ).permissionRequest;
            if (permReq) {
              updateConversation(convId, (c) => ({
                ...c,
                runtimeStatus: 'awaiting-permission',
                pendingPermission: permReq,
                currentStage: permReq.description || c.currentStage,
              }));
            }
          } else if (payload.type === 'session:permission_resolved') {
            updateConversation(convId, (c) => ({
              ...c,
              runtimeStatus: 'running',
              pendingPermission: null,
              currentStage: payload.allow
                ? dict.runtime.stagePermApproved
                : dict.runtime.stagePermDenied,
            }));
          } else if (payload.type === 'session:stopped') {
            updateConversation(convId, (c) => ({
              ...c,
              runtimeStatus: 'idle',
              ptyActive: false,
              pendingPermission: null,
              currentStage: dict.runtime.stageStoppedByUser,
              updatedAt: ts.slice(0, 5),
            }));
            es.close();
            if (eventSourcesRef.current.get(convId) === es) {
              eventSourcesRef.current.delete(convId);
            }
          } else if (payload.type === 'session:error') {
            updateConversation(convId, (c) => ({
              ...c,
              runtimeStatus: 'error',
              ptyActive: false,
              pendingPermission: null,
              currentStage: formatTemplate(dict.runtime.cliProcessError, {
                message: payload.message || dict.common.failed,
              }),
              messages: c.messages.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      isError: true,
                      content:
                        m.content ||
                        formatTemplate(dict.runtime.cliProcessError, {
                          message: payload.message || dict.common.failed,
                        }),
                    }
                  : m
              ),
            }));
            es.close();
            if (eventSourcesRef.current.get(convId) === es) {
              eventSourcesRef.current.delete(convId);
            }
          } else if (payload.type === 'session:completed') {
            updateConversation(convId, (c) => ({
              ...c,
              claudeSessionId: payload.sessionId || c.claudeSessionId,
              ptyActive: false,
              runtimeStatus:
                payload.exitCode && payload.exitCode !== 0 ? 'error' : 'idle',
              pendingPermission: null,
              currentStage:
                payload.exitCode && payload.exitCode !== 0
                  ? formatTemplate(dict.runtime.runExitedWithCode, { code: payload.exitCode })
                  : dict.runtime.runReadyNext,
              updatedAt: ts.slice(0, 5),
              messages: c.messages.map((m) => {
                if (m.id !== assistantMsgId) return m;
                if (m.content.trim()) return m;
                return {
                  ...m,
                  isError: Boolean(payload.exitCode && payload.exitCode !== 0),
                  content:
                    payload.exitCode && payload.exitCode !== 0
                      ? formatTemplate(dict.runtime.runEndedWithCodeContent, {
                          code: payload.exitCode,
                        })
                      : dict.runtime.runEndedContent,
                };
              }),
            }));
            es.close();
            if (eventSourcesRef.current.get(convId) === es) {
              eventSourcesRef.current.delete(convId);
            }
          }
        } catch {
          // Ignore malformed SSE frames
        }
      };
    },
    [updateConversation]
  );

  const openAuthenticatedEventSource = useCallback(
    async (convId: string): Promise<{ es: EventSource } | { error: string }> => {
      const cleanBridge = normalizeEndpointUrl(settingsRef.current.localBridgeUrl);
      const ticketRes = await bridgeFetch(
        `/session/${encodeURIComponent(convId)}/stream-ticket`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(5000),
        }
      );
      if (!ticketRes.ok) {
        const body = (await ticketRes.json().catch(() => ({}))) as { error?: string };
        return {
          error:
            body.error ||
            tf(tRef.current.runtime.bridgeRejectedSession, { status: ticketRes.status }),
        };
      }
      const { ticket } = (await ticketRes.json()) as { ticket?: string };
      if (!ticket) {
        return { error: tRef.current.runtime.bridgeMissingStreamTicket };
      }
      const es = new EventSource(
        `${cleanBridge}/session/${encodeURIComponent(convId)}/events?ticket=${encodeURIComponent(ticket)}`
      );
      return { es };
    },
    [bridgeFetch, tf]
  );

  const sendPromptToClaude = useCallback(
    async (
      convId: string,
      rawPrompt: string,
      options?: {
        overrideConv?: ConversationSession;
        displayContent?: string;
        attachments?: ChatAttachmentMeta[];
        replaceErrorMessageId?: string;
      }
    ): Promise<{ ok: boolean; error?: string }> => {
      const promptTrimmed = rawPrompt.trim();
      if (!promptTrimmed || deletedConversationIdsRef.current.has(convId)) {
        return { ok: false };
      }
      if (inFlightSendKeysRef.current.has(convId)) {
        return { ok: false, error: tRef.current.runtime.previousRequestStillSending };
      }

      const { agentName: mentionedAgent, cleanPrompt } =
        extractAgentMention(promptTrimmed);
      const targetConv =
        options?.overrideConv || conversationsRef.current.find((c) => c.id === convId);

      // Agent profile is strictly optional: only passed when explicitly mentioned (@name) or pinned
      const optionalAgentCandidate = mentionedAgent || targetConv?.requestedAgentName || null;
      const optionalAgent =
        optionalAgentCandidate &&
        customAgentsRef.current.some((a) => a.name === optionalAgentCandidate && a.enabled)
          ? optionalAgentCandidate
          : null;

      const nowStr = new Date().toTimeString().slice(0, 8);
      const displayText = options?.displayContent?.trim() || promptTrimmed;
      const autoTitle =
        targetConv &&
        targetConv.messages.length === 0 &&
        /^(Chat|Sesi)\s+\d+$/i.test(targetConv.title)
          ? displayText.slice(0, 38) + (displayText.length > 38 ? '...' : '')
          : targetConv?.title || displayText.slice(0, 38) || 'Chat';

      // Honest check: never simulate AI replies and never discard user draft when Bridge/CLI is missing
      if (bridgeStatus !== 'connected' || !claudeCliAvailable) {
        const errText =
          bridgeStatus !== 'connected'
            ? tf(t.runtime.cannotRunBridgeMissing, { url: settings.localBridgeUrl })
            : tf(t.runtime.cannotRunCliMissing, { error: claudeCliError || t.common.inactive });
        showToast(errText, 'warning');
        return { ok: false, error: errText };
      }

      inFlightSendKeysRef.current.add(convId);

      const prevCtrl = sendAbortControllersRef.current.get(convId);
      if (prevCtrl) {
        prevCtrl.abort();
        sendAbortControllersRef.current.delete(convId);
      }

      const prevEs = eventSourcesRef.current.get(convId);
      if (prevEs) {
        prevEs.close();
        eventSourcesRef.current.delete(convId);
      }

      let es: EventSource;
      try {
        const opened = await openAuthenticatedEventSource(convId);
        if ('error' in opened) {
          inFlightSendKeysRef.current.delete(convId);
          showToast(opened.error, 'error');
          return { ok: false, error: opened.error };
        }
        es = opened.es;
      } catch (err) {
        inFlightSendKeysRef.current.delete(convId);
        const msg = tf(tRef.current.runtime.bridgeContactFailed, {
          error: err instanceof Error ? err.message : tRef.current.common.failed,
        });
        showToast(msg, 'error');
        return { ok: false, error: msg };
      }

      const assistantMsgId = `ast-${Date.now()}`;
      const bufferedEvents: MessageEvent[] = [];
      es.onmessage = (evt) => {
        bufferedEvents.push(evt);
      };
      eventSourcesRef.current.set(convId, es);

      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 15_000);
      sendAbortControllersRef.current.set(convId, controller);

      try {
        const res = await bridgeFetch('/session/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            conversationId: convId,
            prompt: cleanPrompt,
            cwd: effectiveWorkspacePath !== '.' ? effectiveWorkspacePath : undefined,
            claudeSessionId: targetConv?.claudeSessionId || undefined,
            permissionMode: settings.permissionPolicy,
            effortLevel: settings.effortLevel,
            model: settings.primaryModel,
            bareMode: settings.bareMode,
            agentName: optionalAgent || undefined,
            providerUrl:
              providerCompatibility === 'compatible' ? settings.freeLlmApiUrl : undefined,
            providerApiKey:
              providerCompatibility === 'compatible' ? settings.freeLlmApiKey : undefined,
            providerCompatible: providerCompatibility === 'compatible',
          }),
        });

        if (controller.signal.aborted || deletedConversationIdsRef.current.has(convId)) {
          es.close();
          if (eventSourcesRef.current.get(convId) === es) {
            eventSourcesRef.current.delete(convId);
          }
          return { ok: false, error: tRef.current.runtime.requestCancelledOrTimedOut };
        }

        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as { error?: string };
          const errText =
            errBody.error ||
            tf(tRef.current.runtime.bridgeRejectedSession, { status: res.status });
          es.close();
          if (eventSourcesRef.current.get(convId) === es) {
            eventSourcesRef.current.delete(convId);
          }
          showToast(errText, 'error');
          return { ok: false, error: errText };
        }

        // Accepted by Local Bridge — now append (or replace on retry) messages cleanly
        const userMsg: ChatMessage = {
          id: `usr-${Date.now()}`,
          role: 'user',
          timestamp: nowStr,
          content: displayText,
          ...(options?.attachments && options.attachments.length > 0
            ? { attachments: options.attachments }
            : {}),
        };

        const assistantPlaceholder: ChatMessage = {
          id: assistantMsgId,
          role: 'assistant',
          timestamp: nowStr,
          content: '',
          retryPrompt: promptTrimmed,
          toolTrace: [],
          fileChanges: [],
          nativeSubagents: [],
        };

        updateConversation(convId, (c) => {
          const baseMessages = options?.replaceErrorMessageId
            ? c.messages.map((m) =>
                m.id === options.replaceErrorMessageId ? assistantPlaceholder : m
              )
            : [...c.messages, userMsg, assistantPlaceholder];
          return {
            ...c,
            title: autoTitle,
            runtimeStatus: 'running',
            currentStage: optionalAgent
              ? formatTemplate(tRef.current.runtime.stageRunningWithAgent, { agent: optionalAgent })
              : tRef.current.runtime.stageRunningNative,
            pendingPermission: null,
            updatedAt: tRef.current.runtime.updatedAtRunning,
            messages: baseMessages,
          };
        });

        const handler = createSessionSseHandler({ convId, es, assistantMsgId, nowStr });
        es.onmessage = handler;
        for (const buffered of bufferedEvents) {
          handler(buffered);
        }

        return { ok: true };
      } catch (err) {
        es.close();
        if (eventSourcesRef.current.get(convId) === es) {
          eventSourcesRef.current.delete(convId);
        }
        const isAbort = err instanceof Error && err.name === 'AbortError';
        if (deletedConversationIdsRef.current.has(convId)) {
          return { ok: false };
        }
        const msg = isAbort
          ? tRef.current.runtime.bridgeRequestTimeout
          : tf(tRef.current.runtime.bridgeContactFailed, {
              error: err instanceof Error ? err.message : tRef.current.common.failed,
            });
        showToast(msg, 'error');
        return { ok: false, error: msg };
      } finally {
        window.clearTimeout(timeoutId);
        inFlightSendKeysRef.current.delete(convId);
        if (sendAbortControllersRef.current.get(convId) === controller) {
          sendAbortControllersRef.current.delete(convId);
        }
      }
    },
    [
      bridgeFetch,
      bridgeStatus,
      claudeCliAvailable,
      claudeCliError,
      createSessionSseHandler,
      effectiveWorkspacePath,
      openAuthenticatedEventSource,
      providerCompatibility,
      settings.bareMode,
      settings.effortLevel,
      settings.freeLlmApiKey,
      settings.freeLlmApiUrl,
      settings.localBridgeUrl,
      settings.permissionPolicy,
      settings.primaryModel,
      showToast,
      t,
      tf,
      updateConversation,
    ]
  );

  const retryFailedMessage = useCallback(
    async (convId: string, errorMessageId: string): Promise<{ ok: boolean; error?: string }> => {
      const conv = conversationsRef.current.find((c) => c.id === convId);
      if (!conv) return { ok: false, error: tRef.current.runtime.conversationNotFound };
      const errIdx = conv.messages.findIndex((m) => m.id === errorMessageId);
      if (errIdx === -1) return { ok: false, error: tRef.current.runtime.errorMessageNotFound };
      const errMsg = conv.messages[errIdx];
      let promptToRetry = errMsg.retryPrompt || '';
      if (!promptToRetry) {
        for (let i = errIdx - 1; i >= 0; i -= 1) {
          if (conv.messages[i].role === 'user' && conv.messages[i].content.trim()) {
            promptToRetry = conv.messages[i].content;
            break;
          }
        }
      }
      if (!promptToRetry.trim()) {
        return { ok: false, error: tRef.current.runtime.retryPromptNotFound };
      }
      return await sendPromptToClaude(convId, promptToRetry, {
        overrideConv: conv,
        replaceErrorMessageId: errorMessageId,
      });
    },
    [sendPromptToClaude]
  );

  /**
   * Submits a prompt from an unsaved New Chat draft.
   * Only creates and persists a conversation in Chat History once the Local Bridge
   * accepts the native Claude Code session (`POST /session/send` returns OK).
   */
  const submitDraftPrompt = useCallback(
    async (
      rawPrompt: string,
      options?: {
        requestedAgentName?: string | null;
        displayContent?: string;
        attachments?: ChatAttachmentMeta[];
      }
    ): Promise<{ ok: boolean; error?: string; conversation?: ConversationSession }> => {
      const promptTrimmed = rawPrompt.trim();
      if (!promptTrimmed) return { ok: false };
      if (inFlightSendKeysRef.current.has('__draft__')) {
        return { ok: false, error: tRef.current.runtime.previousDraftStillSending };
      }

      if (bridgeStatus !== 'connected' || !claudeCliAvailable) {
        const errText =
          bridgeStatus !== 'connected'
            ? tf(tRef.current.runtime.cannotRunBridgeMissing, {
                url: settings.localBridgeUrl,
              })
            : tf(tRef.current.runtime.cannotRunCliMissing, {
                error: claudeCliError || tRef.current.common.inactive,
              });
        showToast(errText, 'warning');
        return { ok: false, error: errText };
      }

      inFlightSendKeysRef.current.add('__draft__');

      const { agentName: mentionedAgent, cleanPrompt } =
        extractAgentMention(promptTrimmed);
      const optionalAgentCandidate = mentionedAgent || options?.requestedAgentName || null;
      const optionalAgent =
        optionalAgentCandidate &&
        customAgentsRef.current.some((a) => a.name === optionalAgentCandidate && a.enabled)
          ? optionalAgentCandidate
          : null;

      const convId = `conv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const nowStr = new Date().toTimeString().slice(0, 8);
      const assistantMsgId = `ast-${Date.now()}`;

      let es: EventSource;
      try {
        const opened = await openAuthenticatedEventSource(convId);
        if ('error' in opened) {
          inFlightSendKeysRef.current.delete('__draft__');
          showToast(opened.error, 'error');
          return { ok: false, error: opened.error };
        }
        es = opened.es;
      } catch (err) {
        inFlightSendKeysRef.current.delete('__draft__');
        const msg = tf(tRef.current.runtime.bridgeContactFailed, {
          error: err instanceof Error ? err.message : tRef.current.common.failed,
        });
        showToast(msg, 'error');
        return { ok: false, error: msg };
      }

      const bufferedEvents: MessageEvent[] = [];
      es.onmessage = (evt) => {
        bufferedEvents.push(evt);
      };
      eventSourcesRef.current.set(convId, es);

      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 15_000);
      sendAbortControllersRef.current.set(convId, controller);

      try {
        const res = await bridgeFetch('/session/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            conversationId: convId,
            prompt: cleanPrompt,
            cwd: effectiveWorkspacePath !== '.' ? effectiveWorkspacePath : undefined,
            permissionMode: settings.permissionPolicy,
            effortLevel: settings.effortLevel,
            model: settings.primaryModel,
            bareMode: settings.bareMode,
            agentName: optionalAgent || undefined,
            providerUrl:
              providerCompatibility === 'compatible' ? settings.freeLlmApiUrl : undefined,
            providerApiKey:
              providerCompatibility === 'compatible' ? settings.freeLlmApiKey : undefined,
            providerCompatible: providerCompatibility === 'compatible',
          }),
        });

        if (controller.signal.aborted || deletedConversationIdsRef.current.has(convId)) {
          es.close();
          if (eventSourcesRef.current.get(convId) === es) {
            eventSourcesRef.current.delete(convId);
          }
          return { ok: false, error: tRef.current.runtime.requestCancelledOrTimedOut };
        }

        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as { error?: string };
          const errText =
            errBody.error ||
            tf(tRef.current.runtime.bridgeRejectedSession, { status: res.status });
          es.close();
          if (eventSourcesRef.current.get(convId) === es) {
            eventSourcesRef.current.delete(convId);
          }
          showToast(errText, 'error');
          return { ok: false, error: errText };
        }

        const displayText = options?.displayContent?.trim() || promptTrimmed;
        const titleSource = displayText || cleanPrompt || promptTrimmed;
        const autoTitle =
          titleSource.slice(0, 38) + (titleSource.length > 38 ? '...' : '') || 'Chat';
        const userMsg: ChatMessage = {
          id: `usr-${Date.now()}`,
          role: 'user',
          timestamp: nowStr,
          content: displayText,
          ...(options?.attachments && options.attachments.length > 0
            ? { attachments: options.attachments }
            : {}),
        };
        const created = createEmptyConversation(convId, autoTitle, activeWorkspace.id);
        created.requestedAgentName = options?.requestedAgentName ?? null;
        created.runtimeStatus = 'running';
        created.currentStage = optionalAgent
          ? formatTemplate(tRef.current.runtime.stageRunningWithAgent, { agent: optionalAgent })
          : tRef.current.runtime.stageRunningNative;
        created.updatedAt = tRef.current.runtime.updatedAtRunning;
        created.messages = [
          userMsg,
          {
            id: assistantMsgId,
            role: 'assistant',
            timestamp: nowStr,
            content: '',
            retryPrompt: promptTrimmed,
            toolTrace: [],
            fileChanges: [],
            nativeSubagents: [],
          },
        ];

        setConversations((prev) => {
          const next = [created, ...prev];
          conversationsRef.current = next;
          return next;
        });
        activeConversationIdRef.current = convId;
        setActiveConversationId(convId);
        setActiveTab('chat');

        const handler = createSessionSseHandler({ convId, es, assistantMsgId, nowStr });
        es.onmessage = handler;
        for (const buffered of bufferedEvents) {
          handler(buffered);
        }

        return { ok: true, conversation: created };
      } catch (err) {
        es.close();
        if (eventSourcesRef.current.get(convId) === es) {
          eventSourcesRef.current.delete(convId);
        }
        if (deletedConversationIdsRef.current.has(convId)) {
          return { ok: false };
        }
        const isAbort = err instanceof Error && err.name === 'AbortError';
        const msg = isAbort
          ? tRef.current.runtime.bridgeRequestTimeout
          : tf(tRef.current.runtime.bridgeContactFailed, {
              error: err instanceof Error ? err.message : tRef.current.common.failed,
            });
        showToast(msg, 'error');
        return { ok: false, error: msg };
      } finally {
        window.clearTimeout(timeoutId);
        inFlightSendKeysRef.current.delete('__draft__');
        if (sendAbortControllersRef.current.get(convId) === controller) {
          sendAbortControllersRef.current.delete(convId);
        }
      }
    },
    [
      activeWorkspace.id,
      bridgeFetch,
      bridgeStatus,
      claudeCliAvailable,
      claudeCliError,
      createSessionSseHandler,
      effectiveWorkspacePath,
      openAuthenticatedEventSource,
      providerCompatibility,
      settings.bareMode,
      settings.effortLevel,
      settings.freeLlmApiKey,
      settings.freeLlmApiUrl,
      settings.localBridgeUrl,
      settings.permissionPolicy,
      settings.primaryModel,
      showToast,
      tf,
    ]
  );

  const refreshDiagnostics = useCallback(async (): Promise<BridgeDiagnosticsReport | null> => {
    setDiagnosticsLoading(true);
    try {
      const res = await bridgeFetch(`/diagnostics${cwdParam}${cwdParam ? '&' : '?'}refresh=1`, {
        method: 'GET',
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return null;
      const report = (await res.json()) as BridgeDiagnosticsReport;
      setDiagnosticsReport(report);
      return report;
    } catch {
      return null;
    } finally {
      setDiagnosticsLoading(false);
    }
  }, [bridgeFetch, cwdParam]);

  const downloadRedactedLogs = useCallback(async (): Promise<boolean> => {
    const lines: string[] = [
      `APL-CC-V4 Diagnostic Export (${new Date().toISOString()})`,
      `Mode: ${secretStorageMode}`,
      `Bridge Status: ${bridgeStatus}`,
      `CLI Available: ${claudeCliAvailable} (${claudeCliVersion || 'none'})`,
      '---',
    ];
    if (bridgeStatus === 'connected') {
      try {
        const res = await bridgeFetch('/diagnostics/logs?limit=300');
        if (res.ok) {
          const data = (await res.json()) as { entries?: string[] };
          if (Array.isArray(data.entries)) {
            lines.push(...data.entries);
          }
        }
      } catch {
        lines.push('[Could not fetch Bridge log entries]');
      }
    }
    const desktop = getDesktopApi();
    if (desktop) {
      const saved = await desktop.logs.exportRedacted(lines);
      if (saved.ok) {
        showToast(tRef.current.toasts.logsExported || 'Log diagnostik berhasil diekspor.', 'success');
        return true;
      }
      if (saved.error) showToast(saved.error, 'error');
      return false;
    }
    triggerTextDownload(
      `apl-cc-diagnostics-${new Date().toISOString().slice(0, 10)}.log`,
      `${lines.join('\n')}\n`
    );
    showToast(tRef.current.toasts.logsExported || 'Log diagnostik berhasil diekspor.', 'success');
    return true;
  }, [bridgeFetch, bridgeStatus, claudeCliAvailable, claudeCliVersion, secretStorageMode, showToast]);

  const dismissOnboarding = useCallback(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY_ONBOARDING_DONE, '1');
    } catch {
      // ignore
    }
    setDiagnosticsModalOpen(false);
  }, []);

  const exportBackupJson = useCallback(
    (settingsOnly = false) => {
      const bundle = buildStudioBackupBundle({
        language,
        settings,
        ...(settingsOnly
          ? {}
          : {
              conversations,
              customAgents,
              agentMapDoc,
            }),
      });
      const prefix = settingsOnly ? 'apl-cc-settings' : 'apl-cc-backup';
      triggerTextDownload(
        `${prefix}-${new Date().toISOString().slice(0, 10)}.json`,
        `${JSON.stringify(bundle, null, 2)}\n`,
        'application/json;charset=utf-8'
      );
      showToast(tRef.current.toasts.backupExported || 'Backup berhasil diekspor (tanpa secret).', 'success');
    },
    [agentMapDoc, conversations, customAgents, language, settings, showToast]
  );

  const importBackupJson = useCallback(
    (rawJson: string): { ok: boolean; error?: string } => {
      const parsed = parseStudioBackupBundle(rawJson);
      if (parsed.ok === false) {
        showToast(parsed.error, 'error');
        return { ok: false, error: parsed.error };
      }
      const { bundle } = parsed;
      const keysToSnapshot = [
        STORAGE_KEY_SETTINGS,
        STORAGE_KEY_CONVERSATIONS,
        STORAGE_KEY_ACTIVE_CONV,
        STORAGE_KEY_AGENTS,
        STORAGE_KEY_AGENT_MAP,
        STORAGE_KEY_AGENT_MAP_DIRTY,
      ];
      const storageSnapshot = new Map<string, string | null>();
      for (const k of keysToSnapshot) {
        try {
          storageSnapshot.set(k, window.localStorage.getItem(k));
        } catch {
          storageSnapshot.set(k, null);
        }
      }

      const nextSettingsSnapshot = bundle.settings
        ? {
            ...settingsRef.current,
            ...stripSecretsFromSettings(bundle.settings),
            bridgeToken: settingsRef.current.bridgeToken,
            freeLlmApiKey: settingsRef.current.freeLlmApiKey,
          }
        : null;
      const nextActiveId = bundle.conversations
        ? resolveActiveConversationId(bundle.conversations, null)
        : null;

      try {
        if (nextSettingsSnapshot) {
          window.localStorage.setItem(
            STORAGE_KEY_SETTINGS,
            JSON.stringify(stripSecretsFromSettings(nextSettingsSnapshot))
          );
        }
        if (bundle.conversations) {
          window.localStorage.setItem(
            STORAGE_KEY_CONVERSATIONS,
            JSON.stringify(bundle.conversations)
          );
          if (nextActiveId) {
            window.localStorage.setItem(STORAGE_KEY_ACTIVE_CONV, nextActiveId);
          } else {
            window.localStorage.removeItem(STORAGE_KEY_ACTIVE_CONV);
          }
        }
        if (bundle.customAgents) {
          window.localStorage.setItem(
            STORAGE_KEY_AGENTS,
            JSON.stringify(bundle.customAgents)
          );
        }
        if (bundle.agentMapDoc) {
          window.localStorage.setItem(
            STORAGE_KEY_AGENT_MAP,
            JSON.stringify(bundle.agentMapDoc)
          );
          window.localStorage.setItem(STORAGE_KEY_AGENT_MAP_DIRTY, '1');
        }
      } catch (err) {
        for (const [k, prevVal] of storageSnapshot.entries()) {
          try {
            if (prevVal === null) {
              window.localStorage.removeItem(k);
            } else {
              window.localStorage.setItem(k, prevVal);
            }
          } catch {
            // Best-effort rollback
          }
        }
        const msg =
          languageRef.current === 'en'
            ? `Backup restore failed and was rolled back (${err instanceof Error ? err.message : 'storage error'}).`
            : `Pemulihan backup gagal dan dibatalkan (${err instanceof Error ? err.message : 'kesalahan penyimpanan'}).`;
        showToast(msg, 'error');
        return { ok: false, error: msg };
      }

      if (bundle.language) setLanguageState(bundle.language);
      if (nextSettingsSnapshot) {
        setSettings(nextSettingsSnapshot);
      }
      if (bundle.conversations) {
        conversationsRef.current = bundle.conversations;
        setConversations(bundle.conversations);
        setActiveConversationId(nextActiveId);
      }
      if (bundle.customAgents) {
        customAgentsRef.current = bundle.customAgents;
        setCustomAgents(bundle.customAgents);
      }
      if (bundle.agentMapDoc) {
        agentMapDocRef.current = bundle.agentMapDoc;
        setAgentMapDoc(bundle.agentMapDoc);
        updateAgentMapSyncState(markLocalAgentMapEdit(agentMapSyncRef.current));
      }
      showToast(tRef.current.toasts.backupImported || 'Backup berhasil dipulihkan.', 'success');
      return { ok: true };
    },
    [showToast, updateAgentMapSyncState]
  );

  const exportConversationMarkdown = useCallback(
    (convId?: string | null) => {
      const targetId = convId || activeConversationIdRef.current;
      const conv = targetId ? conversationsRef.current.find((c) => c.id === targetId) : undefined;
      if (!conv) {
        showToast(tRef.current.runtime.noActiveConversationToExport, 'info');
        return;
      }
      const safeName = (conv.title || conv.id)
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 48) || 'chat';
      triggerTextDownload(
        `${safeName}.md`,
        formatConversationAsMarkdown(conv),
        'text/markdown;charset=utf-8'
      );
      showToast(tRef.current.toasts.markdownExported || 'Percakapan diekspor ke Markdown.', 'success');
    },
    [showToast]
  );

  const stopActiveRun = useCallback(
    async (convId: string) => {
      try {
        await bridgeFetch(`/session/${encodeURIComponent(convId)}/stop`, {
          method: 'POST',
        });
        showToast(t.runtime.stopSignalSent, 'info');
      } catch {
        showToast(t.runtime.stopSignalFailed, 'error');
      }
    },
    [bridgeFetch, showToast, t]
  );

  const respondToPermission = useCallback(
    async (convId: string, requestId: string, allow: boolean) => {
      try {
        const res = await bridgeFetch(
          `/session/${encodeURIComponent(convId)}/permission`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ requestId, allow }),
          }
        );
        if (res.ok) {
          updateConversation(convId, (c) => ({
            ...c,
            pendingPermission: null,
            runtimeStatus: 'running',
          }));
        }
      } catch {
        showToast(t.runtime.permissionSendFailed, 'error');
      }
    },
    [bridgeFetch, showToast, t, updateConversation]
  );

  // =========================================================================
  // INTERACTIVE CLAUDE CODE AGENT TEAMS SESSION CONTROLS
  // =========================================================================
  const startInteractiveAgentTeamsSession = useCallback(
    async (convId: string, initialPrompt?: string): Promise<{ ok: boolean; error?: string }> => {
      if (bridgeStatus !== 'connected' || !claudeCliAvailable) {
        const errText =
          bridgeStatus !== 'connected'
            ? tf(t.runtime.cannotRunBridgeMissing, { url: settings.localBridgeUrl })
            : tf(t.runtime.cannotRunCliMissing, { error: claudeCliError || t.common.inactive });
        showToast(errText, 'warning');
        return { ok: false, error: errText };
      }

      if (!bridgeCapabilities?.agentTeamsSupported) {
        const reason =
          bridgeCapabilities?.agentTeamsReason || 'Claude Code CLI belum mendukung Agent Teams.';
        showToast(tf(t.agentMap.agentTeamsUnavailable, { reason }), 'warning');
        return { ok: false, error: reason };
      }

      const targetConv = conversationsRef.current.find((c) => c.id === convId);
      const prevEs = eventSourcesRef.current.get(convId);
      if (prevEs) {
        prevEs.close();
        eventSourcesRef.current.delete(convId);
      }

      const opened = await openAuthenticatedEventSource(convId);
      if ('error' in opened) {
        showToast(opened.error, 'error');
        return { ok: false, error: opened.error };
      }
      const es = opened.es;
      const nowStr = new Date().toTimeString().slice(0, 8);
      const assistantMsgId = `ast-team-${Date.now()}`;
      const bufferedEvents: MessageEvent[] = [];
      es.onmessage = (evt) => bufferedEvents.push(evt);
      eventSourcesRef.current.set(convId, es);

      try {
        const res = await bridgeFetch('/session/interactive/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(15_000),
          body: JSON.stringify({
            conversationId: convId,
            prompt: initialPrompt?.trim() || undefined,
            cwd: effectiveWorkspacePath !== '.' ? effectiveWorkspacePath : undefined,
            claudeSessionId: targetConv?.claudeSessionId || undefined,
            permissionMode: settings.permissionPolicy,
            effortLevel: settings.effortLevel,
            model: settings.primaryModel,
            bareMode: settings.bareMode,
            agentName: targetConv?.requestedAgentName || undefined,
            teammateMode: 'in-process',
            agentTeams: true,
            providerUrl:
              providerCompatibility === 'compatible' ? settings.freeLlmApiUrl : undefined,
            providerApiKey:
              providerCompatibility === 'compatible' ? settings.freeLlmApiKey : undefined,
            providerCompatible: providerCompatibility === 'compatible',
          }),
        });

        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          const errText = body.error || tf(t.runtime.bridgeRejectedSession, { status: res.status });
          es.close();
          if (eventSourcesRef.current.get(convId) === es) {
            eventSourcesRef.current.delete(convId);
          }
          showToast(errText, 'error');
          return { ok: false, error: errText };
        }

        const startJson = (await res.json().catch(() => ({}))) as { ptyBackend?: string };
        const userMsg: ChatMessage | null = initialPrompt?.trim()
          ? {
              id: `usr-team-${Date.now()}`,
              role: 'user',
              timestamp: nowStr,
              content: initialPrompt.trim(),
            }
          : null;
        const assistantPlaceholder: ChatMessage = {
          id: assistantMsgId,
          role: 'assistant',
          timestamp: nowStr,
          content: '',
          toolTrace: [],
          fileChanges: [],
          nativeSubagents: [],
        };

        updateConversation(convId, (c) => ({
          ...c,
          sessionMode: 'interactive-teams',
          ptyActive: true,
          runtimeStatus: 'running',
          currentStage: tf(t.runtime.stageRunningInteractiveTeams, {
            backend: startJson.ptyBackend || 'pty',
          }),
          pendingPermission: null,
          updatedAt: t.runtime.updatedAtRunning,
          messages: userMsg
            ? [...c.messages, userMsg, assistantPlaceholder]
            : [...c.messages, assistantPlaceholder],
        }));

        const handler = createSessionSseHandler({ convId, es, assistantMsgId, nowStr });
        es.onmessage = handler;
        for (const buffered of bufferedEvents) {
          handler(buffered);
        }
        return { ok: true };
      } catch (err) {
        es.close();
        if (eventSourcesRef.current.get(convId) === es) {
          eventSourcesRef.current.delete(convId);
        }
        const msg = tf(t.runtime.bridgeContactFailed, {
          error: err instanceof Error ? err.message : t.common.failed,
        });
        showToast(msg, 'error');
        return { ok: false, error: msg };
      }
    },
    [
      bridgeCapabilities,
      bridgeFetch,
      bridgeStatus,
      claudeCliAvailable,
      claudeCliError,
      createSessionSseHandler,
      effectiveWorkspacePath,
      openAuthenticatedEventSource,
      providerCompatibility,
      settings.bareMode,
      settings.effortLevel,
      settings.freeLlmApiKey,
      settings.freeLlmApiUrl,
      settings.localBridgeUrl,
      settings.permissionPolicy,
      settings.primaryModel,
      showToast,
      t,
      tf,
      updateConversation,
    ]
  );

  const sendInteractiveInput = useCallback(
    async (convId: string, input: string, appendEnter = true): Promise<boolean> => {
      if (!input) return false;
      try {
        const res = await bridgeFetch(`/session/${encodeURIComponent(convId)}/input`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ input, appendEnter }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          showToast(body.error || t.runtime.bridgeRejectedSession, 'warning');
          return false;
        }
        if (appendEnter && input.trim()) {
          const nowStr = new Date().toTimeString().slice(0, 8);
          updateConversation(convId, (c) => ({
            ...c,
            messages: [
              ...c.messages,
              {
                id: `usr-pty-${Date.now()}`,
                role: 'user',
                timestamp: nowStr,
                content: input.trim(),
              },
            ],
          }));
        }
        return true;
      } catch {
        showToast(t.runtime.bridgeDisconnectedShort, 'error');
        return false;
      }
    },
    [bridgeFetch, showToast, t, updateConversation]
  );

  const resizeInteractiveTerminal = useCallback(
    async (convId: string, cols: number, rows: number): Promise<void> => {
      try {
        await bridgeFetch(`/session/${encodeURIComponent(convId)}/resize`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cols, rows }),
        });
      } catch {
        // Ignore transient resize errors
      }
    },
    [bridgeFetch]
  );

  // =========================================================================
  // AGENT MAP WORKFLOW EXECUTION ENGINE (SEQUENTIAL, PARALLEL, HANDOFF, GATE)
  // =========================================================================
  const compileSessionWorkflow = useCallback(
    (sessionId: string): WorkflowExecutionPlan => {
      const sess = conversationsRef.current.find((c) => c.id === sessionId);
      const workspaceGraph = buildSessionWorkspaceGraph({
        doc: agentMapDocRef.current,
        session: sess,
        customAgents: customAgentsRef.current,
      });
      return compileWorkflowExecutionPlan({
        sessionId,
        nodes: workspaceGraph.nodes,
        connections: workspaceGraph.connections,
        customAgents: customAgentsRef.current,
      });
    },
    []
  );

  const commitWorkflowState = useCallback(
    (sessionId: string, updater: (prev: WorkflowRunState) => WorkflowRunState): WorkflowRunState | null => {
      const current = workflowRunsRef.current[sessionId];
      if (!current) return null;
      const next = updater(current);
      workflowRunsRef.current = { ...workflowRunsRef.current, [sessionId]: next };
      setWorkflowRuns((prev) => ({ ...prev, [sessionId]: next }));
      return next;
    },
    []
  );

  const advanceWorkflowWaves = useCallback(
    async (sessionId: string) => {
      const run = workflowRunsRef.current[sessionId];
      if (!run || run.status === 'stopped') return;

      const evalRes = evaluateReadyWorkflowSteps(run);
      let updatedRun = run;
      if (evalRes.toPauseForReview.length > 0) {
        const nextSteps = { ...updatedRun.steps };
        for (const gateNodeId of evalRes.toPauseForReview) {
          const existing = nextSteps[gateNodeId];
          if (existing && existing.status === 'pending') {
            nextSteps[gateNodeId] = {
              ...existing,
              status: 'awaiting-review',
              stageLabel: tRef.current.agentMap.workflowStepAwaitingReview,
            };
          }
        }
        updatedRun = commitWorkflowState(sessionId, (prev) => ({
          ...prev,
          status: computeWorkflowRunStatus({ ...prev, steps: nextSteps }),
          steps: nextSteps,
        })) || updatedRun;
      }

      if (evalRes.toLaunch.length > 0 && launchWorkflowStepRef.current) {
        await Promise.all(
          evalRes.toLaunch.map((stepId) => launchWorkflowStepRef.current!(sessionId, updatedRun, stepId))
        );
      }

      const finalCheck = workflowRunsRef.current[sessionId];
      if (finalCheck) {
        const nextStatus = computeWorkflowRunStatus(finalCheck);
        if (nextStatus !== finalCheck.status) {
          commitWorkflowState(sessionId, (prev) => ({
            ...prev,
            status: nextStatus,
            completedAt:
              nextStatus === 'completed' || nextStatus === 'failed'
                ? prev.completedAt || new Date().toISOString()
                : null,
          }));
          if (nextStatus === 'completed') {
            showToast(tRef.current.runtime.workflowCompletedToast, 'success');
          }
        }
      }
    },
    [commitWorkflowState, showToast]
  );

  const launchWorkflowStep = useCallback(
    async (sessionId: string, currentRunSnapshot: WorkflowRunState, nodeId: string) => {
      const step = currentRunSnapshot.plan.stepById[nodeId];
      if (!step) return;
      const attemptKey = `${currentRunSnapshot.runId}:${nodeId}`;
      const attempt = (workflowStepAttemptsRef.current.get(attemptKey) || 0) + 1;
      workflowStepAttemptsRef.current.set(attemptKey, attempt);
      const stepRunId = sanitizeWorkflowRunConversationId(currentRunSnapshot.runId, nodeId, attempt);

      const sess = conversationsRef.current.find((c) => c.id === sessionId);
      const wsGraph = buildSessionWorkspaceGraph({
        doc: agentMapDocRef.current,
        session: sess,
        customAgents: customAgentsRef.current,
      });

      const prompt = buildStepExecutionPrompt({
        runState: currentRunSnapshot,
        step,
        connections: wsGraph.connections,
        customAgents: customAgentsRef.current,
      });

      const opened = await openAuthenticatedEventSource(stepRunId);
      if ('error' in opened) {
        const failed = applyWorkflowStepFailure(
          workflowRunsRef.current[sessionId] || currentRunSnapshot,
          nodeId,
          opened.error
        );
        commitWorkflowState(sessionId, () => failed);
        showToast(
          tf(tRef.current.runtime.workflowFailedToast, { step: step.title }),
          'error'
        );
        void advanceWorkflowWaves(sessionId);
        return;
      }

      const es = opened.es;
      const prevStepEs = workflowStepEsRef.current.get(stepRunId);
      if (prevStepEs) prevStepEs.close();
      workflowStepEsRef.current.set(stepRunId, es);

      let partialSeen = false;
      const buffered: MessageEvent[] = [];
      es.onmessage = (ev) => buffered.push(ev);

      commitWorkflowState(sessionId, (prev) => ({
        ...prev,
        status: 'running',
        steps: {
          ...prev.steps,
          [nodeId]: {
            ...prev.steps[nodeId],
            runConversationId: stepRunId,
            status: 'running',
            stageLabel: step.agentName
              ? tf(tRef.current.runtime.stageRunningWithAgent, { agent: step.agentName })
              : tRef.current.runtime.stageRunningNative,
            startedAt: new Date().toISOString(),
            completedAt: null,
            errorText: null,
          },
        },
      }));

      try {
        const res = await bridgeFetch('/session/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(15_000),
          body: JSON.stringify({
            conversationId: stepRunId,
            prompt,
            cwd: effectiveWorkspacePath !== '.' ? effectiveWorkspacePath : undefined,
            permissionMode: settings.permissionPolicy,
            effortLevel: settings.effortLevel,
            model: settings.primaryModel,
            bareMode: settings.bareMode,
            agentName: step.agentName || undefined,
            providerUrl:
              providerCompatibility === 'compatible' ? settings.freeLlmApiUrl : undefined,
            providerApiKey:
              providerCompatibility === 'compatible' ? settings.freeLlmApiKey : undefined,
            providerCompatible: providerCompatibility === 'compatible',
          }),
        });

        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as { error?: string };
          const errText =
            errBody.error || tf(tRef.current.runtime.bridgeRejectedSession, { status: res.status });
          es.close();
          workflowStepEsRef.current.delete(stepRunId);
          commitWorkflowState(sessionId, (prev) => applyWorkflowStepFailure(prev, nodeId, errText));
          void advanceWorkflowWaves(sessionId);
          return;
        }
      } catch (err) {
        es.close();
        workflowStepEsRef.current.delete(stepRunId);
        const msg = err instanceof Error ? err.message : tRef.current.common.failed;
        commitWorkflowState(sessionId, (prev) => applyWorkflowStepFailure(prev, nodeId, msg));
        void advanceWorkflowWaves(sessionId);
        return;
      }

      const handleStepEvent = (ev: MessageEvent) => {
        try {
          const payload = JSON.parse(ev.data) as {
            type: string;
            event?: Record<string, unknown>;
            text?: string;
            message?: string;
            exitCode?: number | null;
            allow?: boolean;
          };
          const ts = new Date().toTimeString().slice(0, 8);
          if (payload.type === 'claude:event' && payload.event) {
            const delta = parseClaudeNdjsonEvent(payload.event, ts);
            if (delta.partialTextDeltas.length > 0) partialSeen = true;
            commitWorkflowState(sessionId, (prev) => {
              const s = prev.steps[nodeId];
              if (!s) return prev;
              let nextOutput = s.outputText;
              if (delta.partialTextDeltas.length > 0) {
                nextOutput = `${s.outputText}${delta.partialTextDeltas.join('')}`;
              } else if (!partialSeen && delta.assistantTextChunks.length > 0) {
                nextOutput = `${s.outputText}${s.outputText ? '\n' : ''}${delta.assistantTextChunks.join('\n')}`;
              } else if (!s.outputText && delta.resultText) {
                nextOutput = delta.resultText;
              }
              const addedFiles = delta.fileChanges.map((f) => f.filePath);
              const nextFiles = Array.from(new Set([...s.modifiedFiles, ...addedFiles]));
              return {
                ...prev,
                steps: {
                  ...prev.steps,
                  [nodeId]: {
                    ...s,
                    outputText: nextOutput,
                    stageLabel: delta.stageLabel || s.stageLabel,
                    toolCount: s.toolCount + delta.toolStarts.length,
                    fileChangesCount: s.fileChangesCount + delta.fileChanges.length,
                    modifiedFiles: nextFiles,
                    pendingPermission: delta.permissionRequest || s.pendingPermission,
                    status: delta.permissionRequest ? 'awaiting-permission' : s.status,
                  },
                },
              };
            });
          } else if (payload.type === 'session:permission_resolved') {
            commitWorkflowState(sessionId, (prev) => ({
              ...prev,
              steps: {
                ...prev.steps,
                [nodeId]: {
                  ...prev.steps[nodeId],
                  status: 'running',
                  pendingPermission: null,
                },
              },
            }));
          } else if (payload.type === 'session:stopped') {
            es.close();
            workflowStepEsRef.current.delete(stepRunId);
            commitWorkflowState(sessionId, (prev) => ({
              ...prev,
              steps: {
                ...prev.steps,
                [nodeId]: {
                  ...prev.steps[nodeId],
                  status: 'stopped',
                  pendingPermission: null,
                  completedAt: new Date().toISOString(),
                },
              },
            }));
          } else if (payload.type === 'session:error') {
            es.close();
            workflowStepEsRef.current.delete(stepRunId);
            const errMsg = payload.message || tRef.current.common.failed;
            commitWorkflowState(sessionId, (prev) => applyWorkflowStepFailure(prev, nodeId, errMsg));
            showToast(tf(tRef.current.runtime.workflowFailedToast, { step: step.title }), 'error');
            void advanceWorkflowWaves(sessionId);
          } else if (payload.type === 'session:completed') {
            es.close();
            workflowStepEsRef.current.delete(stepRunId);
            const failed = Boolean(payload.exitCode && payload.exitCode !== 0);
            if (failed) {
              const errMsg = tf(tRef.current.runtime.runExitedWithCode, {
                code: payload.exitCode || 1,
              });
              commitWorkflowState(sessionId, (prev) => applyWorkflowStepFailure(prev, nodeId, errMsg));
              showToast(tf(tRef.current.runtime.workflowFailedToast, { step: step.title }), 'error');
            } else {
              commitWorkflowState(sessionId, (prev) => {
                const nextSteps = {
                  ...prev.steps,
                  [nodeId]: {
                    ...prev.steps[nodeId],
                    status: 'completed' as const,
                    pendingPermission: null,
                    completedAt: new Date().toISOString(),
                    stageLabel: tRef.current.agentMap.workflowStepCompleted,
                  },
                };
                const nextStatus = computeWorkflowRunStatus({ ...prev, steps: nextSteps });
                return {
                  ...prev,
                  status: nextStatus,
                  completedAt: nextStatus === 'completed' ? new Date().toISOString() : null,
                  steps: nextSteps,
                };
              });
              updateConversation(sessionId, (c) => ({
                ...c,
                currentStage: `${step.title}: ${tRef.current.agentMap.workflowStepCompleted}`,
              }));
            }
            void advanceWorkflowWaves(sessionId);
          }
        } catch {
          // Ignore malformed SSE frames
        }
      };

      es.onmessage = handleStepEvent;
      for (const b of buffered) handleStepEvent(b);
    },
    [
      advanceWorkflowWaves,
      bridgeFetch,
      commitWorkflowState,
      effectiveWorkspacePath,
      openAuthenticatedEventSource,
      providerCompatibility,
      settings.bareMode,
      settings.effortLevel,
      settings.freeLlmApiKey,
      settings.freeLlmApiUrl,
      settings.permissionPolicy,
      settings.primaryModel,
      showToast,
      tf,
      updateConversation,
    ]
  );
  launchWorkflowStepRef.current = launchWorkflowStep;

  const startWorkflowRun = useCallback(
    async (sessionId: string, rootGoal = ''): Promise<{ ok: boolean; error?: string }> => {
      if (bridgeStatus !== 'connected' || !claudeCliAvailable) {
        const errText =
          bridgeStatus !== 'connected'
            ? tf(t.runtime.cannotRunBridgeMissing, { url: settings.localBridgeUrl })
            : tf(t.runtime.cannotRunCliMissing, { error: claudeCliError || t.common.inactive });
        showToast(errText, 'warning');
        return { ok: false, error: errText };
      }

      const plan = compileSessionWorkflow(sessionId);
      if (!plan.ok) {
        const err = plan.error || t.agentMap.workflowEmptyPlan;
        showToast(err, 'warning');
        return { ok: false, error: err };
      }

      const runId = `wfr-${Date.now().toString(36)}`;
      const initialRun = createInitialWorkflowRunState({
        runId,
        plan,
        rootGoal: rootGoal.trim(),
      });
      workflowRunsRef.current = { ...workflowRunsRef.current, [sessionId]: initialRun };
      setWorkflowRuns((prev) => ({ ...prev, [sessionId]: initialRun }));

      showToast(
        tf(t.runtime.workflowStartedToast, {
          steps: plan.steps.length,
          waves: plan.waves.length,
        }),
        'info'
      );

      await advanceWorkflowWaves(sessionId);
      return { ok: true };
    },
    [
      advanceWorkflowWaves,
      bridgeStatus,
      claudeCliAvailable,
      claudeCliError,
      compileSessionWorkflow,
      settings.localBridgeUrl,
      showToast,
      t,
      tf,
    ]
  );

  const approveWorkflowGate = useCallback(
    async (sessionId: string, nodeId: string) => {
      commitWorkflowState(sessionId, (prev) => approveWorkflowReviewGate(prev, nodeId));
      await advanceWorkflowWaves(sessionId);
    },
    [advanceWorkflowWaves, commitWorkflowState]
  );

  const rejectWorkflowGate = useCallback(
    (sessionId: string, nodeId: string) => {
      commitWorkflowState(sessionId, (prev) => rejectWorkflowReviewGate(prev, nodeId));
    },
    [commitWorkflowState]
  );

  const retryWorkflowStep = useCallback(
    async (sessionId: string, nodeId: string) => {
      commitWorkflowState(sessionId, (prev) => retryFailedWorkflowStepState(prev, nodeId));
      await advanceWorkflowWaves(sessionId);
    },
    [advanceWorkflowWaves, commitWorkflowState]
  );

  const stopWorkflowRun = useCallback(
    async (sessionId: string) => {
      const run = workflowRunsRef.current[sessionId];
      if (!run) return;
      const activeSteps = Object.values(run.steps).filter(
        (s) => (s.status === 'running' || s.status === 'awaiting-permission') && s.runConversationId
      );
      await Promise.all(
        activeSteps.map(async (s) => {
          const rid = s.runConversationId!;
          const es = workflowStepEsRef.current.get(rid);
          if (es) {
            es.close();
            workflowStepEsRef.current.delete(rid);
          }
          try {
            await bridgeFetch(`/session/${encodeURIComponent(rid)}/stop`, { method: 'POST' });
          } catch {
            // ignore
          }
        })
      );
      commitWorkflowState(sessionId, (prev) => {
        const nextSteps = { ...prev.steps };
        for (const [nid, st] of Object.entries(nextSteps)) {
          if (st.status === 'running' || st.status === 'pending' || st.status === 'awaiting-review' || st.status === 'awaiting-permission') {
            nextSteps[nid] = {
              ...st,
              status: 'stopped',
              pendingPermission: null,
              completedAt: new Date().toISOString(),
            };
          }
        }
        return {
          ...prev,
          status: 'stopped',
          completedAt: new Date().toISOString(),
          steps: nextSteps,
        };
      });
      showToast(t.runtime.workflowStoppedToast, 'info');
    },
    [bridgeFetch, commitWorkflowState, showToast, t]
  );

  const respondToWorkflowStepPermission = useCallback(
    async (sessionId: string, nodeId: string, requestId: string, allow: boolean) => {
      const run = workflowRunsRef.current[sessionId];
      const stepState = run?.steps[nodeId];
      if (!stepState?.runConversationId) return;
      try {
        const res = await bridgeFetch(
          `/session/${encodeURIComponent(stepState.runConversationId)}/permission`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ requestId, allow }),
          }
        );
        if (res.ok) {
          commitWorkflowState(sessionId, (prev) => ({
            ...prev,
            steps: {
              ...prev.steps,
              [nodeId]: {
                ...prev.steps[nodeId],
                status: 'running',
                pendingPermission: null,
              },
            },
          }));
        }
      } catch {
        showToast(t.runtime.permissionSendFailed, 'error');
      }
    },
    [bridgeFetch, commitWorkflowState, showToast, t]
  );

  const requestConfirmation = useCallback((req: ConfirmDialogRequest) => {
    setConfirmDialog(req);
  }, []);

  const closeConfirmation = useCallback(() => {
    setConfirmDialog(null);
  }, []);

  const activeConversation = activeConversationId
    ? conversations.find((c) => c.id === activeConversationId)
    : undefined;

  return (
    <StudioContext.Provider
      value={{
        language,
        setLanguage,
        t,
        tf,
        formatTime,
        formatTimeSeconds,
        activeTab,
        setActiveTab,
        sidebarCollapsed,
        toggleSidebarCollapsed,
        inspectorTarget,
        inspectorAnchorRect,
        setInspectorTarget,
        closeInspector,
        workspaces: WORKSPACES,
        activeWorkspace,
        selectWorkspace,
        effectiveWorkspacePath,
        conversations,
        activeConversationId,
        activeConversation,
        startNewChatDraft,
        createConversation,
        selectConversation,
        renameConversation,
        deleteConversation,
        clearConversationContext,
        setConversationRequestedAgent,
        subscribeComposerDrafts,
        getComposerDraftsSnapshot,
        setComposerDraft,
        sendPromptToClaude,
        retryFailedMessage,
        submitDraftPrompt,
        stopActiveRun,
        respondToPermission,
        startInteractiveAgentTeamsSession,
        sendInteractiveInput,
        resizeInteractiveTerminal,
        workflowRuns,
        compileSessionWorkflow,
        startWorkflowRun,
        approveWorkflowGate,
        rejectWorkflowGate,
        retryWorkflowStep,
        stopWorkflowRun,
        respondToWorkflowStepPermission,
        customAgents,
        agentsSyncing,
        refreshAgents,
        saveAgentProfile,
        deleteAgentProfile,
        toggleAgentEnabled,
        importAgentsJson,
        exportAgentsJson,
        agentMapDoc,
        agentMapSyncing,
        agentMapSaveStatus,
        agentMapError,
        agentMapConflict,
        agentMapCanUndo: agentMapUndoStack.length > 0,
        agentMapCanRedo: agentMapRedoStack.length > 0,
        agentMapConnectIntentNodeId,
        setAgentMapConnectIntentNodeId,
        refreshAgentMap,
        commitAgentMapChange,
        saveAgentMapExplicit,
        attachAgentToWorkspace,
        resolveAgentMapConflict,
        undoAgentMap,
        redoAgentMap,
        copySingleAgentToClipboard,
        copySelectedAgentsToClipboard,
        cutSelectedNodes,
        pasteAgentsFromClipboard,
        duplicateSelectedAgents,
        deleteSelectedGraphNodes,
        settings,
        updateSettings,
        resetSettings,
        selectPermissionMode,
        selectEffortLevel,
        selectPrimaryModel,
        toggleBareMode,
        cliModelState,
        refreshCliModels,
        bridgeStatus,
        bridgeAuthError,
        bridgeCheckState,
        bridgeError,
        claudeCliAvailable,
        claudeCliVersion,
        claudeCliError,
        claudeCliPath,
        claudeCliAuthConfigured,
        bridgeCapabilities,
        lastBridgeCheckAt,
        diagnosticsReport,
        diagnosticsLoading,
        refreshDiagnostics,
        downloadRedactedLogs,
        secretStorageMode,
        testLocalBridge,
        commandPaletteOpen,
        setCommandPaletteOpen,
        diagnosticsModalOpen,
        setDiagnosticsModalOpen,
        aboutModalOpen,
        setAboutModalOpen,
        dismissOnboarding,
        exportBackupJson,
        importBackupJson,
        exportConversationMarkdown,
        providerCompatibility,
        providerCheckState,
        providerEvaluationMessage,
        freeLlmModalOpen,
        setFreeLlmModalOpen,
        saveFreeLlmConfig,
        evaluateFreeLlmApi,
        freeLlmGatewayStatus,
        refreshFreeLlmGatewayStatus,
        openFreeLlmApp,
        onlineSkills,
        skillsLoading,
        skillsLoadingMore,
        skillsError,
        skillsPage,
        skillsHasMore,
        skillsFetchedAt,
        skillsCached,
        fetchOnlineSkills,
        localSkills,
        localSkillsLoading,
        refreshLocalSkills,
        installOnlineSkill,
        toggleLocalSkill,
        uninstallLocalSkill,
        onlinePlugins,
        pluginsLoading,
        pluginsLoadingMore,
        pluginsError,
        pluginsPage,
        pluginsHasMore,
        pluginsFetchedAt,
        pluginsCached,
        fetchOnlinePlugins,
        localPlugins,
        localPluginsLoading,
        pluginsCliSupported,
        pluginsCliOutput,
        refreshLocalPlugins,
        runPluginAction,
        onlineMcpServers,
        mcpLoading,
        mcpLoadingMore,
        mcpError,
        mcpNextCursor,
        mcpFetchedAt,
        mcpCached,
        fetchOnlineMcp,
        localMcpServers,
        localMcpLoading,
        mcpCliOutput,
        mcpTestResults,
        refreshLocalMcp,
        saveMcpServer,
        toggleMcpServer,
        deleteMcpServer,
        testMcpServer,
        confirmDialog,
        requestConfirmation,
        closeConfirmation,
        toastMessage,
        toastTone,
        toastKey,
        showToast,
      }}
    >
      {children}
    </StudioContext.Provider>
  );
};

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) {
    throw new Error('useStudio must be used inside <StudioProvider>');
  }
  return ctx;
}
