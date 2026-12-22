/* Battleship for two players on their own devices, live over sync.
   Loaded on demand by index.html. Exposes window.EPBattle = {open(opts), watch(opts)}.
   opts (both): {
     me: {who, name},                      who = this device's role id
     people: [{who, name, kid}],           everyone in the family (including me)
     api: {create(id,data), update(id,fields), sub(id,cb) -> unsub, subActive(cb) -> unsub},
   }
   open() also takes: battle (id to resume), canStart() -> '' or a reason, time: {left(), spend(sec), flush()} or null,
                      onWin(oppName), onClose().
   watch() also takes: onOpen(id), allowed() -> bool.
   Battle doc: {a:{who,name}, b:{who,name}, status:'invite'|'setup'|'play'|'done'|'ended', ships:{a,b}, ready:{a,b},
                shots:{a:{idx:ts}, b:{idx:ts}}, turn, winner, last, endedBy, ts, updated} */
(function(){
'use strict';
const N = 8, FLEET = [['Battleship',4],['Cruiser',3],['Submarine',3],['Destroyer',2]];
const STALE = 6*3600e3;
const esc = s => String(s==null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2,7);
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

const CSS = `
#ep-bs{position:fixed;inset:0;z-index:60;background:#0b0d1c;color:#fff;display:flex;flex-direction:column;font:500 16px/1.3 Fredoka,ui-rounded,system-ui,sans-serif;
  padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);user-select:none;-webkit-user-select:none;overflow:auto}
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
#ep-bs .bs-grid{display:grid;grid-template-columns:repeat(${N},1fr);gap:3px;width:min(92vw,420px);aspect-ratio:1;background:#0e2a52;padding:4px;border-radius:12px}
#ep-bs .bs-grid.small{width:min(56vw,230px);gap:2px;padding:3px;border-radius:9px}
#ep-bs .bs-c{background:#15457f;border-radius:5px;display:flex;align-items:center;justify-content:center;font-size:clamp(12px,4.6vmin,24px);line-height:1;padding:0;aspect-ratio:1}
#ep-bs .small .bs-c{border-radius:3px;font-size:clamp(9px,2.6vmin,14px)}
#ep-bs .bs-c.ship{background:#8a93b8}
#ep-bs .bs-c.miss::after{content:'';width:22%;height:22%;border-radius:50%;background:#d9e4ff}
#ep-bs .bs-c.hit{background:#ff6b3d}
#ep-bs .bs-c.sunk{background:#7a1f12}
#ep-bs .bs-c.last{box-shadow:0 0 0 3px #ffc93c inset}
#ep-bs .bs-grid.aim .bs-c:not(.hit):not(.miss):not(.sunk){background:#1b5aa3}
#ep-bs .bs-grid.aim .bs-c:not(.hit):not(.miss):not(.sunk):active{background:#ffc93c}
#ep-bs .bs-turn{font-weight:700;font-size:20px;padding:8px 18px;border-radius:999px;background:#22264a}
#ep-bs .bs-turn.me{background:#ffc93c;color:#231c4f}
#ep-bs .bs-note{min-height:22px;font-weight:600;color:#ffc93c;text-align:center}
#ep-bs .bs-lab{font-size:14px;color:#8f95c8;font-weight:600}
#ep-bs .bs-fleet{display:flex;flex-wrap:wrap;gap:6px;justify-content:center;font-size:13px}
#ep-bs .bs-fleet span{background:#171a36;border-radius:999px;padding:3px 10px}
#ep-bs .bs-fleet span.gone{text-decoration:line-through;opacity:.5}
#ep-bs .bs-big{font-size:56px;line-height:1}
#bs-banner{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:55;background:#231c4f;color:#fff;border-radius:18px;padding:12px 14px;display:flex;align-items:center;gap:10px;
  box-shadow:0 10px 30px rgba(0,0,0,.3);font:500 15px/1.3 system-ui,sans-serif;max-width:520px;margin:0 auto}
#bs-banner[hidden]{display:none}
#bs-banner b{font-weight:700}
#bs-banner .t{flex:1}
#bs-banner button{border:0;border-radius:999px;padding:9px 14px;font:600 15px system-ui,sans-serif;cursor:pointer;background:#3a3470;color:#fff}
#bs-banner button.go{background:#ffc93c;color:#231c4f}
body.adult #bs-banner{background:#1f1a17}
@media (orientation:landscape) and (min-width:700px){
  #ep-bs .bs-body.playing{flex-direction:row;flex-wrap:wrap;justify-content:center;align-items:flex-start;max-width:980px}
  #ep-bs .bs-grid{width:min(46vw,420px)} #ep-bs .bs-grid.small{width:min(30vw,260px)}
}`;
let styled = false;
const style = () => { if(styled) return; const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st); styled = true; };

let cur = null;
function open(opts){
  style();
  if(cur) cur.close(true);
  const root = document.createElement('div'); root.id = 'ep-bs';
  root.innerHTML = `<div class="bs-bar"><button class="bs-x" type="button" aria-label="Close">✕</button><div class="bs-t">Battleship</div></div><div class="bs-body"></div>`;
  document.body.appendChild(root);
  const body = root.querySelector('.bs-body'), me = opts.me;
  let promoting = false, id = opts.battle || null, d = null, unsub = null, closed = false, note = '', spendT = 0, lastSeenShot = '', placing = null, busy = false;
  const S = () => sideOf(d, me.who);

  const close = silent => { if(closed) return; closed = true; if(unsub) unsub(); clearInterval(spendT); if(opts.time) opts.time.flush(); root.remove(); cur = null; if(!silent && opts.onClose) opts.onClose(); };
  root.querySelector('.bs-x').onclick = () => {
    if(d && (d.status==='setup' || d.status==='play') && !confirm('Leave this game? It ends the game for both players and nobody gets points.')) return;
    if(d && id){
      const st = d.status, s = S();
      if(st==='invite' && s==='a') opts.api.update(id, {status:'ended', endedBy:me.who, updated:Date.now()});
      else if(st==='setup' || st==='play') opts.api.update(id, {status:'ended', endedBy:me.who, updated:Date.now()});
    }
    close();
  };

  function watchBattle(bid){
    id = bid; if(unsub) unsub();
    unsub = opts.api.sub(bid, doc => { d = doc; step(); });
  }
  function step(){
    if(closed) return;
    if(!d){ return paint(`<h2>Game not found</h2><p>It may have ended.</p><button class="bs-btn" data-a="close">Back</button>`); }
    const s = S();
    if(d.status==='setup' && d.ready && d.ready.a && d.ready.b && s==='a' && !promoting){
      promoting = true; opts.api.update(id, {status:'play', turn: Math.random() < .5 ? 'a' : 'b', updated:Date.now()}).catch(() => { promoting = false; });
    }
    if(opts.time && d.status!=='play') opts.time.flush();
    if(opts.time && !spendT) spendT = setInterval(() => { if(d && d.status==='play' && !document.hidden) opts.time.spend(1); }, 1000);
    if(d.status==='play' || d.status==='done'){
      const l = d.last;
      const key = l ? l.by + ':' + l.idx : '';
      if(key && key!==lastSeenShot){
        lastSeenShot = key;
        const mine = l.by===s, oppName = d[other(s)].name;
        note = mine ? (l.sunk ? `You sank ${oppName}’s ${l.sunk}!` : l.hit ? 'Hit! 💥' : 'Miss.')
                    : (l.sunk ? `${oppName} sank your ${l.sunk}.` : l.hit ? `${oppName} hit your ship!` : `${oppName} missed.`);
        if(navigator.vibrate && !mine && l.hit) try{ navigator.vibrate(120); }catch(e){}
      }
    }
    render();
  }
  function paint(html, cls){ body.className = 'bs-body' + (cls ? ' '+cls : ''); body.innerHTML = html; }

  function grid(kind, ships, shots, lastIdx, aim){
    const own = kind.startsWith('own'), small = kind==='own', cells = shipCells(ships), sunk = new Set(sunkShips(ships, shots).flatMap(k => ships[k]));
    let h = `<div class="bs-grid${small ? ' small' : ''}${aim ? ' aim' : ''}" role="grid">`;
    for(let i = 0; i < N*N; i++){
      const shot = shots && shots[i], isShip = cells.has(i);
      let c = 'bs-c';
      if(own && isShip) c += ' ship';
      if(shot) c += sunk.has(i) ? ' sunk' : isShip ? ' hit' : ' miss';
      if(i===lastIdx) c += ' last';
      h += aim && !shot ? `<button type="button" class="${c}" data-fire="${i}" aria-label="Row ${Math.floor(i/N)+1}, column ${i%N+1}"></button>` : `<div class="${c}"></div>`;
    }
    return h + '</div>';
  }
  const fleetList = (ships, shots) => { const gone = new Set(sunkShips(ships, shots)); return `<div class="bs-fleet">${FLEET.map(([n,l],i) => `<span class="${gone.has('s'+i) ? 'gone' : ''}">${n} (${l})</span>`).join('')}</div>`; };

  function render(){
    if(!id) return lobby();
    if(!d) return paint('<p>Loading…</p>');
    const s = S(), o = s && other(s), opp = o ? d[o] : null;
    if(!s) return paint(`<h2>This game is between ${esc(d.a.name)} and ${esc(d.b.name)}</h2><button class="bs-btn" data-a="close">Back</button>`);
    if(d.status==='invite'){
      if(s==='a') return paint(`<div class="bs-big">⚓</div><h2>Waiting for ${esc(opp.name)}</h2><p>${esc(opp.name)} gets an invite on their phone or iPad. Open the app there and tap Play.</p><button class="bs-btn" data-a="cancel">Cancel invite</button>`);
      return paint(`<div class="bs-big">⚓</div><h2>${esc(opp.name)} wants to play Battleship</h2><button class="bs-btn gold" data-a="accept">Play</button><button class="bs-btn" data-a="decline">No thanks</button>`);
    }
    if(d.status==='ended'){
      const by = d.endedBy===me.who ? 'You' : (d.a.who===d.endedBy ? d.a.name : d.b.name);
      return paint(`<div class="bs-big">⚓</div><h2>Game over</h2><p>${esc(by)} ended the game${d.endedReason ? ' ('+esc(d.endedReason)+')' : ''}. No points this time.</p><button class="bs-btn gold" data-a="close">Back</button>`);
    }
    if(d.status==='setup'){
      const ready = d.ready && d.ready[s];
      if(!ready){
        placing = placing || placeFleet();
        return paint(`<h2>Place your ships</h2><p>Tap Shuffle until you like where they are. ${esc(opp.name)} can’t see them.</p>
          ${grid('own-big', placing, {}, -1, false)}
          ${fleetList(placing, {})}
          <button class="bs-btn" data-a="shuffle">Shuffle</button><button class="bs-btn gold" data-a="ready">Ready</button>`, '');
      }
      return paint(`<h2>Ready!</h2><p>Waiting for ${esc(opp.name)} to place their ships…</p>${grid('own', d.ships[s], {}, -1, false)}`);
    }
    if(d.status==='play' || d.status==='done'){
      const myShots = (d.shots && d.shots[s]) || {}, theirShots = (d.shots && d.shots[o]) || {};
      const myTurn = d.status==='play' && d.turn===s;
      const last = d.last || {};
      const top = d.status==='done'
        ? (d.winner===s ? `<div class="bs-big">🏆</div><h2>You won!</h2>${d.prize && d.prize[s] ? `<p>+${d.prize[s]} points</p>` : ''}` : `<div class="bs-big">⚓</div><h2>${esc(opp.name)} won</h2><p>Good game! Try again soon.</p>`)
        : `<div class="bs-turn${myTurn ? ' me' : ''}">${myTurn ? 'Your turn: tap a square to fire' : esc(opp.name) + '’s turn'}</div>`;
      const timeLine = opts.time && d.status==='play' ? `<p class="bs-lab">Game time left: ${fmt(opts.time.left())}${opts.time.left() <= 0 ? ' (finish this game)' : ''}</p>` : '';
      return paint(`${top}<div class="bs-note">${esc(note)}</div>
        <div style="display:flex;flex-direction:column;align-items:center;gap:6px"><div class="bs-lab">${esc(opp.name)}’s waters</div>${grid('enemy', d.ships[o], myShots, last.by===s ? last.idx : -1, myTurn)}${fleetList(d.ships[o], myShots)}</div>
        <div style="display:flex;flex-direction:column;align-items:center;gap:6px"><div class="bs-lab">Your ships</div>${grid('own', d.ships[s], theirShots, last.by===o ? last.idx : -1, false)}</div>
        ${timeLine}${d.status==='done' ? '<button class="bs-btn gold" data-a="close">Back</button>' : ''}`, 'playing');
    }
  }
  const fmt = sec => { sec = Math.max(0, Math.ceil(sec)); return Math.floor(sec/60) + ':' + String(sec%60).padStart(2,'0'); };

  function lobby(){
    const why = opts.canStart ? opts.canStart() : '';
    if(why) return paint(`<div class="bs-big">⚓</div><h2>Battleship</h2><p>${esc(why)}</p><button class="bs-btn" data-a="close">Back</button>`);
    const others = opts.people.filter(p => p.who!==me.who);
    paint(`<div class="bs-big">⚓</div><h2>Who do you want to play?</h2><p>They play on their own phone or iPad. Sink all their ships first to win.</p>
      <div class="bs-list">${others.map(p => `<button type="button" class="bs-who" data-who="${esc(p.who)}">${esc(p.emoji || '')} ${esc(p.name)}<span>Invite</span></button>`).join('')}</div>`);
  }

  body.addEventListener('click', async e => {
    const b = e.target.closest('button'); if(!b || busy) return;
    const s = S(), o = s && other(s);
    if(b.dataset.who){
      const p = opts.people.find(x => x.who===b.dataset.who);
      const bid = uid(), now = Date.now();
      busy = true;
      try{ await opts.api.create(bid, {a:{who:me.who, name:me.name}, b:{who:p.who, name:p.name}, status:'invite', ready:{a:false, b:false}, ships:{}, shots:{a:{}, b:{}}, ts:now, updated:now}); watchBattle(bid); }
      catch(err){ note = ''; paint(`<h2>Couldn’t send the invite</h2><p>Check the internet connection and try again.</p><button class="bs-btn" data-a="close">Back</button>`); }
      busy = false; return;
    }
    const a = b.dataset.a;
    if(a==='close') return close();
    if(a==='cancel'){ await opts.api.update(id, {status:'ended', endedBy:me.who, endedReason:'invite cancelled', updated:Date.now()}); return close(); }
    if(a==='decline'){ await opts.api.update(id, {status:'ended', endedBy:me.who, endedReason:'said no thanks', updated:Date.now()}); return close(); }
    if(a==='accept'){
      const why = opts.canStart ? opts.canStart() : '';
      if(why){ paint(`<h2>Can’t play right now</h2><p>${esc(why)}</p><button class="bs-btn" data-a="decline">Tell them no thanks</button><button class="bs-btn" data-a="close">Back</button>`); return; }
      await opts.api.update(id, {status:'setup', updated:Date.now()}); return;
    }
    if(a==='shuffle'){ placing = placeFleet(); return render(); }
    if(a==='ready'){ b.disabled = true; await opts.api.update(id, {['ships.'+s]:placing, ['ready.'+s]:true, updated:Date.now()}); return; }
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
    try{
      if(won){
        upd.status = 'done'; upd.winner = s;
        const prize = opts.onWin ? opts.onWin(d[o].name) : 0;
        if(prize) upd['prize.'+s] = prize;
      }
      await opts.api.update(id, upd);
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
    const mine = list.filter(d => (d.a.who===me || d.b.who===me) && ['invite','setup','play'].includes(d.status) && now - (d.updated||d.ts||0) < STALE && !hidden.has(d.id + d.status) && !(cur && cur.id()===d.id));
    const inc = mine.find(d => d.status==='invite' && d.b.who===me), going = mine.find(d => d.status!=='invite');
    const d = inc || going;
    if(!d){ bar.hidden = true; return; }
    const opp = d.a.who===me ? d.b.name : d.a.name;
    bar.innerHTML = inc
      ? `<span class="t">⚓ <b>${esc(opp)}</b> wants to play Battleship</span><button class="go" data-a="open">Play</button><button data-a="later">Later</button>`
      : `<span class="t">⚓ Battleship with <b>${esc(opp)}</b> is going</span><button class="go" data-a="open">Open</button><button data-a="later">✕</button>`;
    bar.dataset.id = d.id; bar.dataset.k = d.id + d.status; bar.hidden = false;
  };
  bar.onclick = e => { const b = e.target.closest('button'); if(!b) return;
    if(b.dataset.a==='open'){ bar.hidden = true; opts.onOpen(bar.dataset.id); }
    else { hidden.add(bar.dataset.k); show(); } };
  const un = opts.api.subActive(rows => { list = rows; show(); });
  const t = setInterval(show, 4000);
  watching = () => { un && un(); clearInterval(t); bar.remove(); watching = null; };
  return {refresh: show, stop: watching};
}

window.EPBattle = {open, watch, _place: placeFleet, _cur: () => cur};
})();
