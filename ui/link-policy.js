'use strict';
// Free link/shared-audio allowance: 10 minutes per rolling 24 hours, handed to the
// engine as short credits (<=5 s, valid 15 s). The ledger lives in extension storage.
(function (root) {
  const LINK_ALLOWANCE_MS = 10 * 60 * 1000, LINK_WINDOW_MS = 24 * 60 * 60 * 1000, LINK_CREDIT_MS = 5000, LINK_CREDIT_LIFETIME_MS = 15000;
  const KEY = 'deck:link-ledger';
  function validateAudioURL(value) {
    let url;
    try {url = new URL(String(value).trim());} catch {throw new Error('Paste a complete HTTPS audio-file link.');}
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Audio links must use HTTPS without a username or password.');
    if (/(^|\.)(spotify\.com|scdn\.co|apple\.com|youtube\.com|youtu\.be|soundcloud\.com)$/.test(url.hostname)) throw new Error('Use a direct audio-file link. Spotify, Apple Music and other song-page links need a separate connection.');
    if (url.hostname === 'localhost' || url.hostname.endsWith('.localhost') || url.hostname.endsWith('.local') || url.hostname.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)) throw new Error('Use a public audio website, not a local network address.');
    url.hash = '';
    return url.href;
  }
  function quotaSummary(entries, now, allowanceMs = LINK_ALLOWANCE_MS) {
    const boundary = now - LINK_WINDOW_MS;
    const active = entries.filter(e => e.ms > 0 && e.at > boundary);
    const usedMs = active.reduce((sum, e) => sum + (e.settled === false ? e.ms : Math.min(e.ms, Math.max(0, e.at - boundary))), 0);
    const recovery = active.map(e => Math.max(now, e.at - (e.settled === false ? 0 : e.ms) + LINK_WINDOW_MS));
    return {usedMs, allowanceMs, remainingMs: Math.max(0, allowanceMs - usedMs),
      nextAvailableAt: recovery.length ? Math.min(...recovery) : Infinity,
      fullyRecoveredAt: active.length ? Math.max(...active.map(e => e.at + LINK_WINDOW_MS)) : now};
  }
  class LinkLedger {
    constructor(storage) {this.storage = storage; this.entries = null; this.lock = Promise.resolve();}
    async _load() {if (!this.entries) this.entries = (await this.storage.get(KEY))[KEY] || []; return this.entries;}
    _save(now) {this.entries = this.entries.filter(e => e.at > now - LINK_WINDOW_MS); return this.storage.set({[KEY]: this.entries});}
    _serial(fn) {const run = this.lock.then(fn, fn); this.lock = run.catch(() => {}); return run;}
    summary(now = Date.now()) {return this._serial(async () => quotaSummary(await this._load(), now));}
    // Reserve a credit; charged fully until the engine reports actual use.
    reserve(now = Date.now()) {
      return this._serial(async () => {
        const entries = await this._load(), s = quotaSummary(entries, now);
        if (s.remainingMs <= 0) return null;
        const credit = {id: 'credit-' + crypto.randomUUID(), ms: Math.min(LINK_CREDIT_MS, s.remainingMs), expiresAt: now + LINK_CREDIT_LIFETIME_MS};
        entries.push({id: credit.id, ms: credit.ms, at: now, settled: false}); await this._save(now);
        return credit;
      });
    }
    settle(id, usedMs, now = Date.now()) {
      return this._serial(async () => {
        const e = (await this._load()).find(x => x.id === id && x.settled === false); if (!e) return;
        e.ms = Math.max(0, Math.min(e.ms, Math.ceil(Number(usedMs) || 0))); e.at = now; e.settled = true; await this._save(now);
      });
    }
  }
  Object.assign(root, {LINK_ALLOWANCE_MS, LINK_WINDOW_MS, LINK_CREDIT_MS, LINK_CREDIT_LIFETIME_MS, validateAudioURL, quotaSummary, LinkLedger});
})(globalThis);
