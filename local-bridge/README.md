# Daemon Local Bridge Claude Code (`APL-CC`)

Daemon ini menghubungkan antarmuka peramban (`http://localhost:3000`) ke **Claude Code CLI lokal asli (`claude`)** dan konfigurasi `.claude/` lokal di disk Anda.

## Instalasi & Menjalankan

```bash
cd local-bridge
npm install
npm start
```

Saat dijalankan, daemon hanya mendengarkan pada `127.0.0.1:47120` dan mencetak `Token Autentikasi Bridge` yang dibuat otomatis (juga disimpan di `~/.claude-studio/bridge-token`). Tempel token tersebut ke **Pengaturan -> Token Bearer Bridge** di dalam APL-CC.

Anda juga dapat menentukan token sendiri melalui `CLAUDE_BRIDGE_TOKEN=... npm start`.

## Kontrol Keamanan

- **Autentikasi Token**: Setiap endpoint terlindungi dan sesi WebSocket memverifikasi `Authorization: Bearer <token>` menggunakan perbandingan waktu-konstan (`crypto.timingSafeEqual`).
- **CORS Ketat**: Hanya lingkungan pengembangan lokal (`localhost:3000` / `127.0.0.1:3000`) dan asal aplikasi Cloud Run/AI Studio terverifikasi (atau `ALLOWED_ORIGINS`) yang diizinkan.
- **Tanpa Eksekusi Shell Mentah**: Perintah CLI, agen, plugin, dan MCP dijalankan melalui `spawn`/`execFile` dengan `shell: false` serta validasi argumen eksplisit.
- **Pembatasan Jalur & Cadangan Atomik**: Semua penulisan ke `.claude/agents`, `.claude/skills`, dan `.mcp.json` dibatasi ketat pada direktori ruang kerja terverifikasi dengan salinan cadangan otomatis di `.claude/.backups/` sebelum modifikasi.
