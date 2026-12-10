'use strict';
// Shared test helpers: an in-memory GM store and a scripted transport.
const C = require('../src/config.js');

function memoryStore() {
  const map = new Map();
  return {
    get: (k, fb) => (map.has(k) ? map.get(k) : fb),
    set: (k, v) => map.set(k, JSON.parse(JSON.stringify(v))),
    del: k => map.delete(k),
    hasGM: true,
    map,
  };
}

function configManager() {
  return new C.ConfigManager(memoryStore());
}

// routes: array of [predicate(req) | substring, response | fn(req)]
function scriptedTransport(routes) {
  const calls = [];
  const fn = async req => {
    calls.push(req);
    for (const [match, res] of routes) {
      const ok = typeof match === 'function' ? match(req) : req.url.includes(match);
      if (ok) {
        const r = typeof res === 'function' ? await res(req) : res;
        return { ok: r.status >= 200 && r.status < 300, response: r.text, ...r };
      }
    }
    return { status: 404, ok: false, text: '' };
  };
  fn.calls = calls;
  return fn;
}

const json = (status, body) => ({ status, text: JSON.stringify(body) });

module.exports = { memoryStore, configManager, scriptedTransport, json };
