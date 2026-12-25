/* Fudge Pong: two players on their own devices, live over sync. Shared verbatim by Brownie Points and Eisenberg Points.
   Loaded on demand. Exposes window.EPPong = {open(opts)}.
   opts: {
     me: {who, name, emoji},
     people: [{who, name, emoji, kid}],        everyone in the family (including me)
     api: {create(id,data), update(id,fields), sub(id,cb) -> unsub,
           padSet(id,data), padSub(id,cb) -> unsub}   game docs live with Fudge Fleet's (so its invite banner shows them),
                                                     paddle positions in their own small docs
     friends (optional): same plus {uid, get(id)}, on the shared matches collection, for picture-code games with
       kids in other families (same codes as Fudge Fleet)
     pong (id to resume), canStart() -> '' or a reason, time: {left(), spend(sec), flush()} or null, onWin(oppName), onClose()
   }
   Smoothness: the ball's path between hits is worked out on each device from a short "segment" (start point,
   velocity), so nothing is streamed while it flies. Only the player the ball is heading to decides hit or miss, on
   their own device, against their own paddle, then sends the next segment. The other device shows the ball arriving
   a little late, so it fast-forwards by the measured delay and blends any difference away over a moment, and while
   it waits it guesses the bounce from the paddle it can see. Paddle positions go out a few times a second and are
   eased on the other screen. */
(function(){
'use strict';
const W = 1, H = 1.5, PY = 0.08, PTH = 0.046, PW = 0.115, R = 0.024, WIN = 7;
const V0 = 0.62, VMAX = 1.75, UP = 1.065, MAXANG = 1.05;          /* speeds in court-heights per second-ish units */
const LINE_A = H - PY - PTH/2 - R, LINE_B = PY + PTH/2 + R;      /* ball centre when touching a paddle */
const STALE = 6*3600e3;
const esc = s => String(s==null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2,7);
const other = s => s==='a' ? 'b' : 'a';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const now = () => performance.now() / 1000;
const PICS = [['🐶','dog'],['🐱','cat'],['🐸','frog'],['🦄','unicorn'],['🍕','pizza'],['🍦','ice cream'],['🍎','apple'],['🍌','banana'],
  ['🚀','rocket'],['🚗','car'],['⚽','ball'],['🎈','balloon'],['⭐','star'],['🌈','rainbow'],['🌙','moon'],['🌸','flower']];
const SLOT = 15*60*1000, slotNow = () => Math.floor(Date.now()/SLOT);
const codeStr = ix => ix.map(i => 'abcdefghijklmnop'[i]).join('');
const codePics = c => [...c].map(ch => PICS['abcdefghijklmnop'.indexOf(ch)]);

/* ball position e seconds into a segment (side walls fold the x path) */
function posAt(s, e){
  e = Math.max(0, e);
  const span = W - 2*R, per = 2*span;
  let u = ((s.x - R + s.vx*e) % per + per) % per;
  return {x: u <= span ? R + u : R + per - u, y: s.y + s.vy*e};
}
const hitTime = s => s.vy > 0 ? (LINE_A - s.y) / s.vy : (LINE_B - s.y) / s.vy;
function bounce(bx, padX, speed, toward){   /* toward = side the new ball heads to */
  const off = clamp((bx - padX) / (PW + R), -1, 1), ang = off * MAXANG, sp = Math.min(VMAX, speed * UP);
  return {vx: sp*Math.sin(ang), vy: (toward==='a' ? 1 : -1) * sp*Math.cos(ang)};
}
function serveSeg(seq, to, waitS){
  const ang = (Math.random()*.6 - .3);
  return {seq, x:W/2, y:H/2, vx:V0*Math.sin(ang), vy:(to==='a' ? 1 : -1)*V0*Math.cos(ang), to, wait:waitS, serve:true};
}

/* ---------------- sound and music (generated in code; shares the arcade's sound on/off) ---------------- */
const AU = {muted:false, ctx:null, out:null, nb:null};
try{ AU.muted = localStorage.getItem('ep_mute')==='1'; }catch(e){}
function audio(){
  try{
    if(navigator.audioSession){ try{ navigator.audioSession.type = 'playback'; }catch(e){} }
    const A = window.AudioContext || window.webkitAudioContext; if(!A) return null;
    let c = window.__epAC;
    if(c && (c.state==='closed' || (c.state!=='running' && window.__epACstuck))){ try{ c.close(); }catch(e){} c = null; }
    if(!c){ c = window.__epAC = new A(); window.__epACstuck = false; }
    if(c.state!=='running'){ const r = c.resume(); if(r && r.then) r.then(() => { window.__epACstuck = false; }, () => { window.__epACstuck = true; }); setTimeout(() => { if(c.state!=='running') window.__epACstuck = true; }, 500); }
    if(AU.ctx!==c){ AU.ctx = c; AU.out = c.createGain(); AU.out.gain.value = 1.4; AU.out.connect(c.destination); AU.nb = null; MUS.t = null; }
    return c;
  }catch(e){ return null; }
}
function tone(f, t, d, type, vol, f2){
  const c = AU.ctx, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if(f2) o.frequency.exponentialRampToValueAtTime(f2, t+d);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t+.006); g.gain.exponentialRampToValueAtTime(.001, t+d); o.connect(g); g.connect(AU.out); o.start(t); o.stop(t+d+.03);
}
function noise(t, d, vol, hp){
  const c = AU.ctx;
  if(!AU.nb){ AU.nb = c.createBuffer(1, c.sampleRate, c.sampleRate); const ch = AU.nb.getChannelData(0); for(let i=0;i<ch.length;i++) ch[i] = Math.random()*2-1; }
  const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); s.buffer = AU.nb; f.type = hp ? 'highpass' : 'bandpass'; f.frequency.value = hp ? 7000 : 1600;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t+d); s.connect(f); f.connect(g); g.connect(AU.out); s.start(t, Math.random()*.5); s.stop(t+d+.02);
}
const ok = () => !AU.muted && AU.ctx && AU.ctx.state==='running';
const SFX = {
  hit(){ if(ok()) tone(660, AU.ctx.currentTime, .09, 'square', .07, 990); },
  far(){ if(ok()) tone(520, AU.ctx.currentTime, .08, 'square', .045, 780); },
  wall(){ if(ok()) tone(330, AU.ctx.currentTime, .05, 'triangle', .07); },
  point(mine){ if(!ok()) return; const t = AU.ctx.currentTime; (mine ? [523,659,784] : [392,330,262]).forEach((f,i) => tone(f, t+i*.09, .14, mine ? 'square' : 'triangle', .06)); },
  end(won){ if(!ok()) return; const t = AU.ctx.currentTime; (won ? [523,659,784,1047,784,1047] : [392,349,311,262]).forEach((f,i) => tone(f, t+i*(won?.12:.22), won?.16:.3, won?'square':'triangle', won?.06:.09)); },
  beep(hi){ if(ok()) tone(hi ? 880 : 440, AU.ctx.currentTime, .12, 'square', .05); }
};
/* An original bouncy loop for Fudge Pong (A major, eighth-note steps): square lead, bass, light kick and hats. */
const hz = m => 440*Math.pow(2, (m-69)/12);
const SONG = (() => {
  const bars = [[[76,1],[0,1],[73,1],[76,1],[81,2],[78,2]],[[76,1],[0,1],[71,1],[76,1],[80,2],[76,2]],[[78,1],[81,1],[78,1],[74,1],[73,2],[74,2]],[[76,2],[73,2],[71,2],[69,2]],
                [[69,1],[73,1],[76,1],[81,1],[83,2],[81,2]],[[80,1],[78,1],[76,1],[74,1],[76,2],[71,2]],[[74,1],[76,1],[78,1],[81,1],[83,2],[85,2]],[[83,2],[80,2],[81,4]]];
  const roots = [45,40,42,40,45,40,38,40], lead = [], bass = [], drum = [];
  for(const b of bars) for(const [m,l] of b){ lead.push([m,l]); for(let k=1;k<l;k++) lead.push(null); }
  roots.forEach(r => { for(let k=0;k<8;k++){ bass.push(r + (k%2 ? 24 : 12)); drum.push(k%4===0 ? 'k' : k%2 ? 'h' : ''); } });
  return {lead, bass, drum, step:.165};
})();
const MUS = {on:false, k:0, t:null};
function musicTick(){
  if(!MUS.on || !ok()) { MUS.t = null; return; }
  const c = AU.ctx, n = c.currentTime, st = SONG.step;
  if(MUS.t===null || MUS.t < n - .25) MUS.t = n + .06;
  while(MUS.t < n + .2){
    const L = SONG.lead[MUS.k];
    if(L && L[0]) tone(hz(L[0]), MUS.t, L[1]*st*.9, 'square', .018);
    tone(hz(SONG.bass[MUS.k]), MUS.t, st*.8, 'triangle', .05);
    const d = SONG.drum[MUS.k];
    if(d==='k') tone(150, MUS.t, .16, 'sine', .16, 45); else if(d==='h') noise(MUS.t, .04, .025, true);
    MUS.t += st; MUS.k = (MUS.k + 1) % SONG.lead.length;
  }
}

/* Playing the computer: the game lives in memory on this device (same flow as a real game, no network). */
function localApi(){
  let doc = null, subs = [];
  const emit = () => setTimeout(() => { const c = doc && JSON.parse(JSON.stringify(doc)); subs.forEach(f => f(c)); }, 0);
  const setPath = (o, k, v) => { const ks = k.split('.'); let x = o; ks.slice(0, -1).forEach(p => { x = x[p] = x[p] || {}; }); x[ks[ks.length - 1]] = v; };
  return {
    create: async (id, data) => { doc = Object.assign({id}, JSON.parse(JSON.stringify(data))); emit(); },
    update: async (id, f) => { if(!doc) return; for(const k in f) setPath(doc, k, JSON.parse(JSON.stringify(f[k]))); emit(); },
    sub: (id, cb) => { subs.push(cb); emit(); return () => { subs = subs.filter(x => x!==cb); }; },
    padSet: async () => {}, padSub: () => () => {}
  };
}
/* computer levels: paddle speed (court widths a second), aiming error, reaction time */
const LEVELS = {easy:{name:'Easy', ic:'🐢', spd:.55, err:.16, react:.32}, medium:{name:'Medium', ic:'🐰', spd:.85, err:.09, react:.2}, hard:{name:'Hard', ic:'🦊', spd:1.25, err:.045, react:.12}};

/* ---------------- look ---------------- */
const CSS = `
#ep-pong{position:fixed;inset:0;z-index:60;background:#0b0d1c;color:#fff;display:flex;flex-direction:column;font:500 16px/1.3 Fredoka,ui-rounded,system-ui,sans-serif;-webkit-user-select:none;user-select:none;touch-action:none}
#ep-pong *{box-sizing:border-box}
#ep-pong button{font:inherit;color:inherit;border:0;cursor:pointer}
#ep-pong .pg-bar{display:flex;align-items:center;gap:8px;padding:calc(env(safe-area-inset-top) + 6px) 12px 6px}
#ep-pong .pg-bar button{background:#22264a;border-radius:12px;min-height:44px;min-width:46px;font-size:18px}
#ep-pong .pg-t{flex:1;font-size:19px;font-weight:600}
#ep-pong .pg-stage{flex:1;position:relative;min-height:0;display:grid;place-items:center}
#ep-pong canvas{display:block;touch-action:none;position:absolute;left:50%;top:50%;transform:translate(-50%,-50%)}
/* phones held sideways: the top bar floats in the corners so the court gets the full height (and stays clear of the notch) */
@media (orientation:landscape) and (max-height:520px){
  #ep-pong .pg-bar{position:absolute;top:0;left:0;right:0;z-index:2;padding:calc(env(safe-area-inset-top) + 8px) calc(env(safe-area-inset-right) + 10px) 0 calc(env(safe-area-inset-left) + 10px);pointer-events:none}
  #ep-pong .pg-bar button{pointer-events:auto;opacity:.85}
  #ep-pong .pg-t{visibility:hidden}
  #ep-pong .pg-stage{margin:0 calc(env(safe-area-inset-right) + 64px) 0 calc(env(safe-area-inset-left) + 64px)}
}
#ep-pong .pg-panel{position:absolute;inset:0;display:none;align-items:flex-start;justify-content:center;padding:12px 14px calc(env(safe-area-inset-bottom) + 12px);overflow:auto;-webkit-overflow-scrolling:touch;background:rgba(11,13,28,.78);touch-action:pan-y}
#ep-pong .pg-panel.on{display:flex}
#ep-pong .pg-card{background:#171a36;border-radius:22px;padding:18px 16px 16px;max-width:420px;width:100%;margin:auto;text-align:center;box-shadow:0 0 0 1.5px #2c3160 inset}
#ep-pong h2{margin:4px 0 6px;font-size:22px;line-height:1.2;font-weight:700;color:#fff;letter-spacing:0}
#ep-pong p{margin:4px 0;font-size:15px;line-height:1.35;color:#c9cbe8}
#ep-pong .big{font-size:40px;line-height:1.1}
#ep-pong .pg-btn{display:block;width:100%;min-height:52px;border-radius:16px;background:#2c3160;margin-top:10px;font-size:18px;font-weight:600}
#ep-pong .pg-btn.gold{background:#ffc93c;color:#231c4f}
#ep-pong .pg-list{display:flex;flex-direction:column;gap:8px;margin-top:8px}
#ep-pong .pg-who{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:52px;border-radius:14px;background:#22264a;padding:0 14px;font-size:17px;font-weight:500;line-height:1.2;text-align:left}
#ep-pong .pg-who span{color:#ffc93c;font-weight:600}
#ep-pong .pg-h2{margin-top:18px;font-size:18px}
#ep-pong .pg-lvls{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:8px}
#ep-pong .pg-lvls .pg-who{flex-direction:column;justify-content:center;gap:2px;min-height:66px;padding:6px 4px;font-size:15px;text-align:center}
#ep-pong .pg-lvls .pg-who i{font-style:normal;font-size:26px;line-height:1}
#ep-pong .pg-code{display:flex;justify-content:center;gap:10px;margin:10px auto 14px;background:none;padding:0}
#ep-pong .pg-code span{width:64px;height:64px;border-radius:16px;background:#22264a;display:grid;place-items:center;font-size:40px}
#ep-pong .pg-code.big span{width:74px;height:74px;font-size:48px;background:#2c3160;box-shadow:0 0 0 2px #ffc93c inset}
#ep-pong .pg-pad{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;max-width:360px;margin:0 auto 10px}
#ep-pong .pg-pad button{height:70px;border-radius:16px;background:#22264a;font-size:40px}
#ep-pong .pg-tip{color:#ffc93c}
`;
let styled = false, cur = null;
function style(){ if(styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.appendChild(s); }
function say(t){ if(AU.muted || !window.speechSynthesis) return; try{ speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(t); u.rate = 1.05; u.pitch = 1.15; speechSynthesis.speak(u); }catch(e){} }

/* pre-drawn pieces (no live blur, so it stays smooth on iPads) */
function mk(w, h, f){ const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); f(c.getContext('2d')); return c; }
function paddleSprite(k, glow){   /* a brownie bar: crackly crust on top, outlined like Fudge */
  const pw = PW*2*k, ph = PTH*k, pad = 8*(k/300) + 6;
  return mk(pw + pad*2, ph + pad*2, x => {
    x.translate(pad, pad);
    x.shadowColor = glow; x.shadowBlur = pad*1.2; x.fillStyle = '#7a3a1c'; rr(x, 0, 0, pw, ph, ph*.35); x.fill(); x.shadowBlur = 0;
    x.fillStyle = '#c4643a'; rr(x, ph*.12, ph*.1, pw - ph*.24, ph*.42, ph*.2); x.fill();
    x.strokeStyle = '#e8a070'; x.lineWidth = Math.max(1, ph*.08); x.lineCap = 'round';
    for(let i = 1; i < 6; i++){ const cx = pw*i/6; x.beginPath(); x.moveTo(cx - ph*.25, ph*.22); x.lineTo(cx + ph*.15, ph*.36); x.stroke(); }
    x.fillStyle = '#4e1f0c'; for(let i = 0; i < 7; i++){ x.beginPath(); x.arc(pw*(i+.5)/7, ph*.72, ph*.07, 0, 7); x.fill(); }
    x.strokeStyle = '#2a0f06'; x.lineWidth = Math.max(1.5, ph*.1); rr(x, 0, 0, pw, ph, ph*.35); x.stroke();
  });
}
function ballSprite(k){
  const r = R*k, pad = r*1.2;
  return mk((r+pad)*2, (r+pad)*2, x => {
    const c = r + pad; x.shadowColor = '#ffc93c'; x.shadowBlur = pad;
    const g = x.createRadialGradient(c - r*.35, c - r*.35, r*.1, c, c, r); g.addColorStop(0, '#fff3c4'); g.addColorStop(.5, '#ffc93c'); g.addColorStop(1, '#e0901c');
    x.fillStyle = g; x.beginPath(); x.arc(c, c, r, 0, 7); x.fill();
  });
}
function rr(x, a, b, w, h, r){ x.beginPath(); x.moveTo(a+r, b); x.arcTo(a+w, b, a+w, b+h, r); x.arcTo(a+w, b+h, a, b+h, r); x.arcTo(a, b+h, a, b, r); x.arcTo(a, b, a+w, b, r); x.closePath(); }

/* ---------------- the game screen ---------------- */
function open(opts){
  style();
  if(cur) cur.close(true);
  const root = document.createElement('div'); root.id = 'ep-pong';
  root.innerHTML = `<div class="pg-bar"><button class="pg-x" aria-label="Close">✕</button><div class="pg-t">Fudge Pong</div><button class="pg-snd"></button></div>
    <div class="pg-stage"><canvas></canvas><div class="pg-panel"></div></div>`;
  document.body.appendChild(root);
  const stage = root.querySelector('.pg-stage'), cv = root.querySelector('canvas'), cx = cv.getContext('2d'), panel = root.querySelector('.pg-panel');
  const me = opts.me;
  let api = opts.api, id = opts.pong || null, d = null, unsub = null, padUn = null, closed = false, raf = 0, busy = false, entering = null, codeMsg = '';
  let cpu = null;   /* {lvl, x, aim, react, seq, decided} while playing the computer */
  const myWho = () => api===opts.api || cpu ? me.who : me.who + '@' + opts.friends.uid;
  const S = () => d && d.a && d.a.who===myWho() ? 'a' : d && d.b && d.b.who===myWho() ? 'b' : null;

  /* sound button */
  const sndB = root.querySelector('.pg-snd'), paintSnd = () => { sndB.textContent = AU.muted ? '🔇' : '🔊'; sndB.setAttribute('aria-label', AU.muted ? 'Sound off' : 'Sound on'); };
  paintSnd();
  sndB.onclick = () => { AU.muted = !AU.muted; try{ localStorage.setItem('ep_mute', AU.muted ? '1' : '0'); }catch(e){} paintSnd(); };
  for(const ev of ['pointerdown','pointerup','touchend','click']) root.addEventListener(ev, () => audio(), true);

  /* ----- match state on this device ----- */
  let seg = null, segT0 = 0;            /* current ball segment (segT0 mirrors vStart, below) */
  let decided = -1;                      /* seq this device already judged (as the receiver) */
  let myX = W/2, oppX = W/2, oppTarget = W/2, lastPadSend = 0, lastPadSent = -1;
  const stats = {offs:[]};
  let pinged = false, wallSeq = -1, rtt = .15, credited = false, lastScore = '', lastWallE = 0, flash = 0, lastCount = -1, endSeen = false, spendAcc = 0, lastFrame = now();

  const close = silent => {
    if(closed) return; closed = true; MUS.on = false; cancelAnimationFrame(raf); if(unsub) unsub(); if(padUn) padUn();
    window.removeEventListener('resize', refit); window.removeEventListener('orientationchange', turned); if(window.visualViewport) visualViewport.removeEventListener('resize', refit); if(ro) ro.disconnect(); window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); document.removeEventListener('visibilitychange', vis);
    if(opts.time) opts.time.flush(); root.remove(); cur = null; if(!silent && opts.onClose) opts.onClose();
  };
  root.querySelector('.pg-x').onclick = () => {
    if(d && id){
      const st = d.status, s = S();
      if(st==='play' && !cpu && !confirm('Leave this game? It ends Fudge Pong for both players and nobody gets points.')) return;
      if(((st==='invite' || st==='wait') && s==='a') || st==='setup' || st==='play') api.update(id, {status:'ended', endedBy:myWho(), updated:Date.now()}).catch(() => {});
    }
    close();
  };
  const timed = async p => { const t = now(); try{ await p; rtt = rtt*.7 + clamp(now() - t, .02, .8)*.3; }catch(e){} };
  /* Shared clock: every game write carries a server timestamp and our own clock reading. When it comes back,
     (server time − our time − half the round trip) tells how far our clock is from the server's. The sample with the
     quickest round trip wins. Segments then carry their start in server time, so the other device knows exactly
     how old each one is, however long the message took. */
  const perfToDate = Date.now() - performance.now();
  let skew = 0, skewRtt = Infinity, skewOk = false;
  const pings = {};   /* l -> {rtt, at} */
  function sample(l){
    const p = pings[l]; if(!p || p.rtt==null || p.at==null) return;
    delete pings[l];
    if(p.rtt <= skewRtt * 1.15 || !skewOk){ skew = p.at - l - p.rtt*1000/2; skewRtt = Math.min(skewRtt, p.rtt); skewOk = !!api.stamp; }
  }
  function send(fields){
    const s = S(), l = Date.now(), t = now();
    if(api.stamp && s){ fields['ping.' + s] = {at: api.stamp(), l}; pings[l] = {rtt:null, at:null}; }
    const pr = api.update(id, fields);
    pr.then(() => { const r = clamp(now() - t, .02, 1.5); rtt = rtt*.7 + r*.3; if(pings[l]){ pings[l].rtt = r; sample(l); } }, () => {});
    return pr;
  }
  const serverMsOf = perfS => perfS*1000 + perfToDate + skew;          /* local performance time -> server ms */
  const perfOfServer = ms => (ms - skew - perfToDate) / 1000;

  function watchGame(gid){
    id = gid; if(unsub) unsub(); if(padUn){ padUn(); padUn = null; }
    unsub = api.sub(gid, doc => { d = doc; onDoc(); });
  }
  function startPadWatch(){
    if(padUn || !d) return; const s = S(); if(!s) return;
    padUn = api.padSub(id + '_' + other(s), p => { if(p && typeof p.x==='number') oppTarget = vx(p.x); });
  }
  /* The court is stored one way round (player a at the bottom). Player b sees it turned around, so x flips.
     vx: court x -> my view x;  cxOf: my view x -> court x (the same flip). */
  const vx = x => S()==='b' ? W - x : x, cxOf = vx;

  function onDoc(){
    if(closed) return;
    if(!d){ return showPanel(`<h2>Game not found</h2><p>It may have ended.</p><button class="pg-btn" data-a="close">Back</button>`); }
    const s = S();
    if(!s) return showPanel(`<h2>This game is between ${esc(d.a.name)} and ${esc(d.b ? d.b.name : '…')}</h2><button class="pg-btn" data-a="close">Back</button>`);
    if(d.status==='wait'){
      if(Date.now() > d.expires) return showPanel(`<div class="big">⌛</div><h2>This code ran out</h2><button class="pg-btn gold" data-a="fmake">Make a new code</button><button class="pg-btn" data-a="cancel">Back</button>`);
      return showPanel(`<div class="big">🏓</div><h2>Your picture code</h2><button class="pg-code big" data-a="sayCode" aria-label="Hear the code">${codePics(d.code).map(p => `<span>${p[0]}</span>`).join('')}</button>
        <p>Tell your friend these 4 pictures. On their iPad they open Fudge Pong, tap <b>Join a friend’s game</b>, and tap the same pictures. Tap the pictures to hear them.</p>
        <p class="pg-tip">Waiting for your friend…</p><button class="pg-btn" data-a="cancel">Cancel</button>`);
    }
    if(d.status==='invite'){
      const opp = d[other(s)];
      if(s==='a') return showPanel(`<div class="big">🏓</div><h2>Waiting for ${esc(opp.name)}</h2><p>${esc(opp.name)} gets an invite on their phone or iPad. Open the app there and tap Play.</p><button class="pg-btn" data-a="cancel">Cancel invite</button>`);
      return showPanel(`<div class="big">🏓</div><h2>${esc(opp.name)} wants to play Fudge Pong</h2><button class="pg-btn gold" data-a="accept">Play</button><button class="pg-btn" data-a="decline">No thanks</button>`);
    }
    if(d.status==='ended'){
      MUS.on = false;
      const by = d.endedBy===myWho() ? 'You' : (d.a.who===d.endedBy ? d.a.name : d.b ? d.b.name : '');
      return showPanel(`<div class="big">🏓</div><h2>Game over</h2><p>${esc(by)} ended the game${d.endedReason ? ' ('+esc(d.endedReason)+')' : ''}. No points this time.</p><button class="pg-btn gold" data-a="close">Back</button>`);
    }
    if(d.status==='setup' && s==='a' && !d.seg){
      /* both players are here: the host starts the match with a serve after a 3-second countdown */
      const first = Object.assign(serveSeg(1, Math.random() < .5 ? 'a' : 'b', 3), {by:'a', rtt: +rtt.toFixed(3)});
      timed(api.update(id, {status:'play', score:{a:0, b:0}, seg:first, started:Date.now(), updated:Date.now()}));   /* the first serve has a 3-second countdown, while the clocks sync */
    }
    { const pg = d.ping && d.ping[s]; if(pg && pg.at && pg.at.toMillis && pings[pg.l]){ pings[pg.l].at = pg.at.toMillis(); sample(pg.l); } }
    if(d.status==='setup' || d.status==='play' || d.status==='done'){
      startPadWatch();
      if(d.status==='play' && !pinged){ pinged = true; [300, 700, 1100, 1600, 2200].forEach(ms => setTimeout(() => { if(!closed && d && d.status==='play') send({}).catch(() => {}); }, ms)); }
      if(d.seg && (!seg || d.seg.seq > seg.seq) && (!next || d.seg.seq > next.sg.seq)){
        if(d.seg.by===s && !seg){ const th0 = thOf(d.seg); show(d.seg, now() + (d.seg.wait || 0), d.seg.to===s ? th0 : th0 + rt + .12); }   /* the first serve, written by me */
        else takeSeg(d.seg, d.seg.by!==s);
      }
      const sc = d.score ? d.score.a + '-' + d.score.b : '';
      if(lastScore && sc!==lastScore && d.score){ const mine = d.score[s] > +lastScore.split('-')[s==='a' ? 0 : 1]; SFX.point(mine); flash = .5; }
      lastScore = sc;
      if(d.status==='play' || d.status==='setup'){ hidePanel(); MUS.on = true; }
      if(d.status==='done') finish();
    }
  }
  /* ----- how the ball is shown -----
     Each segment is drawn on a local clock: it leaves its start point at vStart and reaches the far line after vDur.
     A ball coming AT me always moves at true speed (vDur = its real flight time), starting when the other player's
     hit arrives, so what I react to is exactly what I decide on. A ball going AWAY from me is drawn a little slower
     (flight time + the measured round trip to the other device), so it reaches their paddle about when their answer
     arrives: no stalls and no jumps. If their answer comes early, the ball hurries the last bit (0.1 s); if late, it
     waits at their paddle. */
  let vStart = 0, vDur = 1, next = null, rt = .5, myHitAt = 0, myHitTh = 0, myHitSeq = -1;
  const thOf = sg => Math.max(.05, hitTime(sg));
  function show(sg, start, dur){ seg = sg; vStart = start; vDur = Math.max(.05, dur); segT0 = vStart; }
  /* a new segment arrives in the game doc */
  function takeSeg(ns, remote){
    const t = now(), s = S(), th = thOf(ns), wait = ns.wait || 0;
    if(!remote){ return; }   /* my own writes are already on screen */
    if(cpu) return;           /* the computer's moves are applied directly */
    if(typeof ns.padX==='number') oppTarget = vx(ns.padX);
    /* it answers my last shot: measure the round trip for next time */
    if(myHitSeq >= 0 && ns.seq === myHitSeq + 1){ const res = t - myHitAt - myHitTh; if(res > -0.5) rt = clamp(rt*.6 + clamp(res, .05, 1.2)*.4, .05, 1.2); myHitSeq = -1; }
    /* let the ball on screen reach the line first (hurry it if needed), then start the new one */
    let at = t;
    if(seg && !seg.serve && (seg.to!==s) && decided < seg.seq){
      const q = (t - vStart) / vDur;
      if(q < 1){ const eNow = Math.max(0, q) * thOf(seg), left = thOf(seg) - eNow, hurry = Math.min(.15, vDur*(1 - q));
        vDur = hurry * thOf(seg) / Math.max(1e-3, left); vStart = t - eNow / thOf(seg) * vDur; at = t + hurry; }
    }
    if(ns.serve && seg && seg.to!==s){ missOut = {seg, t0: at - thOf(seg), until: at + .45}; }
    const iReceive = ns.to===s;
    next = {sg: ns, start: at + wait, dur: iReceive ? th : th};   /* their own serve to themselves: true speed too */
  }
  /* where the ball is shown (court coordinates) */
  function ballAt(t){
    if(!seg) return {x:W/2, y:H/2};
    const th = thOf(seg), q = clamp((t - vStart) / vDur, 0, 1);
    return posAt(seg, q * th);
  }
  /* the point where a shot is judged: the ball reaches the receiver's line on the receiver's screen */
  function judge(t, side, padCourtX){
    const th = thOf(seg), contact = posAt(seg, th), lineT = vStart + vDur, speed = Math.hypot(seg.vx, seg.vy);
    if(Math.abs(contact.x - padCourtX) <= PW + R*.9){
      const v = bounce(contact.x, padCourtX, speed, other(side));
      const ns = {seq: seg.seq + 1, x: contact.x, y: seg.vy > 0 ? LINE_A : LINE_B, vx: v.vx, vy: v.vy, to: other(side), wait: 0, by: side, padX: padCourtX};
      return {hit: ns, lineT};
    }
    const sc = Object.assign({a:0, b:0}, d.score); sc[other(side)]++;
    const upd = {score: sc, updated: Date.now()};
    if(sc[other(side)] >= WIN){ upd.status = 'done'; upd.winner = other(side); }
    else upd.seg = Object.assign(serveSeg(seg.seq + 1, side, 1.4), {by: side});
    missOut = {seg, t0: lineT - th, until: t + .5};
    return {miss: upd, lineT};
  }

  /* ----- each frame: start queued segments, judge my side, ease the other paddle, draw ----- */
  function frame(){
    if(closed) return;
    raf = requestAnimationFrame(frame);
    const t = now(), dt = Math.min(.05, t - lastFrame); lastFrame = t;
    oppX += (oppTarget - oppX) * Math.min(1, dt*14);
    if(flash > 0) flash -= dt;
    keyMove(dt);
    const s = d && S();
    if(next && t >= next.start - (next.sg.wait || 0) && (!seg || t >= vStart + vDur - 1e-3 || next.sg.serve || seg.to===s)){
      if(!next.sg.serve && next.sg.by && next.sg.by!==s) SFX.far();   /* their paddle hits the ball on my screen */
      show(next.sg, next.start, next.dur); next = null;
    }
    const playing = d && d.status==='play' && seg && s;
    if(playing){
      const th = thOf(seg), e = clamp((t - vStart)/vDur, 0, 1) * th;
      /* I'm the receiver and the ball has reached my line on my screen: I decide */
      if(seg.to===s && decided < seg.seq && t >= vStart + vDur){
        decided = seg.seq;
        const r = judge(t, s, cxOf(myX));
        if(r.hit){
          const ns = r.hit; myHitSeq = ns.seq; myHitAt = r.lineT; myHitTh = thOf(ns);
          show(ns, r.lineT, thOf(ns) + (cpu ? 0 : rt + .12));   /* a little extra: arriving early (a short hurry) looks better than waiting */
          SFX.hit(); sendPad(true);
          send({seg: ns, updated: Date.now()});
        } else {
          if(r.miss.seg) show(r.miss.seg, t + 1.4, thOf(r.miss.seg));
          send(r.miss);
        }
      }
      if(cpu) cpuTick(t, dt);
      /* wall bounce sound */
      const span = W - 2*R, wk = Math.floor((seg.x - R + seg.vx*e) / span);
      if(wallSeq !== seg.seq){ wallSeq = seg.seq; lastWallE = wk; } else if(wk !== lastWallE){ if(e > 0 && e < th) SFX.wall(); lastWallE = wk; }
      /* the far paddle hit sound, when the shown ball reaches their line */
      if(seg.to!==s && farSeq !== seg.seq && t >= vStart + vDur && !seg.serve){ farSeq = seg.seq; }
      /* game time for kids, counted while the match runs */
      if(opts.time && !document.hidden){ spendAcc += dt; if(spendAcc >= 1){ opts.time.spend(Math.floor(spendAcc)); spendAcc -= Math.floor(spendAcc); } }
      /* countdown beeps before a serve */
      const left = vStart - t;
      if(seg.serve && left > 0){ const n = Math.ceil(left); if(n !== lastCount && n <= 3){ lastCount = n; SFX.beep(false); } } else if(seg.serve && lastCount > 0 && left <= 0){ lastCount = 0; SFX.beep(true); }
      sendPad(false);
    }
    musicTick();
    draw(t);
  }
  let missOut = null, farSeq = -1;
  /* the computer's side ('b'): it moves toward where the ball will arrive, a little late and a little off, then
     judges its own hit or miss when the ball reaches its line on screen, the same way a player's device does */
  function cpuTick(t, dt){
    const L = cpu.lvl;
    if(seg.to==='b'){
      if(cpu.seq !== seg.seq){ cpu.seq = seg.seq; cpu.react = Math.max(t, vStart) + L.react; const c = posAt(seg, thOf(seg)); cpu.aim = clamp(c.x + (Math.random()*2 - 1)*L.err, PW, W - PW); }
    } else if(cpu.seq !== seg.seq){ cpu.seq = seg.seq; cpu.react = t + L.react; cpu.aim = W/2 + (Math.random() - .5)*.2; }
    if(t >= cpu.react) cpu.x += clamp(cpu.aim - cpu.x, -L.spd*dt, L.spd*dt);
    oppX = oppTarget = vx(cpu.x);
    if(seg.to==='b' && cpu.decided < seg.seq && t >= vStart + vDur){
      cpu.decided = seg.seq;
      const r = judge(t, 'b', cpu.x);
      if(r.hit){ show(r.hit, r.lineT, thOf(r.hit)); SFX.far(); api.update(id, {seg: r.hit}); }
      else { if(r.miss.seg) show(r.miss.seg, t + 1.4, thOf(r.miss.seg)); api.update(id, r.miss); }
    }
  }
  function startCpu(level){
    const why = opts.canStart ? opts.canStart() : '';
    if(why) return showPanel(`<h2>Can’t play right now</h2><p>${esc(why)}</p><button class="pg-btn" data-a="close">Back</button>`);
    api = localApi(); cpu = {lvl: LEVELS[level], level, x: W/2, aim: W/2, react: 0, seq: -1, decided: -1};
    seg = null; next = null; decided = -1; lastScore = ''; endSeen = false; credited = false; missOut = null; myHitSeq = -1;
    const gid = 'cpu-' + uid(), t = Date.now();
    api.create(gid, {game:'pong', a:{who:me.who, name:me.name}, b:{who:'cpu', name:'Computer'}, status:'setup', ts:t, updated:t});
    watchGame(gid);
  }

  /* my paddle position goes out a few times a second (more often while the ball is coming at me) */
  function sendPad(force){
    const s = d && S(); if(!s || !id) return;
    const t = now(), coming = seg && seg.to===s, close = coming && t - vStart > vDur * .55, gap = close ? .1 : coming ? .25 : .8;
    const cx = cxOf(myX);
    if(!force && (Math.abs(cx - lastPadSent) < .004 || t - lastPadSend < gap)) return;
    lastPadSend = t; lastPadSent = cx;
    api.padSet(id + '_' + s, {x: +cx.toFixed(4), t: Date.now(), uid: opts.friends && api===opts.friends ? opts.friends.uid : null}).catch(() => {});
  }

  /* ----- drawing ----- */
  let k = 300, ox = 0, oy = 0, land = false, dpr = 1, spP = null, spO = null, spB = null, bg = null;
  function fit(){
    const r = stage.getBoundingClientRect(); if(r.width < 20 || r.height < 20) return;
    land = r.width > r.height * 1.05;
    const cw = land ? H : W, ch = land ? W : H, m = Math.min(r.width, r.height) < 450 ? 8 : 16;
    const sc = Math.min((r.width - m) / cw, (r.height - m) / ch);
    dpr = Math.min(3, window.devicePixelRatio || 1);
    cv.style.width = Math.round(cw*sc) + 'px'; cv.style.height = Math.round(ch*sc) + 'px';
    cv.width = Math.round(cw*sc*dpr); cv.height = Math.round(ch*sc*dpr);
    k = sc*dpr; ox = oy = 0;
    spP = paddleSprite(k, '#ff6fa8'); spO = paddleSprite(k, '#56c8ff'); spB = ballSprite(k); bg = null;
  }
  /* view: my side at the bottom (or on the left when the screen is sideways) */
  function viewXY(px, py){ return land ? {X: (H - py)*k, Y: px*k} : {X: px*k, Y: py*k}; }
  function toView(c){ const s = d && S(); return s==='b' ? {x: W - c.x, y: H - c.y} : {x: c.x, y: c.y}; }
  function court(){
    if(bg) return bg;
    return bg = mk(cv.width, cv.height, x => {
      x.fillStyle = '#080a18'; x.fillRect(0, 0, cv.width, cv.height);
      x.strokeStyle = 'rgba(120,130,255,.10)'; x.lineWidth = 1;
      for(let i = 1; i < 12; i++){ const a = viewXY(i/12*W, 0), b = viewXY(i/12*W, H); x.beginPath(); x.moveTo(a.X, a.Y); x.lineTo(b.X, b.Y); x.stroke(); }
      x.setLineDash([k*.03, k*.025]); x.strokeStyle = 'rgba(255,255,255,.35)'; x.lineWidth = Math.max(2, k*.006);
      const m1 = viewXY(0, H/2), m2 = viewXY(W, H/2); x.beginPath(); x.moveTo(m1.X, m1.Y); x.lineTo(m2.X, m2.Y); x.stroke(); x.setLineDash([]);
      x.strokeStyle = '#56c8ff'; x.lineWidth = Math.max(2, k*.008); x.globalAlpha = .55;
      const w1 = viewXY(0, 0), w2 = viewXY(0, H), w3 = viewXY(W, 0), w4 = viewXY(W, H);
      x.beginPath(); x.moveTo(w1.X, w1.Y); x.lineTo(w2.X, w2.Y); x.moveTo(w3.X, w3.Y); x.lineTo(w4.X, w4.Y); x.stroke(); x.globalAlpha = 1;
    });
  }
  function drawPaddle(sp, px, py){
    const c = viewXY(px, py);
    cx.save(); cx.translate(c.X, c.Y); if(land) cx.rotate(-Math.PI/2);
    cx.drawImage(sp, -sp.width/2, -sp.height/2); cx.restore();
  }
  function draw(t){
    if(!spP) return;
    cx.setTransform(1, 0, 0, 1, 0, 0);
    cx.drawImage(court(), 0, 0);
    const s = d && S();
    /* scores, big and faint on each half */
    if(d && d.score && s){
      cx.fillStyle = 'rgba(255,255,255,.13)'; cx.font = `700 ${Math.round(k*.22)}px Fredoka, system-ui, sans-serif`; cx.textAlign = 'center'; cx.textBaseline = 'middle';
      const mine = viewXY(W/2, H*.75), theirs = viewXY(W/2, H*.25);
      cx.fillText(String(d.score[s]), mine.X, mine.Y); cx.fillText(String(d.score[other(s)]), theirs.X, theirs.Y);
      cx.font = `600 ${Math.round(k*.045)}px Fredoka, system-ui, sans-serif`; cx.fillStyle = 'rgba(255,255,255,.45)';
      /* names: below/above the scores upright; above them when sideways, so they don't run into the numbers */
      const nm = land ? {X: mine.X, Y: mine.Y - k*.17} : viewXY(W/2, H*.75 + .15), on = land ? {X: theirs.X, Y: theirs.Y - k*.17} : viewXY(W/2, H*.25 - .15);
      cx.fillText('You', nm.X, nm.Y); cx.fillText(d[other(s)] ? d[other(s)].name : '', on.X, on.Y);
    }
    if(flash > 0){ cx.fillStyle = `rgba(255,201,60,${flash*.25})`; cx.fillRect(0, 0, cv.width, cv.height); }
    drawPaddle(spO, oppX, PY);
    drawPaddle(spP, myX, H - PY);
    /* ball */
    if(d && (d.status==='play' || d.status==='setup') && seg){
      let b = null;
      if(missOut && t < missOut.until){ b = posAt(missOut.seg, t - missOut.t0); }
      else { missOut = null; if(!(seg.serve && t < vStart && Math.floor((vStart - t)*4) % 2)) b = ballAt(t); }
      if(b && b.y > -R*2 && b.y < H + R*2){ const v = toView(b), c = viewXY(v.x, v.y); cx.drawImage(spB, c.X - spB.width/2, c.Y - spB.height/2); }
      if(seg.serve && t < vStart){
        const n = Math.ceil(vStart - t); cx.fillStyle = '#ffc93c'; cx.font = `800 ${Math.round(k*.12)}px Fredoka, system-ui, sans-serif`; cx.textAlign = 'center'; cx.textBaseline = 'middle';
        const c = viewXY(W/2, H/2 + .14); if(n <= 3) cx.fillText(String(n), c.X, c.Y);
      }
    }
  }

  /* ----- control: slide a finger anywhere; the paddle follows it exactly ----- */
  const fingerTo = e => {
    const r = cv.getBoundingClientRect();
    const v = land ? (e.clientY - r.top) / r.height * W : (e.clientX - r.left) / r.width * W;
    myX = clamp(v, PW, W - PW);
  };
  let dragging = false;
  cv.addEventListener('pointerdown', e => { e.preventDefault(); dragging = true; try{ cv.setPointerCapture(e.pointerId); }catch(er){} fingerTo(e); });
  cv.addEventListener('pointermove', e => { if(dragging || e.pointerType==='mouse') fingerTo(e); });
  cv.addEventListener('pointerup', () => { dragging = false; sendPad(true); });
  cv.addEventListener('pointercancel', () => { dragging = false; });
  const keys = {};
  const kd = e => { if(e.key==='ArrowLeft' || e.key==='ArrowRight' || e.key==='ArrowUp' || e.key==='ArrowDown'){ keys[e.key] = true; e.preventDefault(); } };
  const ku = e => { keys[e.key] = false; };
  function keyMove(dt){ const dir = land ? (keys.ArrowDown ? 1 : 0) - (keys.ArrowUp ? 1 : 0) : (keys.ArrowRight ? 1 : 0) - (keys.ArrowLeft ? 1 : 0); if(dir) myX = clamp(myX + dir*1.5*dt, PW, W - PW); }
  window.addEventListener('keydown', kd); window.addEventListener('keyup', ku);
  const vis = () => { lastFrame = now(); };
  document.addEventListener('visibilitychange', vis);
  let fitQ = 0;
  const refit = () => { cancelAnimationFrame(fitQ); fitQ = requestAnimationFrame(fit); };
  const ro = window.ResizeObserver ? new ResizeObserver(refit) : null; if(ro) ro.observe(stage);
  const turned = () => { refit(); setTimeout(refit, 250); setTimeout(refit, 600); };
  window.addEventListener('resize', refit); window.addEventListener('orientationchange', turned);
  if(window.visualViewport) visualViewport.addEventListener('resize', refit);

  function finish(){
    if(endSeen) return; endSeen = true; MUS.on = false;
    const s = S(), won = d.winner===s, opp = d[other(s)];
    let prize = 0;
    if(won && !credited && opts.onWin && !cpu){ credited = true; prize = opts.onWin(opp.name) || 0; if(prize) api.update(id, {['prize.'+s]: prize}).catch(() => {}); }
    SFX.end(won); say(won ? 'You win!' : `${opp.name} wins.`);
    const again = cpu ? `<button class="pg-btn gold" data-cpu="${cpu.level}">Play again</button><button class="pg-btn" data-a="close">Back</button>` : `<button class="pg-btn gold" data-a="close">Back</button>`;
    showPanel(won ? `<div class="big">🏆</div><h2>You won ${d.score[s]} to ${d.score[other(s)]}!</h2>${prize ? `<p>+${prize} ${prize===1 ? 'point' : 'points'}</p>` : cpu ? `<p>You beat the computer on ${cpu.lvl.name}. Games against the computer are for practice, so no points.</p>` : ''}${again}`
                  : `<div class="big">🏓</div><h2>${esc(opp.name)} won ${d.score[other(s)]} to ${d.score[s]}</h2><p>Good game! Try again soon.</p>${again}`);
  }

  /* ----- panels: lobby, picture codes, invites ----- */
  function showPanel(html){ panel.innerHTML = `<div class="pg-card">${html}</div>`; panel.classList.add('on'); }
  function hidePanel(){ panel.classList.remove('on'); panel.innerHTML = ''; }
  function lobby(){
    const why = opts.canStart ? opts.canStart() : '';
    if(why) return showPanel(`<div class="big">🏓</div><h2>Fudge Pong</h2><p>${esc(why)}</p><button class="pg-btn" data-a="close">Back</button>`);
    const others = opts.people.filter(p => p.who!==me.who);
    showPanel(`<div class="big">🏓</div><h2>Who do you want to play?</h2><p>Slide your finger to move your brownie paddle. First to ${WIN} wins.</p>
      <h2 class="pg-h2">Play the computer</h2><p>Right here, for practice (no points).</p>
      <div class="pg-lvls">${Object.entries(LEVELS).map(([k, L]) => `<button class="pg-who" data-cpu="${k}"><i>${L.ic}</i>${L.name}</button>`).join('')}</div>
      ${others.length ? `<h2 class="pg-h2">Play someone in your family</h2><p>They play on their own phone or iPad.</p>` : ''}
      <div class="pg-list">${others.map(p => `<button class="pg-who" data-who="${esc(p.who)}">${esc(p.emoji || '')} ${esc(p.name)}<span>Invite</span></button>`).join('')}</div>
      ${opts.friends ? `<h2 class="pg-h2">Play a friend</h2><p>A friend from another family, on their own iPad.</p>
        <div class="pg-list"><button class="pg-who" data-a="fmake">🎲 Make a picture code<span>Go</span></button><button class="pg-who" data-a="fjoin">🔢 Join a friend’s game<span>Go</span></button></div>` : ''}`);
  }
  function codePad(){
    showPanel(`<div class="big">🔢</div><h2>Tap your friend’s 4 pictures</h2>
      <div class="pg-code">${[0,1,2,3].map(i => `<span>${entering[i]!=null ? PICS[entering[i]][0] : ''}</span>`).join('')}</div>
      ${codeMsg ? `<p class="pg-tip">${esc(codeMsg)}</p>` : ''}
      <div class="pg-pad">${PICS.map(([e,n],i) => `<button data-pic="${i}" aria-label="${n}">${e}</button>`).join('')}</div>
      <button class="pg-btn" data-a="fundo">⌫ Undo</button><button class="pg-btn" data-a="close">Back</button>`);
  }
  async function joinCode(){
    const code = codeStr(entering), nowMs = Date.now();
    showPanel(`<div class="big">🏓</div><h2>Looking for the game…</h2>`);
    try{
      let found = null;
      for(const sl of [slotNow(), slotNow()-1]){ const x = await opts.friends.get(code + '_' + sl); if(x && x.game==='pong' && x.status==='wait' && !x.b && x.expires > nowMs && x.a.uid!==opts.friends.uid){ found = x; break; } }
      if(!found) throw 0;
      api = opts.friends;
      await api.update(found.id, {b:{who:myWho(), name:me.name, emoji:me.emoji||'', uid:opts.friends.uid}, status:'setup', updated:Date.now()});
      entering = null; watchGame(found.id);
    }catch(e){ api = opts.api; entering = []; codeMsg = 'That code didn’t work. Check the pictures with your friend and try again.'; say('That code didn’t work. Check the pictures with your friend.'); codePad(); }
  }
  panel.addEventListener('click', async e => {
    const b = e.target.closest('button'); if(!b || busy) return;
    audio();
    const a = b.dataset.a;
    if(b.dataset.cpu){ return startCpu(b.dataset.cpu); }
    if(b.dataset.who){
      const p = opts.people.find(x => x.who===b.dataset.who), gid = uid(), t = Date.now();
      busy = true;
      try{ await api.create(gid, {game:'pong', a:{who:me.who, name:me.name}, b:{who:p.who, name:p.name}, status:'invite', ts:t, updated:t}); watchGame(gid); }
      catch(err){ showPanel(`<h2>Couldn’t send the invite</h2><p>Check the internet connection and try again.</p><button class="pg-btn" data-a="close">Back</button>`); }
      busy = false; return;
    }
    if(b.dataset.pic!=null && entering){ entering.push(+b.dataset.pic); say(PICS[+b.dataset.pic][1]); codeMsg = ''; if(entering.length===4){ busy = true; await joinCode(); busy = false; } else codePad(); return; }
    if(a==='fundo'){ entering && entering.pop(); codeMsg = ''; return codePad(); }
    if(a==='fjoin'){ entering = []; codeMsg = ''; return codePad(); }
    if(a==='fmake'){
      busy = true;
      try{
        api = opts.friends; let gid = null, code = '';
        for(let t = 0; t < 6 && !gid; t++){ code = codeStr(Array.from(crypto.getRandomValues(new Uint8Array(4)), n => n % 16)); const cand = code + '_' + slotNow(); if(!(await api.get(cand))) gid = cand; }
        if(!gid) throw 0;
        const t = Date.now();
        await api.create(gid, {game:'pong', cross:true, code, a:{who:myWho(), name:me.name, emoji:me.emoji||'', uid:opts.friends.uid}, b:null, status:'wait', ts:t, updated:t, expires:t + SLOT});
        watchGame(gid);
      }catch(err){ api = opts.api; showPanel(`<h2>Couldn’t make a code</h2><p>Check the internet connection and try again.</p><button class="pg-btn" data-a="close">Back</button>`); }
      busy = false; return;
    }
    if(a==='sayCode' && d){ say(codePics(d.code).map(p => p[1]).join(', ')); return; }
    if(a==='close') return close();
    if(a==='cancel'){ if(id) await api.update(id, {status:'ended', endedBy:myWho(), endedReason:'invite cancelled', updated:Date.now()}).catch(() => {}); return close(); }
    if(a==='decline'){ await api.update(id, {status:'ended', endedBy:myWho(), endedReason:'said no thanks', updated:Date.now()}).catch(() => {}); return close(); }
    if(a==='accept'){
      const why = opts.canStart ? opts.canStart() : '';
      if(why) return showPanel(`<h2>Can’t play right now</h2><p>${esc(why)}</p><button class="pg-btn" data-a="decline">Tell them no thanks</button><button class="pg-btn" data-a="close">Back</button>`);
      await api.update(id, {status:'setup', updated:Date.now()}).catch(() => {}); return;
    }
  });

  fit();
  raf = requestAnimationFrame(frame);
  cur = {close, _cpu: lvl => startCpu(lvl), id: () => id, doc: () => d, _state: () => ({seg, vStart, vDur, next, myX, oppX, rtt, rt, now: now(), stats, skew, skewRtt, skewOk}), _setX: x => { myX = clamp(x, PW, W - PW); }, _ball: () => { const b = ballAt(now()); return b; }};
  if(id) watchGame(id); else lobby();
  return cur;
}

window.EPPong = {open, _const: {W, H, PW, R, LINE_A, LINE_B}, _cur: () => cur};
})();
