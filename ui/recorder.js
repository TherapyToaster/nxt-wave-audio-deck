'use strict';
// Recorder window: captures tab audio (video discarded), trims, saves WAV clips to the library.
(() => {
  const $ = id => document.getElementById(id);
  const MAX_MS = 120000, MAX_SAVED_BYTES = 7180800;
  const ctx = new AudioContext();
  let recorder = null, stream = null, timer = null, buffer = null, previewSource = null;
  const say = t => {$('rec-status').textContent = t;};
  function stopCapture() {
    clearTimeout(timer);
    if (recorder?.state === 'recording') recorder.stop();
    for (const t of stream?.getTracks() || []) t.stop(); // ends Chrome's capture indicator
    stream = null; $('record').disabled = false; $('stop').disabled = true;
  }
  async function record() {
    stopCapture();
    stream = await navigator.mediaDevices.getDisplayMedia({video: true, audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false}, preferCurrentTab: false, selfBrowserSurface: 'exclude'});
    const audio = stream.getAudioTracks();
    if (!audio.length) {stopCapture(); throw new Error('No audio was shared. Choose a tab and enable Share tab audio.');}
    for (const v of stream.getVideoTracks()) v.stop(); // never store video
    const chunks = [];
    recorder = new MediaRecorder(new MediaStream(audio), {mimeType: MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : ''});
    recorder.ondataavailable = e => {if (e.data.size) chunks.push(e.data);};
    recorder.onstop = async () => {
      try {await useBytes(await new Blob(chunks).arrayBuffer()); say('Recorded ' + buffer.duration.toFixed(1) + ' s. Trim, preview and save.');}
      catch (e) {say('Could not decode the recording: ' + e.message);}
    };
    audio[0].addEventListener('ended', stopCapture);
    recorder.start(250); timer = setTimeout(stopCapture, MAX_MS);
    $('record').disabled = true; $('stop').disabled = false; say('Recording… (max 2:00)');
  }
  async function useBytes(bytes) {
    buffer = await ctx.decodeAudioData(bytes);
    for (const id of ['start', 'end', 'start-r', 'end-r']) $(id).max = buffer.duration.toFixed(2);
    setRange(0, buffer.duration);
    $('preview').disabled = $('save').disabled = false;
  }
  function setRange(start, end) {
    const d = buffer.duration; start = Math.max(0, Math.min(start, d)); end = Math.max(start + 0.05, Math.min(end, d));
    $('start').value = $('start-r').value = start.toFixed(2); $('end').value = $('end-r').value = end.toFixed(2); draw();
  }
  function draw() {
    const c = $('wave'), g = c.getContext('2d'); g.fillStyle = '#161616'; g.fillRect(0, 0, c.width, c.height);
    if (!buffer) return;
    const p = AudioClip.peaks(buffer, c.width), s = $('start').value / buffer.duration * c.width, e = $('end').value / buffer.duration * c.width;
    g.fillStyle = '#FFD40022'; g.fillRect(s, 0, e - s, c.height);
    p.forEach((v, x) => {g.fillStyle = x >= s && x <= e ? '#FFD400' : '#6b5a00'; const h = Math.max(1, v * c.height); g.fillRect(x, (c.height - h) / 2, 1, h);});
    g.fillStyle = '#fff'; g.fillRect(s, 0, 2, c.height); g.fillRect(e - 2, 0, 2, c.height);
  }
  let dragging = null;
  $('wave').addEventListener('pointerdown', ev => {
    if (!buffer) return; const r = ev.target.getBoundingClientRect(), t = (ev.clientX - r.left) / r.width * buffer.duration;
    dragging = Math.abs(t - $('start').value) < Math.abs(t - $('end').value) ? 'start' : 'end'; ev.target.setPointerCapture(ev.pointerId); move(ev);
  });
  const move = ev => {
    if (!dragging) return; const r = $('wave').getBoundingClientRect(), t = (ev.clientX - r.left) / r.width * buffer.duration;
    dragging === 'start' ? setRange(t, Number($('end').value)) : setRange(Number($('start').value), t);
  };
  $('wave').addEventListener('pointermove', move); $('wave').addEventListener('pointerup', () => {dragging = null;});
  for (const [a, b] of [['start', 'start-r'], ['end', 'end-r'], ['start-r', 'start'], ['end-r', 'end']])
    $(a).addEventListener('input', () => {$(b).value = $(a).value; if (buffer) setRange(Number($('start').value), Number($('end').value));});
  const guard = fn => async (...args) => {try {await fn(...args);} catch (e) {say(e.message);}};
  $('record').onclick = guard(record);
  $('stop').onclick = () => {stopCapture(); say('Processing…');};
  $('file').onchange = guard(async e => {const f = e.target.files[0]; if (!f) return; $('name').value = f.name.replace(/\.[^.]+$/, ''); await useBytes(await f.arrayBuffer()); say('Loaded ' + f.name);});
  $('preview').onclick = guard(async () => {
    await ctx.resume(); previewSource?.stop();
    previewSource = ctx.createBufferSource(); previewSource.buffer = buffer; previewSource.connect(ctx.destination);
    const s = Number($('start').value); previewSource.start(0, s, Number($('end').value) - s);
  });
  $('save').onclick = guard(async () => {
    const wav = AudioClip.encodeWav(buffer, Number($('start').value), Number($('end').value));
    if (wav.byteLength > MAX_SAVED_BYTES) throw new Error('Clip is ' + (wav.byteLength / 1e6).toFixed(1) + ' MB as WAV; trim it below 7.18 MB.');
    const files = (await DeckLibrary.all()).filter(t => t.kind !== 'link');
    const unlimited = (await chrome.storage.local.get('deck:unlimited'))['deck:unlimited'];
    if (!unlimited && files.length >= 3) throw new Error('Free plan holds 3 saved uploads. Delete one in the deck first.');
    const name = ($('name').value.trim() || 'Clip ' + new Date().toLocaleTimeString()).slice(0, 200);
    const track = {id: DeckLibrary.newId(), name, kind: 'file', type: 'audio/wav', size: wav.byteLength, bytes: wav, added: Date.now(), clip: true};
    await DeckLibrary.put(track);
    if ($('pad').value !== '') {const pads = (await DeckLibrary.getKV('pads')) || Array(8).fill(null); pads[Number($('pad').value)] = track.id; await DeckLibrary.setKV('pads', pads);}
    DeckLibrary.notify();
    say('Saved "' + name + '"' + ($('pad').value !== '' ? ' to pad ' + (Number($('pad').value) + 1) : '') + '. Library now has ' + (files.length + 1) + ' files (free plan keeps 3).');
  });
  for (let i = 0; i < 8; i++) $('pad').append(new Option('Pad ' + (i + 1), String(i)));
  window.addEventListener('pagehide', stopCapture);
  draw();
})();
