/* AI provider transport: Gemini (own key), OpenAI-compatible, g4f, and shared yt-core settings, with ordered fallback. */
(function (root) {
  'use strict';

  const getHttp = () => (typeof module !== 'undefined' && module.exports ? require('./http.js') : root.YanHttp);

  function buildGeminiRequest(provider, prompt, apiKey, opts = {}) {
    const parts = Array.isArray(prompt) ? prompt : [{ text: String(prompt) }];
    const model = String(provider.model || 'gemini-3.8-flash').replace(/^models\//, '');
    return {
      url: `${provider.endpoint}/models/${encodeURIComponent(model)}:generateContent`,
      method: 'POST',
      // Key goes in a header, never in the URL, so it does not land in logs or history.
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: opts.temperature ?? 0.4,
          maxOutputTokens: opts.maxTokens ?? 8192,
        },
      }),
    };
  }

  function parseGeminiResponse(text) {
    const data = JSON.parse(text);
    const cand = data?.candidates?.[0];
    if (cand?.finishReason === 'MAX_TOKENS') throw new Error('Output truncated');
    const out = (cand?.content?.parts || []).map(p => p.text || '').join('');
    if (!out.trim()) throw new Error('Empty response');
    return out;
  }

  function buildOpenAIRequest(provider, prompt, apiKey, opts = {}) {
    const content = Array.isArray(prompt) ? prompt.map(p => p.text || '').join('\n') : String(prompt);
    const model = provider.model || (provider.type === 'g4f' ? 'auto' : '');
    const body = { model, messages: [{ role: 'user', content }], stream: false };
    if (opts.temperature !== undefined) body.temperature = opts.temperature;
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    return { url: `${provider.endpoint}/chat/completions`, method: 'POST', headers, body: JSON.stringify(body) };
  }

  function parseOpenAIResponse(text) {
    const data = JSON.parse(text);
    const choice = data?.choices?.[0];
    if (choice?.finish_reason === 'length') throw new Error('Output truncated');
    const out = choice?.message?.content;
    if (typeof out !== 'string' || !out.trim()) throw new Error('Empty response');
    return out;
  }

  function safeError(err) {
    const msg = String(err?.message || '');
    if (/^HTTP \d{3}$/.test(msg)) return msg;
    if (['Output truncated', 'Empty response', 'Request timed out', 'Network error', 'Missing API key'].includes(msg)) {
      return msg;
    }
    return 'Request or response validation failed';
  }

  class ProviderRouter {
    constructor({ configManager, transport, rateLimiter } = {}) {
      this.cm = configManager;
      const http = getHttp();
      this.transport = transport || http.gmRequest;
      this.rateLimiter = rateLimiter || new http.RateLimiter({ maxRequests: 15, windowMs: 60000 });
    }

    providers() {
      return (this.cm.get('ai.providers') || []).filter(p => p && p.enabled !== false);
    }

    resolve(provider) {
      if (provider.type === 'yt-core') {
        const shared = this.cm.getYtCoreSettings();
        if (!shared) return null;
        return {
          provider: { ...provider, type: 'openai', endpoint: shared.endpoint, model: shared.model },
          apiKey: shared.apiKey,
        };
      }
      const apiKey = provider.keyless
        ? this.cm.getSecret(`provider:${provider.id}`)
        : this.cm.getSecret(`provider:${provider.id}`);
      if (!provider.keyless && !apiKey) return null;
      return { provider, apiKey };
    }

    hasUsableProvider() {
      return this.providers().some(p => this.resolve(p));
    }

    async generate(prompt, { signal, validate = x => x, preferMultimodal = false } = {}) {
      const http = getHttp();
      const ai = this.cm.get('ai') || {};
      const opts = { temperature: ai.temperature, maxTokens: ai.maxTokens };
      const failures = [];
      let list = this.providers();
      // Audio transcription needs inline audio parts, which only the Gemini API accepts here.
      if (preferMultimodal) list = list.filter(p => p.type === 'gemini');
      for (const p of list) {
        if (signal?.aborted) throw new Error('Cancelled');
        const resolved = this.resolve(p);
        if (!resolved) {
          failures.push({ provider: p.id, error: 'Missing API key' });
          continue;
        }
        try {
          await this.rateLimiter.acquire(signal);
          const isGemini = resolved.provider.type === 'gemini';
          const req = isGemini
            ? buildGeminiRequest(resolved.provider, prompt, resolved.apiKey, opts)
            : buildOpenAIRequest(resolved.provider, prompt, resolved.apiKey, opts);
          const res = await http.requestWithRetry(
            { ...req, timeoutMs: ai.timeoutMs || 45000, signal },
            { maxRetries: 2, transport: this.transport },
          );
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const text = isGemini ? parseGeminiResponse(res.text) : parseOpenAIResponse(res.text);
          const value = await validate(text);
          return { provider: p.id, value, failures };
        } catch (err) {
          if (signal?.aborted || err?.message === 'Cancelled') throw new Error('Cancelled');
          failures.push({ provider: p.id, error: safeError(err) });
        }
      }
      const detail = failures.map(f => `${f.provider}: ${f.error}`).join('; ') || 'no enabled provider';
      throw new Error(`No AI provider succeeded (${detail}). Open Settings to add a key or enable a keyless provider.`);
    }

    async listGeminiModels(providerId = 'gemini') {
      const p = (this.cm.get('ai.providers') || []).find(x => x.id === providerId && x.type === 'gemini');
      if (!p) return [];
      const key = this.cm.getSecret(`provider:${p.id}`);
      if (!key) return [];
      const res = await this.transport({
        url: `${p.endpoint}/models?pageSize=200`,
        method: 'GET',
        headers: { 'x-goog-api-key': key },
        timeoutMs: 15000,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = JSON.parse(res.text);
      return (data.models || [])
        .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map(m => String(m.name || '').replace(/^models\//, ''))
        .filter(Boolean)
        .sort();
    }
  }

  const api = {
    buildGeminiRequest,
    parseGeminiResponse,
    buildOpenAIRequest,
    parseOpenAIResponse,
    safeError,
    ProviderRouter,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YanProviders = api;
})(typeof YAN_ROOT !== 'undefined' ? YAN_ROOT : globalThis);
