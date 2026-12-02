'use strict';
// License / plan screen helpers. Tokens are ES256-signed by the NXT Wave licensing
// service and verified by the engine (main.js); nothing is hardcoded here.
(function (root) {
  const KEY_TOKEN = 'deck:license-token', KEY_DEVICE = 'deck:installation-id';
  const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  async function deviceHash(storage) {
    let id = (await storage.get(KEY_DEVICE))[KEY_DEVICE];
    if (!id) {id = crypto.randomUUID() + '-' + crypto.randomUUID(); await storage.set({[KEY_DEVICE]: id});}
    return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id)));
  }
  // Display-only decode; the engine performs the signature check.
  function peekClaim(token) {
    try {
      const part = String(token).trim().split('.')[0];
      return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))));
    } catch {return null;}
  }
  const planName = c => !c ? 'Free' : ({unlimited: 'Unlimited', studio: 'Studio', starter: 'Starter'})[c.plan || (c.tier === 'pro' ? 'unlimited' : c.tier)] || 'Free';
  const Billing = {
    KEY_TOKEN, deviceHash, peekClaim, planName,
    load: async storage => (await storage.get(KEY_TOKEN))[KEY_TOKEN] || '',
    save: (storage, token) => token ? storage.set({[KEY_TOKEN]: token}) : storage.remove(KEY_TOKEN),
    // Returns {pro, claim, valid}. "valid" = engine accepted the token (pro implies valid; starter is reported via claim when accepted).
    async apply(bridge, storage, token) {
      const hash = await deviceHash(storage);
      const result = await bridge.send('entitlement', {token: token || '', deviceHash: hash});
      const claim = token ? peekClaim(token) : null;
      const expired = claim && Number.isInteger(claim.exp) && claim.exp * 1000 <= Date.now();
      return {pro: !!result?.pro, claim, expired, deviceHash: hash};
    },
  };
  root.DeckBilling = Billing;
})(globalThis);
