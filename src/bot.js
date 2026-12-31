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
  downloadTikTokAudioFallback,
  bufferToSticker,
  stickerToImage,
  audioToSticker
} = require('./downloader');

const {
  detectProvider,
  getProviderLabel,
  maskApiKey,
  askAI
} = require('./ai');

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
    ai: true,
    gemini: true,
    deepseek: true
  },
  ai: {
    apiKey: '',
    provider: '',
    systemPrompt: ''
  },
  gemini: {
    apiKey: '',
    systemPrompt: ''
  },
  deepseek: {
    apiKey: '',
    systemPrompt: ''
  },
  agent: {
    autoReply: false,
    autoTools: true,
    provider: 'auto', // auto | ai | gemini | deepseek
    knowledgeBase: '',
    maxMemory: 12
  }
};

function buildMenuText(botName, prefix, features, aiConnected, geminiConnected, deepseekConnected) {
  const flag = (on) => (on ? '✅' : '⛔');
  const aiStatus = features.ai && aiConnected ? '✅' : '⛔';
  const geminiStatus = features.gemini && geminiConnected ? '✅' : '⛔';
  const deepseekStatus = features.deepseek && deepseekConnected ? '✅' : '⛔';
  return [
    `╭─「 *${botName}* 」`,
    `│ Prefix: \`${prefix}\``,
    `╰──────────────────`,
    '',
    `╭─「 *🤖 AI ASSISTANT* 」`,
    `│ ${aiStatus} \`${prefix}ai <pertanyaan>\` — Tanya AI (Groq)`,
    `│ ${aiStatus} \`${prefix}ask <pertanyaan>\` — Alias tanya AI`,
    `│ ${geminiStatus} \`${prefix}gemini <pertanyaan>\` — Tanya AI Gemini`,
    `│ ${deepseekStatus} \`${prefix}deepseek <pertanyaan>\` — Tanya AI DeepSeek`,
    `│ ${deepseekStatus} \`${prefix}ds <pertanyaan>\` — Alias DeepSeek`,
    `│ • \`${prefix}reset\` — Hapus memori obrolan AI`,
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
    `│ ${flag(features.sticker)} \`${prefix}stikeraudio\` — Audio/VN jadi stiker gelombang`,
    `│ ${flag(features.sticker)} \`${prefix}toimg\` — Stiker jadi gambar PNG`,
    `╰──────────────────`,
    '',
    `╭─「 *ℹ️ BOT* 」`,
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
    this.memory = new Map();
    this.settings = this.loadSettings();

    if (!fs.existsSync(AUTH_DIR)) {
      fs.mkdirSync(AUTH_DIR, { recursive: true });
    }
  }

  loadSettings() {
    try {
      if (fs.existsSync(SETTINGS_FILE)) {
        const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
        const features = { ...DEFAULT_SETTINGS.features, ...(raw.features || {}) };
        delete features.tools;
        delete features.group;
        return {
          ...DEFAULT_SETTINGS,
          ...raw,
          features,
          ai: { ...DEFAULT_SETTINGS.ai, ...(raw.ai || {}) },
          gemini: { ...DEFAULT_SETTINGS.gemini, ...(raw.gemini || {}) },
          deepseek: { ...DEFAULT_SETTINGS.deepseek, ...(raw.deepseek || {}) },
          agent: { ...DEFAULT_SETTINGS.agent, ...(raw.agent || {}) }
        };
      }
    } catch (_) {}
    return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  }

  persistSettings() {
    try {
      if (!fs.existsSync(AUTH_DIR)) fs.mkdirSync(AUTH_DIR, { recursive: true });
      fs.writeFileSync(SETTINGS_FILE, JSON.stringify(this.settings, null, 2));
    } catch (err) {
      this.addLog('error', `Gagal menyimpan pengaturan: ${err.message}`);
    }
  }

  saveSettings(newSettings) {
    const incomingFeatures = { ...(newSettings.features || {}) };
    delete incomingFeatures.tools;
    delete incomingFeatures.group;

    this.settings = {
      ...this.settings,
      ...(newSettings.botName !== undefined ? { botName: newSettings.botName } : {}),
      ...(newSettings.prefix !== undefined ? { prefix: newSettings.prefix } : {}),
      features: { ...this.settings.features, ...incomingFeatures }
    };
    this.persistSettings();
    this.emitState();
    return this.getPublicSettings();
  }

  saveAiConfig({ apiKey, systemPrompt }) {
    const nextAi = { ...this.settings.ai };
    if (typeof apiKey === 'string' && apiKey.trim()) {
      const cleanKey = apiKey.trim();
      const provider = detectProvider(cleanKey);
      nextAi.apiKey = cleanKey;
      nextAi.provider = provider;
      this.settings.features.ai = true;
      this.addLog('success', `AI terhubung otomatis (${getProviderLabel(provider)}).`);
    }
    if (typeof systemPrompt === 'string') {
      nextAi.systemPrompt = systemPrompt.trim();
    }
    this.settings.ai = nextAi;
    this.persistSettings();
    this.emitState();
    return this.getPublicSettings();
  }

  clearAiConfig() {
    this.settings.ai = { apiKey: '', provider: '', systemPrompt: '' };
    this.addLog('warn', 'API Key AI dihapus.');
    this.persistSettings();
    this.emitState();
    return this.getPublicSettings();
  }

  saveGeminiConfig({ apiKey, systemPrompt }) {
    const nextGemini = { ...this.settings.gemini };
    if (typeof apiKey === 'string' && apiKey.trim()) {
      nextGemini.apiKey = apiKey.trim();
      this.settings.features.gemini = true;
      this.addLog('success', 'AI Gemini terhubung.');
    }
    if (typeof systemPrompt === 'string') {
      nextGemini.systemPrompt = systemPrompt.trim();
    }
    this.settings.gemini = nextGemini;
    this.persistSettings();
    this.emitState();
    return this.getPublicSettings();
  }

  clearGeminiConfig() {
    this.settings.gemini = { apiKey: '', systemPrompt: '' };
    this.addLog('warn', 'API Key AI Gemini dihapus.');
    this.persistSettings();
    this.emitState();
    return this.getPublicSettings();
  }

  saveDeepseekConfig({ apiKey, systemPrompt }) {
    const nextDs = { ...this.settings.deepseek };
    if (typeof apiKey === 'string' && apiKey.trim()) {
      nextDs.apiKey = apiKey.trim();
      this.settings.features.deepseek = true;
      this.addLog('success', 'AI DeepSeek terhubung.');
    }
    if (typeof systemPrompt === 'string') {
      nextDs.systemPrompt = systemPrompt.trim();
    }
    this.settings.deepseek = nextDs;
    this.persistSettings();
    this.emitState();
    return this.getPublicSettings();
  }

  clearDeepseekConfig() {
    this.settings.deepseek = { apiKey: '', systemPrompt: '' };
    this.addLog('warn', 'API Key AI DeepSeek dihapus.');
    this.persistSettings();
    this.emitState();
    return this.getPublicSettings();
  }

  saveAgentConfig({ autoReply, autoTools, provider, knowledgeBase, maxMemory }) {
    const next = { ...this.settings.agent };
    if (typeof autoReply === 'boolean') next.autoReply = autoReply;
    if (typeof autoTools === 'boolean') next.autoTools = autoTools;
    if (typeof provider === 'string' && ['auto', 'ai', 'gemini', 'deepseek'].includes(provider)) {
      next.provider = provider;
    }
    if (typeof knowledgeBase === 'string') next.knowledgeBase = knowledgeBase.trim();
    if (typeof maxMemory === 'number' && maxMemory >= 2 && maxMemory <= 30) {
      next.maxMemory = Math.round(maxMemory);
    }
    this.settings.agent = next;
    this.addLog('success', `AI Agent diperbarui (Auto-Reply: ${next.autoReply ? 'ON' : 'OFF'}, Provider: ${next.provider}).`);
    this.persistSettings();
    this.emitState();
    return this.getPublicSettings();
  }

  resetMemory(jid) {
    if (jid) {
      this.memory.delete(jid);
    } else {
      this.memory.clear();
      this.addLog('info', 'Seluruh memori percakapan AI Agent telah direset.');
    }
    this.emitState();
  }

  getMemory(jid) {
    return this.memory.get(jid) || [];
  }

  pushMemory(jid, role, content) {
    const max = Math.max(2, Math.min(30, Number(this.settings.agent?.maxMemory || 12)));
    const list = this.memory.get(jid) || [];
    list.push({ role, content: String(content || '').slice(0, 1500) });
    while (list.length > max) list.shift();
    this.memory.set(jid, list);
  }

  resolveAgentProvider() {
    const pref = this.settings.agent?.provider || 'auto';
    const candidates = {
      ai: () =>
        this.settings.ai?.apiKey
          ? {
              key: this.settings.ai.apiKey,
              provider: this.settings.ai.provider || detectProvider(this.settings.ai.apiKey),
              prompt: this.settings.ai.systemPrompt || ''
            }
          : null,
      gemini: () =>
        this.settings.gemini?.apiKey
          ? {
              key: this.settings.gemini.apiKey,
              provider: 'gemini',
              prompt: this.settings.gemini.systemPrompt || ''
            }
          : null,
      deepseek: () =>
        this.settings.deepseek?.apiKey
          ? {
              key: this.settings.deepseek.apiKey,
              provider: 'deepseek',
              prompt: this.settings.deepseek.systemPrompt || ''
            }
          : null
    };

    if (pref !== 'auto' && candidates[pref]) {
      return candidates[pref]();
    }
    return candidates.ai() || candidates.gemini() || candidates.deepseek() || null;
  }

  getPublicSettings() {
    const aiKey = this.settings.ai?.apiKey || '';
    const provider = this.settings.ai?.provider || detectProvider(aiKey) || '';
    const geminiKey = this.settings.gemini?.apiKey || '';
    const deepseekKey = this.settings.deepseek?.apiKey || '';
    return {
      prefix: this.settings.prefix,
      botName: this.settings.botName,
      features: { ...this.settings.features },
      ai: {
        hasKey: Boolean(aiKey),
        maskedKey: maskApiKey(aiKey),
        provider,
        providerLabel: getProviderLabel(provider),
        systemPrompt: this.settings.ai?.systemPrompt || ''
      },
      gemini: {
        hasKey: Boolean(geminiKey),
        maskedKey: maskApiKey(geminiKey),
        systemPrompt: this.settings.gemini?.systemPrompt || ''
      },
      deepseek: {
        hasKey: Boolean(deepseekKey),
        maskedKey: maskApiKey(deepseekKey),
        systemPrompt: this.settings.deepseek?.systemPrompt || ''
      },
      agent: {
        autoReply: Boolean(this.settings.agent?.autoReply),
        autoTools: this.settings.agent?.autoTools !== false,
        provider: this.settings.agent?.provider || 'auto',
        knowledgeBase: this.settings.agent?.knowledgeBase || '',
        maxMemory: Number(this.settings.agent?.maxMemory || 12),
        activeChats: this.memory.size
      }
    };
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
      settings: this.getPublicSettings(),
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
      if (this.sock) this.sock.end(new Error('Manual restart'));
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
      if (this.sock) await this.sock.logout();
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
    const features = this.settings.features;

    if (!text.startsWith(prefix)) {
      const isGroup = jid.endsWith('@g.us');
      const agent = this.settings.agent || {};
      if (!isGroup && agent.autoReply) {
        await this.handleAgentMessage(msg, jid, text, features);
      }
      return;
    }
    const parts = text.slice(prefix.length).trim().split(/\s+/);
    const cmd = (parts.shift() || '').toLowerCase();
    const arg = parts.join(' ').trim();
    const aiConnected = Boolean(this.settings.ai?.apiKey);
    const geminiConnected = Boolean(this.settings.gemini?.apiKey);
    const deepseekConnected = Boolean(this.settings.deepseek?.apiKey);
    const kb = this.settings.agent?.knowledgeBase || '';

    const reply = (content) => this.sock.sendMessage(jid, content, { quoted: msg });

    // MENU
    if (cmd === 'menu' || cmd === 'help' || cmd === 'allmenu') {
      this.commandsHandled++;
      this.addLog('info', `Perintah ${prefix}${cmd} dari ${jid}`);
      await reply({ text: buildMenuText(this.settings.botName, prefix, features, aiConnected, geminiConnected, deepseekConnected) });
      this.emitState();
      return;
    }

    // RESET AI MEMORY
    if (cmd === 'reset' || cmd === 'resetai') {
      this.resetMemory(jid);
      await reply({ text: '🧹 Memori percakapan AI Anda sudah direset.' });
      return;
    }

    // AI ASSISTANT (Groq / utama)
    if (cmd === 'ai' || cmd === 'ask') {
      if (!features.ai) return reply({ text: 'Fitur AI sedang dinonaktifkan dari panel.' });
      if (!aiConnected) return reply({ text: 'AI belum terhubung. Silakan paste API Key di web panel tab *Fitur*.' });
      if (!arg) return reply({ text: `Tanyakan sesuatu.\nContoh: \`${prefix}ai buatkan caption IG santai tentang kopi\`` });

      this.commandsHandled++;
      this.addLog('info', `AI (${getProviderLabel(this.settings.ai.provider)}) untuk ${jid}`);
      await reply({ text: '⏳ AI sedang berpikir...' });
      try {
        const sysPrompt = [this.settings.ai.systemPrompt, kb].filter(Boolean).join('\n\n');
        const history = this.getMemory(jid);
        const answer = await askAI({
          apiKey: this.settings.ai.apiKey,
          provider: this.settings.ai.provider,
          systemPrompt: sysPrompt || undefined,
          prompt: arg,
          history
        });
        this.pushMemory(jid, 'user', arg);
        this.pushMemory(jid, 'assistant', answer);
        await reply({ text: answer });
      } catch (err) {
        this.addLog('error', `AI gagal: ${err.message}`);
        await reply({ text: `❌ Gagal mendapat jawaban AI.\nPeriksa kembali API Key di web panel.` });
      }
      this.emitState();
      return;
    }

    // AI GEMINI
    if (cmd === 'gemini') {
      if (!features.gemini) return reply({ text: 'Fitur AI Gemini sedang dinonaktifkan dari panel.' });
      if (!geminiConnected) return reply({ text: 'AI Gemini belum terhubung. Silakan paste API Key Gemini di web panel tab *Fitur*.' });
      if (!arg) return reply({ text: `Tanyakan sesuatu ke Gemini.\nContoh: \`${prefix}gemini buatkan ide konten TikTok\`` });

      this.commandsHandled++;
      this.addLog('info', `AI Gemini untuk ${jid}`);
      await reply({ text: '⏳ Gemini sedang berpikir...' });
      try {
        const sysPrompt = [this.settings.gemini.systemPrompt, kb].filter(Boolean).join('\n\n');
        const history = this.getMemory(jid);
        const answer = await askAI({
          apiKey: this.settings.gemini.apiKey,
          provider: 'gemini',
          systemPrompt: sysPrompt || undefined,
          prompt: arg,
          history
        });
        this.pushMemory(jid, 'user', arg);
        this.pushMemory(jid, 'assistant', answer);
        await reply({ text: answer });
      } catch (err) {
        this.addLog('error', `AI Gemini gagal: ${err.message}`);
        await reply({ text: `❌ Gagal mendapat jawaban Gemini.\nPeriksa kembali API Key Gemini di web panel.` });
      }
      this.emitState();
      return;
    }

    // AI DEEPSEEK
    if (cmd === 'deepseek' || cmd === 'ds') {
      if (!features.deepseek) return reply({ text: 'Fitur AI DeepSeek sedang dinonaktifkan dari panel.' });
      if (!deepseekConnected) return reply({ text: 'AI DeepSeek belum terhubung. Silakan paste API Key DeepSeek di web panel tab *Fitur*.' });
      if (!arg) return reply({ text: `Tanyakan sesuatu ke DeepSeek.\nContoh: \`${prefix}deepseek jelaskan cara kerja VPN\`` });

      this.commandsHandled++;
      this.addLog('info', `AI DeepSeek untuk ${jid}`);
      await reply({ text: '⏳ DeepSeek sedang berpikir...' });
      try {
        const sysPrompt = [this.settings.deepseek.systemPrompt, kb].filter(Boolean).join('\n\n');
        const history = this.getMemory(jid);
        const answer = await askAI({
          apiKey: this.settings.deepseek.apiKey,
          provider: 'deepseek',
          systemPrompt: sysPrompt || undefined,
          prompt: arg,
          history
        });
        this.pushMemory(jid, 'user', arg);
        this.pushMemory(jid, 'assistant', answer);
        await reply({ text: answer });
      } catch (err) {
        this.addLog('error', `AI DeepSeek gagal: ${err.message}`);
        await reply({ text: `❌ Gagal mendapat jawaban DeepSeek.\nPeriksa kembali API Key DeepSeek di web panel.` });
      }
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
          `• AI: ${aiConnected ? getProviderLabel(this.settings.ai.provider) : 'Belum diatur'}`,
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

    // AUDIO TO ANIMATED WAVEFORM STICKER
    if (cmd === 'stikeraudio' || cmd === 'saudio' || cmd === 'audtostiker') {
      if (!features.sticker) return reply({ text: 'Fitur stiker sedang dinonaktifkan dari panel.' });
      const quoted = msg.message.extendedTextMessage?.contextInfo?.quotedMessage;
      const targetMsg = msg.message.audioMessage
        ? msg
        : quoted?.audioMessage
          ? { key: msg.key, message: quoted }
          : null;

      if (!targetMsg) {
        return reply({ text: `Reply pesan audio atau voice note dengan perintah \`${prefix}stikeraudio\`.` });
      }
      this.commandsHandled++;
      this.addLog('info', `Membuat stiker audio untuk ${jid}`);
      await reply({ text: '⏳ Sedang membuat stiker gelombang audio...' });
      try {
        const buffer = await downloadMediaMessage(targetMsg, 'buffer', {});
        const webp = await audioToSticker(buffer);
        await reply({ sticker: webp });
      } catch (err) {
        this.addLog('error', `stikeraudio gagal: ${err.message}`);
        await reply({ text: `Gagal membuat stiker audio: ${err.message}` });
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

  async handleAgentMessage(msg, jid, text, features) {
    const reply = (content) => this.sock.sendMessage(jid, content, { quoted: msg });
    const agent = this.settings.agent || {};
    const autoTools = agent.autoTools !== false;

    // Auto-tool 1: Image/Video with sticker intent
    if (
      autoTools &&
      features.sticker &&
      (msg.message?.imageMessage || msg.message?.videoMessage) &&
      /(stiker|sticker)/i.test(text || '')
    ) {
      this.commandsHandled++;
      this.addLog('info', `AI Agent Auto-Sticker untuk ${jid}`);
      await reply({ text: '⏳ Siap, sedang membuat stiker...' });
      try {
        const isVideo = Boolean(msg.message.videoMessage);
        const buffer = await downloadMediaMessage(msg, 'buffer', {});
        const webp = await bufferToSticker(buffer, isVideo);
        await reply({ sticker: webp });
      } catch (err) {
        this.addLog('error', `Auto-sticker gagal: ${err.message}`);
        await reply({ text: `Gagal membuat stiker: ${err.message}` });
      }
      this.emitState();
      return;
    }

    if (!text) return;

    // Auto-tool 2: Social media URL auto-downloader
    if (autoTools) {
      const urlMatch = text.match(/https?:\/\/(?:www\.|vm\.|vt\.|m\.)?(?:tiktok\.com|instagram\.com|youtube\.com|youtu\.be|facebook\.com|fb\.watch|x\.com|twitter\.com|pinterest\.com|pin\.it)[^\s]+/i);
      if (urlMatch) {
        const url = urlMatch[0];
        this.commandsHandled++;
        this.addLog('info', `AI Agent Auto-Download untuk ${jid}`);
        await reply({ text: '⏳ Link terdeteksi, sedang mengunduh media...' });
        let result;
        try {
          if (/tiktok\.com/i.test(url)) {
            try {
              result = await downloadTikTokFallback(url);
            } catch (_) {
              result = await downloadVideo(url);
            }
          } else {
            result = await downloadVideo(url);
          }
          await reply({
            video: fs.readFileSync(result.filePath),
            caption: `✅ Media berhasil diunduh (${result.sizeMb} MB)`
          });
        } catch (err) {
          this.addLog('error', `Auto-download gagal: ${err.message}`);
          await reply({ text: '❌ Gagal mengunduh media dari tautan tersebut.' });
        } finally {
          if (result && result.cleanup) result.cleanup();
        }
        this.emitState();
        return;
      }
    }

    // AI Agent conversational reply with memory + knowledge base
    const active = this.resolveAgentProvider();
    if (!active) return;

    this.commandsHandled++;
    this.addLog('info', `AI Agent (${getProviderLabel(active.provider)}) untuk ${jid}`);
    try {
      const sysPrompt = [
        active.prompt || 'Kamu adalah asisten AI pribadi di WhatsApp yang ramah, cerdas, dan membantu. Jawab singkat dan jelas dalam bahasa Indonesia.',
        agent.knowledgeBase ? `Informasi/Knowledge Base:\n${agent.knowledgeBase}` : ''
      ]
        .filter(Boolean)
        .join('\n\n');

      const history = this.getMemory(jid);
      const answer = await askAI({
        apiKey: active.key,
        provider: active.provider,
        systemPrompt: sysPrompt,
        prompt: text,
        history
      });
      this.pushMemory(jid, 'user', text);
      this.pushMemory(jid, 'assistant', answer);
      await reply({ text: answer });
    } catch (err) {
      this.addLog('error', `AI Agent gagal: ${err.message}`);
    }
    this.emitState();
  }
}

module.exports = { WhatsAppBotManager };
