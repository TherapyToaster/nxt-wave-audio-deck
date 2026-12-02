(() => {
// Use the physical key: Option on macOS can change event.key into a symbol.
function padShortcut(event) {
  if(!event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||event.repeat||event.isComposing)return null;
  if(event.composedPath().some(node=>node?.matches?.('input,select,textarea,[role="textbox"],[role="combobox"],[contenteditable]:not([contenteditable="false"])')))return null;
  if(event.code==='Escape')return 'mute';
  const match=/^(?:Digit|Numpad)([1-8])$/.exec(event.code);
  return match?Number(match[1])-1:null;
}
function forwardPadShortcuts(document,frame,extensionOrigin,channel) {
  const listener=event=>{
    if(!event.isTrusted)return;
    const action=padShortcut(event);if(action===null)return;
    event.preventDefault();event.stopPropagation();
    frame.contentWindow?.postMessage({channel,from:'engine',type:'pad-shortcut',data:{action}},extensionOrigin);
  };
  document.addEventListener('keydown',listener,true);
  return ()=>document.removeEventListener('keydown',listener,true);
}

const positionKey = 'x-audio-deck:window-position:1';
const margin = 12;

function createDock(frameURL, onVisibility) {
  const host = document.createElement('div');
  host.setAttribute('data-audio-deck', '');
  const root = host.attachShadow({mode:'closed'});
  const css = document.createElement('style');
  css.textContent = `
    :host{all:initial!important;position:fixed!important;right:var(--deck-right,16px)!important;bottom:var(--deck-bottom,18px)!important;z-index:2147483647!important;display:flex!important;flex-direction:column!important;align-items:flex-end!important;gap:10px!important;font-family:system-ui!important}
    *{box-sizing:border-box}button{font:700 14px/20px system-ui;border:1px solid #5c4d00;background:#0d0d0d;color:#FFD400;cursor:pointer}
    button:focus-visible{outline:3px solid #FFD400;outline-offset:2px}
    .launcher{display:flex;align-items:center;gap:6px}
    .toggle{padding:14px 20px;border:1px solid #FFD400;border-radius:40px;background:#FFD400;color:#0d0d0d;box-shadow:0 8px 30px #0006}
    .grip{touch-action:none;user-select:none;cursor:grab}.grip:active{cursor:grabbing}
    .launcher .grip{height:44px;width:44px;border-radius:50%;font-size:22px;box-shadow:0 8px 30px #0006}
    .panel{display:flex;flex-direction:column;width:min(400px,var(--deck-width,calc(100vw - 24px)));height:min(680px,var(--deck-height,calc(100dvh - 88px)));border:1px solid #5c4d00;border-radius:14px;background:#0d0d0d;box-shadow:0 16px 80px #0009;overflow:hidden}
    .panel[hidden]{display:none}.bar{display:flex;align-items:center;gap:6px;padding:4px 8px;border-bottom:1px solid #5c4d00}
    .bar .grip{flex:1;text-align:left;padding:6px 8px;border:0;border-radius:8px}.reset{padding:6px 8px;border-radius:8px;font-size:12px}
    iframe{display:block;flex:1;width:100%;min-height:0;border:0;background:#0d0d0d}
    :host([data-moving]) iframe{pointer-events:none}
    @media(max-width:480px){.panel{border-radius:12px}}
  `;
  const panel = document.createElement('section');panel.className='panel';panel.hidden=true;
  const bar = document.createElement('div');bar.className='bar';
  const panelGrip = document.createElement('button');panelGrip.type='button';panelGrip.className='grip';panelGrip.textContent='↕ Move deck';
  const reset = document.createElement('button');reset.type='button';reset.className='reset';reset.textContent='Reset position';
  const frame = document.createElement('iframe');frame.src=frameURL;frame.title='X Audio Deck';frame.allow='autoplay';
  const launcher = document.createElement('div');launcher.className='launcher';
  const launcherGrip = document.createElement('button');launcherGrip.type='button';launcherGrip.className='grip';launcherGrip.textContent='↕';
  const toggle = document.createElement('button');toggle.type='button';toggle.className='toggle';toggle.textContent='Audio Deck';toggle.setAttribute('aria-expanded','false');
  for(const grip of [panelGrip,launcherGrip]) {
    grip.setAttribute('aria-label','Move Audio Deck');
    grip.title='Drag to move. Arrow keys move; Shift moves farther; Home resets position.';
  }
  bar.append(panelGrip,reset);panel.append(bar,frame);launcher.append(launcherGrip,toggle);root.append(css,panel,launcher);
  // Only window placement is stored in the current X site's storage. Audio and
  // all existing library preferences remain in the extension's own database.
  const validPosition = value => value && Number.isFinite(value.right) && Number.isFinite(value.bottom) && value.right>=0 && value.bottom>=0;
  let position = null, opened = false, drag = null;
  try {const saved=JSON.parse(localStorage.getItem(positionKey));if(validPosition(saved))position={right:saved.right,bottom:saved.bottom};}catch {}
  document.documentElement.append(host);

  function viewport() {
    const visual=window.visualViewport;
    return {left:visual?.offsetLeft || 0,top:visual?.offsetTop || 0,width:visual?.width || innerWidth,height:visual?.height || innerHeight};
  }
  function place() {
    const view=viewport();
    host.style.setProperty('--deck-width',Math.max(1,view.width-24)+'px');host.style.setProperty('--deck-height',Math.max(1,view.height-88)+'px');
    const box=host.getBoundingClientRect();
    const requested=position || {right:innerWidth<=480?12:16,bottom:18};
    // Offset from the layout viewport's right/bottom edges; clamp against the
    // visible viewport as well, including a phone keyboard or pinch zoom.
    const maxLeft=Math.max(view.left+margin,view.left+view.width-box.width-margin);
    const maxTop=Math.max(view.top+margin,view.top+view.height-box.height-margin);
    const left=Math.min(maxLeft,Math.max(view.left+margin,innerWidth-box.width-requested.right));
    const top=Math.min(maxTop,Math.max(view.top+margin,innerHeight-box.height-requested.bottom));
    const actual={right:innerWidth-left-box.width,bottom:innerHeight-top-box.height};
    host.style.setProperty('--deck-right',actual.right+'px');host.style.setProperty('--deck-bottom',actual.bottom+'px');
    return actual;
  }
  function save() {
    try {if(position)localStorage.setItem(positionKey,JSON.stringify(position));else localStorage.removeItem(positionKey);reset.title='Restore the default bottom-right position.';}
    catch {reset.title='This browser blocked saving the deck position. It will last until this tab reloads.';}
  }
  function resetPosition() {position=null;place();save();}
  function open(value) {
    opened=value;panel.hidden=!value;toggle.setAttribute('aria-expanded',String(value));place();onVisibility(value);
  }
  function finishDrag(cancelled=false) {
    if(!drag)return;
    const previous=drag;drag=null;host.removeAttribute('data-moving');
    if(previous.grip.hasPointerCapture(previous.id))previous.grip.releasePointerCapture(previous.id);
    if(cancelled){position=previous.position;place();}
    else if(previous.moved){position=place();save();}
  }
  for(const grip of [panelGrip,launcherGrip]) {
    grip.addEventListener('pointerdown',event=>{
      if(!event.isPrimary || event.button!==0 || drag)return;
      grip.focus({preventScroll:true});
      drag={id:event.pointerId,grip,x:event.clientX,y:event.clientY,origin:place(),position:position?{...position}:null,moved:false};
      grip.setPointerCapture(event.pointerId);event.preventDefault();host.setAttribute('data-moving','');
    });
    grip.addEventListener('pointermove',event=>{
      if(!drag || event.pointerId!==drag.id)return;
      const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
      if(!drag.moved && Math.hypot(dx,dy)<3)return;
      drag.moved=true;position={right:drag.origin.right-dx,bottom:drag.origin.bottom-dy};position=place();
    });
    grip.addEventListener('pointerup',event=>{if(drag?.id===event.pointerId)finishDrag();});
    grip.addEventListener('pointercancel',event=>{if(drag?.id===event.pointerId)finishDrag(true);});
    grip.addEventListener('lostpointercapture',event=>{if(drag?.id===event.pointerId)finishDrag();});
    grip.addEventListener('keydown',event=>{
      if(event.key==='Escape' && drag){event.preventDefault();event.stopPropagation();finishDrag(true);return;}
      if(event.altKey || event.ctrlKey || event.metaKey || drag)return;
      if(event.key==='Home'){event.preventDefault();resetPosition();return;}
      const step=event.shiftKey?40:10;
      const delta={ArrowLeft:[step,0],ArrowRight:[-step,0],ArrowUp:[0,step],ArrowDown:[0,-step]}[event.key];
      if(!delta)return;
      event.preventDefault();event.stopPropagation();const current=place();position={right:current.right+delta[0],bottom:current.bottom+delta[1]};position=place();save();
    });
  }
  toggle.addEventListener('click',()=>open(!opened));reset.addEventListener('click',resetPosition);
  const resize=()=>{finishDrag(true);place();};
  window.addEventListener('resize',resize);window.visualViewport?.addEventListener('resize',resize);window.visualViewport?.addEventListener('scroll',resize);
  window.addEventListener('blur',()=>finishDrag());document.addEventListener('visibilitychange',()=>{if(document.hidden)finishDrag();});
  const observer=new ResizeObserver(()=>place());observer.observe(host);
  place();
  return {host,frame,toggle,panel,panelGrip,launcherGrip,reset,open};
}

(() => {
  'use strict';
  const api = globalThis.browser || globalThis.chrome;
  const channel = 'x-audio-deck:1';
  const dock = createDock(api.runtime.getURL('ui/deck.html')+'?parentOrigin='+encodeURIComponent(location.origin), value => {
    window.postMessage({channel,from:'bridge',type:'visible',data:{visible:value}},location.origin);
    if (value) window.postMessage({channel,from:'bridge',type:'activate',id:'toolbar'},location.origin);
  });
  const {frame,toggle,open} = dock;
  const extensionOrigin = new URL(frame.src).origin;
  forwardPadShortcuts(document,frame,extensionOrigin,channel);
  window.addEventListener('message',event => {
    const message = event.data;
    if(message?.channel !== channel) return;
    // Only the extension iframe can issue commands. No privileged APIs are exposed to X.
    if(event.source === frame.contentWindow && event.origin === extensionOrigin && message.from === 'ui') {
      if(message.type === 'close') {open(false); toggle.focus(); frame.contentWindow.postMessage({channel,from:'engine',type:'reply',data:{id:message.id}},extensionOrigin);return;}
      if(message.type==='reload-page'){window.postMessage({channel,from:'bridge',type:'kill'},location.origin);frame.contentWindow.postMessage({channel,from:'engine',type:'reply',data:{id:message.id}},extensionOrigin);setTimeout(()=>location.reload(),100);return;}
      window.postMessage({...message,from:'bridge'},location.origin);
    } else if(event.source === window && event.origin === location.origin && message.from === 'engine') {
      frame.contentWindow?.postMessage(message,extensionOrigin);
    }
  });
  api.runtime.onMessage.addListener(message => {if(message?.type === 'toggle-deck') open(toggle.getAttribute('aria-expanded')!=='true');});
})();

})();
