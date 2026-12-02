'use strict';
/* NXT Wave Audio Deck panel. Runs in an extension iframe on X and drives main.js
   through content.js using the x-audio-deck:1 message protocol (see protocol.js). */
(() => {
  const api = globalThis.browser || globalThis.chrome;
  const storage = api.storage.local;
  const $ = id => document.getElementById(id);
  const X_ORIGIN = /^https:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com$/;
  const parentOrigin = new URLSearchParams(location.search).get('parentOrigin') || '';
  const FREE_UPLOADS = 3;
  const SETTINGS_KEY = 'deck:settings', PREFS_KEY = 'deck:prefs';
  const SLIDERS = ['mic', 'music', 'effects', 'master', 'duckDb', 'threshold', 'low', 'high'];
  const CHECKS = ['duck', 'gate', 'compressor', 'monitor'];

  if (!X_ORIGIN.test(parentOrigin) || window.parent === window) {
    document.body.textContent = 'Open the Audio Deck from the button on x.com.'; return;
  }
  const bridge = new DeckBridge({origin: parentOrigin});
  const ledger = new LinkLedger(storage);
  const send = (type, data) => bridge.send(type, data);

  /* ---------- state ---------- */
  let state = null, tracks = [], queue = [], pads = Array(8).fill(null), pro = false, unlimited = false;
  let prefs = {autoConnect: true, loop: false, fadeSeconds: 5};
  const loaded = new Set(), linkBytes = new Map();

  function status(text, error = false) {const f = $('status'); f.textContent = text; f.classList.toggle('error', error);}
  const fail = e => status(e?.message || String(e), true);
  const act = fn => async (...args) => {try {await fn(...args);} catch (e) {fail(e);}};
  const fmt = s => {s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');};
  const el = (tag, props = {}, ...kids) => {const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n;};
  const btn = (label, onclick, cls = '') => el('button', {type: 'button', textContent: label, className: cls, onclick: act(onclick)});

  /* ---------- audio loading ---------- */
  async function downloadLink(track) {
    if (linkBytes.has(track.id)) return linkBytes.get(track.id);
    status('Downloading ' + track.name + '…');
    const res = await api.runtime.sendMessage({type: 'download-linked-audio', url: track.url});
    if (!res || res.error) throw new Error(res?.error || 'Download failed.');
    const bin = atob(res.base64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    linkBytes.set(track.id, bytes.buffer); return bytes.buffer;
  }
  async function ensureLoaded(track, force = false) {
    if (loaded.has(track.id) && !force) return;
    const bytes = track.kind === 'link' ? await downloadLink(track) : track.bytes;
    await send('load', {id: track.id, name: track.name, bytes: bytes.slice(0), kind: track.kind === 'link' ? 'link' : 'file'});
    loaded.add(track.id);
  }
  // The engine may evict decoded audio; reload once and retry.
  async function withAudio(track, fn) {
    await ensureLoaded(track);
    try {return await fn();}
    catch (e) {if (!/Load this audio file again/.test(e.message)) throw e; loaded.delete(track.id); await ensureLoaded(track, true); return fn();}
  }
  async function grantCredit() {
    if (unlimited) return true;
    const credit = await ledger.reserve();
    if (!credit) {renderAllowance(); throw new Error('Your free 10-minute streaming allowance is used up for now.');}
    try {await send('link-credit', credit);} catch (e) {await ledger.settle(credit.id, 0); if (!/already reserved/.test(e.message)) throw e;}
    renderAllowance(); return true;
  }

  /* ---------- playback ---------- */
  async function playTrack(track) {
    await withAudio(track, async () => {
      if (track.kind === 'link') await grantCredit();
      await send('play', {id: track.id});
    });
    status('Playing ' + track.name);
  }
  async function playPad(index) {
    const track = tracks.find(t => t.id === pads[index]);
    if (!track) throw new Error('Assign a sound to pad ' + (index + 1) + ' first.');
    await withAudio(track, () => send('effect', {id: track.id}));
  }
  async function playNext() {
    const next = queue.shift(); saveQueue(); renderQueue();
    const track = next && tracks.find(t => t.id === next);
    if (track) await playTrack(track); else status('Queue finished.');
  }

  /* ---------- engine events ---------- */
  bridge.on('state', s => render(s));
  bridge.on('ended', act(async () => {if (queue.length) await playNext();}));
  bridge.on('fade-complete', () => status('Fade complete.'));
  bridge.on('link-paused', () => status(unlimited ? 'Link paused.' : 'Link paused: streaming allowance reached.', !unlimited));
  bridge.on('link-stopped', () => {});
  bridge.on('link-credit-needed', act(async () => {await grantCredit();}));
  bridge.on('link-credit-finished', act(async r => {await ledger.settle(r.id, r.usedMs); renderAllowance();}));
  bridge.on('shared-audio-stopped', ({reason}) => {$('share-status').textContent = 'Sharing stopped (' + reason + ').'; if (reason === 'allowance-ended') status('Sharing stopped: streaming allowance reached.', true);});
  bridge.on('pad-shortcut', ({action}) => handleShortcut(action));

  function handleShortcut(action) {
    if (action === 'mute') return act(() => send('kill'))().then(() => status('Output muted.'));
    if (Number.isInteger(action) && action >= 0 && action < 8) act(playPad)(action);
  }
  document.addEventListener('keydown', event => {
    const action = padShortcut(event); if (action === null) return;
    event.preventDefault(); handleShortcut(action);
  }, true);

  /* ---------- rendering ---------- */
  function render(s) {
    state = s; if (!s) return;
    $('m-mic').value = Math.min(1, s.levels.mic * 4); $('m-music').value = Math.min(1, s.levels.music * 4); $('m-out').value = Math.min(1, s.levels.out * 4);
    for (const name of SLIDERS) {const input = $('s-' + name); if (document.activeElement !== input) input.value = s.settings[name]; const v = $('v-' + name); if (v) v.textContent = s.settings[name];}
    for (const name of CHECKS) $(name).checked = !!s.settings[name];
    if (document.activeElement !== $('mode')) $('mode').value = s.settings.mode;
    const kill = $('kill'); kill.textContent = s.killed ? 'RESUME OUTPUT' : 'MUTE ALL'; kill.classList.toggle('on', s.killed);
    $('play').textContent = s.playing ? '❚❚ Pause' : '▶ Play';
    const seek = $('seek');
    if (s.song) {
      $('now-name').textContent = (s.song.kind === 'link' ? '🔗 ' : '') + s.song.name;
      $('now-time').textContent = fmt(s.song.position) + ' / ' + fmt(s.song.duration);
      seek.disabled = false; seek.max = s.song.duration; if (document.activeElement !== seek) seek.value = s.song.position;
    } else {$('now-name').textContent = 'Nothing loaded'; $('now-time').textContent = '0:00 / 0:00'; seek.disabled = true;}
    const sa = s.sharedAudio;
    if (sa.active) $('share-status').textContent = 'Streaming: ' + sa.label; else if (sa.pending) $('share-status').textContent = 'Waiting for Chrome picker…';
    else if (sa.ready) $('share-status').textContent = 'Ready: ' + sa.label;
    const conn = [];
    if (!s.available) conn.push('This browser lacks a supported WebRTC sender.');
    conn.push(s.selected ? 'Connected to channel ' + s.selected : s.channels.length ? 'Choose a microphone channel.' : 'No outgoing microphone. Become a speaker in a Space.');
    if (s.autoConnect.connecting) conn.push('Auto-connecting…'); if (s.autoConnect.ambiguous) conn.push('Several channels: choose one.');
    if (s.autoConnect.paused && s.autoConnect.enabled) conn.push('Auto-connect paused.');
    if (s.xMuted) conn.push('X microphone is muted.'); if (s.killed) conn.push('Output muted.'); if (s.ducking) conn.push('Ducking.');
    if (s.microphoneInput) conn.push('Mic: ' + s.microphoneInput.label + (s.microphoneInput.source === 'fresh-capture' ? ' (reconnected)' : ''));
    conn.push('Audio ' + s.context + (s.sampleRate ? ' @ ' + s.sampleRate + ' Hz' : '') + ' · engine ' + s.version);
    if (s.fault) conn.push('⚠ ' + s.fault);
    $('conn-status').textContent = conn.join(' · ');
    renderChannels(s);
  }
  let channelsKey = '';
  function renderChannels(s) {
    const key = JSON.stringify([s.channels, s.selected]); if (key === channelsKey) return; channelsKey = key;
    $('channels').replaceChildren(...s.channels.map(c => el('li', {className: c.id === s.selected ? 'active' : ''},
      el('span', {className: 'name', textContent: c.label + ' (' + c.state + (c.muted ? ', muted' : '') + ')'}),
      c.id === s.selected ? el('span', {textContent: '● live'}) : btn('Connect', async () => {await send('attach', {id: c.id}); status('Connected.');}))));
  }
  function trackItem(t, extra = []) {
    const li = el('li', {className: state?.song?.id === t.id ? 'active' : ''},
      el('span', {className: 'name', textContent: (t.favorite ? '★ ' : '') + t.name, title: t.url || t.name}),
      btn('▶', () => playTrack(t)), btn('+Q', () => {queue.push(t.id); saveQueue(); renderQueue();}, 'ghost'),
      btn(t.favorite ? '★' : '☆', async () => {t.favorite = !t.favorite; await DeckLibrary.put(t); renderTracks();}, 'ghost'), ...extra,
      btn('✕', async () => {if (!confirm('Delete ' + t.name + '?')) return; await DeckLibrary.remove(t.id); await refreshLibrary();}, 'ghost'));
    return li;
  }
  function renderTracks() {
    const q = $('track-filter').value.trim().toLowerCase();
    const files = tracks.filter(t => t.kind !== 'link' && t.name.toLowerCase().includes(q)).sort((a, b) => (b.favorite || 0) - (a.favorite || 0));
    $('tracks').replaceChildren(...files.map(t => trackItem(t)));
    $('links').replaceChildren(...tracks.filter(t => t.kind === 'link').map(t => trackItem(t)));
    const used = tracks.filter(t => t.kind !== 'link').length;
    $('upload-note').textContent = unlimited ? used + ' saved files.' : `${used} of ${FREE_UPLOADS} free uploads used · files up to 7.18 MB and 10 minutes.`;
    renderPads();
  }
  function renderQueue() {
    $('queue').replaceChildren(...queue.map((id, i) => {
      const t = tracks.find(x => x.id === id);
      return el('li', {}, el('span', {className: 'name', textContent: (i + 1) + '. ' + (t?.name || 'Missing track')}),
        btn('✕', () => {queue.splice(i, 1); saveQueue(); renderQueue();}, 'ghost'));
    }));
  }
  async function renderPlaylists() {
    const lists = (await DeckLibrary.getKV('playlists')) || {};
    $('playlists').replaceChildren(...Object.entries(lists).map(([name, ids]) => el('li', {},
      el('span', {className: 'name', textContent: name + ' (' + ids.length + ')'}),
      btn('Load', () => {queue = ids.filter(id => tracks.some(t => t.id === id)); saveQueue(); renderQueue();}),
      btn('✕', async () => {delete lists[name]; await DeckLibrary.setKV('playlists', lists); renderPlaylists();}, 'ghost'))));
  }
  function renderPads() {
    $('pads').replaceChildren(...pads.map((id, i) => {
      const track = tracks.find(t => t.id === id);
      const select = el('select', {'aria-label': 'Sound for pad ' + (i + 1)}, el('option', {value: '', textContent: '— empty —'}),
        ...tracks.filter(t => t.kind !== 'link').map(t => el('option', {value: t.id, textContent: t.name, selected: t.id === id})));
      select.onchange = act(async () => {pads[i] = select.value || null; await DeckLibrary.setKV('pads', pads); renderPads();});
      const play = btn((i + 1) + (track ? ' · ' + track.name.slice(0, 14) : ''), () => playPad(i));
      play.disabled = !track || !pro; play.title = pro ? 'Alt/Option + ' + (i + 1) : 'Soundboard requires Studio or Unlimited';
      return el('div', {className: 'pad'}, play, select);
    }));
  }
  async function renderSets() {
    const sets = (await DeckLibrary.getKV('sets')) || {};
    $('sets').replaceChildren(...Object.entries(sets).map(([name, ids]) => el('li', {}, el('span', {className: 'name', textContent: name}),
      btn('Load', async () => {pads = ids.map(id => tracks.some(t => t.id === id) ? id : null); await DeckLibrary.setKV('pads', pads); renderPads(); status('Loaded set ' + name);}),
      btn('✕', async () => {delete sets[name]; await DeckLibrary.setKV('sets', sets); renderSets();}, 'ghost'))));
  }
  async function renderAllowance() {
    const box = $('allowance');
    if (unlimited) {box.textContent = 'Unlimited plan: no streaming allowance limit.'; return;}
    const s = await ledger.summary(), now = Date.now();
    const next = s.remainingMs < s.allowanceMs && Number.isFinite(s.nextAvailableAt) ? ' · next recovery ' + new Date(s.nextAvailableAt).toLocaleTimeString() : '';
    box.replaceChildren(el('strong', {textContent: 'Free streaming allowance'}), el('br'),
      el('meter', {min: 0, max: s.allowanceMs, value: s.remainingMs}),
      el('span', {className: 'muted', textContent: ` ${fmt(s.remainingMs / 1000)} of 10:00 left (rolling 24 h)` + next + (s.fullyRecoveredAt > now ? ' · full at ' + new Date(s.fullyRecoveredAt).toLocaleString() : '')}));
  }
  const saveQueue = () => DeckLibrary.setKV('queue', queue);
  async function refreshLibrary() {
    tracks = await DeckLibrary.all();
    pads = ((await DeckLibrary.getKV('pads')) || pads).map(id => tracks.some(t => t.id === id) ? id : null);
    queue = ((await DeckLibrary.getKV('queue')) || []).filter(id => tracks.some(t => t.id === id));
    renderTracks(); renderQueue(); renderPlaylists(); renderSets();
  }

  /* ---------- uploads & links ---------- */
  async function importFiles(files) {
    for (const file of files) {
      if (!unlimited && tracks.filter(t => t.kind !== 'link').length >= FREE_UPLOADS) throw new Error('Free plan holds ' + FREE_UPLOADS + ' saved uploads. Delete one first.');
      if (!unlimited && file.size > 7180800) throw new Error(file.name + ' is larger than 7.18 MB (free/Studio limit).');
      const track = {id: DeckLibrary.newId(), name: file.name.replace(/\.[^.]+$/, '').slice(0, 200), kind: 'file', type: file.type, size: file.size, bytes: await file.arrayBuffer(), added: Date.now()};
      await ensureLoaded(track); // engine decodes and enforces plan limits before saving
      await DeckLibrary.put(track); tracks.push(track); status('Added ' + track.name);
    }
    await refreshLibrary();
  }
  async function addLink() {
    const url = validateAudioURL($('link-url').value), origin = new URL(url).origin + '/*';
    // Must run inside the click: Chrome asks the user to allow this one audio website.
    if (!await api.permissions.request({origins: [origin]})) throw new Error('Allow ' + new URL(url).hostname + ' to play this link.');
    const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || new URL(url).hostname).slice(0, 200);
    await DeckLibrary.put({id: DeckLibrary.newId(), name, kind: 'link', url, added: Date.now()});
    $('link-url').value = ''; await refreshLibrary(); status('Link saved.');
  }

  /* ---------- settings ---------- */
  let settingsTimer = null, pendingSettings = {};
  function changeSetting(patch) {
    Object.assign(pendingSettings, patch); clearTimeout(settingsTimer);
    settingsTimer = setTimeout(act(async () => {
      const p = pendingSettings; pendingSettings = {};
      await send('settings', p);
      const saved = (await storage.get(SETTINGS_KEY))[SETTINGS_KEY] || {}; await storage.set({[SETTINGS_KEY]: {...saved, ...p}});
    }), 40);
  }
  for (const name of SLIDERS) $('s-' + name).addEventListener('input', e => changeSetting({[name]: Number(e.target.value)}));
  for (const name of CHECKS) $(name).addEventListener('change', e => {
    if (!pro && name !== 'monitor' && e.target.checked) {e.target.checked = false; status('Effects require Studio or Unlimited.', true); return;}
    changeSetting({[name]: e.target.checked});
  });
  $('mode').addEventListener('change', e => changeSetting({mode: e.target.value}));
  const savePrefs = () => storage.set({[PREFS_KEY]: prefs});

  /* ---------- license ---------- */
  async function applyLicense(token) {
    const r = await DeckBilling.apply(bridge, storage, token);
    pro = r.pro;
    const accepted = !!token && r.claim && !r.expired && (r.pro || r.claim.plan === 'starter');
    unlimited = accepted && DeckBilling.planName(r.claim) === 'Unlimited';
    $('plan-badge').textContent = accepted ? DeckBilling.planName(r.claim) : 'Free';
    $('device-hash').textContent = r.deviceHash;
    $('plan-status').textContent = !token ? 'Free plan: 3 uploads, 10 streaming minutes per rolling 24 h, no soundboard.'
      : r.expired ? 'This license token has expired. Get a fresh token from your NXT Wave account.'
      : accepted ? DeckBilling.planName(r.claim) + ' plan active' + (r.claim.exp ? ' until ' + new Date(r.claim.exp * 1000).toLocaleTimeString() : '') + '.'
      : 'The engine rejected this token (wrong signature, device or format).';
    await storage.set({'deck:unlimited': unlimited});
    renderTracks(); renderAllowance();
    return accepted;
  }

  /* ---------- controls ---------- */
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach(x => x.setAttribute('aria-selected', String(x === b)));
    document.querySelectorAll('main > section').forEach(s => {s.hidden = s.id !== 'tab-' + b.dataset.tab;});
    if (b.dataset.tab === 'stream') renderAllowance();
  }));
  $('minimize').onclick = act(() => send('close'));
  $('kill').onclick = act(async () => {if (state?.killed) {await send('unkill'); status('Output resumed.');} else {await send('kill'); status('Output muted.');}});
  $('play').onclick = act(async () => {
    if (state?.playing) return send('pause');
    if (state?.song) {const t = tracks.find(x => x.id === state.song.id); if (t) return playTrack(t);}
    if (queue.length) return playNext();
    const first = tracks.find(t => t.kind !== 'link'); if (first) return playTrack(first);
    throw new Error('Upload a song first.');
  });
  $('stop').onclick = act(() => send('stop'));
  $('next').onclick = act(playNext);
  $('loop').onclick = act(async () => {prefs.loop = !prefs.loop; $('loop').setAttribute('aria-pressed', String(prefs.loop)); await send('loop', {enabled: prefs.loop}); savePrefs();});
  $('fade').onclick = act(async () => {const s = Number($('fade-seconds').value); prefs.fadeSeconds = s; savePrefs(); await send('fade-out', {seconds: s}); status('Fading out over ' + s + ' s…');});
  $('seek').addEventListener('change', act(async e => {const t = state?.song && tracks.find(x => x.id === state.song.id); if (t?.kind === 'link' && state.playing) await grantCredit(); await send('seek', {seconds: Number(e.target.value)});}));
  $('upload').onchange = act(async e => {await importFiles([...e.target.files]); e.target.value = '';});
  $('pad-upload').onchange = act(async e => {
    const before = new Set(tracks.map(t => t.id)); await importFiles([...e.target.files]); e.target.value = '';
    for (const t of tracks) if (!before.has(t.id)) {const slot = pads.indexOf(null); if (slot >= 0) pads[slot] = t.id;}
    await DeckLibrary.setKV('pads', pads); renderPads();
  });
  $('track-filter').addEventListener('input', renderTracks);
  $('playlist-save').onclick = act(async () => {
    const name = $('playlist-name').value.trim(); if (!name || !queue.length) throw new Error('Queue tracks and name the playlist first.');
    const lists = (await DeckLibrary.getKV('playlists')) || {}; lists[name] = [...queue]; await DeckLibrary.setKV('playlists', lists); renderPlaylists();
  });
  $('set-save').onclick = act(async () => {
    const name = $('set-name').value.trim(); if (!name) throw new Error('Name the soundboard set.');
    const sets = (await DeckLibrary.getKV('sets')) || {}; sets[name] = [...pads]; await DeckLibrary.setKV('sets', sets); renderSets(); status('Saved set ' + name);
  });
  $('link-add').onclick = act(addLink);
  // getDisplayMedia must start inside this click's activation: send immediately, no awaits first.
  const share = scope => act(async () => {
    const pending = send('share-audio', {scope});
    $('share-status').textContent = 'Choose a source in Chrome’s picker…';
    await pending; await grantCredit(); await send('start-shared-audio'); status('Sharing audio.');
  });
  $('share-tab').onclick = share('tab'); $('share-device').onclick = share('device');
  $('share-stop').onclick = act(async () => {await send('stop-shared-audio'); $('share-status').textContent = 'Not sharing.';});
  $('open-recorder').onclick = act(() => api.windows.create({url: api.runtime.getURL('ui/recorder.html'), type: 'popup', width: 520, height: 640}));
  $('auto-connect').onchange = act(async e => {prefs.autoConnect = e.target.checked; savePrefs(); await send('auto-connect', {enabled: prefs.autoConnect});});
  $('refresh').onclick = act(async () => {render(await send('refresh')); status('Connection refreshed.');});
  $('detach').onclick = act(async () => {await send('detach'); status('Disconnected; your X microphone was restored.');});
  $('reconnect-mic').onclick = act(async () => {render(await send('reconnect-microphone')); status('Microphone reconnected.');});
  $('reload-x').onclick = act(() => send('reload-page'));
  $('license-apply').onclick = act(async () => {const token = $('license').value.trim(); await DeckBilling.save(storage, token); status(await applyLicense(token) ? 'License applied.' : token ? 'License not accepted.' : 'Free plan.');});
  $('license-clear').onclick = act(async () => {$('license').value = ''; await DeckBilling.save(storage, ''); await applyLicense(''); status('License removed.');});
  $('diagnostics').onclick = act(async () => {
    const snap = await send('status');
    const data = {exportedAt: new Date().toISOString(), extension: api.runtime.getManifest().version, userAgent: navigator.userAgent, plan: $('plan-badge').textContent,
      allowance: await ledger.summary(), library: {tracks: tracks.filter(t => t.kind !== 'link').length, links: tracks.filter(t => t.kind === 'link').length}, engine: snap};
    const a = el('a', {href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'})), download: 'nxt-audio-deck-diagnostics.json'});
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });
  try {new BroadcastChannel('nxt-deck-library').onmessage = act(refreshLibrary);} catch {}

  /* ---------- startup ---------- */
  act(async () => {
    prefs = {...prefs, ...((await storage.get(PREFS_KEY))[PREFS_KEY] || {})};
    $('auto-connect').checked = prefs.autoConnect; $('loop').setAttribute('aria-pressed', String(prefs.loop)); $('fade-seconds').value = prefs.fadeSeconds;
    await refreshLibrary();
    const token = await DeckBilling.load(storage); $('license').value = token;
    await applyLicense(token);
    const saved = (await storage.get(SETTINGS_KEY))[SETTINGS_KEY]; if (saved) await send('settings', saved);
    await send('auto-connect', {enabled: prefs.autoConnect});
    await send('loop', {enabled: prefs.loop});
    render(await send('status'));
    status('Ready.');
  })();
  // 'state' events stream while the panel is open; poll as a fallback.
  setInterval(() => {send('status').then(render, () => {});}, 1000);
  setInterval(() => {if (!$('tab-stream').hidden) renderAllowance();}, 5000);
})();
