# APL-CC-V4 — Panduan Build & QA Windows Desktop

Dokumen ini menjelaskan cara membangun, memasang, dan menguji installer Windows NSIS **Claude Code Studio (APL-CC-V4)** secara langsung pada Windows 10/11.

## 1. Catatan Penting Arsitektur & Keamanan

- **Satu AI engine:** APL-CC-V4 hanya terhubung ke **Claude Code CLI native** yang terpasang di mesin pengguna. Installer **tidak** membundel `claude` CLI dan tidak menjalankan runtime AI kedua.
- **Local Bridge:** Dijalankan sebagai `utilityProcess` terkelola di `127.0.0.1` oleh Electron. Token autentikasi disimpan melalui `safeStorage` OS (DPAPI di Windows) dan tidak pernah ditulis plaintext ke `localStorage`.
- **UltraCode:** `CLAUDE_CODE_EFFORT_LEVEL=max` tetap dipertahankan secara default.
- **Perlindungan data pengguna:** Installer bersifat **per-user** (`perMachine: false`, `deleteAppDataOnUninstall: false`) dan tidak pernah menimpa atau menghapus `%USERPROFILE%\.claude`, riwayat chat, agent, skills, plugin, MCP, maupun kredensial.
- **Code signing belum dikonfigurasi:** `electron-builder.yml` tidak menyertakan sertifikat code signing. Windows SmartScreen dapat menampilkan peringatan **Windows protected your PC** saat menjalankan installer unsigned sampai sertifikat resmi dipasang pada pipeline rilis.

## 2. Prasyarat Build di Windows

1. Node.js 22 LTS dan npm 10+.
2. Claude Code CLI native terpasang (`claude --version` berhasil di PowerShell/CMD, atau atur `CLAUDE_CLI_PATH`).
3. Jalankan `claude` minimal sekali di terminal untuk menyelesaikan login.

## 3. Perintah Build & Pengujian

```powershell
npm install --no-audit --no-fund
npm --prefix local-bridge ci --no-audit --no-fund
npm run lint
npx tsc -p tsconfig.electron.json --noEmit
npm test
npm run test:bridge
npm run build:desktop
npm run package:win
```

Output installer: `release\Claude Code Studio Setup 3.0.0.exe` (unsigned).

## 4. Checklist QA Manual pada Windows 10/11

- [ ] **Install & Uninstall:** Pasang installer per-user; pastikan shortcut terbuat; setelah uninstall, pastikan `%USERPROFILE%\.claude` dan folder AppData pengguna tetap utuh.
- [ ] **Deteksi CLI Windows:** Buka **Diagnostik Koneksi** (`Ctrl+K` → Diagnostik Koneksi); pastikan path absolut `claude.exe` atau `claude.cmd` terdeteksi (termasuk jika path mengandung spasi).
- [ ] **Chat & Streaming:** Kirim prompt pertama, verifikasi sesi baru bertambah setelah bridge merespons, streaming teks & tool event tampil, dan tombol **Stop** menghentikan seluruh process tree (`taskkill /T /F`).
- [ ] **Draft & Retry:** Putuskan bridge sementara, kirim pesan, pastikan draft tidak hilang dan tidak ada duplikasi gelembung saat **Coba lagi**.
- [ ] **Lampiran Lokal & Markdown:** Uji pilih file & drag-and-drop (batas 2 MB/file), salin blok kode, dan ekspor chat ke Markdown.
- [ ] **Agent Map & FocusPopup:** Klik tunggal node agent membuka FocusPopup dekat node dengan latar blur; drag node tetap mulus; koneksi 2-klik dan tombol `Link2` serta routing 90° tetap bekerja; indikator status simpan (`Tersimpan` / `Menunggu Sinkron` / `Konflik` / `Gagal`) akurat.
- [ ] **Single-instance & Window State:** Buka aplikasi kedua kali → jendela pertama fokus; ubah ukuran/posisi jendela, tutup, buka lagi → posisi dipulihkan.
- [ ] **Update Check:** Klik **Tentang & Update** → **Periksa Update** → hanya memanggil GitHub Releases saat diklik, tidak mengunduh otomatis atau mengubah CLI.
