/* Cross-origin HTTP transport (GM_xmlhttpRequest + fetch fallback), rate limiter, and retries. */
(function (root) {
  'use strict';

  class RateLimiter {
    constructor({ maxRequests = 15, windowMs = 60000 } = {}) {
      this.maxRequests = maxRequests;
      this.windowMs = windowMs;
      this.timestamps = [];
    }

    async acquire(signal) {
      while (true) {
        if (signal?.aborted) throw new Error('Cancelled');
        const now = Date.now();
        this.timestamps = this.timestamps.filter(ts => now - ts < this.windowMs);
        if (this.timestamps.length < this.maxRequests) {
          this.timestamps.push(now);
          return;
        }
        const waitMs = Math.max(50, this.windowMs - (now - this.timestamps[0]) + 25);
        await sleep(waitMs, signal);
      }
    }

    getStats() {
      const now = Date.now();
      this.timestamps = this.timestamps.filter(ts => now - ts < this.windowMs);
      return {
        used: this.timestamps.length,
        limit: this.maxRequests,
        remaining: Math.max(0, this.maxRequests - this.timestamps.length),
      };
    }
  }

  function sleep(ms, signal) {
    if (signal?.aborted) return Promise.reject(new Error('Cancelled'));
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(new Error('Cancelled'));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  function gmRequest({ url, method = 'GET', headers = {}, body, timeoutMs = 30000, responseType = 'text', signal }) {
    if (signal?.aborted) return Promise.reject(new Error('Cancelled'));
    if (typeof GM_xmlhttpRequest === 'function') {
      return new Promise((resolve, reject) => {
        let settled = false;
        let handle = null;
        const done = fn => val => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          fn(val);
        };
        const onAbort = () => {
          try {
            if (handle && typeof handle.abort === 'function') handle.abort();
          } catch (_err) {
            // ignore
          }
          done(reject)(new Error('Cancelled'));
        };
        const timer = setTimeout(() => {
          try {
            if (handle && typeof handle.abort === 'function') handle.abort();
          } catch (_err) {
            // ignore
          }
          done(reject)(new Error('Request timed out'));
        }, timeoutMs);
        signal?.addEventListener('abort', onAbort, { once: true });

        handle = GM_xmlhttpRequest({
          method,
          url,
          headers,
          data: body,
          timeout: timeoutMs,
          responseType: responseType === 'arraybuffer' ? 'arraybuffer' : undefined,
          onload: res =>
            done(resolve)({
              status: res.status,
              ok: res.status >= 200 && res.status < 300,
              text: typeof res.responseText === 'string' ? res.responseText : '',
              response: res.response,
            }),
          onerror: () => done(reject)(new Error('Network error')),
          ontimeout: () => done(reject)(new Error('Request timed out')),
        });
      });
    }

    // Fallback to standard fetch (used in tests or same-origin requests).
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    return fetch(url, {
      method,
      headers,
      body,
      signal: controller.signal,
    })
      .then(async res => {
        if (responseType === 'arraybuffer') {
          const buf = await res.arrayBuffer();
          return { status: res.status, ok: res.ok, text: '', response: buf };
        }
        const text = await res.text();
        return { status: res.status, ok: res.ok, text, response: text };
      })
      .catch(err => {
        if (signal?.aborted) throw new Error('Cancelled');
        if (err && err.name === 'AbortError') throw new Error('Request timed out');
        throw err;
      })
      .finally(() => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      });
  }

  async function requestWithRetry(options, { maxRetries = 2, initialDelayMs = 600, transport = gmRequest } = {}) {
    let lastError = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (options.signal?.aborted) throw new Error('Cancelled');
      try {
        const res = await transport(options);
        if (res.status === 429 || (res.status >= 500 && res.status < 600)) {
          const err = new Error(`HTTP ${res.status}`);
          err.status = res.status;
          err.retryable = true;
          throw err;
        }
        return res;
      } catch (err) {
        if (options.signal?.aborted || err?.message === 'Cancelled') throw new Error('Cancelled');
        lastError = err;
        const retryable = err?.retryable !== false && attempt < maxRetries;
        if (!retryable) throw err;
        // Free keyless endpoints rate-limit hard, so a 429 waits longer than other retryable errors.
        const delay = err?.status === 429 ? 5000 * (attempt + 1) : initialDelayMs * Math.pow(2, attempt);
        await sleep(delay, options.signal);
      }
    }
    throw lastError || new Error('Request failed');
  }

  async function sha256HexPrefix(input, length = 4) {
    const data = new TextEncoder().encode(String(input));
    const subtle = globalThis.crypto?.subtle;
    if (subtle) {
      const buf = await subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(buf))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, length);
    }
    throw new Error('Web Crypto SHA-256 unavailable');
  }

  const api = {
    RateLimiter,
    sleep,
    gmRequest,
    requestWithRetry,
    sha256HexPrefix,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YanHttp = api;
})(typeof YAN_ROOT !== 'undefined' ? YAN_ROOT : globalThis);
