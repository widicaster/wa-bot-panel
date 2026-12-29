const fs = require('fs');
const path = require('path');
const pino = require('pino');
const QRCode = require('qrcode');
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
  bufferToSticker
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
    sticker: true
  }
};

class WhatsAppBotManager {
  constructor(onEvent) {
    this.onEvent = onEvent || (() => {});
    this.sock = null;
    this.status = 'disconnected'; // disconnected | connecting | qr | connected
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
    const text = this.extractText(msg);
    const prefix = this.settings.prefix || '.';

    if (!text.startsWith(prefix)) return;
    const parts = text.slice(prefix.length).trim().split(/\s+/);
    const cmd = (parts.shift() || '').toLowerCase();
    const arg = parts.join(' ').trim();
    const features = this.settings.features;

    const reply = (content) => this.sock.sendMessage(jid, content, { quoted: msg });

    if (cmd === 'menu' || cmd === 'help') {
      this.commandsHandled++;
      this.addLog('info', `Perintah ${prefix}${cmd} dari ${jid}`);
      const menuText = [
        `*${this.settings.botName}*`,
        `Prefix: \`${prefix}\``,
        '',
        '*📥 Downloader Sosial Media*',
        `${features.tiktok ? '✅' : '⛔'} \`${prefix}tt <url>\` — Download TikTok`,
        `${features.instagram ? '✅' : '⛔'} \`${prefix}ig <url>\` — Download Instagram`,
        `${features.youtube ? '✅' : '⛔'} \`${prefix}ytmp4 <url>\` — YouTube Video`,
        `${features.youtube ? '✅' : '⛔'} \`${prefix}ytmp3 <url>\` — YouTube Audio`,
        `${features.facebook ? '✅' : '⛔'} \`${prefix}fb <url>\` — Download Facebook`,
        `${features.twitter ? '✅' : '⛔'} \`${prefix}tw <url>\` — Download X/Twitter`,
        '',
        '*🎨 Kreator & Utilitas*',
        `${features.sticker ? '✅' : '⛔'} \`${prefix}s\` / \`${prefix}sticker\` — Buat stiker`,
        `• \`${prefix}ping\` — Cek respon bot`,
        `• \`${prefix}status\` — Info bot`
      ].join('\n');
      await reply({ text: menuText });
      this.emitState();
      return;
    }

    if (cmd === 'ping') {
      this.commandsHandled++;
      const latency = Date.now() - (msg.messageTimestamp ? Number(msg.messageTimestamp) * 1000 : Date.now());
      await reply({ text: `Pong! Bot aktif. (${Math.max(latency, 1)}ms)` });
      this.emitState();
      return;
    }

    if (cmd === 'status') {
      this.commandsHandled++;
      const uptime = Math.floor((Date.now() - this.startedAt) / 1000);
      const mins = Math.floor(uptime / 60);
      const hrs = Math.floor(mins / 60);
      await reply({
        text: `*Status ${this.settings.botName}*\n• Status: Terhubung\n• Uptime: ${hrs}j ${mins % 60}m ${uptime % 60}d\n• Perintah diproses: ${this.commandsHandled}`
      });
      this.emitState();
      return;
    }

    // Sticker maker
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

    // Video downloaders
    const downloaderMap = {
      tt: { key: 'tiktok', label: 'TikTok' },
      tiktok: { key: 'tiktok', label: 'TikTok' },
      ig: { key: 'instagram', label: 'Instagram' },
      instagram: { key: 'instagram', label: 'Instagram' },
      ytmp4: { key: 'youtube', label: 'YouTube Video' },
      yt: { key: 'youtube', label: 'YouTube Video' },
      fb: { key: 'facebook', label: 'Facebook' },
      tw: { key: 'twitter', label: 'X / Twitter' },
      x: { key: 'twitter', label: 'X / Twitter' }
    };

    if (downloaderMap[cmd]) {
      const info = downloaderMap[cmd];
      if (!features[info.key]) return reply({ text: `Fitur ${info.label} sedang dinonaktifkan dari panel.` });
      if (!arg || !/^https?:\/\//i.test(arg)) {
        return reply({ text: `Masukkan tautan ${info.label} yang valid.\nContoh: \`${prefix}${cmd} https://...\`` });
      }
      this.commandsHandled++;
      this.addLog('info', `Download ${info.label} untuk ${jid}`);
      await reply({ text: `⏳ Sedang mengunduh ${info.label}...` });

      let result;
      try {
        if (info.key === 'tiktok') {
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

    // YouTube Audio MP3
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
