(() => {
const billingConfig={"url":"https://audio.nxtwavelabs.com","publicKey":{"kty":"EC","x":"SCw0bHmLDgysyI2bi-8IBVAuleqOJHDr8gmnCjWBBLo","y":"qQtUDsJBK4yRsqyyMmBgaWXHF8MkeQS5SRPPxLt6RPo","crv":"P-256"},"currency":"USD"};
async function verifyLicense(token, publicKey, now = Date.now(), deviceHash = null) {
  try {
    if (!publicKey || typeof token !== 'string' || token.length > 4096) return null;
    const parts = token.split('.'); if (parts.length !== 2) return null;
    const decode = s => Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
    const key = await crypto.subtle.importKey('jwk',publicKey,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
    if (!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,decode(parts[1]),new TextEncoder().encode(parts[0]))) return null;
    const claim = JSON.parse(new TextDecoder().decode(decode(parts[0])));
    if (claim.aud !== 'x-audio-deck' || !['pro','starter','studio'].includes(claim.tier) || !/^[a-f0-9]{64}$/.test(claim.sub) || !Number.isInteger(claim.exp) || !Number.isInteger(claim.iat)) return null;
    if (!/^[a-f0-9]{64}$/.test(claim.device) || !['subscription','team','promo'].includes(claim.source) || (deviceHash !== null && claim.device !== deviceHash)) return null;
    if((claim.tier==='pro'&&claim.plan!==undefined&&claim.plan!=='unlimited')||(claim.tier!=='pro'&&claim.plan!==claim.tier))return null;
    if(claim.plan!==undefined&&!['starter','studio','unlimited'].includes(claim.plan))return null;
    if (claim.iat > now/1000 + 30 || claim.exp <= now/1000 || claim.exp - claim.iat > 120 || claim.exp <= claim.iat) return null;
    return claim;
  } catch {return null;}
}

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

const LINK_ALLOWANCE_MS = 10 * 60 * 1000;
const LINK_WINDOW_MS = 24 * 60 * 60 * 1000;
const LINK_CREDIT_MS = 5000;
const LINK_CREDIT_LIFETIME_MS = 15000;

function validateAudioURL(value) {
  let url;
  try {url = new URL(String(value).trim());} catch {throw new Error('Paste a complete HTTPS audio-file link.');}
  if(url.protocol !== 'https:' || url.username || url.password) throw new Error('Audio links must use HTTPS without a username or password.');
  if(/(^|\.)(spotify\.com|scdn\.co|apple\.com|youtube\.com|youtu\.be|soundcloud\.com)$/.test(url.hostname)) throw new Error('Use a direct audio-file link. Spotify, Apple Music and other song-page links need a separate connection.');
  if(url.hostname==='localhost'||url.hostname.endsWith('.localhost')||url.hostname.endsWith('.local')||url.hostname.startsWith('[')||/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)) throw new Error('Use a public audio website, not a local network address.');
  url.hash='';
  return url.href;
}

// Reservations are charged atomically before audio starts. A finished reservation
// refunds unused time once; crashed pages conservatively keep their reservation.
function quotaSummary(entries, now, allowanceMs=LINK_ALLOWANCE_MS) {
  const boundary=now-LINK_WINDOW_MS;
  const active=entries.filter(e=>e.ms>0&&e.at>boundary);
  // Settled usage represents [at-ms, at]. Recover continuously as that interval
  // moves out of the rolling window. Unsettled reservations stay fully charged.
  const usedMs=active.reduce((sum,e)=>sum+(e.settled===false?e.ms:Math.min(e.ms,Math.max(0,e.at-boundary))),0);
  const recovery=active.map(e=>Math.max(now,e.at-(e.settled===false?0:e.ms)+LINK_WINDOW_MS));
  return {usedMs,allowanceMs,remainingMs:Math.max(0,allowanceMs-usedMs),
    nextAvailableAt:recovery.length?Math.min(...recovery):Infinity,
    fullyRecoveredAt:active.length?Math.max(...active.map(e=>e.at+LINK_WINDOW_MS)):now};
}

// This clock measures elapsed Web Audio time, independent of seek positions.
class LinkCredits {
  constructor(onFinished) {this.entries=[];this.seen=new Set();this.onFinished=onFinished;this.lastTime=null;}
  grant(data, now=Date.now()) {
    if(typeof data.id!=='string'||!Number.isFinite(data.ms)||data.ms<=0||data.ms>LINK_CREDIT_MS||!Number.isFinite(data.expiresAt)||data.expiresAt<=now||data.expiresAt>now+LINK_CREDIT_LIFETIME_MS+1000)throw new Error('Invalid link playback allowance.');
    if(this.seen.has(data.id))throw new Error('Playback allowance was already supplied.');
    if(this.entries.length>=2)throw new Error('Link playback allowance is already reserved.');
    this.seen.add(data.id);this.entries.push({...data,usedMs:0});
  }
  remaining(now=Date.now()) {return this.entries.reduce((sum,e)=>sum+(e.expiresAt>now?e.ms-e.usedMs:0),0);}
  start(time) {this.lastTime=time;}
  account(time, now=Date.now()) {
    const elapsed=this.lastTime===null?0:Math.max(0,(time-this.lastTime)*1000);this.lastTime=time;
    let left=elapsed;
    while(this.entries.length) {
      const e=this.entries[0],take=Math.min(left,e.ms-e.usedMs);e.usedMs+=take;left-=take;
      if(e.usedMs>=e.ms-.001||e.expiresAt<=now){this.entries.shift();this.onFinished({id:e.id,usedMs:Math.min(e.ms,Math.ceil(e.usedMs))});}
      else break;
    }
    return this.remaining(now);
  }
  cancel(id) {const index=this.entries.findIndex(e=>e.id===id);if(index<0)return;const [e]=this.entries.splice(index,1);this.onFinished({id:e.id,usedMs:Math.min(e.ms,Math.ceil(e.usedMs))});}
  release() {this.lastTime=null;for(const e of this.entries)this.onFinished({id:e.id,usedMs:Math.min(e.ms,Math.ceil(e.usedMs))});this.entries=[];}
}

// Native stream ownership and a Web Audio gate for user-selected shared audio.
const stopSharedTrack = globalThis.MediaStreamTrack?.prototype.stop;
class SharedAudioInput {
  constructor(context,destination,onStopped) {
    this.context=context;this.destination=destination;this.onStopped=onStopped;
    this.stream=null;this.source=null;this.gain=null;this.playing=false;this.deadline=Infinity;this.ended=null;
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
  start(seconds=Infinity) {
    if(!this.stream || !this.stream.getAudioTracks().some(track=>track.readyState==='live'))throw new Error('The shared audio source ended. Press Share audio again.');
    if(!(seconds>0))throw new Error('Your free shared-audio allowance is empty.');
    clearTimeout(this.readyTimer);
    this.playing=true;this.limit(seconds);
  }
  limit(seconds=Infinity) {
    if(!this.gain || !this.playing)return;
    const now=this.context.currentTime;
    this.deadline=Number.isFinite(seconds)?now+Math.max(0,seconds):Infinity;
    this.gain.gain.cancelScheduledValues(now);this.gain.gain.setValueAtTime(seconds>0?1:0,now);
    if(Number.isFinite(this.deadline))this.gain.gain.setValueAtTime(0,this.deadline);
  }
  stop(reason='stopped') {
    if(!this.stream)return;
    const stream=this.stream,playing=this.playing,deadline=this.deadline;
    clearTimeout(this.readyTimer);
    this.stream=null;this.playing=false;this.deadline=Infinity;
    this.gain.gain.cancelScheduledValues(this.context.currentTime);this.gain.gain.setValueAtTime(0,this.context.currentTime);
    this.source.disconnect();this.gain.disconnect();this.source=null;this.gain=null;
    for(const track of stream.getTracks()){track.removeEventListener('ended',this.ended);if(track.readyState==='live')stopSharedTrack.call(track);}
    this.ended=null;this.onStopped?.({reason,playing,deadline});
  }
  snapshot() {
    const track=this.stream?.getAudioTracks().find(track=>track.readyState==='live');
    return {ready:!!track,active:!!track&&this.playing,label:track?.label || 'Shared audio',surface:this.stream?.getVideoTracks()[0]?.getSettings().displaySurface || null};
  }
}

/* Runs in the page's MAIN world before X constructs its peer connections. */
(() => {
  'use strict';
  if (window.__xAudioDeckInstalled) return;
  Object.defineProperty(window, '__xAudioDeckInstalled', {value: true});
  const CHANNEL = 'x-audio-deck:1';
  const nativeReplace = window.RTCRtpSender?.prototype.replaceTrack;
  const nativeAdd = window.RTCPeerConnection?.prototype.addTrack;
  const nativeTransceiver = window.RTCPeerConnection?.prototype.addTransceiver;
  const nativeRemove = window.RTCPeerConnection?.prototype.removeTrack;
  const enabledDescriptor = window.MediaStreamTrack && Object.getOwnPropertyDescriptor(window.MediaStreamTrack.prototype,'enabled');
  const nativeStop = window.MediaStreamTrack?.prototype.stop;
  const nativeGetUserMedia = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
  const nativeGetDisplayMedia = navigator.mediaDevices?.getDisplayMedia?.bind(navigator.mediaDevices);
  const peers = new Map();
  let nextPeer = 1, selected = null, engine = null, fault = '', serial = Promise.resolve(), killGeneration = 0;
  let panelVisible = false, entitlement=null, previousPro=false,previousTier='free',previousAdvanced=false, cleanupPending=null;
  let autoConnectEnabled = false, autoConnectReady = false, autoConnecting = false;
  let autoEpoch = 0, autoMuteHold = false, pageLeaving = false, autoAttempted = new WeakMap();
  const autoBlocked = new Set();
  let sharedRequest=0,sharedPending=false;
  const sharedId='shared-audio';
  const activeTier=()=>entitlement&&entitlement.exp*1000>Date.now()?(entitlement.plan||'unlimited'):'free';
  const isPro=()=>['studio','unlimited'].includes(activeTier());
  const isUnlimited=()=>activeTier()==='unlimited';
  function enforceTier(){
    const pro=isUnlimited(),tier=activeTier(),changed=tier!==previousTier;
    if(!isPro()){settings.duck=false;settings.gate=false;settings.compressor=false;settings.low=0;settings.high=0;if(engine&&previousAdvanced){for(const source of engine.effects)source.stop();engine.effects.clear();engine.apply();}}
    if(!pro){
      if(changed&&engine){
        engine.shared.stop('subscription-ended');
        if(engine.song?.kind==='link'){engine.pause();emit('link-paused',{id:engine.song.id});}
        for(const source of engine.effects)source.stop();engine.effects.clear();engine.apply();
      }
    }
    if(pro&&!previousPro&&engine){
      if(engine.shared.playing){engine.linkCredits.account(Math.min(engine.context.currentTime,engine.shared.deadline));engine.linkCredits.release();engine.shared.limit(Infinity);}
      if(engine.song?.kind==='link'){
        if(engine.source){engine.linkCredits.account(Math.min(engine.context.currentTime,engine.linkStopAt));engine.source.stop(engine.loop?engine.context.currentTime+315360000:engine.started+engine.song.buffer.duration-engine.offset);}
        engine.linkCredits.release();engine.linkStopAt=Infinity;
      }
    }
    if(changed&&engine?.song?.kind==='file'&&tier!=='unlimited'&&(engine.song.bytes>7180800||engine.song.buffer.duration>600))engine.pause();
    previousPro=pro;previousTier=tier;previousAdvanced=isPro();
  }
  const settings = {mode: 'both', mic: .85, music: .65, effects: .65, master: .8,
    duck: false, duckDb: 10, threshold: -38, gate: false, compressor: false, low: 0, high: 0, monitor: false};
  const emit = (type, data) => window.postMessage({channel: CHANNEL, from: 'engine', type, data}, location.origin);
  const setEnabled = (track,value) => enabledDescriptor?.set ? enabledDescriptor.set.call(track,value) : (track.enabled=value);
  const rms = node => {
    const data = new Float32Array(node.fftSize);
    node.getFloatTimeDomainData(data);
    return Math.sqrt(data.reduce((sum, v) => sum + v * v, 0) / data.length);
  };
  class Engine {
    constructor() {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) throw new Error('Web Audio is unavailable in this browser.');
      this.context = new Context({sampleRate: 48000, latencyHint: 'interactive'});
      const c = this.context;
      this.output = c.createMediaStreamDestination();
      // Match a mono microphone sender to avoid replacement requiring renegotiation.
      this.output.channelCount = 1;
      this.output.channelCountMode = 'explicit';
      this.micGain = c.createGain(); this.musicGain = c.createGain(); this.effectGain = c.createGain();
      this.fadeGain = c.createGain(); this.duckGain = c.createGain(); this.masterGain = c.createGain(); this.monitorGain = c.createGain();
      this.gateGain = c.createGain(); this.highpass = c.createBiquadFilter();
      this.highpass.type = 'highpass'; this.highpass.frequency.value = 70;
      this.low = c.createBiquadFilter(); this.low.type = 'lowshelf'; this.low.frequency.value = 180;
      this.high = c.createBiquadFilter(); this.high.type = 'highshelf'; this.high.frequency.value = 4000;
      this.micMeter = c.createAnalyser(); this.musicMeter = c.createAnalyser(); this.outMeter = c.createAnalyser();
      [this.micMeter, this.musicMeter, this.outMeter].forEach(n => n.fftSize = 512);
      this.compressor = c.createDynamicsCompressor();
      this.compressor.threshold.value = -18; this.compressor.knee.value = 12;
      this.compressor.ratio.value = 3; this.compressor.attack.value = .003; this.compressor.release.value = .2;
      this.limiter = c.createWaveShaper();
      this.limiter.curve = createLimiterCurve(); this.limiter.oversample = 'none';
      this.highpass.connect(this.micMeter); this.micMeter.connect(this.gateGain); this.gateGain.connect(this.micGain);
      this.micGain.connect(this.masterGain);
      this.musicGain.connect(this.fadeGain); this.fadeGain.connect(this.musicMeter); this.musicMeter.connect(this.duckGain);
      this.duckGain.connect(this.low); this.low.connect(this.high); this.high.connect(this.masterGain);
      this.effectGain.connect(this.masterGain);
      this.masterGain.connect(this.compressor); this.compressor.connect(this.limiter);
      this.limiter.connect(this.outMeter); this.outMeter.connect(this.output);
      this.outMeter.connect(this.monitorGain); this.monitorGain.connect(c.destination);
      this.cache = new Map(); this.cacheBytes = 0; this.effects = new Set();
      this.song = null; this.source = null; this.offset = 0; this.started = 0; this.loop = false;
      this.fadeTimer = null; this.fadeGeneration = 0;
      this.linkCredits=new LinkCredits(receipt=>emit('link-credit-finished',receipt));this.creditRequested=false;this.linkStopAt=Infinity;
      this.shared=new SharedAudioInput(c,this.musicGain,({reason,playing,deadline})=>{
        if(playing&&!isUnlimited())this.linkCredits.account(Math.min(c.currentTime,deadline));
        this.linkCredits.release();this.creditRequested=false;
        emit('shared-audio-stopped',{reason});
      });
      this.killed = false; this.micTrack = null; this.ownedMic = null; this.lastVoice = -Infinity; this.ducking = false;
      this.apply();
    }
    async resume() {
      let timer;
      try {
        await Promise.race([this.context.resume(),new Promise((_,reject)=>{
          timer=setTimeout(()=>reject(new Error('Audio could not start. Tap Audio Deck once to activate audio, then try again.')),5000);
        })]);
      } finally {clearTimeout(timer);}
    }
    apply() {
      const c = this.context, at = c.currentTime;
      const gain = (n, v) => n.gain.setTargetAtTime(v, at, .015);
      gain(this.micGain, settings.mode === 'music' ? 0 : settings.mic);
      gain(this.musicGain, settings.mode === 'mic' ? 0 : settings.music);
      gain(this.effectGain, settings.mode === 'mic' ? 0 : settings.effects);
      gain(this.masterGain, this.killed ? 0 : settings.master);
      // Headphone cue contains music/effects only, never the live microphone.
      if (!this.cueGain) {
        this.outMeter.disconnect(this.monitorGain);
        this.cueGain = c.createGain(); this.high.connect(this.cueGain); this.effectGain.connect(this.cueGain);
        this.cueGain.connect(this.monitorGain);
      }
      gain(this.monitorGain, settings.monitor && !this.killed ? .6 : 0);
      this.low.gain.setTargetAtTime(settings.low, at, .02);
      this.high.gain.setTargetAtTime(settings.high, at, .02);
      this.compressor.ratio.setTargetAtTime(settings.compressor ? 3 : 1, at, .02);
    }
    microphone(track, owned = false) {
      if (this.micTrack === track) return;
      let source = null;
      if (track && track.readyState === 'live') {
        source = this.context.createMediaStreamSource(new MediaStream([track]));
        source.connect(this.highpass);
      }
      this.micSource?.disconnect();
      const previous = this.ownedMic;
      this.micSource = source; this.micTrack = track; this.ownedMic = owned ? track : null;
      if (previous && previous !== track) nativeStop.call(previous);
    }
    syncMicrophoneMute() {
      if (this.ownedMic && selected) {
        const original = selected.original;
        setEnabled(this.ownedMic, !this.killed && !!original && original.enabled && !original.muted && original.readyState === 'live');
      }
    }
    async load(id, name, bytes, kind='file') {
      if (typeof id !== 'string' || typeof name !== 'string' || !(bytes instanceof ArrayBuffer)) throw new Error('Invalid audio file.');
      if (!bytes.byteLength || bytes.byteLength > 32 * 1024 * 1024) throw new Error('Choose an audio file smaller than 32 megabytes.');
      if (this.cache.has(id)) return;
      let buffer;
      try { buffer = await this.context.decodeAudioData(bytes.slice(0)); }
      catch { throw new Error('This browser cannot decode this file. Export it as WAV or MP3.'); }
      if(kind!=='link'&&activeTier()!=='unlimited'&&(bytes.byteLength>7180800||buffer.duration>600))throw new Error('This plan allows uploaded songs up to 7.1808 megabytes and 10 minutes.');
      const size = buffer.length * buffer.numberOfChannels * 4;
      if (size > 128 * 1024 * 1024) throw new Error('Decoded audio exceeds the 128 megabyte memory limit. Use a shorter clip.');
      while (this.cache.size && this.cacheBytes + size > 128 * 1024 * 1024) {
        const oldest=[...this.cache.keys()].find(key => {
          const item=this.cache.get(key);
          return !(this.source && this.song?.id===key) && ![...this.effects].some(source=>source.buffer===item.buffer);
        });
        if(!oldest) throw new Error('Active audio fills the memory budget. Stop playback or choose a shorter clip.');
        if(this.song?.id===oldest) {this.song=null;this.offset=0;}
        this.cacheBytes -= this.cache.get(oldest).size; this.cache.delete(oldest);
      }
      this.cache.set(id, {id, name: name.slice(0,200), buffer, size,bytes:bytes.byteLength,kind:kind==='link'?'link':'file'}); this.cacheBytes += size;
    }
    async play(id, effect = false) {
      if(!effect)this.cancelFade();
      const saved=this.cache.get(id);if(saved?.kind==='file'&&activeTier()!=='unlimited'&&(saved.bytes>7180800||saved.buffer.duration>600))throw new Error('This saved file exceeds your current plan upload limits.');
      await this.resume();
      const item = this.cache.get(id);
      if (!item) throw new Error('Load this audio file again.');
      if (this.killed) throw new Error('Output is muted. Press Resume output first.');
      if(!effect)this.shared.stop('file-playback');
      if (effect) {
        if (this.effects.size >= 8) throw new Error('Eight effects are already playing.');
        const source = this.context.createBufferSource(); source.buffer = item.buffer;
        source.connect(this.effectGain); this.effects.add(source);
        source.onended = () => {this.effects.delete(source); source.disconnect();}; source.start(); return;
      }
      if (this.song?.id !== id) {this.pause(this.song?.kind==='link'&&!!this.source); this.song = item; this.offset = 0;}
      if (this.source) return;
      if(item.kind==='link'&&!isUnlimited()&&this.linkCredits.remaining()<=0)throw new Error('Your free link playback allowance is empty.');
      if (this.offset >= item.buffer.duration) this.offset = 0;
      const source = this.context.createBufferSource(); source.buffer = item.buffer; source.loop = this.loop;
      source.connect(this.musicGain); this.source = source; this.started = this.context.currentTime;
      source.onended = () => {
        source.disconnect();
        if (this.source === source) {
          const endedAt=Math.min(this.context.currentTime,this.linkStopAt,this.loop?Infinity:this.started+item.buffer.duration-this.offset);
          if(item.kind==='link'&&!isUnlimited())this.linkCredits.account(endedAt);
          const limited=item.kind==='link'&&!isUnlimited()&&endedAt>=this.linkStopAt-.001;
          this.offset=limited?playbackPosition(this.offset,endedAt-this.started,item.buffer.duration,this.loop):0;
          this.source=null;this.linkCredits.release();this.creditRequested=false;
          emit(limited?'link-paused':'ended',{id:item.id});
        }
      };
      source.start(0, this.offset);
      if(item.kind==='link'&&!isUnlimited()){this.linkCredits.start(this.context.currentTime);this.scheduleLinkStop();}
      else this.linkStopAt=Infinity;
    }
    position() {
      if (!this.song) return 0;
      const elapsed = this.offset + (this.source ? Math.min(this.context.currentTime,this.linkStopAt) - this.started : 0);
      return playbackPosition(0,elapsed,this.song.buffer.duration,this.loop);
    }
    cancelFade() {
      ++this.fadeGeneration;
      if(this.fadeTimer!==null){clearTimeout(this.fadeTimer);this.fadeTimer=null;}
      const gain=this.fadeGain.gain,now=this.context.currentTime;
      gain.cancelScheduledValues(now);gain.setValueAtTime(1,now);
    }
    fadeOut(seconds=5) {
      if(!Number.isFinite(seconds)||seconds<1||seconds>30)throw new Error('Fade duration must be 1 to 30 seconds.');
      this.cancelFade();
      if(!this.source&&!this.shared.playing)return;
      const token=this.fadeGeneration,now=this.context.currentTime,gain=this.fadeGain.gain;
      gain.setValueAtTime(1,now);gain.linearRampToValueAtTime(0,now+seconds);
      this.fadeTimer=setTimeout(()=>{
        if(token!==this.fadeGeneration)return;
        this.fadeTimer=null;this.stop();this.shared.stop('fade-out');emit('fade-complete',{});
      },seconds*1000);
    }
    pause(release=true) {
      if(release)this.shared.stop('paused');
      if(this.source&&this.song?.kind==='link'&&!isUnlimited())this.linkCredits.account(Math.min(this.context.currentTime,this.linkStopAt));
      if(release){this.linkCredits.release();this.creditRequested=false;if(this.song?.kind==='link')emit('link-stopped',{id:this.song.id});}
      if (!this.source) return;
      this.offset = this.position(); const source = this.source; this.source = null;
      source.onended = () => source.disconnect(); source.stop();
    }
    async seek(seconds) {
      this.cancelFade();
      if (!this.song) return;
      const playing = !!this.source; this.pause(false); this.offset = clamp(seconds, 0, this.song.buffer.duration);
      // The song may have been evicted while effect files were loaded.
      if (playing) await this.play(this.song.id);
    }
    stop() {this.cancelFade();this.pause(); this.offset = 0; for (const source of this.effects) source.stop(); this.effects.clear();}
    kill() {this.killed = true; this.masterGain.gain.cancelScheduledValues(this.context.currentTime);
      this.masterGain.gain.setValueAtTime(0, this.context.currentTime); setEnabled(this.output.stream.getAudioTracks()[0],false);
      if(this.ownedMic) setEnabled(this.ownedMic,false);
      this.stop(); this.monitorGain.gain.cancelScheduledValues(this.context.currentTime);this.monitorGain.gain.setValueAtTime(0,this.context.currentTime);}
    scheduleLinkStop() {
      if(this.shared.playing){this.shared.limit(isUnlimited()?Infinity:this.linkCredits.remaining()/1000);return;}
      if(!this.source||this.song?.kind!=='link')return;
      this.linkStopAt=this.context.currentTime+this.linkCredits.remaining()/1000;
      this.source.stop(this.linkStopAt);
    }
    credit(data) {
      if(this.shared.playing&&!isUnlimited())this.linkCredits.account(Math.min(this.context.currentTime,this.shared.deadline));
      if(this.source&&this.song?.kind==='link'&&!isUnlimited())this.linkCredits.account(Math.min(this.context.currentTime,this.linkStopAt));
      this.linkCredits.grant(data);this.creditRequested=false;
      if(this.source&&this.song?.kind==='link'&&!isUnlimited()){this.linkCredits.start(this.context.currentTime);this.scheduleLinkStop();}
      if(this.shared.playing&&!isUnlimited()){this.linkCredits.start(this.context.currentTime);this.scheduleLinkStop();}
    }
    tickLink() {
      if(this.shared.stream && !this.shared.stream.getAudioTracks().some(track=>track.readyState==='live'))this.shared.stop('browser-ended');
      if(this.shared.playing){
        if(isUnlimited())return;
        const remaining=this.linkCredits.account(Math.min(this.context.currentTime,this.shared.deadline));
        if(remaining<=0 || this.context.currentTime>=this.shared.deadline){this.shared.stop('allowance-ended');}
        else if(remaining<2000&&!this.creditRequested){this.creditRequested=true;emit('link-credit-needed',{id:sharedId});}
        return;
      }
      if(!this.source||this.song?.kind!=='link')return;
      if(isUnlimited())return;
      const remaining=this.linkCredits.account(Math.min(this.context.currentTime,this.linkStopAt));
      if(remaining<=0){this.pause();emit('link-paused',{id:this.song.id});}
      else if(remaining<2000&&!this.creditRequested){this.creditRequested=true;emit('link-credit-needed',{id:this.song.id});}
    }
    tick() {
      this.syncMicrophoneMute();
      const c = this.context, mic = rms(this.micMeter), music = rms(this.musicMeter), out = rms(this.outMeter);
      const live = this.micTrack?.enabled && !this.micTrack.muted && this.micTrack.readyState === 'live';
      if (live && mic > decibelsToGain(settings.threshold)) this.lastVoice = c.currentTime;
      this.ducking = !!(settings.duck && settings.mode === 'both' && live && c.currentTime - this.lastVoice < .35);
      this.duckGain.gain.setTargetAtTime(this.ducking ? decibelsToGain(-settings.duckDb) : 1, c.currentTime, this.ducking ? .03 : .25);
      this.gateGain.gain.setTargetAtTime(settings.gate && (!live || mic < .006) ? 0 : 1, c.currentTime, .02);
      if (selected) {
        const original = selected.original;
        // Follow X's actual mute flag; never use the deck to bypass it.
        setEnabled(this.output.stream.getAudioTracks()[0], !this.killed && !!original && original.enabled && !original.muted && original.readyState === 'live');
      }
      return {mic, music, out};
    }
  }
  const getEngine = () => engine || (engine = new Engine());
  function remember(pc) {
    if (!peers.has(pc)) {
      const entry = {id: String(nextPeer++), pc}; peers.set(pc, entry);
      pc.addEventListener('connectionstatechange', () => {
        if (pc.connectionState === 'closed' || pc.connectionState === 'failed') {
          if (selected?.pc === pc) {
            engine?.kill();
            retireSelection(selected,'Connection ended. Refresh connection, then select the current microphone channel.');
          }
          if (pc.connectionState === 'closed') peers.delete(pc);
        }
      });
    }
  }
  function candidates() {
    const list = [];
    for (const {id, pc} of peers.values()) {
      if (['closed', 'failed'].includes(pc.connectionState)) continue;
      pc.getSenders().forEach((sender, index) => {
        const track = selected?.sender === sender ? selected.original : sender.track;
        if (track?.kind === 'audio' && track.readyState === 'live' && track!==engine?.output.stream.getAudioTracks()[0]) {
          const transceiver = pc.getTransceivers().find(t => t.sender === sender);
          if (transceiver?.stopped || ['stopped','recvonly','inactive'].includes(transceiver?.direction) || ['stopped','recvonly','inactive'].includes(transceiver?.currentDirection)) return;
          list.push({id: id + ':' + index, label: (track.label || 'Audio input') + ' · connection ' + id,
            state: pc.connectionState, direction: transceiver?.currentDirection || null, muted: !track.enabled || track.muted});
        }
      });
    }
    return list;
  }
  function channelTarget(id) {
    const [peerId, index] = id.split(':');
    const entry = [...peers.values()].find(p => p.id === peerId);
    const sender = entry?.pc.getSenders()[Number(index)];
    return {entry, sender};
  }
  function automaticChannels() {
    return candidates().filter(item => item.state === 'connected' && ['sendonly','sendrecv'].includes(item.direction));
  }
  function pauseAutomaticConnection() {
    autoEpoch++;
    for (const item of candidates()) {
      const {sender} = channelTarget(item.id);
      if (sender) autoBlocked.add(sender);
    }
  }
  function configureAutomaticConnection(enabled) {
    autoConnectReady = true; autoConnectEnabled = enabled; autoEpoch++;
    autoAttempted = new WeakMap();
    if (enabled) {autoBlocked.clear(); fault = '';}
    // Enabling the preference never releases an emergency mute.
  }
  function automaticAllowed(id, epoch) {
    const channels = automaticChannels(), {sender} = channelTarget(id);
    return autoConnectReady && autoConnectEnabled && !autoMuteHold && !pageLeaving && epoch === autoEpoch
      && channels.length === 1 && channels[0].id === id && !autoBlocked.has(sender);
  }
  function checkAutomaticConnection() {
    const available = candidates();
    const senders = new Set(available.map(item => channelTarget(item.id).sender));
    for (const sender of autoBlocked) if (!senders.has(sender)) autoBlocked.delete(sender);
    if (!autoConnectReady || !autoConnectEnabled || autoMuteHold || pageLeaving || selected || autoConnecting || cleanupPending) return;
    const channels = automaticChannels();
    // A second outgoing channel needs an explicit choice; never guess a Space.
    if (channels.length !== 1) return;
    const id = channels[0].id, {sender} = channelTarget(id), original = sender?.track;
    if (!original || autoBlocked.has(sender) || autoAttempted.get(sender) === original) return;
    const epoch = autoEpoch, generation = killGeneration;
    autoAttempted.set(sender, original); autoConnecting = true;
    const connect = async () => {
      if (selected || generation !== killGeneration || !automaticAllowed(id, epoch) || sender.track !== original) return;
      try {await attach(id, epoch);}
      catch (error) {
        if (generation === killGeneration && automaticAllowed(id, epoch)) fault = error.message;
      }
    };
    serial = serial.then(connect, connect).finally(() => {autoConnecting = false;});
  }
  async function detach() {
    if (!selected) return;
    const previous = selected;
    engine?.kill();
    if (previous.pc.connectionState !== 'closed') {
      // Keep the selection on failure so the restore can be retried.
      await nativeReplace.call(previous.sender, previous.original?.readyState === 'live' ? previous.original : null);
    }
    if(selected===previous){selected = null; engine?.microphone(null);}
  }
  function retireSelection(target,message) {
    if(cleanupPending===target)return;
    cleanupPending=target;
    const cleanup=async()=>{
      if(selected!==target)return;
      await detach();
      if(!selected)fault=message;
    };
    serial=serial.then(cleanup,cleanup).catch(error=>{fault='Could not restore the microphone: '+error.message;}).finally(()=>{if(cleanupPending===target)cleanupPending=null;});
  }
  async function refreshConnection() {
    autoAttempted = new WeakMap();
    if(selected&&(selected.original?.readyState!=='live'||['closed','failed'].includes(selected.pc.connectionState)))await detach();
    for(const [pc] of peers)if(pc.connectionState==='closed')peers.delete(pc);
    const channels=candidates();
    if(channels.length&&!selected)fault='';
    if(selected&&engine?.context.state==='suspended')await engine.resume();
    return snapshot();
  }
  async function reconnectMicrophone() {
    if(!selected || !engine) throw new Error('Enable the broadcast mix before reconnecting the microphone.');
    if(!nativeGetUserMedia) throw new Error('This browser cannot request a fresh microphone input.');
    const target=selected, original=target.original, generation=killGeneration;
    const deviceId=original.getSettings().deviceId;
    const audio={echoCancellation:true,noiseSuppression:true,autoGainControl:true};
    if(deviceId) audio.deviceId={exact:deviceId};
    let stream, expired=false, timer;
    try {
      // Keep the selected Space and its playing music attached while requesting
      // an independent capture. Do not switch devices silently if it is missing.
      const capture=nativeGetUserMedia({audio,video:false}).then(value=>{
        if(expired){for(const track of value.getTracks())nativeStop.call(track);throw new Error('Microphone request expired.');}
        return value;
      });
      stream=await Promise.race([capture,new Promise((_,reject)=>{
        timer=setTimeout(()=>{expired=true;reject(new Error('Microphone permission timed out. Allow microphone access for X, then try again.'));},25000);
      })]);
      if(selected!==target || target.original!==original || original.readyState!=='live' || ['closed','failed'].includes(target.pc.connectionState) || killGeneration!==generation)
        throw new Error('The connection changed or output was muted. Reconnect the microphone again when ready.');
      const track=stream.getAudioTracks()[0];
      if(!track || track.readyState!=='live')throw new Error('The browser did not provide a live microphone.');
      await engine.resume();
      if(selected!==target || target.original!==original || original.readyState!=='live' || killGeneration!==generation)throw new Error('Microphone reconnection was canceled.');
      engine.microphone(track,true); engine.syncMicrophoneMute(); fault='';
      return snapshot();
    } catch(error) {
      if(stream)for(const track of stream.getTracks())if(track!==engine?.ownedMic)nativeStop.call(track);
      if(error.name==='NotAllowedError')throw new Error('Microphone access was denied. Allow microphone access for X in your browser, then press Reconnect microphone.');
      if(error.name==='NotFoundError'||error.name==='OverconstrainedError')throw new Error('The microphone selected in X is unavailable. Choose a working microphone in X, then reconnect.');
      if(error.name==='NotReadableError')throw new Error('The browser could not open the microphone. Check its connection and close other apps using it, then retry.');
      throw error;
    } finally {clearTimeout(timer);}
  }
  async function prepareSharedAudio(scope) {
    if(!['tab','device'].includes(scope))throw new Error('Choose a tab or device audio source.');
    if(sharedPending)throw new Error('Finish or cancel the current browser sharing dialog first.');
    if(!nativeGetDisplayMedia)throw new Error('Audio sharing is unavailable in this browser. Use desktop Chrome.');
    if(!selected || !engine)throw new Error('Connect the broadcast mix before sharing audio.');
    if(engine.killed || autoMuteHold)throw new Error('Output is muted. Press Resume output before sharing audio.');
    const target=selected,generation=killGeneration,request=++sharedRequest;sharedPending=true;
    let stream,expired=false,timer;
    try {
      // Invoke synchronously in the click's activation window, before any await
      // or serial command queue. The parent receives the iframe's user activation.
      const capture=nativeGetDisplayMedia({video:{displaySurface:'browser'},audio:{suppressLocalAudioPlayback:false,echoCancellation:false,noiseSuppression:false,autoGainControl:false},
        selfBrowserSurface:'exclude',preferCurrentTab:false,surfaceSwitching:'exclude',
        systemAudio:scope==='device'?'include':'exclude',monitorTypeSurfaces:scope==='device'?'include':'exclude',windowAudio:scope==='device'?'system':'exclude'}).then(value=>{
          if(expired || request!==sharedRequest || generation!==killGeneration || pageLeaving){for(const track of value.getTracks())nativeStop.call(track);throw new Error('Audio sharing was canceled.');}
          return value;
        });
      stream=await Promise.race([capture,new Promise((_,reject)=>{timer=setTimeout(()=>{expired=true;reject(new Error('Audio sharing timed out. Close the browser sharing dialog, then try again.'));},85000);})]);
      const audio=stream.getAudioTracks().find(track=>track.readyState==='live'),surface=stream.getVideoTracks()[0]?.getSettings().displaySurface;
      if(!audio)throw new Error('No audio was shared. Choose a Chrome tab and enable Share tab audio. Device audio may not be available on this computer.');
      if(scope==='tab' && surface && surface!=='browser')throw new Error('Choose the Chrome Tab option and enable Share tab audio.');
      if(selected!==target || request!==sharedRequest || generation!==killGeneration || engine.killed || target.original.readyState!=='live' || ['closed','failed'].includes(target.pc.connectionState) || pageLeaving)throw new Error('The broadcast connection changed. Share audio again when connected.');
      await engine.resume();
      if(selected!==target || request!==sharedRequest || generation!==killGeneration || engine.killed || target.original.readyState!=='live' || ['closed','failed'].includes(target.pc.connectionState) || pageLeaving)throw new Error('Audio sharing was canceled.');
      engine.stop();engine.song=null;engine.offset=0;engine.shared.prepare(stream);
      settings.monitor=false;engine.apply();fault='';return snapshot();
    }catch(error){
      if(stream && engine?.shared.stream!==stream)for(const track of stream.getTracks())nativeStop.call(track);
      if(error.name==='NotAllowedError')throw new Error('Audio sharing was canceled or blocked. Allow sharing in Chrome and your operating system, then choose a music tab with Share tab audio enabled.');
      if(error.name==='InvalidStateError')throw new Error('Click Share audio again to open the browser sharing dialog.');
      if(error.name==='NotReadableError')throw new Error('The browser could not capture that source. Check system recording permissions or choose a Chrome tab instead.');
      throw error;
    }finally{clearTimeout(timer);sharedPending=false;}
  }
  async function attach(id, automaticEpoch = null) {
    const generation=killGeneration;
    const available = candidates();
    if (!available.some(item => item.id === id)) throw new Error('No live outgoing audio channel. Become a speaker in X, then refresh the channel list.');
    await detach();
    const [peerId, index] = id.split(':');
    const entry = [...peers.values()].find(p => p.id === peerId);
    const sender = entry?.pc.getSenders()[Number(index)];
    if(!sender?.track||['closed','failed'].includes(entry.pc.connectionState))throw new Error('That microphone channel ended. Refresh connection and choose the current channel.');
    const original = sender.track, e = getEngine();
    await e.resume();
    if (generation !== killGeneration || (automaticEpoch !== null && !automaticAllowed(id, automaticEpoch)))
      throw new Error('Connection canceled.');
    if(!entry||!candidates().some(item=>item.id===id)||sender.track!==original||original?.readyState!=='live')throw new Error('X changed the microphone while connecting. Refresh connection and select the current channel.');
    if(e.output.stream.getAudioTracks()[0].readyState !== 'live') {
      e.outMeter.disconnect(e.output); e.output=e.context.createMediaStreamDestination();
      e.output.channelCountMode='explicit'; e.outMeter.connect(e.output);
    }
    e.microphone(original);
    const track = e.output.stream.getAudioTracks()[0];
    const channels = original.getSettings().channelCount || 1;
    e.output.channelCount = clamp(channels, 1, 2);
    e.killed = false; e.apply(); setEnabled(track,original.enabled && !original.muted);
    try {await nativeReplace.call(sender, track);}
    catch (error) {e.kill(); e.microphone(null); throw new Error('X rejected the audio replacement: ' + error.message);}
    selected = {pc: entry.pc, sender, original, id}; fault = '';
    if(killGeneration!==generation) e.kill();
    if (automaticEpoch !== null && !automaticAllowed(id, automaticEpoch)) await detach();
  }
  if (nativeAdd && nativeReplace) {
    const proto = window.RTCPeerConnection.prototype;
    proto.addTrack = function(...args) {remember(this); return nativeAdd.apply(this, args);};
    proto.addTransceiver = function(...args) {remember(this); return nativeTransceiver.apply(this,args);};
    proto.removeTrack = function(sender) {
      const result = nativeRemove.call(this,sender);
      if (selected?.sender === sender) {engine?.kill(); engine?.microphone(null); selected = null;}
      return result;
    };
    window.RTCRtpSender.prototype.replaceTrack = async function(track) {
      const current = selected;
      if (current?.sender !== this) return nativeReplace.call(this, track);
      if (!track || track.kind !== 'audio') {
        const result = await nativeReplace.call(this,track); engine.kill(); engine.microphone(null); selected = null; return result;
      }
      // X changed the microphone. Keep its new track as the restoration target.
      const mixed = engine.output.stream.getAudioTracks()[0];
      const result = await nativeReplace.call(this,mixed);
      current.original = track; engine.microphone(track); setEnabled(mixed,track.enabled && !track.muted);
      return result;
    };
    const NativePeer = window.RTCPeerConnection;
    const WrappedPeer = new Proxy(NativePeer, {construct(target,args,newTarget) {
      const pc = Reflect.construct(target,args,newTarget); remember(pc); return pc;
    }});
    window.RTCPeerConnection = WrappedPeer;
    // Some clients mute sender.track rather than the original capture track.
    // Forward those writes to the original microphone, then respect them in the mixer.
    if(enabledDescriptor?.configurable && enabledDescriptor.set) {
      Object.defineProperty(window.MediaStreamTrack.prototype,'enabled',{
        ...enabledDescriptor,
        set(value) {
          if(selected && this === engine?.output.stream.getAudioTracks()[0]) {
            enabledDescriptor.set.call(selected.original,value);
            enabledDescriptor.set.call(this,!!value && !engine.killed);
          } else {
            enabledDescriptor.set.call(this,value);
            if(selected?.original === this) setEnabled(engine.output.stream.getAudioTracks()[0],!!value && !engine.killed && !this.muted);
          }
        }
      });
    }
    if(nativeStop) window.MediaStreamTrack.prototype.stop=function() {
      const originalStopped=selected?.original === this;
      if(selected && this === engine?.output.stream.getAudioTracks()[0]) {
        nativeStop.call(selected.original); engine.kill(); engine.microphone(null); selected=null;
      }
      const result=nativeStop.call(this);
      if(originalStopped) engine?.kill();
      return result;
    };
  } else fault = 'This browser does not expose a supported WebRTC audio sender.';
  const allowed = new Set(['share-audio','start-shared-audio','stop-shared-audio','auto-connect','entitlement','status','refresh','reconnect-microphone','activate','attach','detach','load','link-credit','link-credit-cancel','play','effect','pause','stop','fade-out','seek','settings','loop','kill','unkill','visible']);
  async function command(type, data = {}) {
    enforceTier();
    switch (type) {
      case 'entitlement': entitlement=await verifyLicense(data.token,billingConfig.publicKey,Date.now(),data.deviceHash||null);enforceTier();return {pro:isPro()};
      case 'status': return snapshot();
      case 'refresh': return await refreshConnection();
      case 'reconnect-microphone': return await reconnectMicrophone();
      case 'start-shared-audio': {
        if(!selected || !engine || engine.killed || autoMuteHold)throw new Error('Connect and resume the broadcast before sharing audio.');
        const remaining=isUnlimited()?Infinity:engine.linkCredits.remaining()/1000;
        engine.shared.start(remaining);if(!isUnlimited())engine.linkCredits.start(engine.context.currentTime);return snapshot();
      }
      case 'visible': panelVisible = !!data.visible; return;
      case 'activate': await getEngine().resume(); autoAttempted = new WeakMap(); return;
      case 'attach': autoMuteHold = false; autoBlocked.clear(); await attach(data.id); return;
      case 'detach': await detach(); return;
      case 'load': await getEngine().load(data.id,data.name,data.bytes,data.kind); return;
      case 'link-credit': getEngine().credit(data);return;
      case 'link-credit-cancel': if(engine){if(engine.shared.playing&&!isUnlimited())engine.linkCredits.account(Math.min(engine.context.currentTime,engine.shared.deadline));if(engine.source&&engine.song?.kind==='link'&&!isUnlimited())engine.linkCredits.account(Math.min(engine.context.currentTime,engine.linkStopAt));engine.linkCredits.cancel(data.id);if(!isUnlimited())engine.scheduleLinkStop();}return;
      case 'play': await getEngine().play(data.id); return;
      case 'effect': if(!isPro())throw new Error('Soundboard requires an active Pro subscription.');await getEngine().play(data.id,true); return;
      case 'pause': engine?.pause(); return;
      case 'stop': engine?.stop(); return;
      case 'fade-out': engine?.fadeOut(Number(data.seconds??5)); return;
      case 'seek': if (!Number.isFinite(data.seconds)) throw new Error('Invalid position.'); await engine?.seek(data.seconds); return;
      case 'loop': if(engine) {
        const wasPlaying=!!engine.source; engine.pause(false);engine.loop=!!data.enabled;
        if(wasPlaying)await engine.play(engine.song.id);
      } return;
      case 'kill': engine?.kill(); return;
      case 'unkill': if(engine) {await engine.resume(); engine.killed = false; engine.apply();} autoMuteHold = false; autoBlocked.clear(); autoAttempted = new WeakMap(); return;
      case 'settings':
        for (const name of ['mic','music','effects','master']) if (typeof data[name] === 'number' && Number.isFinite(data[name])) settings[name] = clamp(data[name],0,1.5);
        for (const name of ['duck','gate','compressor','monitor']) if (typeof data[name] === 'boolean') settings[name] = data[name];
        if (['mic','music','both'].includes(data.mode)) settings.mode = data.mode;
        for (const [name,min,max] of [['duckDb',0,24],['threshold',-60,-10],['low',-12,12],['high',-12,12]])
          if (Number.isFinite(data[name])) settings[name] = clamp(data[name],min,max);
        if(engine?.shared.stream)settings.monitor=false;
        enforceTier();engine?.apply(); return;
    }
  }
  function snapshot() {
    return {version:'0.9.1', available: !!nativeReplace, fault, channels:candidates(), selected: selected?.id || null,
      autoConnect:{enabled:autoConnectEnabled,ready:autoConnectReady,connecting:autoConnecting,paused:autoMuteHold || autoBlocked.size > 0,ambiguous:automaticChannels().length > 1},
      context:engine?.context.state || 'off', sampleRate:engine?.context.sampleRate || null, killed:autoMuteHold || engine?.killed || false,
      xMuted: selected ? (!selected.original?.enabled || selected.original?.muted || selected.original?.readyState !== 'live') : false,
      microphoneInput:engine?.micTrack ? {source:engine.ownedMic?'fresh-capture':'outgoing-track',label:engine.micTrack.label || 'Microphone',enabled:engine.micTrack.enabled,muted:engine.micTrack.muted,state:engine.micTrack.readyState} : null,
      sharedAudio:{supported:!!nativeGetDisplayMedia,pending:sharedPending,...(engine?.shared.snapshot() || {ready:false,active:false,label:'Shared audio',surface:null})},
      settings:{...settings}, ducking:engine?.ducking || false, levels:engine ? engine.tick() : {mic:0,music:0,out:0},
      playing: !!engine?.source, song:engine?.song ? {id:engine.song.id,name:engine.song.name,kind:engine.song.kind,duration:engine.song.buffer.duration,position:engine.position()} : null};
  }
  window.addEventListener('message', event => {
    const message = event.data;
    if (event.source !== window || event.origin !== location.origin || message?.channel !== CHANNEL || message.from !== 'bridge' || !allowed.has(message.type)) return;
    if(message.type==='status'){emit('reply',{id:message.id,result:snapshot()});return;}
    if(message.type==='share-audio'){
      prepareSharedAudio(message.data?.scope).then(result=>emit('reply',{id:message.id,result}),error=>emit('reply',{id:message.id,error:error.message}));return;
    }
    if(message.type==='stop-shared-audio'){
      sharedRequest++;engine?.shared.stop('stopped');
      if(engine && !(engine.source&&engine.song?.kind==='link')){engine.linkCredits.release();engine.creditRequested=false;}
      emit('reply',{id:message.id,result:snapshot()});return;
    }
    if(['play','pause','stop','attach','detach','kill','seek'].includes(message.type))sharedRequest++;
    if(message.type==='auto-connect') {
      if(typeof message.data?.enabled !== 'boolean') {emit('reply',{id:message.id,error:'Choose whether automatic connection is enabled.'});return;}
      configureAutomaticConnection(message.data.enabled); emit('reply',{id:message.id,result:snapshot()}); return;
    }
    if(message.type==='attach') autoEpoch++;
    const generation=killGeneration;
    const run = async () => {
      try {
        if(generation!==killGeneration && ['play','effect','attach','unkill','seek','start-shared-audio'].includes(message.type)) throw new Error('Operation canceled by emergency mute.');
        const result=await command(message.type,message.data);emit('reply',{id:message.id,result});
      } catch(error) {emit('reply',{id:message.id,error:error.message});}
    };
    // Emergency mute must not wait behind file decoding or negotiation.
    if(message.type === 'kill') {killGeneration++; autoEpoch++; autoMuteHold = true; engine?.kill(); emit('reply',{id:message.id}); return;}
    if(message.type === 'detach') {pauseAutomaticConnection(); engine?.kill();}
    serial = serial.then(run,run);
  });
  setInterval(() => {
    enforceTier();
    engine?.tickLink();
    if (engine && selected) {
      engine.tick();
      if (selected.original?.readyState !== 'live' || !candidates().some(item => item.id === selected.id)) {
        engine.kill(); retireSelection(selected,'The speaker channel ended. Waiting for the next outgoing microphone.');
      }
    }
    checkAutomaticConnection();
    if(panelVisible) emit('state',snapshot());
  },100);
  window.addEventListener('pagehide', () => {pageLeaving = true; autoEpoch++; engine?.kill(); detach().catch(() => {});});
})();

})();
