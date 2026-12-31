const TOKEN_KEY = 'wa_panel_token';
let socket = null;
let token = localStorage.getItem(TOKEN_KEY) || '';
let toastTimer = null;
let currentPrefix = '.';

const el = (id) => document.getElementById(id);

const MENU_CATEGORIES = [
  {
    title: 'AI Assistant',
    items: [
      { cmd: 'ai <pertanyaan>', desc: 'Tanya AI (Groq)' },
      { cmd: 'ask <pertanyaan>', desc: 'Alias tanya AI' },
      { cmd: 'gemini <pertanyaan>', desc: 'Tanya AI Gemini' },
      { cmd: 'deepseek <pertanyaan>', desc: 'Tanya AI DeepSeek' },
      { cmd: 'ds <pertanyaan>', desc: 'Alias DeepSeek' },
      { cmd: 'reset', desc: 'Reset memori obrolan AI' }
    ]
  },
  {
    title: 'Downloader Sosmed',
    items: [
      { cmd: 'tt <url>', desc: 'Video TikTok no WM' },
      { cmd: 'ttmp3 <url>', desc: 'Audio MP3 TikTok' },
      { cmd: 'ig <url>', desc: 'Reels / Post IG' },
      { cmd: 'ytmp4 <url>', desc: 'Video YouTube' },
      { cmd: 'ytmp3 <url>', desc: 'Audio MP3 YouTube' },
      { cmd: 'fb <url>', desc: 'Video Facebook' },
      { cmd: 'tw <url>', desc: 'Video X / Twitter' },
      { cmd: 'pin <url>', desc: 'Media Pinterest' },
      { cmd: 'dl <url>', desc: 'Auto-detect link' }
    ]
  },
  {
    title: 'Kreator & Media',
    items: [
      { cmd: 's', desc: 'Buat stiker WA' },
      { cmd: 'stikeraudio', desc: 'Audio jadi stiker gelombang' },
      { cmd: 'toimg', desc: 'Stiker ke gambar PNG' }
    ]
  },
  {
    title: 'Bot',
    items: [
      { cmd: 'menu', desc: 'Tampilkan semua fitur' },
      { cmd: 'ping', desc: 'Cek respon bot' },
      { cmd: 'status', desc: 'Uptime & memori' }
    ]
  }
];

function renderMenuGrid(prefix) {
  const grid = el('menu-commands-grid');
  if (!grid) return;
  const p = prefix || '.';
  grid.innerHTML = MENU_CATEGORIES.map((cat) => {
    const rowsHtml = cat.items
      .map(
        (it) => `
        <tr>
          <td><code>${p}${it.cmd}</code></td>
          <td>${it.desc}</td>
          <td class="text-right"><button type="button" class="btn-copy" data-copy="${p}${it.cmd}">Salin</button></td>
        </tr>`
      )
      .join('');
    return `
      <div class="menu-cat">
        <h3>${cat.title}</h3>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Perintah</th>
                <th>Fungsi</th>
                <th class="text-right">Aksi</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>`;
  }).join('');

  grid.querySelectorAll('.btn-copy').forEach((btn) => {
    btn.addEventListener('click', () => {
      const text = btn.dataset.copy;
      navigator.clipboard?.writeText(text).then(
        () => showToast(`Disalin: ${text}`),
        () => showToast(text)
      );
    });
  });
}

function showToast(msg) {
  const t = el('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2400);
}

function formatUptime(sec) {
  const s = Number(sec || 0);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}h ${h}j`;
  if (h > 0) return `${h}j ${m}m`;
  return `${m}m ${s % 60}d`;
}

function formatTime(iso) {
  try {
    return new Date(iso).toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  } catch {
    return '';
  }
}

function renderLogs(logs) {
  const list = el('logs-list');
  if (!logs || !logs.length) {
    list.innerHTML = '<div class="muted small-text">Belum ada aktivitas.</div>';
    return;
  }
  list.innerHTML = logs
    .map((entry) => {
      const cls =
        entry.level === 'error'
          ? 'log-error'
          : entry.level === 'success'
            ? 'log-success'
            : entry.level === 'warn'
              ? 'log-warn'
              : '';
      const safeMsg = String(entry.message || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      return `<div class="log-entry ${cls}"><span class="log-time">${formatTime(entry.time)}</span><span>${safeMsg}</span></div>`;
    })
    .join('');
}

function renderState(state) {
  const statusMap = {
    connected: { text: 'Terhubung', cls: 'pill-online' },
    qr: { text: 'Menunggu Login', cls: 'pill-qr' },
    connecting: { text: 'Menghubungkan', cls: 'pill-qr' },
    disconnected: { text: 'Terputus', cls: 'pill-offline' }
  };
  const info = statusMap[state.status] || statusMap.disconnected;

  const pill = el('status-pill');
  pill.textContent = info.text;
  pill.className = `pill ${info.cls}`;

  el('stat-status').textContent = info.text;
  el('stat-uptime').textContent = formatUptime(state.uptimeSec);
  el('stat-commands').textContent = state.commandsHandled ?? 0;

  if (state.settings) {
    currentPrefix = state.settings.prefix || '.';
    el('header-bot-name').textContent = state.settings.botName || 'WA Media Bot';
    if (document.activeElement !== el('input-bot-name')) {
      el('input-bot-name').value = state.settings.botName || '';
    }
    if (document.activeElement !== el('input-prefix')) {
      el('input-prefix').value = currentPrefix;
    }
    document.querySelectorAll('.toggle[data-feature]').forEach((input) => {
      const key = input.dataset.feature;
      input.checked = Boolean(state.settings.features?.[key]);
    });
    if (state.settings.ai) {
      const ai = state.settings.ai;
      const aiPill = el('ai-status-pill');
      const maskedInfo = el('ai-masked-info');
      if (ai.hasKey) {
        aiPill.textContent = `Terhubung: ${ai.providerLabel}`;
        aiPill.className = 'pill pill-online';
        maskedInfo.textContent = `Key aktif: ${ai.maskedKey} (biarkan kosong jika tidak ingin mengganti)`;
        maskedInfo.classList.remove('hidden');
      } else {
        aiPill.textContent = 'Belum diatur';
        aiPill.className = 'pill pill-offline';
        maskedInfo.classList.add('hidden');
      }
      if (document.activeElement !== el('input-ai-prompt')) {
        el('input-ai-prompt').value = ai.systemPrompt || '';
      }
    }
    if (state.settings.gemini) {
      const gm = state.settings.gemini;
      const gmPill = el('gemini-status-pill');
      const gmMasked = el('gemini-masked-info');
      if (gm.hasKey) {
        gmPill.textContent = 'Terhubung: Google Gemini';
        gmPill.className = 'pill pill-online';
        gmMasked.textContent = `Key aktif: ${gm.maskedKey} (biarkan kosong jika tidak ingin mengganti)`;
        gmMasked.classList.remove('hidden');
      } else {
        gmPill.textContent = 'Belum diatur';
        gmPill.className = 'pill pill-offline';
        gmMasked.classList.add('hidden');
      }
      if (document.activeElement !== el('input-gemini-prompt')) {
        el('input-gemini-prompt').value = gm.systemPrompt || '';
      }
    }
    if (state.settings.deepseek) {
      const ds = state.settings.deepseek;
      const dsPill = el('deepseek-status-pill');
      const dsMasked = el('deepseek-masked-info');
      if (ds.hasKey) {
        dsPill.textContent = 'Terhubung: DeepSeek';
        dsPill.className = 'pill pill-online';
        dsMasked.textContent = `Key aktif: ${ds.maskedKey} (biarkan kosong jika tidak ingin mengganti)`;
        dsMasked.classList.remove('hidden');
      } else {
        dsPill.textContent = 'Belum diatur';
        dsPill.className = 'pill pill-offline';
        dsMasked.classList.add('hidden');
      }
      if (document.activeElement !== el('input-deepseek-prompt')) {
        el('input-deepseek-prompt').value = ds.systemPrompt || '';
      }
    }
    if (state.settings.agent) {
      const ag = state.settings.agent;
      const agPill = el('agent-status-pill');
      if (ag.autoReply) {
        agPill.textContent = 'ON';
        agPill.className = 'pill pill-online';
      } else {
        agPill.textContent = 'OFF';
        agPill.className = 'pill pill-offline';
      }
      el('agent-auto-reply').checked = Boolean(ag.autoReply);
      el('agent-auto-tools').checked = ag.autoTools !== false;
      if (document.activeElement !== el('agent-provider')) {
        el('agent-provider').value = ag.provider || 'auto';
      }
      if (document.activeElement !== el('agent-kb')) {
        el('agent-kb').value = ag.knowledgeBase || '';
      }
      el('agent-memory-info').textContent = `Memori aktif: ${ag.activeChats || 0} obrolan`;
    }
    const aiTbody = el('ai-summary-tbody');
    if (aiTbody) {
      const p = currentPrefix || '.';
      const rows = [
        {
          name: state.settings.ai?.hasKey ? state.settings.ai.providerLabel : 'Groq / Utama',
          cmds: `<code>${p}ai</code> <code>${p}ask</code>`,
          ok: Boolean(state.settings.ai?.hasKey),
          key: state.settings.ai?.maskedKey || '-'
        },
        {
          name: 'Google Gemini',
          cmds: `<code>${p}gemini</code>`,
          ok: Boolean(state.settings.gemini?.hasKey),
          key: state.settings.gemini?.maskedKey || '-'
        },
        {
          name: 'DeepSeek',
          cmds: `<code>${p}deepseek</code> <code>${p}ds</code>`,
          ok: Boolean(state.settings.deepseek?.hasKey),
          key: state.settings.deepseek?.maskedKey || '-'
        }
      ];
      aiTbody.innerHTML = rows
        .map(
          (r) => `
          <tr>
            <td><strong>${r.name}</strong></td>
            <td>${r.cmds}</td>
            <td><span class="pill ${r.ok ? 'pill-online' : 'pill-offline'}">${r.ok ? 'Terhubung' : 'Belum diatur'}</span></td>
            <td class="muted">${r.key}</td>
          </tr>`
        )
        .join('');
    }
    renderMenuGrid(currentPrefix);
  }

  if (state.status === 'connected' && state.user) {
    const cleanId = String(state.user.id || '').split(':')[0];
    el('header-user').textContent = `${state.user.name} (+${cleanId})`;
    el('connected-view').classList.remove('hidden');
    el('connected-jid').textContent = `${state.user.name} • +${cleanId}`;
    el('login-methods').classList.add('hidden');
  } else {
    el('header-user').textContent = 'Belum terhubung';
    el('connected-view').classList.add('hidden');
    el('login-methods').classList.remove('hidden');

    if (state.qr) {
      el('qr-image').src = state.qr;
      el('qr-image').classList.remove('hidden');
      el('qr-placeholder').classList.add('hidden');
    } else {
      el('qr-image').classList.add('hidden');
      el('qr-placeholder').classList.remove('hidden');
    }

    if (state.pairingCode) {
      el('pairing-code-text').textContent = state.pairingCode;
      el('pairing-result').classList.remove('hidden');
    } else {
      el('pairing-result').classList.add('hidden');
    }
  }

  renderLogs(state.logs);
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'x-panel-token': token,
      ...(options.headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

function connectSocket() {
  if (socket) socket.disconnect();
  socket = io({ auth: { token } });

  socket.on('connect_error', () => {
    localStorage.removeItem(TOKEN_KEY);
    token = '';
    el('app').classList.add('hidden');
    el('auth-screen').classList.remove('hidden');
  });

  socket.on('state', (state) => renderState(state));
}

function showDashboard(initialState) {
  el('auth-screen').classList.add('hidden');
  el('app').classList.remove('hidden');
  renderMenuGrid(currentPrefix);
  if (initialState) renderState(initialState);
  connectSocket();
}

// Primary navigation bar
document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.nav-section').forEach((s) => s.classList.remove('active'));
    btn.classList.add('active');
    el(`section-${btn.dataset.section}`).classList.add('active');
  });
});

// Login form
el('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pw = el('panel-password').value;
  el('login-error').classList.add('hidden');
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: pw })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Password salah.');
    token = pw;
    localStorage.setItem(TOKEN_KEY, token);
    showDashboard(data.state);
  } catch (err) {
    el('login-error').textContent = err.message;
    el('login-error').classList.remove('hidden');
  }
});

// Panel lock
el('btn-panel-logout').addEventListener('click', () => {
  localStorage.removeItem(TOKEN_KEY);
  token = '';
  if (socket) socket.disconnect();
  el('app').classList.add('hidden');
  el('auth-screen').classList.remove('hidden');
  el('panel-password').value = '';
});

// Tabs (QR / Pairing)
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    el(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

// Pairing code form
el('pairing-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const phoneNumber = el('phone-input').value.trim();
  const errEl = el('pairing-error');
  errEl.classList.add('hidden');
  const btn = e.target.querySelector('button');
  btn.disabled = true;
  btn.textContent = 'Meminta kode...';
  try {
    const data = await apiFetch('/api/pairing', {
      method: 'POST',
      body: JSON.stringify({ phoneNumber })
    });
    el('pairing-code-text').textContent = data.code;
    el('pairing-result').classList.remove('hidden');
    showToast('Pairing code berhasil dibuat');
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Dapatkan Pairing Code';
  }
});

// Restart bot
el('btn-restart').addEventListener('click', async () => {
  try {
    await apiFetch('/api/restart', { method: 'POST' });
    showToast('Bot sedang di-restart...');
  } catch (err) {
    showToast(`Gagal: ${err.message}`);
  }
});

// Logout WA
el('btn-wa-logout').addEventListener('click', async () => {
  if (!confirm('Yakin ingin logout dari WhatsApp dan menghapus sesi?')) return;
  try {
    await apiFetch('/api/logout', { method: 'POST' });
    showToast('Logout berhasil');
  } catch (err) {
    showToast(`Gagal: ${err.message}`);
  }
});

// Save general settings
el('btn-save-general').addEventListener('click', async () => {
  try {
    await apiFetch('/api/settings', {
      method: 'POST',
      body: JSON.stringify({
        botName: el('input-bot-name').value.trim() || 'WA Media Bot',
        prefix: el('input-prefix').value.trim() || '.'
      })
    });
    showToast('Pengaturan disimpan');
  } catch (err) {
    showToast(`Gagal: ${err.message}`);
  }
});

// Feature toggles
document.querySelectorAll('.toggle[data-feature]').forEach((input) => {
  input.addEventListener('change', async () => {
    const feature = input.dataset.feature;
    try {
      await apiFetch('/api/settings', {
        method: 'POST',
        body: JSON.stringify({ features: { [feature]: input.checked } })
      });
      showToast(`Fitur ${feature} ${input.checked ? 'diaktifkan' : 'dinonaktifkan'}`);
    } catch (err) {
      input.checked = !input.checked;
      showToast(`Gagal: ${err.message}`);
    }
  });
});

// Save AI API Key & connect
el('ai-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const apiKey = el('input-ai-key').value.trim();
  const systemPrompt = el('input-ai-prompt').value.trim();
  try {
    const data = await apiFetch('/api/ai/save', {
      method: 'POST',
      body: JSON.stringify({ apiKey, systemPrompt })
    });
    el('input-ai-key').value = '';
    const providerLabel = data.settings?.ai?.providerLabel || 'AI';
    showToast(apiKey ? `AI terhubung (${providerLabel})` : 'Instruksi AI disimpan');
  } catch (err) {
    showToast(`Gagal: ${err.message}`);
  }
});

// Clear AI API Key
el('btn-ai-clear').addEventListener('click', async () => {
  if (!confirm('Hapus API Key AI yang tersimpan?')) return;
  try {
    await apiFetch('/api/ai/clear', { method: 'POST' });
    el('input-ai-key').value = '';
    showToast('API Key AI dihapus');
  } catch (err) {
    showToast(`Gagal: ${err.message}`);
  }
});

// Save Gemini API Key & connect
el('gemini-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const apiKey = el('input-gemini-key').value.trim();
  const systemPrompt = el('input-gemini-prompt').value.trim();
  try {
    await apiFetch('/api/gemini/save', {
      method: 'POST',
      body: JSON.stringify({ apiKey, systemPrompt })
    });
    el('input-gemini-key').value = '';
    showToast(apiKey ? 'AI Gemini terhubung' : 'Instruksi Gemini disimpan');
  } catch (err) {
    showToast(`Gagal: ${err.message}`);
  }
});

// Clear Gemini API Key
el('btn-gemini-clear').addEventListener('click', async () => {
  if (!confirm('Hapus API Key AI Gemini yang tersimpan?')) return;
  try {
    await apiFetch('/api/gemini/clear', { method: 'POST' });
    el('input-gemini-key').value = '';
    showToast('API Key Gemini dihapus');
  } catch (err) {
    showToast(`Gagal: ${err.message}`);
  }
});

// Save DeepSeek API Key & connect
el('deepseek-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const apiKey = el('input-deepseek-key').value.trim();
  const systemPrompt = el('input-deepseek-prompt').value.trim();
  try {
    await apiFetch('/api/deepseek/save', {
      method: 'POST',
      body: JSON.stringify({ apiKey, systemPrompt })
    });
    el('input-deepseek-key').value = '';
    showToast(apiKey ? 'AI DeepSeek terhubung' : 'Instruksi DeepSeek disimpan');
  } catch (err) {
    showToast(`Gagal: ${err.message}`);
  }
});

// Clear DeepSeek API Key
el('btn-deepseek-clear').addEventListener('click', async () => {
  if (!confirm('Hapus API Key AI DeepSeek yang tersimpan?')) return;
  try {
    await apiFetch('/api/deepseek/clear', { method: 'POST' });
    el('input-deepseek-key').value = '';
    showToast('API Key DeepSeek dihapus');
  } catch (err) {
    showToast(`Gagal: ${err.message}`);
  }
});

// Save AI Agent settings
el('agent-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await apiFetch('/api/agent/save', {
      method: 'POST',
      body: JSON.stringify({
        autoReply: el('agent-auto-reply').checked,
        autoTools: el('agent-auto-tools').checked,
        provider: el('agent-provider').value,
        knowledgeBase: el('agent-kb').value.trim()
      })
    });
    showToast('Pengaturan AI Agent disimpan');
  } catch (err) {
    showToast(`Gagal: ${err.message}`);
  }
});

// Reset AI Agent memory
el('btn-agent-reset').addEventListener('click', async () => {
  if (!confirm('Hapus semua memori percakapan AI Agent?')) return;
  try {
    await apiFetch('/api/agent/reset-memory', { method: 'POST' });
    showToast('Memori AI Agent direset');
  } catch (err) {
    showToast(`Gagal: ${err.message}`);
  }
});

// Auto-login if token exists
if (token) {
  apiFetch('/api/status')
    .then((state) => showDashboard(state))
    .catch(() => {
      localStorage.removeItem(TOKEN_KEY);
      token = '';
    });
}
