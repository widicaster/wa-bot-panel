const axios = require('axios');

function detectProvider(apiKey) {
  const key = String(apiKey || '').trim();
  if (!key) return null;
  if (key.startsWith('AIza')) return 'gemini';
  if (key.startsWith('sk-ant-')) return 'anthropic';
  if (key.startsWith('gsk_')) return 'groq';
  if (key.startsWith('sk-')) return 'openai';
  return 'openai'; // default OpenAI-compatible
}

function getProviderLabel(provider) {
  const map = {
    gemini: 'Google Gemini',
    openai: 'OpenAI',
    groq: 'Groq',
    anthropic: 'Anthropic Claude'
  };
  return map[provider] || provider || 'Belum diatur';
}

function maskApiKey(apiKey) {
  const key = String(apiKey || '').trim();
  if (!key) return '';
  if (key.length <= 10) return '****';
  return `${key.slice(0, 6)}••••${key.slice(-4)}`;
}

async function askAI({ apiKey, provider, model, systemPrompt, prompt }) {
  const key = String(apiKey || '').trim();
  if (!key) {
    throw new Error('API Key AI belum diatur di web panel.');
  }
  const activeProvider = provider || detectProvider(key);
  const sys = systemPrompt || 'Kamu adalah asisten AI yang ramah, singkat, jelas, dan membantu di WhatsApp. Jawab dalam bahasa Indonesia.';

  if (activeProvider === 'gemini') {
    const m = model || 'gemini-2.0-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(key)}`;
    const res = await axios.post(
      url,
      {
        systemInstruction: { parts: [{ text: sys }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }]
      },
      { timeout: 30000 }
    );
    const text = res.data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error('Respon Gemini kosong.');
    return text.trim();
  }

  if (activeProvider === 'anthropic') {
    const m = model || 'claude-3-5-haiku-latest';
    const res = await axios.post(
      'https://api.anthropic.com/v1/messages',
      {
        model: m,
        max_tokens: 1024,
        system: sys,
        messages: [{ role: 'user', content: prompt }]
      },
      {
        timeout: 30000,
        headers: {
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json'
        }
      }
    );
    const text = res.data?.content?.[0]?.text;
    if (!text) throw new Error('Respon Anthropic kosong.');
    return text.trim();
  }

  // OpenAI or Groq (OpenAI-compatible)
  const isGroq = activeProvider === 'groq';
  const endpoint = isGroq
    ? 'https://api.groq.com/openai/v1/chat/completions'
    : 'https://api.openai.com/v1/chat/completions';
  const m = model || (isGroq ? 'llama-3.3-70b-versatile' : 'gpt-4o-mini');

  const res = await axios.post(
    endpoint,
    {
      model: m,
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: prompt }
      ]
    },
    {
      timeout: 30000,
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json'
      }
    }
  );
  const text = res.data?.choices?.[0]?.message?.content;
  if (!text) throw new Error('Respon AI kosong.');
  return text.trim();
}

module.exports = {
  detectProvider,
  getProviderLabel,
  maskApiKey,
  askAI
};
