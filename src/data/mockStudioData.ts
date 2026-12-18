import {
  ClaudeCodeModeDefinition,
  CustomAgentProfile,
  EffortLevel,
  SlashCommandDefinition,
  StudioSettings,
  WorkspaceItem,
} from '../types/studio';

export const CLAUDE_CODE_MODES: ClaudeCodeModeDefinition[] = [
  {
    id: 'default',
    label: 'Manual (Default)',
    shortLabel: 'Manual',
    cliFlag: '--permission-mode default',
    shortcutHint: 'Shift+Tab',
    riskBadge: 'Safe',
    description:
      'Membaca file dengan bebas, tetapi meminta konfirmasi native Claude Code sebelum mengedit, menjalankan perintah bash, atau mengakses jaringan.',
    bestFor: 'Repositori sensitif, audit, atau kontrol penuh langkah demi langkah.',
  },
  {
    id: 'acceptEdits',
    label: 'Auto-Accept Edit',
    shortLabel: 'Accept Edit',
    cliFlag: '--permission-mode acceptEdits',
    shortcutHint: 'Shift+Tab',
    riskBadge: 'Balanced',
    description:
      'Menerima perubahan file secara otomatis di dalam workspace aktif sambil tetap meminta izin untuk perintah shell.',
    bestFor: 'Coding interaktif dan iterasi lokal yang cepat.',
  },
  {
    id: 'plan',
    label: 'Plan Mode (Read-Only)',
    shortLabel: 'Plan Mode',
    cliFlag: '--permission-mode plan',
    shortcutHint: 'Shift+Tab / /plan',
    riskBadge: 'Read-Only',
    description:
      'Inspeksi read-only dan perencanaan arsitektur sebelum Claude Code mengubah file apa pun di disk.',
    bestFor: 'Review proyek menyeluruh, migrasi, dan rencana refactor.',
  },
  {
    id: 'auto',
    label: 'Auto Mode',
    shortLabel: 'Auto',
    cliFlag: '--permission-mode auto',
    shortcutHint: 'Shift+Tab',
    riskBadge: 'Automatic',
    description:
      'Berjalan berkelanjutan dengan pemeriksaan keamanan native Claude Code pada setiap pemanggilan tool.',
    bestFor: 'Tugas otonom berdurasi panjang di repositori lokal tepercaya.',
  },
  {
    id: 'dontAsk',
    label: 'Jangan Tanya (Non-Interaktif)',
    shortLabel: 'Jangan Tanya',
    cliFlag: '--permission-mode dontAsk',
    riskBadge: 'CI/CD',
    description:
      'Secara otomatis menolak tindakan yang membutuhkan konfirmasi agar eksekusi CLI tidak pernah terhenti.',
    bestFor: 'Pemeriksaan otomatis dan skrip tanpa pengawasan.',
  },
  {
    id: 'bypassPermissions',
    label: 'Lewati Izin (Sandbox)',
    shortLabel: 'Lewati Izin',
    cliFlag: '--dangerously-skip-permissions',
    riskBadge: 'Sandbox',
    description:
      'Menjalankan tool native Claude Code tanpa konfirmasi. Gunakan hanya di dalam sandbox terisolasi.',
    bestFor: 'Kontainer atau VM sementara.',
  },
];

export const EFFORT_LEVELS: {
  id: EffortLevel;
  label: string;
  cliFlag: string;
  hint: string;
}[] = [
  { id: 'low', label: 'Rendah', cliFlag: '--effort low', hint: 'Cepat & ringkas' },
  { id: 'medium', label: 'Sedang', cliFlag: '--effort medium', hint: 'Penalaran seimbang' },
  { id: 'high', label: 'Tinggi', cliFlag: '--effort high', hint: 'Analisis mendalam' },
  { id: 'max', label: 'Max', cliFlag: '--effort max', hint: 'Tugas multi-file kompleks' },
];

export const SLASH_COMMANDS: SlashCommandDefinition[] = [
  {
    command: '/plan',
    description: 'Alihkan Claude Code ke Plan Mode read-only (--permission-mode plan)',
    category: 'Mode',
  },
  {
    command: '/permissions',
    description: 'Buka mode izin dan aturan Claude Code di Settings',
    category: 'Configuration',
  },
  {
    command: '/compact',
    description: 'Minta session Claude Code aktif untuk meringkas konteks percakapan',
    category: 'Context',
  },
  {
    command: '/clear',
    description: 'Mulai percakapan baru yang bersih dan hapus ID session Claude saat ini',
    category: 'Context',
  },
  {
    command: '/memory',
    description: 'Periksa atau atur instruksi proyek CLAUDE.md',
    category: 'Configuration',
  },
  {
    command: '/model',
    description: 'Ganti model Claude aktif di kontrol Topbar',
    category: 'Configuration',
  },
  {
    command: '/doctor',
    description: 'Periksa kompatibilitas Local Bridge, Claude Code CLI, dan gateway API',
    category: 'Diagnostics',
  },
];

export const WORKSPACES: WorkspaceItem[] = [
  {
    id: 'ws-current',
    name: 'Workspace Saat Ini',
    directory: '.',
    branch: 'main',
  },
  {
    id: 'ws-custom',
    name: 'Path Kustom',
    directory: '~/projects/app',
    branch: 'main',
  },
];

export const OPTIONAL_AGENT_PRESETS: CustomAgentProfile[] = [
  {
    id: 'local:developer',
    name: 'developer',
    description: 'Profil rekayasa aplikasi & TypeScript full-stack.',
    instructions:
      'Analisis file proyek yang ada terlebih dahulu, tulis perubahan minimal dengan tipe yang baik, dan verifikasi build serta pengujian sebelum melaporkan penyelesaian.',
    tools: ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'Bash'],
    disallowedTools: [],
    model: 'sonnet',
    permissionMode: 'acceptEdits',
    scope: 'project',
    enabled: true,
    source: 'local-preset',
  },
  {
    id: 'local:code-reviewer',
    name: 'code-reviewer',
    description: 'Peninjau kode baca-saja untuk keamanan, kasus tepi, dan pemeliharaan.',
    instructions:
      'Periksa file yang dimodifikasi untuk kebenaran, regresi, celah otorisasi, dan cakupan uji yang kurang tanpa mengubah file.',
    tools: ['Read', 'Glob', 'Grep'],
    disallowedTools: ['Edit', 'Write', 'Bash'],
    model: 'sonnet',
    permissionMode: 'plan',
    scope: 'project',
    enabled: true,
    source: 'local-preset',
  },
  {
    id: 'local:researcher',
    name: 'researcher',
    description: 'Profil eksplorasi arsitektur dan penelusuran dokumentasi.',
    instructions:
      'Petakan titik masuk basis kode, dependensi, dan kontrak eksternal secara ringkas beserta kutipan file yang tepat.',
    tools: ['Read', 'Glob', 'Grep', 'WebFetch'],
    disallowedTools: ['Edit', 'Write'],
    model: 'sonnet',
    permissionMode: 'plan',
    scope: 'project',
    enabled: false,
    source: 'local-preset',
  },
  {
    id: 'local:tester',
    name: 'tester',
    description: 'Profil verifikasi unit, integrasi, dan regresi.',
    instructions:
      'Tulis pengujian terfokus, jalankan rangkaian pengujian proyek, dan laporkan hasil lulus/gagal secara jelas.',
    tools: ['Read', 'Edit', 'Write', 'Bash', 'Glob'],
    disallowedTools: [],
    model: 'haiku',
    permissionMode: 'acceptEdits',
    scope: 'project',
    enabled: false,
    source: 'local-preset',
  },
];

export const DEFAULT_CLAUDE_MD = `# CLAUDE.md

## Konteks Proyek
- Dikelola secara native oleh Claude Code CLI saat dijalankan melalui Local Bridge.
- Edit file CLAUDE.md di workspace lokal Anda langsung di disk agar otomatis terbaca oleh Claude Code.`;

export const DEFAULT_SETTINGS: StudioSettings = {
  localBridgeUrl: 'http://127.0.0.1:47120',
  bridgeToken: '',
  freeLlmApiUrl: 'http://127.0.0.1:31415/v1',
  freeLlmApiKey: '',
  freeLlmAppPath: '',
  primaryModel: '',
  permissionPolicy: 'acceptEdits',
  effortLevel: 'max',
  bareMode: false,
  customWorkspacePath: '',
  permissionRules: {
    allow: ['Read(**)', 'Grep(**)', 'Glob(**)'],
    ask: ['Bash(git push *)', 'Bash(npm install *)'],
    deny: ['Read(**/.env*)', 'Bash(rm -rf /)'],
  },
  claudeMdMemory: DEFAULT_CLAUDE_MD,
};

export const STARTER_PROMPTS = [
  'Periksa seluruh proyek, temukan masalah, lalu perbaiki.',
  'Tinjau perubahan yang belum di-commit dan ringkas potensi regresinya.',
  'Jalankan rangkaian pengujian dan perbaiki asersi yang gagal.',
  'Jelaskan titik masuk dan arsitektur repositori ini.',
];
