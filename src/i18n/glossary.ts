export type GlossaryCategory =
  | 'navigation'
  | 'agent'
  | 'status'
  | 'action'
  | 'technical'
  | 'layout';

export interface GlossaryEntry {
  term: string;
  category: GlossaryCategory;
  note: string;
  avoid?: string[];
}

/**
 * Glosarium terpusat untuk lokalisasi Bahasa Indonesia di Claude Code Studio.
 * Mengutamakan istilah Bahasa Indonesia yang jelas, ringkas, dan natural
 * untuk antarmuka pengguna, sambil mempertahankan nama protokol/produk resmi.
 */
export const STUDIO_GLOSSARY: readonly GlossaryEntry[] = [
  // Navigasi & halaman
  { term: 'Chat', category: 'navigation', note: 'Halaman dan percakapan utama.', avoid: ['Obrolan'] },
  { term: 'Riwayat Chat', category: 'navigation', note: 'Daftar riwayat percakapan di sidebar.', avoid: ['Riwayat Obrolan'] },
  { term: 'Chat Baru', category: 'navigation', note: 'Tombol memulai percakapan baru.', avoid: ['Obrolan Baru'] },
  { term: 'Dasbor', category: 'navigation', note: 'Tampilan ringkasan utama.', avoid: ['Papan kendali'] },
  { term: 'Pengaturan', category: 'navigation', note: 'Halaman pengaturan aplikasi.' },
  { term: 'Peta Agent', category: 'navigation', note: 'Peta visual relasi dan workflow agent.' },
  { term: 'Skills', category: 'navigation', note: 'Daftar skill Claude Code.' },
  { term: 'Plugin', category: 'navigation', note: 'Daftar plugin Claude Code.' },
  { term: 'MCP', category: 'navigation', note: 'Server Model Context Protocol.' },

  // Agent & workflow
  { term: 'Agent', category: 'agent', note: 'Entitas agent Claude Code.' },
  { term: 'Agent Kustom', category: 'agent', note: 'Agent kustom berbasis file markdown.' },
  { term: 'Subagent', category: 'agent', note: 'Native subagent Claude Code.', avoid: ['Subagen'] },
  { term: 'Node', category: 'agent', note: 'Elemen pada kanvas Peta Agent.', avoid: ['Simpul'] },
  { term: 'Workflow', category: 'agent', note: 'Rancangan alur dependensi antar-node.' },
  { term: 'Sesi', category: 'agent', note: 'Sesi percakapan / Peta Agent terisolasi.' },
  { term: 'Orchestrator', category: 'agent', note: 'Claude Code utama sebagai pengatur alur.' },
  { term: 'Preset', category: 'agent', note: 'Templat opsional agent atau konfigurasi.', avoid: ['Prasetel'] },

  // Status runtime & koneksi
  { term: 'Berjalan', category: 'status', note: 'Eksekusi benar-benar sedang berlangsung.' },
  { term: 'Siaga', category: 'status', note: 'Tidak ada eksekusi aktif.' },
  { term: 'Terhubung', category: 'status', note: 'Koneksi aktif dan terverifikasi.' },
  { term: 'Terputus', category: 'status', note: 'Koneksi terputus atau belum tersambung.', avoid: ['Luring'] },
  { term: 'Online', category: 'status', note: 'Layanan/bridge tersedia.', avoid: ['Daring'] },
  { term: 'Memuat...', category: 'status', note: 'Sedang mengambil data atau memproses.' },
  { term: 'Langsung', category: 'status', note: 'Aliran data waktu nyata (stream).' },
  { term: 'Error', category: 'status', note: 'Kesalahan eksekusi atau validasi.', avoid: ['Galat'] },
  { term: 'Siap', category: 'status', note: 'Siap menerima perintah atau prompt.' },

  // Aksi utama
  { term: 'Muat Ulang', category: 'action', note: 'Memuat ulang data dari sumber.', avoid: ['Segarkan', 'Penyegaran'] },
  { term: 'Simpan', category: 'action', note: 'Menyimpan perubahan.' },
  { term: 'Hapus', category: 'action', note: 'Menghapus item secara permanen.' },
  { term: 'Salin', category: 'action', note: 'Menyalin ke papan klip.' },
  { term: 'Tempel', category: 'action', note: 'Menempelkan dari papan klip.', avoid: ['Tempelkan'] },
  { term: 'Urungkan', category: 'action', note: 'Membatalkan perubahan terakhir.' },
  { term: 'Ulangi', category: 'action', note: 'Mengulang perubahan yang dibatalkan.' },
  { term: 'Edit', category: 'action', note: 'Mengubah isi atau konfigurasi.', avoid: ['Sunting', 'Penyuntingan'] },
  { term: 'Atur Ulang', category: 'action', note: 'Mengembalikan ke nilai awal.' },
  { term: 'Copot', category: 'action', note: 'Menghapus plugin/skill terpasang.' },
  { term: 'Batal', category: 'action', note: 'Membatalkan aksi aktif.' },

  // Istilah teknis & tata letak
  { term: 'File', category: 'technical', note: 'File di sistem operasi.', avoid: ['Berkas'] },
  { term: 'Tautan', category: 'technical', note: 'Tautan URL atau koneksi.' },
  { term: 'Path', category: 'technical', note: 'Lokasi direktori atau file.' },
  { term: 'Workspace', category: 'technical', note: 'Direktori kerja proyek.' },
  { term: 'Tool', category: 'technical', note: 'Perkakas yang dipanggil Claude Code.' },
  { term: 'Cache', category: 'technical', note: 'Penyimpanan sementara lokal.', avoid: ['Tembolok'] },
  { term: 'Handshake', category: 'technical', note: 'Inisialisasi protokol MCP.', avoid: ['Jabat Tangan'] },
  { term: 'Transpor', category: 'technical', note: 'Mekanisme transpor MCP (stdio/http/sse).' },
  { term: 'Kunci API', category: 'technical', note: 'Kunci autentikasi API penyedia.' },
  { term: 'Penyedia', category: 'technical', note: 'Penyedia model AI.' },
  { term: 'Cakupan', category: 'technical', note: 'Cakupan konfigurasi (pengguna/proyek/lokal).' },
  { term: 'Pintasan', category: 'technical', note: 'Pintasan keyboard.' },
  { term: 'Paket', category: 'technical', note: 'Paket file plugin atau skill.', avoid: ['Bundel'] },
  { term: 'Input', category: 'technical', note: 'Data masukan.', avoid: ['Masukan'] },
  { term: 'Output', category: 'technical', note: 'Data keluaran.', avoid: ['Keluaran'] },
  { term: 'Default', category: 'technical', note: 'Nilai standar awal.' },
  { term: 'Sidebar', category: 'layout', note: 'Panel navigasi samping.', avoid: ['Bilah samping'] },
  { term: 'Bilah Atas', category: 'layout', note: 'Panel header atas.' },
] as const;

export const GLOSSARY_TERMS = {
  chat: 'Chat',
  chatHistory: 'Riwayat Chat',
  newChat: 'Chat Baru',
  dashboard: 'Dasbor',
  settings: 'Pengaturan',
  agentMap: 'Peta Agent',
  skills: 'Skills',
  plugins: 'Plugin',
  mcp: 'MCP',
  agent: 'Agent',
  customAgent: 'Agent Kustom',
  subagent: 'Subagent',
  node: 'Node',
  workflow: 'Workflow',
  session: 'Sesi',
  running: 'Berjalan',
  idle: 'Siaga',
  connected: 'Terhubung',
  disconnected: 'Terputus',
  offline: 'Terputus',
  online: 'Online',
  loading: 'Memuat...',
  refresh: 'Muat Ulang',
  save: 'Simpan',
  delete: 'Hapus',
  copy: 'Salin',
  paste: 'Tempel',
  undo: 'Urungkan',
  redo: 'Ulangi',
  edit: 'Edit',
  reset: 'Atur Ulang',
  file: 'File',
  link: 'Tautan',
  workspace: 'Workspace',
  cache: 'Cache',
  handshake: 'Handshake',
  error: 'Error',
  shortcut: 'Pintasan',
  sidebar: 'Sidebar',
  topbar: 'Bilah Atas',
} as const;

/**
 * Daftar istilah terjemahan kaku/berlebihan yang tidak boleh muncul
 * di kamus Bahasa Indonesia (`src/i18n/locales/id.ts`).
 */
export const FORBIDDEN_INDONESIAN_TERMS: readonly string[] = [
  'luring',
  'daring',
  'papan kendali',
  'penyegaran',
  'segarkan',
  'simpul',
  'berkas',
  'tempelkan',
  'tembolok',
  'sunting',
  'penyuntingan',
  'obrolan',
  'jabat tangan',
  'bilah samping',
  'prasetel',
  'garis keturunan',
  'galat',
  'ciutkan',
  'bentangkan',
  'subagen',
  'bundel',
  'akar json',
  'keluaran',
  'masukan',
] as const;

export function findForbiddenIndonesianTerms(text: string): string[] {
  const hits: string[] = [];
  for (const term of FORBIDDEN_INDONESIAN_TERMS) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    const regex = new RegExp(`\\b${escaped}\\b`, 'i');
    if (regex.test(text)) {
      hits.push(term);
    }
  }
  return hits;
}
