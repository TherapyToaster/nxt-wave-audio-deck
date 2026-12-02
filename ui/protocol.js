// Message bridge between the deck iframe and the X page engine (via content.js).
// UI -> parent: {channel, from:'ui', type, id, data}; content.js relays to main.js.
// Engine -> UI: {channel, from:'engine', type, data}; replies use type 'reply' with data {id, result|error}.
'use strict';
(function (root) {
  const CHANNEL = 'x-audio-deck:1';
  const LONG = new Set(['share-audio', 'reconnect-microphone', 'load', 'attach']);
  class DeckBridge {
    constructor({target = window.parent, origin, host = window} = {}) {
      this.target = target; this.origin = origin; this.next = 1; this.pending = new Map(); this.handlers = new Map();
      host.addEventListener('message', event => {
        const m = event.data;
        if (event.source !== this.target || event.origin !== this.origin || m?.channel !== CHANNEL || m.from !== 'engine') return;
        if (m.type === 'reply') {
          const p = this.pending.get(m.data?.id); if (!p) return;
          this.pending.delete(m.data.id); clearTimeout(p.timer);
          if (m.data.error) p.reject(new Error(m.data.error)); else p.resolve(m.data.result);
          return;
        }
        for (const fn of this.handlers.get(m.type) || []) try {fn(m.data);} catch (e) {console.error(e);}
        for (const fn of this.handlers.get('*') || []) try {fn(m.type, m.data);} catch (e) {console.error(e);}
      });
    }
    send(type, data) {
      const id = 'ui-' + this.next++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {this.pending.delete(id); reject(new Error('The X page did not respond. Reload X and try again.'));}, LONG.has(type) ? 95000 : 15000);
        this.pending.set(id, {resolve, reject, timer});
        this.target.postMessage({channel: CHANNEL, from: 'ui', type, id, data}, this.origin);
      });
    }
    on(type, fn) {if (!this.handlers.has(type)) this.handlers.set(type, []); this.handlers.get(type).push(fn); return this;}
  }
  root.DeckBridge = DeckBridge; root.DECK_CHANNEL = CHANNEL;
})(globalThis);
