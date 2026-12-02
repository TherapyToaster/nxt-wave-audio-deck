  const allowed = new Set(['share-audio','start-shared-audio','stop-shared-audio','auto-connect','status','refresh','reconnect-microphone','activate','attach','detach','load','play','effect','pause','stop','fade-out','seek','settings','loop','kill','unkill','visible']);
  async function command(type, data = {}) {
    switch (type) {
      case 'status': return snapshot();
      case 'refresh': return await refreshConnection();
      case 'reconnect-microphone': return await reconnectMicrophone();
      case 'start-shared-audio':
        if(!selected || !engine || engine.killed || autoMuteHold)throw new Error('Connect and resume the broadcast before sharing audio.');
        engine.shared.start(); return snapshot();
      case 'visible': panelVisible = !!data.visible; return;
      case 'activate': await getEngine().resume(); autoAttempted = new WeakMap(); return;
      case 'attach': autoMuteHold = false; autoBlocked.clear(); await attach(data.id); return;
      case 'detach': await detach(); return;
      case 'load': await getEngine().load(data.id,data.name,data.bytes,data.kind); return;
      case 'play': await getEngine().play(data.id); return;
      case 'effect': await getEngine().play(data.id,true); return;
      case 'pause': engine?.pause(); return;
      case 'stop': engine?.stop(); return;
      case 'fade-out': engine?.fadeOut(Number(data.seconds??5)); return;
      case 'seek': if (!Number.isFinite(data.seconds)) throw new Error('Invalid position.'); await engine?.seek(data.seconds); return;
      case 'loop':
        // Remember the choice before the engine exists so it applies on first play.
        loopPreference = !!data.enabled;
        if(engine && engine.loop !== loopPreference) {
          const wasPlaying=!!engine.source; engine.pause(false); engine.loop=loopPreference;
          if(wasPlaying && engine.song)await engine.play(engine.song.id);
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
        engine?.apply(); return;
    }
  }
  function snapshot() {
    return {version:ENGINE_VERSION, available: !!nativeReplace, fault, channels:candidates(), selected: selected?.id || null,
      autoConnect:{enabled:autoConnectEnabled,ready:autoConnectReady,connecting:autoConnecting,paused:autoMuteHold || autoBlocked.size > 0,ambiguous:automaticChannels().length > 1},
      context:engine?.context.state || 'off', sampleRate:engine?.context.sampleRate || null, killed:autoMuteHold || engine?.killed || false,
      xMuted: selected ? (!selected.original?.enabled || selected.original?.muted || selected.original?.readyState !== 'live') : false,
      microphoneInput:engine?.micTrack ? {source:engine.ownedMic?'fresh-capture':'outgoing-track',label:engine.micTrack.label || 'Microphone',enabled:engine.micTrack.enabled,muted:engine.micTrack.muted,state:engine.micTrack.readyState} : null,
      sharedAudio:{supported:!!nativeGetDisplayMedia,pending:sharedPending,...(engine?.shared.snapshot() || {ready:false,active:false,label:'Shared audio',surface:null})},
      settings:{...settings}, loop:engine ? engine.loop : loopPreference, ducking:engine?.ducking || false, levels:engine ? engine.tick() : {mic:0,music:0,out:0},
      playing: !!engine?.source, song:engine?.song ? {id:engine.song.id,name:engine.song.name,kind:engine.song.kind,duration:engine.song.buffer.duration,position:engine.position()} : null};
  }
