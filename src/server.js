require('dotenv').config();
const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const { WhatsAppBotManager } = require('./bot');

const PORT = Number(process.env.PORT || 3000);
const PANEL_PASSWORD = process.env.PANEL_PASSWORD || 'admin123';

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

const bot = new WhatsAppBotManager((event, payload) => {
  io.to('authenticated').emit(event, payload);
});

function isValidToken(token) {
  return Boolean(PANEL_PASSWORD && token && token === PANEL_PASSWORD);
}

function authMiddleware(req, res, next) {
  const token = req.headers['x-panel-token'] || req.query.token;
  if (!isValidToken(token)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

// Health check for Railway
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, status: bot.status });
});

app.post('/api/auth/login', (req, res) => {
  const { password } = req.body || {};
  if (!isValidToken(password)) {
    return res.status(401).json({ error: 'Password salah.' });
  }
  res.json({ ok: true, state: bot.getState() });
});

app.get('/api/status', authMiddleware, (_req, res) => {
  res.json(bot.getState());
});

app.post('/api/pairing', authMiddleware, async (req, res) => {
  try {
    const { phoneNumber } = req.body || {};
    const code = await bot.requestPairingCode(phoneNumber);
    res.json({ ok: true, code });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/restart', authMiddleware, async (_req, res) => {
  try {
    await bot.restart();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/logout', authMiddleware, async (_req, res) => {
  try {
    await bot.logout();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/settings', authMiddleware, (req, res) => {
  const updated = bot.saveSettings(req.body || {});
  res.json({ ok: true, settings: updated });
});

app.post('/api/ai/save', authMiddleware, (req, res) => {
  const { apiKey, systemPrompt } = req.body || {};
  const updated = bot.saveAiConfig({ apiKey, systemPrompt });
  res.json({ ok: true, settings: updated });
});

app.post('/api/ai/clear', authMiddleware, (_req, res) => {
  const updated = bot.clearAiConfig();
  res.json({ ok: true, settings: updated });
});

app.post('/api/gemini/save', authMiddleware, (req, res) => {
  const { apiKey, systemPrompt } = req.body || {};
  const updated = bot.saveGeminiConfig({ apiKey, systemPrompt });
  res.json({ ok: true, settings: updated });
});

app.post('/api/gemini/clear', authMiddleware, (_req, res) => {
  const updated = bot.clearGeminiConfig();
  res.json({ ok: true, settings: updated });
});

app.post('/api/deepseek/save', authMiddleware, (req, res) => {
  const { apiKey, systemPrompt } = req.body || {};
  const updated = bot.saveDeepseekConfig({ apiKey, systemPrompt });
  res.json({ ok: true, settings: updated });
});

app.post('/api/deepseek/clear', authMiddleware, (_req, res) => {
  const updated = bot.clearDeepseekConfig();
  res.json({ ok: true, settings: updated });
});

app.post('/api/agent/save', authMiddleware, (req, res) => {
  const updated = bot.saveAgentConfig(req.body || {});
  res.json({ ok: true, settings: updated });
});

app.post('/api/agent/reset-memory', authMiddleware, (_req, res) => {
  bot.resetMemory();
  res.json({ ok: true });
});

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!isValidToken(token)) {
    return next(new Error('Unauthorized'));
  }
  next();
});

io.on('connection', (socket) => {
  socket.join('authenticated');
  socket.emit('state', bot.getState());
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`WA Bot Panel berjalan di http://0.0.0.0:${PORT}`);
  bot.start();
});
