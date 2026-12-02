'use strict';
// Trim an AudioBuffer and encode it as 16-bit PCM WAV.
(function (root) {
  function encodeWav(buffer, start = 0, end = buffer.duration) {
    const rate = buffer.sampleRate, ch = Math.min(2, buffer.numberOfChannels);
    const from = Math.max(0, Math.floor(start * rate)), to = Math.min(buffer.length, Math.ceil(end * rate)), frames = Math.max(0, to - from);
    const out = new ArrayBuffer(44 + frames * ch * 2), v = new DataView(out);
    const str = (o, s) => {for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));};
    str(0, 'RIFF'); v.setUint32(4, 36 + frames * ch * 2, true); str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, rate, true); v.setUint32(28, rate * ch * 2, true);
    v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, frames * ch * 2, true);
    const data = [...Array(ch)].map((_, c) => buffer.getChannelData(c));
    let o = 44;
    for (let i = from; i < to; i++) for (let c = 0; c < ch; c++) {const s = Math.max(-1, Math.min(1, data[c][i])); v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2;}
    return out;
  }
  function peaks(buffer, width) {
    const d = buffer.getChannelData(0), step = Math.max(1, Math.floor(d.length / width)), out = [];
    for (let x = 0; x < width; x++) {let m = 0; for (let i = x * step; i < Math.min(d.length, (x + 1) * step); i++) m = Math.max(m, Math.abs(d[i])); out.push(m);}
    return out;
  }
  root.AudioClip = {encodeWav, peaks};
})(globalThis);
