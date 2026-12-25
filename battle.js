/* Fudge Fleet (a Battleship-style game) for two players on their own devices, live over sync.
   Loaded on demand by index.html. Exposes window.EPBattle = {open(opts), watch(opts)}.
   opts (both): {
     me: {who, name},                      who = this device's role id
     people: [{who, name, kid}],           everyone in the family (including me)
     api: {create(id,data), update(id,fields), sub(id,cb) -> unsub, subActive(cb) -> unsub},
     friends (optional, Brownie Points): {uid, create, update, sub, get(id)} on a shared matches collection, for playing
       a kid in another family with a 4-picture code (no texting, no reading needed).
   }
   open() also takes: battle (id to resume), canStart() -> '' or a reason, time: {left(), spend(sec), flush()} or null,
                      onWin(oppName), onClose().
   watch() also takes: onOpen(id, game), allowed() -> bool. The banner also shows Fudge Pong invites (docs with game:'pong'
   share the collection), and onOpen gets 'pong' for those.
   Battle doc: {a:{who,name}, b:{who,name}, status:'invite'|'setup'|'play'|'done'|'ended', ships:{a,b}, ready:{a,b},
                shots:{a:{idx:ts}, b:{idx:ts}}, turn, winner, last, endedBy, ts, updated} */
(function(){
'use strict';
const N = 8, FLEET = [['Mega Brownie',4],['Fudge Cruiser',3],['Choco Sub',3],['Little Bite',2]];
const STALE = 6*3600e3;
/* A brownie ship: a white boat (outlined like Fudge's gloves and sneakers) carrying one crackly brownie per square. */
function shipSVG(L, v){
  const W = L*100, B = (x) => `<g transform="translate(${x} 22)"><rect width="56" height="56" rx="5" fill="#8b3b1d"/>
    <path d="M0 18 L0 5 Q0 0 5 0 H51 Q56 0 56 5 V18 L44 14 L33 19 L21 13 L10 18 Z" fill="#c4643a"/>
    <path d="M14 6 L24 9 M34 5 L44 8 M26 13 L30 16" stroke="#e79a6c" stroke-width="3" stroke-linecap="round" fill="none"/>
    <circle cx="14" cy="34" r="3.5" fill="#5c2410"/><circle cx="38" cy="30" r="3" fill="#5c2410"/><circle cx="27" cy="45" r="3.5" fill="#5c2410"/><circle cx="45" cy="46" r="2.8" fill="#5c2410"/>
    <rect width="56" height="56" rx="5" fill="none" stroke="#2a0f06" stroke-width="4"/></g>`;
  let g = `<path d="M10 6 H${W-62} Q${W-22} 8 ${W-3} 50 Q${W-22} 92 ${W-62} 94 H10 Q4 94 4 86 V14 Q4 6 10 6 Z" fill="#fff8ee" stroke="#2a0f06" stroke-width="6" stroke-linejoin="round"/>
    <path d="M10 13 H${W-62} Q${W-30} 15 ${W-14} 46" fill="none" stroke="#e8577f" stroke-width="5" stroke-linecap="round"/>`;
  for(let i = 0; i < L; i++) g += B(i*100 + 14 - (i===L-1 ? 14 : 0));
  return v ? `<svg viewBox="0 0 100 ${W}" preserveAspectRatio="none" aria-hidden="true"><g transform="rotate(90) translate(0 -100)">${g}</g></svg>`
           : `<svg viewBox="0 0 ${W} 100" preserveAspectRatio="none" aria-hidden="true">${g}</svg>`;
}
const esc = s => String(s==null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2,7);
/* Friend codes: 4 pictures from these 16, easy for kids to say out loud to each other. A code lives 15–30 minutes. */
const PICS = [['🐶','dog'],['🐱','cat'],['🐸','frog'],['🦄','unicorn'],['🍕','pizza'],['🍦','ice cream'],['🍎','apple'],['🍌','banana'],
  ['🚀','rocket'],['🚗','car'],['⚽','ball'],['🎈','balloon'],['⭐','star'],['🌈','rainbow'],['🌙','moon'],['🌸','flower']];
const SLOT = 15*60*1000, slotNow = () => Math.floor(Date.now()/SLOT);
const codeStr = ix => ix.map(i => 'abcdefghijklmnop'[i]).join('');
const codePics = c => [...c].map(ch => PICS['abcdefghijklmnop'.indexOf(ch)]);
const sideOf = (d, who) => d && d.a && d.a.who===who ? 'a' : d && d.b && d.b.who===who ? 'b' : null;
const other = s => s==='a' ? 'b' : 'a';

function placeFleet(){
  for(let tries = 0; tries < 500; tries++){
    const used = new Set(), near = new Set(), out = {};
    let ok = true;
    FLEET.forEach(([, len], i) => {
      if(!ok) return;
      for(let t = 0; t < 200; t++){
        const h = Math.random() < .5, r = Math.floor(Math.random()*(h ? N : N-len+1)), c = Math.floor(Math.random()*(h ? N-len+1 : N));
        const cells = Array.from({length:len}, (_, k) => h ? r*N + c + k : (r+k)*N + c);
        if(cells.some(x => near.has(x))) continue;
        cells.forEach(x => { used.add(x); const R = Math.floor(x/N), C = x%N; for(let dr=-1;dr<=1;dr++) for(let dc=-1;dc<=1;dc++){ const rr=R+dr, cc=C+dc; if(rr>=0&&rr<N&&cc>=0&&cc<N) near.add(rr*N+cc); } });
        out['s'+i] = cells; return;
      }
      ok = false;
    });
    if(ok) return out;
  }
  return null;
}
const shipCells = ships => new Set(Object.values(ships || {}).flat());
const shipAt = (ships, idx) => { for(const k in ships||{}) if(ships[k].includes(idx)) return k; return null; };
const sunkShips = (ships, shots) => Object.keys(ships||{}).filter(k => ships[k].every(x => shots && shots[x]));

/* ---------------- sound ----------------
   Original effects made in code: a falling whistle when a shot is fired, then a splash (miss) or a boom (hit),
   a sinking gurgle for a sunk ship, and a short tune at the end. The result is also called out loud with the
   device's own voice ("Hit!", "Miss", "You sank Dad's Little Bite!"). Shares the arcade's sound on/off setting. */
const AU = {ctx:null, muted:false, nb:null};
try{ AU.muted = localStorage.getItem('ep_mute')==='1'; }catch(e){}
/* One shared sound engine for the whole app (arcade and Fudge Fleet use the same one: iPhone and iPad get
   confused by several). If iOS leaves it stuck (after a phone call, another app's sound or spoken words), the
   next tap throws it away and starts a fresh one. Returns the context, or null if sound isn't available. */
function sharedAudio(){
  const A = window.AudioContext || window.webkitAudioContext; if(!A) return null;
  let c = window.__epAC;
  if(c && (c.state==='closed' || (c.state!=='running' && window.__epACstuck))){ try{ c.close(); }catch(e){} c = null; }
  if(!c){ c = window.__epAC = new A(); window.__epACstuck = false; }
  if(c.state !== 'running'){
    const r = c.resume(); if(r && r.then) r.then(() => { window.__epACstuck = false; }, () => { window.__epACstuck = true; });
    setTimeout(() => { if(c.state !== 'running') window.__epACstuck = true; }, 500);
  }
  return c;
}
function auInit(){   /* call inside a tap: unlocks sound and speech on iPhone and iPad */
  try{
    if(navigator.audioSession){ try{ navigator.audioSession.type = 'playback'; }catch(e){} }
    const ctx = sharedAudio(); if(!ctx) return;
    if(AU.ctx !== ctx){ AU.ctx = ctx; AU.out = ctx.createGain(); AU.out.gain.value = 1.6; AU.out.connect(ctx.destination); AU.nb = null; }
  }catch(e){}
}
function osc(type, f0, f1, t, d, vol){
  const o = AU.ctx.createOscillator(), g = AU.ctx.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); if(f1) o.frequency.exponentialRampToValueAtTime(f1, t+d);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t+.01); g.gain.exponentialRampToValueAtTime(.001, t+d); o.connect(g); g.connect(AU.out); o.start(t); o.stop(t+d+.05);
}
function hiss(t, d, vol, type, f0, f1){
  const x = AU.ctx;
  if(!AU.nb){ AU.nb = x.createBuffer(1, x.sampleRate*2, x.sampleRate); const ch = AU.nb.getChannelData(0); for(let i=0;i<ch.length;i++) ch[i] = Math.random()*2-1; }
  const s = x.createBufferSource(), f = x.createBiquadFilter(), g = x.createGain(); s.buffer = AU.nb; f.type = type; f.frequency.setValueAtTime(f0, t); if(f1) f.frequency.exponentialRampToValueAtTime(f1, t+d);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t+d); s.connect(f); f.connect(g); g.connect(AU.out); s.start(t); s.stop(t+d+.05);
}
function say(text, delay){
  if(AU.muted || !window.speechSynthesis) return;
  setTimeout(() => { try{ speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.rate = 1.05; u.pitch = 1.15; u.onend = u.onerror = () => { const c = window.__epAC; if(c && c.state!=='running'){ const r = c.resume(); if(r && r.catch) r.catch(() => {}); } }; speechSynthesis.speak(u); }catch(e){} }, (delay||0)*1000);
}
const SND = {
  shot(kind){   /* kind: 'miss' | 'hit' | 'sunk' */
    if(AU.muted || !AU.ctx) return;
    try{
      const t = AU.ctx.currentTime + .02;
      osc('sine', 1500, 380, t, .55, .07);                               /* incoming whistle */
      const b = t + .55;
      if(kind==='miss'){ hiss(b, .7, .5, 'lowpass', 2400, 300); osc('sine', 300, 120, b, .3, .12); }   /* splash */
      else { hiss(b, .9, .9, 'lowpass', 1800, 120); osc('sawtooth', 120, 40, b, .6, .18); osc('square', 70, 35, b, .5, .12); }   /* boom */
      if(kind==='sunk') for(let i = 0; i < 5; i++) osc('sine', 520 - i*70, 260 - i*35, b + .55 + i*.13, .12, .08);   /* sinking gurgle */
    }catch(e){}
  },
  end(won){
    if(AU.muted || !AU.ctx) return;
    try{ const t = AU.ctx.currentTime + .05, notes = won ? [523,659,784,1047,784,1047] : [392,349,311,262];
      notes.forEach((f, i) => osc(won ? 'square' : 'triangle', f, 0, t + i*(won ? .12 : .22), won ? .16 : .3, won ? .06 : .1)); }catch(e){}
  }
};

const CSS = `
#ep-bs{position:fixed;inset:0;z-index:60;background:#0b0d1c;color:#fff;display:flex;flex-direction:column;font:500 16px/1.3 Fredoka,ui-rounded,system-ui,sans-serif;
  padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);user-select:none;-webkit-user-select:none;overflow:auto}
#ep-bs,#ep-bs *{box-sizing:border-box}
#ep-bs button{font:inherit;color:inherit;border:0;cursor:pointer}
#ep-bs .bs-bar{display:flex;align-items:center;gap:10px;padding:8px 10px}
#ep-bs .bs-x{background:#22264a;border-radius:10px;min-height:42px;min-width:44px;font-weight:600}
#ep-bs .bs-t{font-weight:700;font-size:19px;flex:1}
#ep-bs .bs-body{flex:1;display:flex;flex-direction:column;align-items:center;padding:6px 14px 18px;gap:12px;width:100%;max-width:560px;margin:0 auto}
#ep-bs h2{margin:4px 0 0;font-size:24px;text-align:center;color:#fff}
#ep-bs p{margin:0;color:#b9bde6;text-align:center}
#ep-bs .bs-btn{display:block;width:100%;min-height:50px;border-radius:999px;font-weight:600;font-size:17px;background:#22264a}
#ep-bs .bs-btn.gold{background:#ffc93c;color:#231c4f}
#ep-bs .bs-list{width:100%;display:grid;gap:8px}
#ep-bs .bs-who{display:flex;align-items:center;gap:12px;background:#171a36;border-radius:16px;padding:14px 16px;font-weight:600;font-size:18px;text-align:left}
#ep-bs .bs-who span{margin-left:auto;color:#ffc93c;font-size:15px}
#ep-bs .bs-who[disabled]{opacity:.45}
#ep-bs .bs-grid{display:grid;grid-template-columns:repeat(${N},minmax(0,1fr));grid-template-rows:repeat(${N},minmax(0,1fr));gap:3px;position:relative;width:min(92vw,420px);aspect-ratio:1;background:#0e2a52;padding:4px;border-radius:12px}
#ep-bs .bs-grid.small{width:min(50vw,210px);gap:2px;padding:3px;border-radius:9px}
#ep-bs .bs-c{background:#15457f;border-radius:5px;display:flex;align-items:center;justify-content:center;font-size:clamp(12px,4.6vmin,24px);line-height:1;padding:0;aspect-ratio:1}
#ep-bs .small .bs-c{border-radius:3px;font-size:clamp(9px,2.6vmin,14px)}
#ep-bs .bs-c{position:relative;z-index:2;min-width:0;min-height:0}
#ep-bs .bs-c.under{background:transparent}
#ep-bs .bs-ship{z-index:1;pointer-events:none;position:relative;min-width:0;min-height:0;filter:drop-shadow(0 2px 0 rgba(0,0,0,.35))}
#ep-bs .bs-ship svg{position:absolute;inset:0;width:100%;height:100%;display:block}
#ep-bs .bs-ship.sel{filter:drop-shadow(0 0 4px #ffd23f) drop-shadow(0 0 2px #ffd23f)}
#ep-bs .bs-tip{color:#ffd23f;margin:4px 0}
#ep-bs .bs-h2{margin-top:22px}
#ep-bs .bs-code{display:flex;justify-content:center;gap:10px;margin:10px auto 14px;background:none;border:0;padding:0}
#ep-bs .bs-code span{width:64px;height:64px;border-radius:16px;background:#22264a;display:grid;place-items:center;font-size:40px}
#ep-bs .bs-code.big span{width:76px;height:76px;font-size:50px;background:#2c3160;box-shadow:0 0 0 2px #ffd23f inset}
#ep-bs .bs-pad{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;max-width:360px;margin:0 auto 14px}
#ep-bs .bs-pad button{height:72px;border-radius:16px;background:#22264a;font-size:40px}
#ep-bs .bs-pad button:active{background:#3a4080}
#ep-bs button.bs-c{cursor:pointer}
#ep-bs .bs-snd{margin-left:auto;background:#22264a;border-radius:10px;min-height:42px;min-width:44px}
#ep-bs .bs-ship.gone{filter:grayscale(.6) brightness(.55)}
#ep-bs .bs-c.hit.under,#ep-bs .bs-c.sunk.under{background:transparent}
#ep-bs .bs-c.hit.under::after,#ep-bs .bs-c.sunk.under::after{content:'';width:46%;height:46%;border-radius:50%;background:#ff6b3d;box-shadow:0 0 0 2px #fff,0 0 8px #ff6b3d}
#ep-bs .bs-c.sunk.under::after{background:#ff3b30;opacity:.85}
#ep-bs .bs-c.miss::after{content:'';width:22%;height:22%;border-radius:50%;background:#d9e4ff}
#ep-bs .bs-c.hit{background:#ff6b3d}
#ep-bs .bs-c.sunk{background:#7a1f12}
#ep-bs .bs-c.last{box-shadow:0 0 0 3px #ffc93c inset}
#ep-bs .bs-grid.aim .bs-c:not(.hit):not(.miss):not(.sunk):not(.under){background:#1b5aa3}
#ep-bs .bs-grid.aim .bs-c:not(.hit):not(.miss):not(.sunk):active{background:#ffc93c}
#ep-bs .bs-turn{font-weight:700;font-size:20px;padding:8px 18px;border-radius:999px;background:#22264a}
#ep-bs .bs-turn.me{background:#ffc93c;color:#231c4f}
#ep-bs .bs-note{min-height:22px;font-weight:600;color:#ffc93c;text-align:center}
#ep-bs .bs-lab{font-size:14px;color:#8f95c8;font-weight:600}
#ep-bs .bs-fleet{display:flex;flex-wrap:wrap;gap:6px;justify-content:center;font-size:13px}
#ep-bs .bs-fleet span{background:#171a36;border-radius:999px;padding:3px 10px}
#ep-bs .bs-fleet span.gone{text-decoration:line-through;opacity:.5}
#ep-bs .bs-big{font-size:56px;line-height:1}
#ep-bs .bs-boards{display:flex;flex-direction:column;align-items:center;gap:12px;width:100%}
#ep-bs .bs-board{display:flex;flex-direction:column;align-items:center;gap:6px}
#ep-bs .bs-setup{display:flex;flex-direction:column;align-items:center;gap:12px;width:100%}
#ep-bs .bs-side{display:flex;flex-direction:column;gap:10px;width:100%;align-items:center}
#bs-banner{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:55;background:#231c4f;color:#fff;border-radius:18px;padding:12px 14px;display:flex;align-items:center;gap:10px;
  box-shadow:0 10px 30px rgba(0,0,0,.3);font:500 15px/1.3 system-ui,sans-serif;max-width:520px;margin:0 auto}
#bs-banner[hidden]{display:none}
#bs-banner b{font-weight:700}
#bs-banner .t{flex:1}
#bs-banner button{border:0;border-radius:999px;padding:9px 14px;font:600 15px system-ui,sans-serif;cursor:pointer;background:#3a3470;color:#fff}
#bs-banner button.go{background:#ffc93c;color:#231c4f}
body.adult #bs-banner{background:#1f1a17}
@media (orientation:landscape) and (min-aspect-ratio:5/4){
  #ep-bs .bs-bar{padding:4px 10px}
  #ep-bs .bs-x{min-height:36px}
  #ep-bs .bs-body{max-width:none;padding:2px 14px 10px;gap:8px}
  #ep-bs .bs-big{font-size:36px}
  #ep-bs .bs-boards{flex-direction:row;align-items:flex-start;justify-content:center;gap:clamp(12px,3vw,36px);width:100%}
  #ep-bs .bs-grid{width:min(50vw,calc(100dvh - 192px),560px)}
  #ep-bs .bs-grid.small{width:min(32vw,calc(100dvh - 200px),360px)}
  #ep-bs .bs-note{min-height:0}
  #ep-bs .bs-setup{flex-direction:row;align-items:center;justify-content:center;gap:24px;width:100%}
  #ep-bs .bs-setup .bs-grid{width:min(55vw,calc(100dvh - 90px),520px)}
  #ep-bs .bs-side{max-width:320px}
}
}`;
let styled = false;
const style = () => { if(styled) return; const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st); styled = true; };

let cur = null;
function open(opts){
  style();
  if(cur) cur.close(true);
  const root = document.createElement('div'); root.id = 'ep-bs';
  root.innerHTML = `<div class="bs-bar"><button class="bs-x" type="button" aria-label="Close">✕</button><div class="bs-t">Fudge Fleet</div><button class="bs-snd" type="button"></button></div><div class="bs-body"></div>`;
  document.body.appendChild(root);
  const body = root.querySelector('.bs-body'), me = opts.me;
  let api = opts.api, entering = null, codeMsg = '';   /* api switches to opts.friends for a game with another family */
  const myWho = () => api===opts.api ? me.who : me.who + '@' + opts.friends.uid;
  let promoting = false, id = opts.battle || null, d = null, unsub = null, closed = false, note = '', spendT = 0, lastSeenShot = '', heardShot = '', placing = null, busy = false;
  const S = () => sideOf(d, myWho());
  const sndB = root.querySelector('.bs-snd'), paintSnd = () => { sndB.textContent = AU.muted ? '🔇' : '🔊'; sndB.setAttribute('aria-label', AU.muted ? 'Sound off' : 'Sound on'); };
  paintSnd();
  sndB.onclick = () => { AU.muted = !AU.muted; try{ localStorage.setItem('ep_mute', AU.muted ? '1' : '0'); }catch(e){} if(AU.muted && window.speechSynthesis) speechSynthesis.cancel(); paintSnd(); };
  root.addEventListener('pointerdown', auInit, true);
  let primed = false, sel = null, tip = '';

  const close = silent => { if(closed) return; closed = true; if(unsub) unsub(); clearInterval(spendT); if(opts.time) opts.time.flush(); root.remove(); cur = null; if(!silent && opts.onClose) opts.onClose(); };
  root.querySelector('.bs-x').onclick = () => {
    if(d && (d.status==='setup' || d.status==='play') && !confirm('Leave this game? It ends Fudge Fleet for both players and nobody gets points.')) return;
    if(d && id){
      const st = d.status, s = S();
      if((st==='invite' || st==='wait') && s==='a') api.update(id, {status:'ended', endedBy:myWho(), updated:Date.now()});
      else if(st==='setup' || st==='play') api.update(id, {status:'ended', endedBy:myWho(), updated:Date.now()});
    }
    close();
  };

  function watchBattle(bid){
    id = bid; if(unsub) unsub();
    unsub = api.sub(bid, doc => { d = doc; step(); });
  }
  function step(){
    if(closed) return;
    if(!d){ return paint(`<h2>Game not found</h2><p>It may have ended.</p><button class="bs-btn" data-a="close">Back</button>`); }
    const s = S();
    if(d.status==='setup' && d.ready && d.ready.a && d.ready.b && s==='a' && !promoting){
      promoting = true; api.update(id, {status:'play', turn: Math.random() < .5 ? 'a' : 'b', updated:Date.now()}).catch(() => { promoting = false; });
    }
    if(opts.time && d.status!=='play') opts.time.flush();
    if(opts.time && !spendT) spendT = setInterval(() => { if(d && d.status==='play' && !document.hidden) opts.time.spend(1); }, 1000);
    if(d.status==='play' || d.status==='done'){
      const l = d.last;
      const key = l ? l.by + ':' + l.idx : '';
      if(!primed){ primed = true; lastSeenShot = key; }   /* opening a game already going: don't replay the last shot */
      if(key && key!==lastSeenShot){
        const heard = l.by===s && heardShot===key;   /* already announced in the tap */
        lastSeenShot = key;
        const mine = l.by===s, oppName = d[other(s)].name;
        note = mine ? (l.sunk ? `You sank ${oppName}’s ${l.sunk}!` : l.hit ? 'Hit! 💥' : 'Miss.')
                    : (l.sunk ? `${oppName} sank your ${l.sunk}.` : l.hit ? `${oppName} hit your ship!` : `${oppName} missed.`);
        if(navigator.vibrate && !mine && l.hit) try{ navigator.vibrate(120); }catch(e){}
        if(!heard) announce(mine, l, d.status==='done' && d.winner===s, d.status==='done', oppName);
      }
    }
    render();
  }
  /* sound + spoken result of a shot; your own shots are announced right in the tap (iOS only lets speech start from a tap) */
  function announce(mine, l, won, done, oppName){
    SND.shot(l.sunk ? 'sunk' : l.hit ? 'hit' : 'miss');
    say(done ? (won ? `You sank ${oppName}’s ${l.sunk}! You win!` : `${oppName} sank your ${l.sunk}. ${oppName} wins.`)
             : mine ? (l.sunk ? `You sank ${oppName}’s ${l.sunk}!` : l.hit ? 'Hit!' : 'Miss.')
                    : (l.sunk ? `${oppName} sank your ${l.sunk}!` : l.hit ? `${oppName} hit your ship!` : `${oppName} missed.`), .75);
    if(done) setTimeout(() => SND.end(won), 1700);
  }
  function paint(html, cls){ body.className = 'bs-body' + (cls ? ' '+cls : ''); body.innerHTML = html; }

  /* Board: water cells (taps, hits, misses) on top of brownie ships drawn as bars spanning their cells.
     Your own board shows every ship; the other board shows a ship only once it's sunk. */
  function grid(kind, ships, shots, lastIdx, aim, place){
    const own = kind.startsWith('own'), small = kind==='own', sunkK = new Set(sunkShips(ships, shots));
    const showK = Object.keys(ships || {}).filter(k => own || sunkK.has(k));
    const under = new Set(showK.flatMap(k => ships[k])), cells = shipCells(ships);
    let h = `<div class="bs-grid${small ? ' small' : ''}${aim ? ' aim' : ''}" role="grid">`;
    for(const k of showK){
      const c = [...ships[k]].sort((x,y) => x-y), v = c.length > 1 && c[1]-c[0]===N, r = Math.floor(c[0]/N)+1, col = c[0]%N+1;
      const area = v ? `grid-row:${r}/span ${c.length};grid-column:${col}` : `grid-row:${r};grid-column:${col}/span ${c.length}`;
      h += `<div class="bs-ship${v ? ' v' : ''}${sunkK.has(k) ? ' gone' : ''}${place && sel===k ? ' sel' : ''}" style="${area}">${shipSVG(c.length, v)}</div>`;
    }
    for(let i = 0; i < N*N; i++){
      const shot = shots && shots[i], isShip = cells.has(i), pos = `grid-row:${Math.floor(i/N)+1};grid-column:${i%N+1}`;
      let c = 'bs-c';
      if(under.has(i)) c += ' under';
      if(shot) c += sunkK.size && under.has(i) && !own ? ' sunk' : isShip ? ' hit' : ' miss';
      if(i===lastIdx) c += ' last';
      h += place ? `<button type="button" class="${c}" style="${pos}" data-place="${i}" aria-label="Row ${Math.floor(i/N)+1}, column ${i%N+1}${isShip ? ', ' + FLEET[+shipAt(ships, i).slice(1)][0] : ''}"></button>`
         : aim && !shot ? `<button type="button" class="${c}" style="${pos}" data-fire="${i}" aria-label="Row ${Math.floor(i/N)+1}, column ${i%N+1}"></button>` : `<div class="${c}" style="${pos}"></div>`;
    }
    return h + '</div>';
  }
  const fleetList = (ships, shots) => { const gone = new Set(sunkShips(ships, shots)); return `<div class="bs-fleet">${FLEET.map(([n,l],i) => `<span class="${gone.has('s'+i) ? 'gone' : ''}">${n} (${l})</span>`).join('')}</div>`; };

  function render(){
    if(!id) return lobby();
    if(!d) return paint('<p>Loading…</p>');
    const s = S(), o = s && other(s), opp = o ? d[o] : null;
    if(!s) return paint(`<h2>This game is between ${esc(d.a.name)} and ${esc(d.b.name)}</h2><button class="bs-btn" data-a="close">Back</button>`);
    if(d.status==='wait'){
      if(Date.now() > d.expires) return paint(`<div class="bs-big">⌛</div><h2>This code ran out</h2><button class="bs-btn gold" data-a="fmake">Make a new code</button><button class="bs-btn" data-a="cancel">Back</button>`);
      return paint(`<div class="bs-big">⚓</div><h2>Your picture code</h2>
        <button type="button" class="bs-code big" data-a="sayCode" aria-label="Hear the code">${codePics(d.code).map(p => `<span>${p[0]}</span>`).join('')}</button>
        <p>Tell your friend these 4 pictures. On their iPad they tap Fudge Fleet, then <b>Join a friend’s game</b>, and tap the same pictures. Tap the pictures to hear them.</p>
        <p class="bs-lab">Waiting for your friend…</p><button class="bs-btn" data-a="cancel">Cancel</button>`);
    }
    if(d.status==='invite'){
      if(s==='a') return paint(`<div class="bs-big">⚓</div><h2>Waiting for ${esc(opp.name)}</h2><p>${esc(opp.name)} gets an invite on their phone or iPad. Open the app there and tap Play.</p><button class="bs-btn" data-a="cancel">Cancel invite</button>`);
      return paint(`<div class="bs-big">⚓</div><h2>${esc(opp.name)} wants to play Fudge Fleet</h2><button class="bs-btn gold" data-a="accept">Play</button><button class="bs-btn" data-a="decline">No thanks</button>`);
    }
    if(d.status==='ended'){
      const by = d.endedBy===myWho() ? 'You' : (d.a.who===d.endedBy ? d.a.name : d.b.name);
      return paint(`<div class="bs-big">⚓</div><h2>Game over</h2><p>${esc(by)} ended the game${d.endedReason ? ' ('+esc(d.endedReason)+')' : ''}. No points this time.</p><button class="bs-btn gold" data-a="close">Back</button>`);
    }
    if(d.status==='setup'){
      const ready = d.ready && d.ready[s];
      if(!ready){
        placing = placing || placeFleet();
        return paint(`<div class="bs-setup">${grid('own-big', placing, {}, -1, false, true)}<div class="bs-side"><h2>Place your brownie fleet</h2><p>${sel ? `Tap the water to move your ${FLEET[+sel.slice(1)][0]}. Tap it again to turn it.` : `Tap a ship, then tap the water to move it. Or tap Shuffle.`} ${esc(opp.name)} can’t see them.</p>${tip ? `<p class="bs-tip">${esc(tip)}</p>` : ''}
          ${fleetList(placing, {})}
          <button class="bs-btn" data-a="shuffle">Shuffle</button><button class="bs-btn gold" data-a="ready">Ready</button></div></div>`, '');
      }
      return paint(`<h2>Ready!</h2><p>Waiting for ${esc(opp.name)} to place their ships…</p>${grid('own', d.ships[s], {}, -1, false)}`);
    }
    if(d.status==='play' || d.status==='done'){
      const myShots = (d.shots && d.shots[s]) || {}, theirShots = (d.shots && d.shots[o]) || {};
      const myTurn = d.status==='play' && d.turn===s;
      const last = d.last || {};
      const top = d.status==='done'
        ? (d.winner===s ? `<div class="bs-big">🏆</div><h2>You won!</h2>${d.prize && d.prize[s] ? `<p>+${d.prize[s]} ${d.prize[s]===1 ? 'point' : 'points'}</p>` : ''}` : `<div class="bs-big">⚓</div><h2>${esc(opp.name)} won</h2><p>Good game! Try again soon.</p>`)
        : `<div class="bs-turn${myTurn ? ' me' : ''}">${myTurn ? 'Your turn: tap a square to fire' : esc(opp.name) + '’s turn'}</div>`;
      const timeLine = opts.time && d.status==='play' ? `<p class="bs-lab">Game time left: ${fmt(opts.time.left())}${opts.time.left() <= 0 ? ' (finish this game)' : ''}</p>` : '';
      return paint(`${top}<div class="bs-note">${esc(note)}</div>
        <div class="bs-boards"><div class="bs-board"><div class="bs-lab">${esc(opp.name)}’s waters</div>${grid('enemy', d.ships[o], myShots, last.by===s ? last.idx : -1, myTurn)}${fleetList(d.ships[o], myShots)}</div>
        <div class="bs-board"><div class="bs-lab">Your fleet</div>${grid('own', d.ships[s], theirShots, last.by===o ? last.idx : -1, false)}${timeLine}${d.status==='done' ? '<button class="bs-btn gold" data-a="close">Back</button>' : ''}</div></div>`, 'playing');
    }
  }
  const fmt = sec => { sec = Math.max(0, Math.ceil(sec)); return Math.floor(sec/60) + ':' + String(sec%60).padStart(2,'0'); };

  function lobby(){
    const why = opts.canStart ? opts.canStart() : '';
    if(why) return paint(`<div class="bs-big">⚓</div><h2>Fudge Fleet</h2><p>${esc(why)}</p><button class="bs-btn" data-a="close">Back</button>`);
    const others = opts.people.filter(p => p.who!==me.who);
    paint(`<div class="bs-big">⚓</div><h2>Who do you want to play?</h2><p>They play on their own phone or iPad. Sink all their brownie ships first to win.</p>
      <div class="bs-list">${others.map(p => `<button type="button" class="bs-who" data-who="${esc(p.who)}">${esc(p.emoji || '')} ${esc(p.name)}<span>Invite</span></button>`).join('')}</div>
      ${opts.friends ? `<h2 class="bs-h2">Play a friend</h2><p>A friend from another family, on their own iPad.</p>
        <div class="bs-list"><button type="button" class="bs-who" data-a="fmake">🎲 Make a picture code<span>Go</span></button><button type="button" class="bs-who" data-a="fjoin">🔢 Join a friend’s game<span>Go</span></button></div>` : ''}`);
  }
  /* entering a friend's 4-picture code */
  function codePad(){
    paint(`<div class="bs-big">🔢</div><h2>Tap your friend’s 4 pictures</h2>
      <div class="bs-code">${[0,1,2,3].map(i => `<span>${entering[i]!=null ? PICS[entering[i]][0] : ''}</span>`).join('')}</div>
      ${codeMsg ? `<p class="bs-tip">${esc(codeMsg)}</p>` : ''}
      <div class="bs-pad">${PICS.map(([e,n],i) => `<button type="button" data-pic="${i}" aria-label="${n}">${e}</button>`).join('')}</div>
      <button class="bs-btn" data-a="fundo">⌫ Undo</button><button class="bs-btn" data-a="close">Back</button>`);
  }
  async function joinCode(){
    const code = codeStr(entering), now = Date.now();
    paint(`<div class="bs-big">⚓</div><h2>Looking for the game…</h2>`);
    try{
      let found = null;
      for(const sl of [slotNow(), slotNow()-1]){ const x = await opts.friends.get(code + '_' + sl); if(x && !x.game && x.status==='wait' && !x.b && x.expires > now && x.a.uid!==opts.friends.uid){ found = x; break; } }
      if(!found) throw 0;
      api = opts.friends;
      await api.update(found.id, {b:{who:myWho(), name:me.name, emoji:me.emoji||'', uid:opts.friends.uid}, status:'setup', updated:Date.now()});
      entering = null; watchBattle(found.id);
    }catch(e){ api = opts.api; entering = []; codeMsg = 'That code didn’t work. Check the pictures with your friend and try again.'; say('That code didn’t work. Check the pictures with your friend.'); codePad(); }
  }

  body.addEventListener('click', async e => {
    const b = e.target.closest('button'); if(!b || busy) return;
    const s = S(), o = s && other(s);
    if(b.dataset.who){
      const p = opts.people.find(x => x.who===b.dataset.who);
      const bid = uid(), now = Date.now();
      busy = true;
      try{ await api.create(bid, {a:{who:me.who, name:me.name}, b:{who:p.who, name:p.name}, status:'invite', ready:{a:false, b:false}, ships:{}, shots:{a:{}, b:{}}, ts:now, updated:now}); watchBattle(bid); }
      catch(err){ note = ''; paint(`<h2>Couldn’t send the invite</h2><p>Check the internet connection and try again.</p><button class="bs-btn" data-a="close">Back</button>`); }
      busy = false; return;
    }
    const a = b.dataset.a;
    if(b.dataset.pic!=null && entering){ entering.push(+b.dataset.pic); say(PICS[+b.dataset.pic][1]); codeMsg = ''; if(entering.length===4){ busy = true; await joinCode(); busy = false; } else codePad(); return; }
    if(a==='fundo'){ entering && entering.pop(); codeMsg = ''; return codePad(); }
    if(a==='fjoin'){ const why = opts.canStart ? opts.canStart() : ''; if(why) return; entering = []; codeMsg = ''; return codePad(); }
    if(a==='fmake'){
      busy = true;
      try{
        api = opts.friends; let fid = null, code = '';
        for(let t = 0; t < 6 && !fid; t++){ code = codeStr(Array.from(crypto.getRandomValues(new Uint8Array(4)), n => n % 16)); const cand = code + '_' + slotNow(); if(!(await api.get(cand))) fid = cand; }
        if(!fid) throw 0;
        const now = Date.now();
        await api.create(fid, {cross:true, code, a:{who:myWho(), name:me.name, emoji:me.emoji||'', uid:opts.friends.uid}, b:null, status:'wait', ready:{a:false, b:false}, ships:{}, shots:{a:{}, b:{}}, ts:now, updated:now, expires:now + SLOT});
        watchBattle(fid);
      }catch(err){ api = opts.api; paint(`<h2>Couldn’t make a code</h2><p>Check the internet connection and try again.</p><button class="bs-btn" data-a="close">Back</button>`); }
      busy = false; return;
    }
    if(a==='sayCode' && d){ say(codePics(d.code).map(p => p[1]).join(', ')); return; }
    if(a==='close') return close();
    if(a==='cancel'){ await api.update(id, {status:'ended', endedBy:myWho(), endedReason:'invite cancelled', updated:Date.now()}).catch(() => {}); return close(); }
    if(a==='decline'){ await api.update(id, {status:'ended', endedBy:myWho(), endedReason:'said no thanks', updated:Date.now()}); return close(); }
    if(a==='accept'){
      const why = opts.canStart ? opts.canStart() : '';
      if(why){ paint(`<h2>Can’t play right now</h2><p>${esc(why)}</p><button class="bs-btn" data-a="decline">Tell them no thanks</button><button class="bs-btn" data-a="close">Back</button>`); return; }
      await api.update(id, {status:'setup', updated:Date.now()}); return;
    }
    if(a==='shuffle'){ placing = placeFleet(); sel = null; tip = ''; return render(); }
    if(a==='ready'){ b.disabled = true; await api.update(id, {['ships.'+s]:placing, ['ready.'+s]:true, updated:Date.now()}); return; }
  });
  /* Placing ships by hand: tap a ship to pick it, tap water to move it there (its front square goes where you tap,
     nudged back inside the board if needed), tap the picked ship again to turn it. Ships can't overlap. */
  body.addEventListener('click', e => {
    const c = e.target.closest('[data-place]'); if(!c || !placing) return;
    const i = +c.dataset.place, k = shipAt(placing, i); tip = '';
    const fit = (cells, key) => cells && cells.every(x => x >= 0 && x < N*N) && !cells.some(x => { const o = shipAt(placing, x); return o && o!==key; });
    const lay = (len, r, col, h) => { if(h) col = Math.min(col, N-len); else r = Math.min(r, N-len); return Array.from({length:len}, (_, j) => h ? r*N + col + j : (r+j)*N + col); };
    if(k && k!==sel){ sel = k; return render(); }
    if(!sel){ return; }
    const cur0 = [...placing[sel]].sort((x,y) => x-y), len = cur0.length, h = len < 2 || cur0[1]-cur0[0]===1;
    let next;
    if(k===sel) next = lay(len, Math.floor(cur0[0]/N), cur0[0]%N, !h);           /* turn it */
    else next = lay(len, Math.floor(i/N), i%N, h);                                  /* move it */
    if(fit(next, sel)){ placing = Object.assign({}, placing, {[sel]: next}); }
    else tip = k===sel ? 'No room to turn it here. Move it first.' : 'Another ship is in the way.';
    render();
  });
  body.addEventListener('click', async e => {
    const c = e.target.closest('[data-fire]'); if(!c || busy || !d || d.status!=='play') return;
    const s = S(), o = other(s); if(d.turn!==s) return;
    const idx = +c.dataset.fire, mine = (d.shots && d.shots[s]) || {}; if(mine[idx]) return;
    const ships = d.ships[o], hitShip = shipAt(ships, idx), shots2 = Object.assign({}, mine, {[idx]:1});
    let sunk = '';
    if(hitShip && ships[hitShip].every(x => shots2[x])) sunk = FLEET[+hitShip.slice(1)][0];
    const won = sunkShips(ships, shots2).length === Object.keys(ships).length;
    const upd = {['shots.'+s+'.'+idx]:Date.now(), last:{by:s, idx, hit:!!hitShip, sunk}, turn: o, updated:Date.now()};
    busy = true; c.classList.add(hitShip ? 'hit' : 'miss');
    auInit(); heardShot = s + ':' + idx; announce(true, {hit:!!hitShip, sunk}, won, won, d[o].name);
    try{
      if(won){
        upd.status = 'done'; upd.winner = s;
        const prize = opts.onWin ? opts.onWin(d[o].name) : 0;
        if(prize) upd['prize.'+s] = prize;
      }
      await api.update(id, upd);
    } finally { busy = false; }
  });

  cur = {close, id: () => id, doc: () => d};
  if(id) watchBattle(id); else render();
  return cur;
}

/* Floating banner on every screen: incoming invites, and games already going. */
let watching = null;
function watch(opts){
  style();
  if(watching) watching();
  const bar = document.createElement('div'); bar.id = 'bs-banner'; bar.hidden = true; document.body.appendChild(bar);
  let list = [], hidden = new Set();
  const show = () => {
    if(opts.allowed && !opts.allowed()) { bar.hidden = true; return; }
    const now = Date.now(), me = opts.me();
    const mine = list.filter(d => (d.a.who===me || d.b.who===me) && ['invite','setup','play'].includes(d.status) && now - (d.updated||d.ts||0) < STALE && !hidden.has(d.id + d.status) && !(cur && cur.id()===d.id) && !(window.EPPong && EPPong._cur() && EPPong._cur().id()===d.id));
    const inc = mine.find(d => d.status==='invite' && d.b.who===me), going = mine.find(d => d.status!=='invite');
    const d = inc || going;
    if(!d){ bar.hidden = true; return; }
    const opp = d.a.who===me ? d.b.name : d.a.name, nm = d.game==='pong' ? '🏓 Fudge Pong' : '⚓ Fudge Fleet', ic = nm.slice(0, 2);
    bar.innerHTML = inc
      ? `<span class="t">${ic} <b>${esc(opp)}</b> wants to play ${nm.slice(3)}</span><button class="go" data-a="open">Play</button><button data-a="later">Later</button>`
      : `<span class="t">${ic} ${nm.slice(3)} with <b>${esc(opp)}</b> is going</span><button class="go" data-a="open">Open</button><button data-a="later">✕</button>`;
    bar.dataset.id = d.id; bar.dataset.game = d.game || ''; bar.dataset.k = d.id + d.status; bar.hidden = false;
  };
  bar.onclick = e => { const b = e.target.closest('button'); if(!b) return;
    if(b.dataset.a==='open'){ bar.hidden = true; opts.onOpen(bar.dataset.id, bar.dataset.game); }
    else { hidden.add(bar.dataset.k); show(); } };
  const un = opts.api.subActive(rows => { list = rows; show(); });
  const t = setInterval(show, 4000);
  watching = () => { un && un(); clearInterval(t); bar.remove(); watching = null; };
  return {refresh: show, stop: watching};
}

window.EPBattle = {open, watch, _place: placeFleet, _cur: () => cur};
})();
