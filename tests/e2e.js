const {chromium}=require('playwright-core');const a=require('assert');
const EXT='/workspace/twitch-emote-extension/build';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));const results=[];const ok=(n,c,d='')=>{const r=[c?'PASS':'FAIL',n,d];results.push(r);console.log(r.join('  '));};
(async()=>{setTimeout(()=>{console.log('GLOBAL TIMEOUT');process.exit(2)},150000);
 const ctx=await chromium.launchPersistentContext('/tmp/e2e/profile-'+Date.now(),{headless:false,acceptDownloads:true,
  args:['--disable-extensions-except='+EXT,'--load-extension='+EXT,'--host-resolver-rules=MAP x.com 127.0.0.1:8443','--ignore-certificate-errors','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required','--no-first-run']});
 let sw=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:15000});
 const extId=sw.url().split('/')[2];ok('toolbar onClicked listener registered (no popup)',await sw.evaluate(()=>chrome.action.onClicked.hasListeners()&&!chrome.runtime.getManifest().action.default_popup));ok('extension loads, service worker running',!!extId,extId);
 await ctx.grantPermissions(['microphone','camera'],{origin:'https://x.com'});const page=await ctx.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('https://x.com/i/spaces/test');
 ok('main.js installed in page',await page.evaluate(()=>window.__xAudioDeckInstalled===true));
 await sw.evaluate(async()=>{setTimeout(()=>{console.log('GLOBAL TIMEOUT');process.exit(2)},150000);const [t]=await chrome.tabs.query({url:'https://x.com/*'});await chrome.tabs.sendMessage(t.id,{type:'toggle-deck'});});
 let deck;for(let i=0;i<50&&!deck;i++){deck=page.frames().find(f=>f.url().includes('/ui/deck.html'));await sleep(100);}
 ok('deck iframe opened',!!deck);
 const deckErrors=[];ctx.on('console',m=>{if(m.type()==='error')deckErrors.push(m.text());});
 await deck.waitForFunction(()=>document.getElementById('status').textContent==='Ready.',null,{timeout:10000}).catch(()=>{});
 ok('deck boots to Ready',(await deck.textContent('#status'))==='Ready.',await deck.textContent('#status'));
 const log=()=>page.evaluate(()=>bridgeLog.map(m=>m.type));
 const startup=await log();ok('startup sends entitlement/auto-connect/loop/status',['entitlement','auto-connect','loop','status'].every(t=>startup.includes(t)),startup.join(','));
 // Real WebRTC: auto-connect should replace the mic sender with the deck mix
 ok('fake Space connected',(await page.evaluate(()=>startSpace()))==='connected');
 await page.waitForFunction(()=>!senderInfo().isMic,null,{timeout:8000}).catch(()=>{});
 ok('auto-connect swapped outgoing track to deck mix',!(await page.evaluate(()=>senderInfo().isMic)),JSON.stringify(await page.evaluate(()=>senderInfo())));
 await sleep(500);ok('Connection panel shows channel',/Connected to channel/.test(await deck.textContent('#conn-status')),await deck.textContent('#conn-status'));
 // Upload + play
 await deck.setInputFiles('#upload','/tmp/e2e/tone.wav');
 for(let i=0;i<40;i++){const n=await deck.$$eval('#tracks li',l=>l.length);if(n)break;await sleep(250);} console.log('upload-dbg',await deck.textContent('#upload-note'),await deck.textContent('#status'));
 ok('upload adds track (engine load)',(await deck.$$('#tracks li')).length===1,(await deck.$$eval('#tracks li',l=>l.map(x=>x.textContent).join('|')))+' '+await deck.textContent('#status'));
 await page.evaluate(()=>bridgeLog.length=0);
 await deck.click('#tracks li button');await sleep(400);
 let s=await page.evaluate(()=>bridgeLog.map(m=>m.type));ok('track ▶ sends play',s.includes('play'),s.join(','));
 await deck.waitForFunction(()=>/Pause/.test(document.getElementById('play').textContent),null,{timeout:4000}).catch(()=>{});
 ok('engine state -> UI shows playing',/Pause/.test(await deck.textContent('#play')));
 ok('now-playing name from state',(await deck.textContent('#now-name'))==='tone');
 const lvl=await deck.$eval('#m-music',m=>m.value);ok('music meter moves',lvl>0,String(lvl));
 // Each control -> message
 const check=async(name,fn,type,pred=()=>true)=>{await page.evaluate(()=>bridgeLog.length=0);await fn();await sleep(250);const L=await page.evaluate(()=>bridgeLog);const m=L.find(x=>x.type===type);ok(name+' -> '+type,!!m&&pred(m.data),JSON.stringify(m?.data??L.map(x=>x.type)));};
 await check('pause button',()=>deck.click('#play'),'pause');
 await check('loop button',()=>deck.click('#loop'),'loop',d=>d.enabled===true);
 await check('seek',()=>deck.$eval('#seek',e=>{e.value=1;e.dispatchEvent(new Event('change'));}),'seek',d=>d.seconds===1);
 await check('mode select',()=>deck.selectOption('#mode','music'),'settings',d=>d.mode==='music');
 for(const n of ['mic','music','effects','master'])await check('slider '+n,()=>deck.$eval('#s-'+n,(e)=>{e.value=0.5;e.dispatchEvent(new Event('input'));}),'settings',d=>d[n]===0.5);
 await check('monitor toggle',()=>deck.$eval('#monitor',e=>{e.checked=true;e.dispatchEvent(new Event('change'));}),'settings',d=>d.monitor===true);
 await deck.$eval('#duck',e=>{e.checked=true;e.dispatchEvent(new Event('change'));});ok('free plan blocks duck (Pro effect)',!(await deck.$eval('#duck',e=>e.checked)));
 for(const n of ['duckDb','threshold','low','high'])await check('slider '+n,()=>deck.$eval('#s-'+n,e=>{e.value=e.min==='-12'?6:e.min==='-60'?-30:12;e.dispatchEvent(new Event('input'));}),'settings',d=>Number.isFinite(d[n]));
 await check('fade',()=>deck.click('#fade'),'fade-out',d=>d.seconds===5);
 await check('stop',()=>deck.click('#stop'),'stop');
 await check('MUTE ALL',()=>deck.click('#kill'),'kill');await sleep(300);
 ok('state.killed -> RESUME OUTPUT',/RESUME/.test(await deck.textContent('#kill')));
 await check('resume',()=>deck.click('#kill'),'unkill');
 await deck.click('[data-tab=tools]');await deck.$$eval('details',d=>d.forEach(x=>x.open=true));
 await check('auto-connect toggle',()=>deck.click('#auto-connect'),'auto-connect',d=>d.enabled===false);
 await check('refresh',()=>deck.click('#refresh'),'refresh');
 await check('reconnect mic',()=>deck.click('#reconnect-mic'),'reconnect-microphone');await sleep(500);
 ok('reconnected mic reported',/reconnected/.test(await deck.textContent('#conn-status')),await deck.textContent('#status'));
 await check('disconnect',()=>deck.click('#detach'),'detach');await sleep(300);
 ok('detach restores original mic on sender',await page.evaluate(()=>senderInfo().isMic));
 await check('connect from channel list',()=>deck.click('#channels li button'),'attach',d=>/^\d+:0$/.test(d.id));await sleep(300);
 ok('manual attach swaps track again',!(await page.evaluate(()=>senderInfo().isMic)));
 await check('license apply (bogus token)',async()=>{await deck.fill('#license','abc.def');await deck.click('#license-apply');},'entitlement',d=>d.token==='abc.def'&&/^[a-f0-9]{64}$/.test(d.deviceHash));await sleep(200);
 ok('bogus token rejected in UI',/rejected/.test(await deck.textContent('#plan-status')),await deck.textContent('#plan-status'));
 await deck.click('#license-clear');
 const dl=deck.page().waitForEvent('download',{timeout:3000}).catch(()=>null);await check('diagnostics',()=>deck.click('#diagnostics'),'status');ok('diagnostics download',!!(await dl));
 // Pads: free plan disabled; assign pad; shortcut event path
 await deck.click('[data-tab=pads]');await deck.selectOption('#pads .pad:nth-child(1) select',{index:1});await sleep(200);
 ok('pad assignment saved, play disabled on free',await deck.$eval('#pads .pad button',b=>b.disabled&&/tone/.test(b.textContent)));
 await check('pad-shortcut event (Alt+1 from X page) -> effect',async()=>{await page.click('h1');await page.keyboard.press('Alt+1');},'effect');
 const st=await deck.textContent('#status');ok('engine gate message shown for free pads',/Soundboard requires/.test(st),st);
 await check('Alt+Esc shortcut -> kill',()=>page.keyboard.press('Alt+Escape'),'kill');await deck.click('#kill');
 await deck.fill('#set-name','Set A');await deck.click('#set-save');await sleep(200);ok('soundboard set saved',(await deck.$$('#sets li')).length===1);
 // Stream tab: allowance + share (fake-ui auto-accepts picker)
 await deck.click('[data-tab=stream]');await sleep(300);
 ok('allowance shows 10:00 left',/10:00 of 10:00/.test(await deck.textContent('#allowance')),await deck.textContent('#allowance'));
 await check('share tab',()=>deck.click('#share-tab'),'share-audio',d=>d.scope==='tab');await sleep(3000);
 const L=await page.evaluate(()=>bridgeLog.map(m=>m.type));const shareStatus=await deck.textContent('#share-status')+' | '+await deck.textContent('#status');
 ok('share flow: link-credit + start-shared-audio sent',L.includes('link-credit')&&L.includes('start-shared-audio'),L.join(',')+' :: '+shareStatus);
 await sleep(1500);await check('stop sharing',()=>deck.click('#share-stop'),'stop-shared-audio');await sleep(500);
 const al=await deck.textContent('#allowance');ok('allowance decreased after sharing',!/10:00 of 10:00/.test(al),al);
 // Synthetic engine events -> UI
 await page.evaluate(()=>postMessage({channel:'x-audio-deck:1',from:'engine',type:'fade-complete',data:{}},location.origin));await sleep(200);
 ok('fade-complete event -> status',(await deck.textContent('#status'))==='Fade complete.');
 await page.evaluate(()=>postMessage({channel:'x-audio-deck:1',from:'engine',type:'shared-audio-stopped',data:{reason:'browser-ended'}},location.origin));await sleep(200);
 ok('shared-audio-stopped event -> status',/browser-ended/.test(await deck.textContent('#share-status')));
 // forged reply from page must not be accepted? (page is the legit parent; check foreign origin ignored is by design)
 await check('minimize',()=>deck.click('#minimize'),'visible',d=>d.visible===false);
 // Recorder page renders
 const rec=await ctx.newPage();rec.on('pageerror',e=>console.log('rec err',e.message));rec.on('console',m=>console.log('rec console',m.text()));await rec.goto(`chrome-extension://${extId}/ui/recorder.html`);await rec.setInputFiles('#file','/tmp/e2e/tone.wav');await sleep(500);
 console.log('rec-dbg',await rec.textContent('#rec-status'),await rec.$eval('#save',b=>b.disabled));await rec.fill('#start','0.5');await rec.dispatchEvent('#start','input');await rec.selectOption('#pad','1');await rec.click('#save');await sleep(500);
 ok('recorder trims+saves clip (free 3-slot check)',/Saved|Free plan holds/.test(await rec.textContent('#rec-status')),await rec.textContent('#rec-status'));
 ok('no page errors',errors.length===0,errors.join(' | '));
 ok('no extension console errors',deckErrors.length===0,deckErrors.slice(0,5).join(' | '));

 console.log(results.filter(r=>r[0]==='PASS').length+'/'+results.length+' passed');
 await ctx.close();
})().catch(async e=>{for(const r of results)console.log(r.join('  '));console.error(e);process.exit(1);});
