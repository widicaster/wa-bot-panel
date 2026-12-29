# WA Bot Panel

Bot WhatsApp berbasis **Baileys** dengan **Web Panel modern, clean, dan mobile-friendly** untuk login melalui **QR Code** atau **Pairing Code**, lengkap dengan fitur downloader sosial media (TikTok, Instagram, YouTube, Facebook, X/Twitter) dan pembuat stiker.

## Fitur Utama
- **Web Panel Real-Time (Socket.io)** — tampilan bersih & responsif untuk HP maupun desktop.
- **Dual Login** — dukung scan **QR Code** atau **Pairing Code** langsung dari web panel.
- **Downloader Sosial Media** (menggunakan `yt-dlp` + fallback API TikTok):
  - `.tt <url>` — TikTok video tanpa watermark
  - `.ig <url>` — Instagram Reels/postingan
  - `.ytmp4 <url>` — YouTube video
  - `.ytmp3 <url>` — YouTube audio MP3
  - `.fb <url>` — Facebook video
  - `.tw <url>` — X / Twitter video
- **Sticker Maker**: `.s` / `.sticker` (kirim atau reply gambar/video pendek).
- **Utilitas**: `.menu`, `.ping`, `.status`.
- **Kontrol dari Panel**: toggle fitur on/off, ubah nama bot & prefix, log aktivitas real-time, restart & logout WA.
- **Keamanan**: proteksi password admin lewat `PANEL_PASSWORD`.

## Deploy ke Railway
1. Buat project baru di Railway dan hubungkan ke repository GitHub ini.
2. Tambahkan **Railway Volume** dengan mount path:
   ```
   /app/auth_info
   ```
   *(Penting agar sesi WhatsApp tidak hilang saat redeploy.)*
3. Atur Environment Variables di Railway:
   - `PANEL_PASSWORD` — password untuk membuka web panel (wajib diganti)
   - `BOT_NAME` — nama bot (opsional)
   - `PREFIX` — prefix perintah, default `.` (opsional)
   - `AUTH_DIR` — `/app/auth_info`
4. Railway otomatis membangun image menggunakan `Dockerfile` (sudah termasuk `ffmpeg` & `yt-dlp`).
5. Buka URL publik Railway dan login ke web panel dengan `PANEL_PASSWORD`.

## Jalankan Lokal
```bash
npm install
cp .env.example .env
npm start
```
Buka `http://localhost:3000`.
