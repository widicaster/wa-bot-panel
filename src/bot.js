const fs = require('fs');
const path = require('path');
const pino = require('pino');
const QRCode = require('qrcode');
const axios = require('axios');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  downloadMediaMessage
} = require('@whiskeysockets/baileys');

const {
  downloadVideo,
  downloadAudio,
  downloadTikTokFallback,
  downloadTikTokAudioFallback,
  bufferToSticker,
  stickerToImage
} = require('./downloader');

const AUTH_DIR = path.resolve(process.env.AUTH_DIR || path.join(__dirname, '..', 'auth_info'));
const SETTINGS_FILE = path.join(AUTH_DIR, 'settings.json');
const BOT_NAME = process.env.BOT_NAME || 'WA Media Bot';
const DEFAULT_PREFIX = process.env.PREFIX || '.';

const DEFAULT_SETTINGS = {
  prefix: DEFAULT_PREFIX,
  botName: BOT_NAME,
  features: {
    tiktok: true,
    instagram: true,
    youtube: true,
    facebook: true,
    twitter: true,
    pinterest: true,
    sticker: true,
    tools: true,
    group: true
  }
};

function safeCalc(expr) {
  const clean = String(expr || '').replace(/[^0-9+\-*/().%\s]/g, '').trim();
  if (!clean || clean.length > 60) {
    throw new Error('Ekspresi tidak valid. Hanya angka dan operator + - * / ( ) %');
  }
  // eslint-disable-next-line no-new-func
  const val = Function(`"use strict"; return (${clean})`)();
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new Error('Hasil perhitungan tidak valid.');
  }
  return val;
}

function buildMenuText(botName, prefix, features) {
  const flag = (on) => (on ? '✅' : '⛔');
  return [
    `╭─「 *${botName}* 」`,
    `│ Prefix: \`${prefix}\``,
    `│ Total Kategori: 4`,
    `╰──────────────────`,
    '',
    `╭─「 *📥 DOWNLOADER SOSMED* 」`,
    `│ ${flag(features.tiktok)} \`${prefix}tt <url>\` — Video TikTok (no WM)`,
    `│ ${flag(features.tiktok)} \`${prefix}ttmp3 <url>\` — Audio MP3 TikTok`,
    `│ ${flag(features.instagram)} \`${prefix}ig <url>\` — Reels / Post IG`,
    `│ ${flag(features.youtube)} \`${prefix}ytmp4 <url>\` — Video YouTube`,
    `│ ${flag(features.youtube)} \`${prefix}ytmp3 <url>\` — Audio MP3 YouTube`,
    `│ ${flag(features.facebook)} \`${prefix}fb <url>\` — Video Facebook`,
    `│ ${flag(features.twitter)} \`${prefix}tw <url>\` — Video X / Twitter`,
    `│ ${flag(features.pinterest)} \`${prefix}pin <url>\` — Media Pinterest`,
    `│ ✅ \`${prefix}dl <url>\` — Auto-detect downloader`,
    `╰──────────────────`,
    '',
    `╭─「 *🎨 KREATOR & MEDIA* 」`,
    `│ ${flag(features.sticker)} \`${prefix}s\` / \`${prefix}sticker\` — Gambar/video jadi stiker`,
    `│ ${flag(features.sticker)} \`${prefix}toimg\` — Stiker jadi gambar PNG`,
    `│ ${flag(features.tools)} \`${prefix}qr <teks/url>\` — Buat QR Code`,
    `╰──────────────────`,
    '',
    `╭─「 *🛠️ UTILITAS & INFO* 」`,
    `│ ${flag(features.tools)} \`${prefix}short <url>\` — Perpendek link`,
    `│ ${flag(features.tools)} \`${prefix}calc <rumus>\` — Kalkulator cepat`,
    `│ ${flag(features.tools)} \`${prefix}cuaca <kota>\` — Cek cuaca hari ini`,
    `│ ${flag(features.tools)} \`${prefix}wiki <judul>\` — Ringkasan Wikipedia ID`,
    `│ ${flag(features.tools)} \`${prefix}tr <kode> <teks>\` — Terjemah teks (cth: en halo)`,
    `│ ${flag(features.tools)} \`${prefix}waktu\` — Jam WIB / WITA / WIT`,
    `│ ${flag(features.tools)} \`${prefix}random <min> <max>\` — Angka acak`,
    `│ ${flag(features.tools)} \`${prefix}pilih a | b | c\` — Pilih opsi acak`,
    `╰──────────────────`,
    '',
    `╭─「 *👥 FITUR GRUP* 」`,
    `│ ${flag(features.group)} \`${prefix}hidetag <pesan>\` — Tag semua (tersembunyi)`,
    `│ ${flag(features.group)} \`${prefix}tagall <pesan>\` — Mention semua anggota`,
    `│ ${flag(features.group)} \`${prefix}infogrup\` — Info detail grup`,
    `╰──────────────────`,
    '',
    `╭─「 *🤖 BOT* 」`,
    `│ • \`${prefix}menu\` / \`${prefix}allmenu\` — Semua fitur`,
    `│ • \`${prefix}ping\` — Cek respon bot`,
    `│ • \`${prefix}status\` — Status & uptime bot`,
    `╰──────────────────`
  ].join('\n');
}

class WhatsAppBotManager {
  constructor(onEvent) {
    this.onEvent = onEvent || (() => {});
    this.sock = null;
    this.status = 'disconnected';
    this.qrDataUrl = null;
    this.pairingCode = null;
    this.user = null;
    this.startedAt = Date.now();
    this.commandsHandled = 0;
    this.logs = [];
    this.isRestarting = false;
    this.settings = this.loadSettings();

    if (!fs.existsSync(AUTH_DIR)) {
      fs.mkdirSync(AUTH_DIR, { recursive: true });
    }
  }

  loadSettings() {
    try {
      if (fs.existsSync(SETTINGS_FILE)) {
        const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
        return {
          ...DEFAULT_SETTINGS,
          ...raw,
          features: { ...DEFAULT_SETTINGS.features, ...(raw.features || {}) }
        };
      }
    } catch (_) {}
    return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  }

  saveSettings(newSettings) {
    this.settings = {
      ...this.settings,
      ...newSettings,
      features: { ...this.settings.features, ...(newSettings.features || {}) }
    };
    try {
      if (!fs.existsSync(AUTH_DIR)) fs.mkdirSync(AUTH_DIR, { recursive: true });
      fs.writeFileSync(SETTINGS_FILE, JSON.stringify(this.settings, null, 2));
    } catch (err) {
      this.addLog('error', `Gagal menyimpan pengaturan: ${err.message}`);
    }
    this.emitState();
    return this.settings;
  }

  addLog(level, message) {
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      time: new Date().toISOString(),
      level,
      message
    };
    this.logs.unshift(entry);
    if (this.logs.length > 80) this.logs.pop();
    this.onEvent('log', entry);
    if (level === 'error') {
      console.error(`[${level.toUpperCase()}] ${message}`);
    } else {
      console.log(`[${level.toUpperCase()}] ${message}`);
    }
  }

  getState() {
    return {
      status: this.status,
      qr: this.qrDataUrl,
      pairingCode: this.pairingCode,
      user: this.user,
      uptimeSec: Math.floor((Date.now() - this.startedAt) / 1000),
      commandsHandled: this.commandsHandled,
      settings: this.settings,
      logs: this.logs
    };
  }

  emitState() {
    this.onEvent('state', this.getState());
  }

  async start() {
    if (this.isRestarting) return;
    this.isRestarting = true;
    this.status = 'connecting';
    this.qrDataUrl = null;
    this.pairingCode = null;
    this.emitState();

    try {
      if (!fs.existsSync(AUTH_DIR)) {
        fs.mkdirSync(AUTH_DIR, { recursive: true });
      }
      const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
      const { version } = await fetchLatestBaileysVersion();

      this.sock = makeWASocket({
        version,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        auth: state,
        browser: ['WA Bot Panel', 'Chrome', '1.0.0'],
        syncFullHistory: false
      });

      this.sock.ev.on('creds.update', saveCreds);

      this.sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          try {
            this.qrDataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 });
            this.status = 'qr';
            this.addLog('info', 'QR Code baru siap dipindai.');
            this.emitState();
          } catch (err) {
            this.addLog('error', `Gagal membuat QR Code: ${err.message}`);
          }
        }

        if (connection === 'open') {
          this.status = 'connected';
          this.qrDataUrl = null;
          this.pairingCode = null;
          this.user = this.sock.user ? {
            id: this.sock.user.id,
            name: this.sock.user.name || 'WhatsApp Bot'
          } : null;
          this.addLog('success', `Bot terhubung sebagai ${this.user?.id || 'WhatsApp'}`);
          this.emitState();
        }

        if (connection === 'close') {
          const statusCode = lastDisconnect?.error?.output?.statusCode;
          const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
          this.status = 'disconnected';
          this.qrDataUrl = null;
          this.user = null;
          this.addLog('warn', `Koneksi terputus (kode: ${statusCode || 'unknown'}).`);
          this.emitState();

          if (shouldReconnect) {
            this.addLog('info', 'Mencoba menghubungkan ulang dalam 3 detik...');
            setTimeout(() => {
              this.isRestarting = false;
              this.start();
            }, 3000);
          } else {
            this.addLog('warn', 'Sesi logout. Silakan login ulang via QR atau Pairing Code.');
            this.clearAuthFiles();
            this.isRestarting = false;
          }
        }
      });

      this.sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify') return;
        for (const msg of messages) {
          await this.handleMessage(msg).catch((err) => {
            this.addLog('error', `Error pesan: ${err.message}`);
          });
        }
      });
    } catch (err) {
      this.status = 'disconnected';
      this.addLog('error', `Gagal memulai bot: ${err.message}`);
      this.emitState();
    } finally {
      this.isRestarting = false;
    }
  }

  async requestPairingCode(phoneNumber) {
    const clean = String(phoneNumber || '').replace(/[^0-9]/g, '');
    if (!clean || clean.length < 8) {
      throw new Error('Nomor WhatsApp tidak valid. Gunakan kode negara, contoh: 6281234567890');
    }
    if (!this.sock) {
      await this.start();
      await new Promise((r) => setTimeout(r, 1500));
    }
    if (this.status === 'connected') {
      throw new Error('Bot sudah terhubung ke WhatsApp.');
    }
    const rawCode = await this.sock.requestPairingCode(clean);
    const formatted = rawCode.match(/.{1,4}/g)?.join('-') || rawCode;
    this.pairingCode = formatted;
    this.addLog('info', `Pairing code dibuat untuk +${clean}: ${formatted}`);
    this.emitState();
    return formatted;
  }

  async restart() {
    this.addLog('info', 'Me-restart koneksi bot...');
    try {
      if (this.sock) {
        this.sock.end(new Error('Manual restart'));
      }
    } catch (_) {}
    this.sock = null;
    this.isRestarting = false;
    await this.start();
  }

  clearAuthFiles() {
    try {
      if (!fs.existsSync(AUTH_DIR)) return;
      for (const file of fs.readdirSync(AUTH_DIR)) {
        if (file === 'settings.json') continue;
        fs.rmSync(path.join(AUTH_DIR, file), { recursive: true, force: true });
      }
    } catch (err) {
      this.addLog('error', `Gagal membersihkan sesi: ${err.message}`);
    }
  }

  async logout() {
    this.addLog('warn', 'Melakukan logout dan menghapus sesi WhatsApp...');
    try {
      if (this.sock) {
        await this.sock.logout();
      }
    } catch (_) {}
    this.clearAuthFiles();
    this.status = 'disconnected';
    this.qrDataUrl = null;
    this.pairingCode = null;
    this.user = null;
    this.emitState();
    setTimeout(() => this.start(), 1500);
  }

  extractText(msg) {
    const m = msg.message;
    if (!m) return '';
    return (
      m.conversation ||
      m.extendedTextMessage?.text ||
      m.imageMessage?.caption ||
      m.videoMessage?.caption ||
      ''
    ).trim();
  }

  async handleMessage(msg) {
    if (!msg.message || msg.key.fromMe) return;
    const jid = msg.key.remoteJid;
    const isGroup = jid.endsWith('@g.us');
    const text = this.extractText(msg);
    const prefix = this.settings.prefix || '.';

    if (!text.startsWith(prefix)) return;
    const parts = text.slice(prefix.length).trim().split(/\s+/);
    const cmd = (parts.shift() || '').toLowerCase();
    const arg = parts.join(' ').trim();
    const features = this.settings.features;

    const reply = (content) => this.sock.sendMessage(jid, content, { quoted: msg });

    // MENU
    if (cmd === 'menu' || cmd === 'help' || cmd === 'allmenu') {
      this.commandsHandled++;
      this.addLog('info', `Perintah ${prefix}${cmd} dari ${jid}`);
      await reply({ text: buildMenuText(this.settings.botName, prefix, features) });
      this.emitState();
      return;
    }

    // PING
    if (cmd === 'ping') {
      this.commandsHandled++;
      const latency = Date.now() - (msg.messageTimestamp ? Number(msg.messageTimestamp) * 1000 : Date.now());
      await reply({ text: `Pong! Bot aktif. (${Math.max(latency, 1)}ms)` });
      this.emitState();
      return;
    }

    // STATUS
    if (cmd === 'status') {
      this.commandsHandled++;
      const uptime = Math.floor((Date.now() - this.startedAt) / 1000);
      const mins = Math.floor(uptime / 60);
      const hrs = Math.floor(mins / 60);
      const memMb = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1);
      await reply({
        text: [
          `*Status ${this.settings.botName}*`,
          `• Status: Terhubung`,
          `• Uptime: ${hrs}j ${mins % 60}m ${uptime % 60}d`,
          `• Memori: ${memMb} MB`,
          `• Perintah diproses: ${this.commandsHandled}`,
          `• Prefix: \`${prefix}\``
        ].join('\n')
      });
      this.emitState();
      return;
    }

    // STICKER MAKER
    if (cmd === 's' || cmd === 'sticker') {
      if (!features.sticker) return reply({ text: 'Fitur sticker sedang dinonaktifkan dari panel.' });
      this.commandsHandled++;
      const quoted = msg.message.extendedTextMessage?.contextInfo?.quotedMessage;
      const targetMsg = msg.message.imageMessage || msg.message.videoMessage
        ? msg
        : quoted?.imageMessage || quoted?.videoMessage
          ? { key: msg.key, message: quoted }
          : null;

      if (!targetMsg) {
        return reply({ text: `Kirim atau reply gambar/video pendek dengan perintah \`${prefix}s\`.` });
      }
      const isVideo = Boolean(targetMsg.message.videoMessage);
      this.addLog('info', `Membuat stiker (${isVideo ? 'video' : 'gambar'}) untuk ${jid}`);
      await reply({ text: '⏳ Sedang membuat stiker...' });
      try {
        const buffer = await downloadMediaMessage(targetMsg, 'buffer', {});
        const webp = await bufferToSticker(buffer, isVideo);
        await reply({ sticker: webp });
      } catch (err) {
        this.addLog('error', `Gagal membuat stiker: ${err.message}`);
        await reply({ text: `Gagal membuat stiker: ${err.message}` });
      }
      this.emitState();
      return;
    }

    // STICKER TO IMAGE
    if (cmd === 'toimg') {
      if (!features.sticker) return reply({ text: 'Fitur sticker/toimg sedang dinonaktifkan dari panel.' });
      const quoted = msg.message.extendedTextMessage?.contextInfo?.quotedMessage;
      if (!quoted?.stickerMessage) {
        return reply({ text: `Reply sebuah stiker dengan perintah \`${prefix}toimg\`.` });
      }
      this.commandsHandled++;
      await reply({ text: '⏳ Mengubah stiker ke gambar...' });
      try {
        const buffer = await downloadMediaMessage({ key: msg.key, message: quoted }, 'buffer', {});
        const png = await stickerToImage(buffer);
        await reply({ image: png, caption: '✅ Stiker berhasil diubah ke gambar.' });
      } catch (err) {
        this.addLog('error', `toimg gagal: ${err.message}`);
        await reply({ text: `Gagal mengubah stiker: ${err.message}` });
      }
      this.emitState();
      return;
    }

    // TOOLS: QR CODE
    if (cmd === 'qr') {
      if (!features.tools) return reply({ text: 'Fitur tools sedang dinonaktifkan dari panel.' });
      if (!arg) return reply({ text: `Contoh: \`${prefix}qr https://google.com\`` });
      this.commandsHandled++;
      try {
        const png = await QRCode.toBuffer(arg, { width: 512, margin: 2 });
        await reply({ image: png, caption: `✅ QR Code untuk:\n${arg}` });
      } catch (err) {
        await reply({ text: `Gagal membuat QR Code: ${err.message}` });
      }
      this.emitState();
      return;
    }

    // TOOLS: SHORTLINK
    if (cmd === 'short') {
      if (!features.tools) return reply({ text: 'Fitur tools sedang dinonaktifkan dari panel.' });
      if (!arg || !/^https?:\/\//i.test(arg)) {
        return reply({ text: `Masukkan URL valid.\nContoh: \`${prefix}short https://example.com\`` });
      }
      this.commandsHandled++;
      try {
        const res = await axios.get('https://tinyurl.com/api-create.php', { params: { url: arg }, timeout: 15000 });
        await reply({ text: `🔗 *Link Dipendekkan*\n${res.data}` });
      } catch (err) {
        await reply({ text: 'Gagal memendekkan tautan.' });
      }
      this.emitState();
      return;
    }

    // TOOLS: CALC
    if (cmd === 'calc' || cmd === 'hitung') {
      if (!features.tools) return reply({ text: 'Fitur tools sedang dinonaktifkan dari panel.' });
      if (!arg) return reply({ text: `Contoh: \`${prefix}calc (12 + 8) * 5\`` });
      this.commandsHandled++;
      try {
        const result = safeCalc(arg);
        await reply({ text: `🧮 ${arg} = *${result}*` });
      } catch (err) {
        await reply({ text: err.message });
      }
      this.emitState();
      return;
    }

    // TOOLS: CUACA
    if (cmd === 'cuaca') {
      if (!features.tools) return reply({ text: 'Fitur tools sedang dinonaktifkan dari panel.' });
      if (!arg) return reply({ text: `Contoh: \`${prefix}cuaca Jakarta\`` });
      this.commandsHandled++;
      try {
        const res = await axios.get(`https://wttr.in/${encodeURIComponent(arg)}?format=j1`, { timeout: 15000 });
        const cur = res.data?.current_condition?.[0];
        if (!cur) throw new Error('Kota tidak ditemukan');
        const desc = cur.weatherDesc?.[0]?.value || '-';
        await reply({
          text: [
            `🌤️ *Cuaca ${arg}*`,
            `• Kondisi: ${desc}`,
            `• Suhu: ${cur.temp_C}°C (terasa ${cur.FeelsLikeC}°C)`,
            `• Kelembapan: ${cur.humidity}%`,
            `• Angin: ${cur.windspeedKmph} km/jam`
          ].join('\n')
        });
      } catch (_) {
        await reply({ text: `Gagal mengambil data cuaca untuk *${arg}*.` });
      }
      this.emitState();
      return;
    }

    // TOOLS: WIKIPEDIA ID
    if (cmd === 'wiki') {
      if (!features.tools) return reply({ text: 'Fitur tools sedang dinonaktifkan dari panel.' });
      if (!arg) return reply({ text: `Contoh: \`${prefix}wiki Indonesia\`` });
      this.commandsHandled++;
      try {
        const res = await axios.get(`https://id.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(arg)}`, {
          timeout: 15000,
          headers: { 'User-Agent': 'WA-Bot-Panel/1.0' }
        });
        const d = res.data;
        await reply({
          text: `📚 *${d.title}*\n\n${d.extract || 'Tidak ada ringkasan.'}\n\n${d.content_urls?.desktop?.page || ''}`
        });
      } catch (_) {
        await reply({ text: `Artikel Wikipedia untuk *${arg}* tidak ditemukan.` });
      }
      this.emitState();
      return;
    }

    // TOOLS: TRANSLATE
    if (cmd === 'tr' || cmd === 'translate') {
      if (!features.tools) return reply({ text: 'Fitur tools sedang dinonaktifkan dari panel.' });
      const lang = parts[0];
      const phrase = parts.slice(1).join(' ');
      if (!lang || !phrase) {
        return reply({ text: `Contoh: \`${prefix}tr en selamat pagi\`` });
      }
      this.commandsHandled++;
      try {
        const res = await axios.get('https://api.mymemory.translated.net/get', {
          params: { q: phrase, langpair: `id|${lang}` },
          timeout: 15000
        });
        const translated = res.data?.responseData?.translatedText;
        if (!translated) throw new Error('Kosong');
        await reply({ text: `🌐 *Terjemahan (${lang})*\n${translated}` });
      } catch (_) {
        await reply({ text: 'Gagal menerjemahkan teks.' });
      }
      this.emitState();
      return;
    }

    // TOOLS: WAKTU
    if (cmd === 'waktu' || cmd === 'jam') {
      if (!features.tools) return reply({ text: 'Fitur tools sedang dinonaktifkan dari panel.' });
      this.commandsHandled++;
      const now = new Date();
      const fmt = (tz) => now.toLocaleString('id-ID', { timeZone: tz, dateStyle: 'medium', timeStyle: 'medium' });
      await reply({
        text: [
          `🕒 *Waktu Indonesia Saat Ini*`,
          `• WIB: ${fmt('Asia/Jakarta')}`,
          `• WITA: ${fmt('Asia/Makassar')}`,
          `• WIT: ${fmt('Asia/Jayapura')}`
        ].join('\n')
      });
      this.emitState();
      return;
    }

    // TOOLS: RANDOM
    if (cmd === 'random') {
      if (!features.tools) return reply({ text: 'Fitur tools sedang dinonaktifkan dari panel.' });
      const min = Number(parts[0] ?? 1);
      const max = Number(parts[1] ?? 100);
      if (Number.isNaN(min) || Number.isNaN(max) || max < min) {
        return reply({ text: `Contoh: \`${prefix}random 1 100\`` });
      }
      this.commandsHandled++;
      const n = Math.floor(Math.random() * (max - min + 1)) + min;
      await reply({ text: `🎲 Angka acak (${min}–${max}): *${n}*` });
      this.emitState();
      return;
    }

    // TOOLS: PILIH
    if (cmd === 'pilih') {
      if (!features.tools) return reply({ text: 'Fitur tools sedang dinonaktifkan dari panel.' });
      const options = arg.split('|').map((s) => s.trim()).filter(Boolean);
      if (options.length < 2) {
        return reply({ text: `Contoh: \`${prefix}pilih bakso | mie ayam | nasi goreng\`` });
      }
      this.commandsHandled++;
      const pick = options[Math.floor(Math.random() * options.length)];
      await reply({ text: `🎯 Pilihan bot: *${pick}*` });
      this.emitState();
      return;
    }

    // GROUP FEATURES
    if (cmd === 'hidetag' || cmd === 'tagall' || cmd === 'infogrup') {
      if (!features.group) return reply({ text: 'Fitur grup sedang dinonaktifkan dari panel.' });
      if (!isGroup) return reply({ text: 'Perintah ini hanya bisa digunakan di dalam grup.' });
      this.commandsHandled++;
      try {
        const meta = await this.sock.groupMetadata(jid);
        const mentions = meta.participants.map((p) => p.id);

        if (cmd === 'infogrup') {
          await reply({
            text: [
              `👥 *Info Grup*`,
              `• Nama: ${meta.subject}`,
              `• Anggota: ${meta.participants.length}`,
              `• Deskripsi: ${meta.desc || '-'}`
            ].join('\n')
          });
        } else if (cmd === 'hidetag') {
          await this.sock.sendMessage(jid, { text: arg || 'Pemberitahuan grup!', mentions });
        } else {
          const list = meta.participants.map((p) => `@${p.id.split('@')[0]}`).join('\n');
          await this.sock.sendMessage(jid, {
            text: `${arg ? `*${arg}*\n\n` : ''}${list}`,
            mentions
          });
        }
      } catch (err) {
        await reply({ text: `Gagal menjalankan perintah grup: ${err.message}` });
      }
      this.emitState();
      return;
    }

    // TIKTOK AUDIO
    if (cmd === 'ttmp3') {
      if (!features.tiktok) return reply({ text: 'Fitur TikTok sedang dinonaktifkan dari panel.' });
      if (!arg || !/^https?:\/\//i.test(arg)) {
        return reply({ text: `Contoh: \`${prefix}ttmp3 https://vt.tiktok.com/...\`` });
      }
      this.commandsHandled++;
      await reply({ text: '⏳ Mengunduh audio TikTok...' });
      let result;
      try {
        result = await downloadTikTokAudioFallback(arg);
        await reply({
          audio: fs.readFileSync(result.filePath),
          mimetype: 'audio/mpeg',
          fileName: 'tiktok.mp3'
        });
      } catch (err) {
        this.addLog('error', `ttmp3 gagal: ${err.message}`);
        await reply({ text: '❌ Gagal mengunduh audio TikTok.' });
      } finally {
        if (result && result.cleanup) result.cleanup();
      }
      this.emitState();
      return;
    }

    // VIDEO DOWNLOADERS
    const downloaderMap = {
      tt: { key: 'tiktok', label: 'TikTok' },
      tiktok: { key: 'tiktok', label: 'TikTok' },
      ig: { key: 'instagram', label: 'Instagram' },
      instagram: { key: 'instagram', label: 'Instagram' },
      ytmp4: { key: 'youtube', label: 'YouTube Video' },
      yt: { key: 'youtube', label: 'YouTube Video' },
      fb: { key: 'facebook', label: 'Facebook' },
      tw: { key: 'twitter', label: 'X / Twitter' },
      x: { key: 'twitter', label: 'X / Twitter' },
      pin: { key: 'pinterest', label: 'Pinterest' },
      dl: { key: 'auto', label: 'Media' }
    };

    if (downloaderMap[cmd]) {
      const info = downloaderMap[cmd];
      if (info.key !== 'auto' && !features[info.key]) {
        return reply({ text: `Fitur ${info.label} sedang dinonaktifkan dari panel.` });
      }
      if (!arg || !/^https?:\/\//i.test(arg)) {
        return reply({ text: `Masukkan tautan ${info.label} yang valid.\nContoh: \`${prefix}${cmd} https://...\`` });
      }
      this.commandsHandled++;
      this.addLog('info', `Download ${info.label} untuk ${jid}`);
      await reply({ text: `⏳ Sedang mengunduh ${info.label}...` });

      let result;
      try {
        if (info.key === 'tiktok' || (info.key === 'auto' && /tiktok\.com/i.test(arg))) {
          try {
            result = await downloadTikTokFallback(arg);
          } catch (_) {
            result = await downloadVideo(arg);
          }
        } else {
          result = await downloadVideo(arg);
        }
        const caption = `✅ *${info.label} Downloaded*\nUkuran: ${result.sizeMb} MB`;
        await reply({ video: fs.readFileSync(result.filePath), caption });
      } catch (err) {
        this.addLog('error', `Download ${info.label} gagal: ${err.message}`);
        await reply({ text: `❌ Gagal mengunduh ${info.label}.\nPastikan link publik dan tidak dikunci.` });
      } finally {
        if (result && result.cleanup) result.cleanup();
      }
      this.emitState();
      return;
    }

    // YOUTUBE AUDIO MP3
    if (cmd === 'ytmp3' || cmd === 'mp3') {
      if (!features.youtube) return reply({ text: 'Fitur YouTube sedang dinonaktifkan dari panel.' });
      if (!arg || !/^https?:\/\//i.test(arg)) {
        return reply({ text: `Masukkan tautan YouTube yang valid.\nContoh: \`${prefix}ytmp3 https://...\`` });
      }
      this.commandsHandled++;
      this.addLog('info', `Download MP3 untuk ${jid}`);
      await reply({ text: '⏳ Sedang mengunduh audio MP3...' });
      let result;
      try {
        result = await downloadAudio(arg);
        await reply({
          audio: fs.readFileSync(result.filePath),
          mimetype: 'audio/mpeg',
          fileName: 'audio.mp3'
        });
      } catch (err) {
        this.addLog('error', `Download MP3 gagal: ${err.message}`);
        await reply({ text: '❌ Gagal mengunduh audio. Pastikan tautan valid.' });
      } finally {
        if (result && result.cleanup) result.cleanup();
      }
      this.emitState();
    }
  }
}

module.exports = { WhatsAppBotManager };
