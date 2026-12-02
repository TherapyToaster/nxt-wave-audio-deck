src=open('/tmp/main.orig.js').read().split('\n')
L=lambda a,b:'\n'.join(src[a-1:b])
head=r'''(() => {
/* NXT Wave Audio Deck (Personal) 1.0.0 — audio engine.
   Runs in the X page's MAIN world before X builds its peer connections, and mixes
   mic + music + pads into the outgoing Space microphone. Personal build: no plans,
   licenses, allowances or network calls; every feature is always on. */
const ENGINE_VERSION = '1.0.0';
const MAX_FILE_BYTES = 200 * 1024 * 1024;        // encoded file size (practical cap, not a plan limit)
const MAX_DECODED_ITEM_BYTES = 640 * 1024 * 1024; // about 27 min of stereo audio at 48 kHz
const DECODED_CACHE_BYTES = 1024 * 1024 * 1024;   // total decoded audio kept in memory

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}
function decibelsToGain(decibels) {
  return 10 ** (decibels / 20);
}
function createLimiterCurve(length = 8193) {
  if(!Number.isInteger(length) || length < 3 || length % 2 === 0) throw new RangeError('Use an odd curve length of at least three.');
  const curve = new Float32Array(length);
  for(let i=0; i<length; i++) {
    const x=2*i/(length-1)-1, amplitude=Math.abs(x);
    curve[i]=Math.sign(x)*(amplitude<=.75?amplitude:.75+.141*(1-Math.exp(-(amplitude-.75)/.141)));
  }
  return curve;
}
function playbackPosition(offset, elapsed, duration, loop) {
  if(duration<=0) return 0;
  const position=Math.max(0,offset+elapsed);
  return loop ? position % duration : Math.min(position,duration);
}

// Native stream ownership and a Web Audio gate for user-selected shared audio.
const stopSharedTrack = globalThis.MediaStreamTrack?.prototype.stop;
class SharedAudioInput {
  constructor(context,destination,onStopped) {
    this.context=context;this.destination=destination;this.onStopped=onStopped;
    this.stream=null;this.source=null;this.gain=null;this.playing=false;this.ended=null;this.readyTimer=null;
  }
  prepare(stream) {
    const track=stream?.getAudioTracks().find(track=>track.readyState==='live');
    if(!track)throw new Error('No audio was shared. Choose a Chrome tab and enable Share tab audio.');
    let source,gain;
    try {
      source=this.context.createMediaStreamSource(new MediaStream([track]));gain=this.context.createGain();gain.gain.value=0;
      source.connect(gain);gain.connect(this.destination);
    }catch(error){source?.disconnect();gain?.disconnect();throw error;}
    this.stop('replaced');this.stream=stream;this.source=source;this.gain=gain;this.playing=false;
    this.ended=()=>this.stop('browser-ended');
    for(const item of stream.getTracks())item.addEventListener('ended',this.ended);
    this.readyTimer=setTimeout(()=>this.stop('start-timeout'),15000);
  }
  start() {
    if(!this.stream || !this.stream.getAudioTracks().some(track=>track.readyState==='live'))throw new Error('The shared audio source ended. Press Share a tab again.');
    clearTimeout(this.readyTimer);this.readyTimer=null;
    this.playing=true;
    const now=this.context.currentTime;
    this.gain.gain.cancelScheduledValues(now);this.gain.gain.setValueAtTime(1,now);
  }
  stop(reason='stopped') {
    if(!this.stream)return;
    const stream=this.stream,playing=this.playing;
    clearTimeout(this.readyTimer);this.readyTimer=null;
    this.stream=null;this.playing=false;
    this.gain.gain.cancelScheduledValues(this.context.currentTime);this.gain.gain.setValueAtTime(0,this.context.currentTime);
    this.source.disconnect();this.gain.disconnect();this.source=null;this.gain=null;
    for(const track of stream.getTracks()){track.removeEventListener('ended',this.ended);if(track.readyState==='live')stopSharedTrack.call(track);}
    this.ended=null;this.onStopped?.({reason,playing});
  }
  snapshot() {
    const track=this.stream?.getAudioTracks().find(track=>track.readyState==='live');
    return {ready:!!track,active:!!track&&this.playing,label:track?.label || 'Shared audio',surface:this.stream?.getVideoTracks()[0]?.getSettings().displaySurface || null};
  }
}
'''
mid1=L(144,163)
old160=src[159]
mid1=mid1.replace(old160,"  let panelVisible = false, cleanupPending = null, loopPreference = false;")
assert 'loopPreference' in mid1
eng_new=r'''  let sharedRequest=0,sharedPending=false;
  const settings = {mode: 'both', mic: .85, music: .65, effects: .65, master: .8,
    duck: false, duckDb: 10, threshold: -38, gate: false, compressor: false, low: 0, high: 0, monitor: false};
  const emit = (type, data) => window.postMessage({channel: CHANNEL, from: 'engine', type, data}, location.origin);
  const setEnabled = (track,value) => enabledDescriptor?.set ? enabledDescriptor.set.call(track,value) : (track.enabled=value);
  const rms = node => {
    const data = new Float32Array(node.fftSize);
    node.getFloatTimeDomainData(data);
    return Math.sqrt(data.reduce((sum, v) => sum + v * v, 0) / data.length);
  };
'''
eng=L(198,426)
def rep(old,new):
    global eng
    assert old in eng, old
    eng=eng.replace(old,new,1)
rep("""      this.song = null; this.source = null; this.offset = 0; this.started = 0; this.loop = false;""",
    """      this.song = null; this.source = null; this.offset = 0; this.started = 0; this.loop = loopPreference;""")
rep("""      this.linkCredits=new LinkCredits(receipt=>emit('link-credit-finished',receipt));this.creditRequested=false;this.linkStopAt=Infinity;
      this.shared=new SharedAudioInput(c,this.musicGain,({reason,playing,deadline})=>{
        if(playing&&!isUnlimited())this.linkCredits.account(Math.min(c.currentTime,deadline));
        this.linkCredits.release();this.creditRequested=false;
        emit('shared-audio-stopped',{reason});
      });""","""      this.shared=new SharedAudioInput(c,this.musicGain,({reason})=>emit('shared-audio-stopped',{reason}));""")
rep("""      if (!bytes.byteLength || bytes.byteLength > 32 * 1024 * 1024) throw new Error('Choose an audio file smaller than 32 megabytes.');""",
    """      if (!bytes.byteLength) throw new Error('This audio file is empty.');
      if (bytes.byteLength > MAX_FILE_BYTES) throw new Error('Choose an audio file smaller than ' + Math.round(MAX_FILE_BYTES / 1048576) + ' MB.');""")
rep("""      if(kind!=='link'&&activeTier()!=='unlimited'&&(bytes.byteLength>7180800||buffer.duration>600))throw new Error('This plan allows uploaded songs up to 7.1808 megabytes and 10 minutes.');
""","")
rep("""      if (size > 128 * 1024 * 1024) throw new Error('Decoded audio exceeds the 128 megabyte memory limit. Use a shorter clip.');
      while (this.cache.size && this.cacheBytes + size > 128 * 1024 * 1024) {""",
"""      if (size > MAX_DECODED_ITEM_BYTES) throw new Error('This file is too long to hold in memory (about ' + Math.round(buffer.duration / 60) + ' min). Use a file under 25 minutes.');
      while (this.cache.size && this.cacheBytes + size > DECODED_CACHE_BYTES) {""")
start=eng.index("    async play(id, effect = false) {"); end=eng.index("    position() {")
eng=eng[:start]+r'''    async play(id, effect = false) {
      if(!effect)this.cancelFade();
      await this.resume();
      const item = this.cache.get(id);
      if (!item) throw new Error('Load this audio file again.');
      if (this.killed) throw new Error('Output is muted. Press Resume output first.');
      if (effect) {
        if (this.effects.size >= 8) throw new Error('Eight pads are already playing. Wait for one to finish.');
        const source = this.context.createBufferSource(); source.buffer = item.buffer;
        source.connect(this.effectGain); this.effects.add(source);
        source.onended = () => {this.effects.delete(source); source.disconnect();}; source.start(); return;
      }
      this.shared.stop('file-playback');
      if (this.song?.id !== id) {this.pause(false); this.song = item; this.offset = 0;}
      if (this.source) return;
      if (this.offset >= item.buffer.duration) this.offset = 0;
      const source = this.context.createBufferSource(); source.buffer = item.buffer; source.loop = this.loop;
      source.connect(this.musicGain); this.source = source; this.started = this.context.currentTime;
      source.onended = () => {
        source.disconnect();
        if (this.source === source) {this.source = null; this.offset = 0; emit('ended', {id: item.id});}
      };
      source.start(0, this.offset);
    }
'''+eng[end:]
rep("""      const elapsed = this.offset + (this.source ? Math.min(this.context.currentTime,this.linkStopAt) - this.started : 0);""",
    """      const elapsed = this.offset + (this.source ? this.context.currentTime - this.started : 0);""")
start=eng.index("    pause(release=true) {"); end=eng.index("    async seek(seconds) {")
eng=eng[:start]+r'''    pause(stopShared=true) {
      if(stopShared)this.shared.stop('paused');
      if (!this.source) return;
      this.offset = this.position(); const source = this.source; this.source = null;
      source.onended = () => source.disconnect(); source.stop();
    }
'''+eng[end:]
start=eng.index("    scheduleLinkStop() {"); end=eng.index("    tick() {")
eng=eng[:start]+r'''    tickShared() {
      if(this.shared.stream && !this.shared.stream.getAudioTracks().some(track=>track.readyState==='live'))this.shared.stop('browser-ended');
    }
'''+eng[end:]
for bad in ['linkCredits','isUnlimited','isPro','activeTier','linkStopAt','creditRequested','deadline']:
    assert bad not in eng, bad
conn=L(427,683)
for bad in ['linkCredits','isUnlimited','isPro','activeTier','entitlement']:
    assert bad not in conn, bad
cmd=open('/workspace/twitch-emote-extension/tools/cmd.js').read()
tail=L(736,782)
def trep(old,new):
    global tail
    assert old in tail, old
    tail=tail.replace(old,new,1)
trep("""      if(engine && !(engine.source&&engine.song?.kind==='link')){engine.linkCredits.release();engine.creditRequested=false;}
""","")
trep("""    enforceTier();
    engine?.tickLink();""","""    engine?.tickShared();""")
open('/workspace/twitch-emote-extension/personal/main.js','w').write(head+'\n'+mid1+'\n'+eng_new+eng+'\n'+conn+'\n'+cmd+tail+'\n')
