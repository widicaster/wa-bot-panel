const axios = require('axios');

function detectProvider(apiKey) {
  const key = String(apiKey || '').trim();
  if (!key) return null;
  if (key.startsWith('AIza')) return 'gemini';
  if (key.startsWith('sk-ant-')) return 'anthropic';
  if (key.startsWith('gsk_')) return 'groq';
  if (key.startsWith('sk-')) return 'openai';
  return 'openai';
}

function getProviderLabel(provider) {
  const map = {
    gemini: 'Google Gemini',
    openai: 'OpenAI',
    groq: 'Groq',
    anthropic: 'Anthropic Claude',
    deepseek: 'DeepSeek'
  };
  return map[provider] || provider || 'Belum diatur';
}

function maskApiKey(apiKey) {
  const key = String(apiKey || '').trim();
  if (!key) return '';
  if (key.length <= 10) return '****';
  return `${key.slice(0, 6)}••••${key.slice(-4)}`;
}

function formatAxiosError(err) {
  const data = err.response?.data;
  const msg =
    data?.error?.message ||
    data?.message ||
    err.message ||
    'Unknown AI error';
  const status = err.response?.status ? `[${err.response.status}] ` : '';
  return `${status}${msg}`;
}

async function fetchGroqActiveModel(key) {
  const res = await axios.get('https://api.groq.com/openai/v1/models', {
    timeout: 15000,
    headers: { Authorization: `Bearer ${key}` }
  });
  const list = (res.data?.data || [])
    .map((m) => m.id)
    .filter((id) => id && !/whisper|guard|tts|audio|vision/i.test(id));
  const preferred = [
    'llama-3.3-70b-versatile',
    'llama-3.1-8b-instant',
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
    'meta-llama/llama-4-scout-17b-16e-instruct',
    'qwen/qwen3-32b',
    'mixtral-8x7b-32768'
  ];
  for (const p of preferred) {
    if (list.includes(p)) return p;
  }
  return list[0] || null;
}

async function callOpenAICompatible({ endpoint, key, model, sys, prompt, history = [] }) {
  const safeHistory = Array.isArray(history)
    ? history
        .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string')
        .map((h) => ({ role: h.role, content: h.content }))
    : [];
  const res = await axios.post(
    endpoint,
    {
      model,
      messages: [
        { role: 'system', content: sys },
        ...safeHistory,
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

async function fetchGeminiActiveModel(key) {
  const res = await axios.get(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`,
    { timeout: 15000 }
  );
  const models = (res.data?.models || []).filter((m) =>
    Array.isArray(m.supportedGenerationMethods) &&
    m.supportedGenerationMethods.includes('generateContent') &&
    m.name &&
    !/embedding|imagen|veo|tts|audio|live|aqa|robotics/i.test(m.name)
  );
  const names = models.map((m) => m.name.replace(/^models\//, ''));
  const preferred = [
    'gemini-2.5-flash',
    'gemini-2.5-pro',
    'gemini-2.0-flash',
    'gemini-2.0-flash-lite',
    'gemini-1.5-flash',
    'gemini-flash-latest'
  ];
  for (const p of preferred) {
    if (names.includes(p)) return p;
  }
  return names.find((n) => /gemini.*flash/i.test(n)) || names[0] || null;
}

async function callGeminiModel({ key, model, sys, prompt, history = [] }) {
  const safeHistory = Array.isArray(history)
    ? history
        .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string')
        .map((h) => ({
          role: h.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: h.content }]
        }))
    : [];
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
  const res = await axios.post(
    url,
    {
      systemInstruction: { parts: [{ text: sys }] },
      contents: [...safeHistory, { role: 'user', parts: [{ text: prompt }] }]
    },
    { timeout: 30000 }
  );
  const text = res.data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Respon Gemini kosong.');
  return text.trim();
}

async function askAI({ apiKey, provider, model, systemPrompt, prompt, history = [] }) {
  const key = String(apiKey || '').trim();
  if (!key) {
    throw new Error('API Key AI belum diatur di web panel.');
  }
  const activeProvider = provider || detectProvider(key);
  const sys = systemPrompt || 'Kamu adalah asisten AI yang ramah, singkat, jelas, dan membantu di WhatsApp. Jawab dalam bahasa Indonesia.';

  try {
    if (activeProvider === 'gemini') {
      const candidates = model ? [model] : ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-flash-latest'];
      let lastErr;
      for (const m of candidates) {
        try {
          return await callGeminiModel({ key, model: m, sys, prompt, history });
        } catch (err) {
          lastErr = err;
          if (err.response?.status !== 404) throw err;
        }
      }
      // Fallback: dynamically query Gemini /v1beta/models to pick an active model
      const dynamicModel = await fetchGeminiActiveModel(key);
      if (dynamicModel && !candidates.includes(dynamicModel)) {
        return await callGeminiModel({ key, model: dynamicModel, sys, prompt, history });
      }
      throw lastErr;
    }

    if (activeProvider === 'anthropic') {
      const safeHistory = Array.isArray(history)
        ? history
            .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string')
            .map((h) => ({ role: h.role, content: h.content }))
        : [];
      const m = model || 'claude-3-5-haiku-latest';
      const res = await axios.post(
        'https://api.anthropic.com/v1/messages',
        {
          model: m,
          max_tokens: 1024,
          system: sys,
          messages: [...safeHistory, { role: 'user', content: prompt }]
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

    if (activeProvider === 'groq') {
      const endpoint = 'https://api.groq.com/openai/v1/chat/completions';
      const tryModels = model
        ? [model]
        : ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'openai/gpt-oss-120b'];
      let lastErr;
      for (const m of tryModels) {
        try {
          return await callOpenAICompatible({ endpoint, key, model: m, sys, prompt, history });
        } catch (err) {
          lastErr = err;
          if (err.response?.status !== 404 && err.response?.status !== 400) throw err;
        }
      }
      // Fallback: dynamically query Groq /models to pick an active chat model
      const dynamicModel = await fetchGroqActiveModel(key);
      if (dynamicModel && !tryModels.includes(dynamicModel)) {
        return await callOpenAICompatible({ endpoint, key, model: dynamicModel, sys, prompt, history });
      }
      throw lastErr;
    }

    if (activeProvider === 'deepseek') {
      const endpoint = 'https://api.deepseek.com/chat/completions';
      const tryModels = model ? [model] : ['deepseek-chat', 'deepseek-reasoner'];
      let lastErr;
      for (const m of tryModels) {
        try {
          return await callOpenAICompatible({ endpoint, key, model: m, sys, prompt, history });
        } catch (err) {
          lastErr = err;
          if (err.response?.status !== 404 && err.response?.status !== 400) throw err;
        }
      }
      throw lastErr;
    }

    // OpenAI
    const endpoint = 'https://api.openai.com/v1/chat/completions';
    const m = model || 'gpt-4o-mini';
    return await callOpenAICompatible({ endpoint, key, model: m, sys, prompt, history });
  } catch (err) {
    throw new Error(formatAxiosError(err));
  }
}

module.exports = {
  detectProvider,
  getProviderLabel,
  maskApiKey,
  askAI
};
