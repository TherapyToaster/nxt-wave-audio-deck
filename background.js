'use strict';
const api = globalThis.browser || globalThis.chrome;
const X_TAB = /^https:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\//;

/* ---------- Audio link download (unchanged behaviour) ---------- */
const MAX_REMOTE_AUDIO_BYTES = 32 * 1024 * 1024;
function validateAudioURL(value) {
  let url;
  try {url = new URL(String(value).trim());} catch {throw new Error('Paste a complete HTTPS audio-file link.');}
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Audio links must use HTTPS without a username or password.');
  if (/(^|\.)(spotify\.com|scdn\.co|apple\.com|youtube\.com|youtu\.be|soundcloud\.com)$/.test(url.hostname)) throw new Error('Use a direct audio-file link. Spotify, Apple Music and other song-page links need a separate connection.');
  if (url.hostname === 'localhost' || url.hostname.endsWith('.localhost') || url.hostname.endsWith('.local') || url.hostname.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)) throw new Error('Use a public audio website, not a local network address.');
  url.hash = '';
  return url.href;
}
async function readAudioResponse(response) {
  if (!response.ok) throw new Error('The audio website returned HTTP ' + response.status + '.');
  const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (mime === 'text/html' || mime === 'application/xhtml+xml' || mime === 'application/json') throw new Error('This link opens a page. Paste the direct audio-file URL instead.');
  if (Number(response.headers.get('content-length')) > MAX_REMOTE_AUDIO_BYTES) throw new Error('Linked audio must be no larger than 32 MB.');
  if (!response.body) throw new Error('The audio link returned no file.');
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_REMOTE_AUDIO_BYTES) throw new Error('Linked audio must be no larger than 32 MB.');
      chunks.push(value);
    }
  } catch (error) {await reader.cancel().catch(() => {}); throw error;}
  if (!size) throw new Error('The audio link returned an empty file.');
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {bytes.set(chunk, offset); offset += chunk.byteLength;}
  return bytes;
}
async function downloadRemoteAudio(value) {
  const url = validateAudioURL(value), controller = new AbortController(), timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(url, {credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal});
    return await readAudioResponse(response);
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('The audio download timed out. Try another link.');
    if (error instanceof TypeError) throw new Error('Could not fetch this audio. Use its final HTTPS file URL and allow this website when prompted. Redirects and sign-in pages are not supported.');
    throw error;
  } finally {clearTimeout(timer); controller.abort();}
}

/* ---------- Toolbar button: toggle the deck on X, otherwise open X ---------- */
(api.action || api.browserAction).onClicked.addListener(async tab => {
  if (tab?.id && X_TAB.test(tab.url || '')) {
    try {await api.tabs.sendMessage(tab.id, {type: 'toggle-deck'});}
    catch {await api.tabs.reload(tab.id);} // content script not injected yet (e.g. tab opened before install)
  } else await api.tabs.create({url: 'https://x.com/'});
});

api.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== api.runtime.id) return;
  if (message?.type !== 'download-linked-audio') return;
  // Only the extension's own deck may request an audio download.
  if (!sender.url?.startsWith(api.runtime.getURL('ui/deck.html'))) {respond({error: 'Audio download is restricted to the deck.'}); return;}
  (async () => {
    const url = validateAudioURL(message.url);
    if (!await api.permissions.contains({origins: [new URL(url).origin + '/*']})) throw new Error('Allow this audio website before playing its link.');
    const bytes = await downloadRemoteAudio(url);
    let binary = '';
    for (let start = 0; start < bytes.length; start += 16384) binary += String.fromCharCode(...bytes.subarray(start, start + 16384));
    return {base64: btoa(binary)};
  })().then(respond, error => respond({error: error.message}));
  return true;
});
