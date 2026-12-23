// ?fxlab: a floating panel of buttons that fire every effect (owned by the FX module).
// DOM only, top-right corner. Readout: fx.stats(), renderer programs, update ms (last / peak / avg).
export function installFxLab({ world, fx, controller }) {
  void controller;
  if (!fx || document.getElementById('fx-lab')) return;
  const el = document.createElement('div');
  el.id = 'fx-lab';
  el.style.cssText = [
    'position:fixed', 'top:64px', 'right:8px', 'z-index:9999', 'width:238px', 'padding:8px',
    'background:rgba(40,22,12,0.86)', 'color:#FFF4DC', 'font:11px/1.35 ui-monospace,Menlo,monospace',
    'border-radius:10px', 'box-shadow:0 4px 14px rgba(0,0,0,0.3)', 'user-select:none', 'pointer-events:auto',
  ].join(';');
  const out = document.createElement('pre');
  out.style.cssText = 'margin:0 0 6px;white-space:pre-wrap;font:inherit';
  el.appendChild(out);
  const grid = document.createElement('div');
  grid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr 1fr;gap:3px';
  el.appendChild(grid);

  const actors = () => [...world.actors.entries()];
  const actorOf = (pred) => actors().find(([sq, a]) => pred(sq, a))?.[1];
  const randomSquare = () => 'abcdefgh'[(Math.random() * 8) | 0] + (3 + ((Math.random() * 4) | 0));
  const dozes = [];
  let slow = false;
  let reduced = false;
  let q = 'regular';
  let avg = 0;

  const btn = (label, fn) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = 'font:11px ui-monospace,Menlo,monospace;padding:3px 2px;border-radius:5px;border:0;background:#F2B705;color:#3B1F14;cursor:pointer';
    b.addEventListener('click', (e) => { e.stopPropagation(); fn(b); });
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    grid.appendChild(b);
    return b;
  };
  const lab = {
    capture: (sq = randomSquare(), victimColor = Math.random() < 0.5 ? 'w' : 'b') => fx.capture({ at: world.squarePos(sq), attackerColor: victimColor === 'w' ? 'b' : 'w', victimType: 'P', victimColor }),
    checkStart: () => fx.checkStart(actorOf((sq, a) => a.type === 'K' && a.color === 'w') || actors()[0]?.[1]),
    checkStop: () => fx.checkStop(),
    promote: () => fx.promote(actorOf((sq, a) => a.type === 'P' && a.color === 'w') || actors()[0]?.[1]),
    win: (c = 'w') => fx.win(c),
    draw: () => fx.draw(),
    doze: () => {
      const list = actors();
      const a = list[(Math.random() * list.length) | 0]?.[1];
      if (a) dozes.push(fx.doze(a));
    },
    dozeStop: () => dozes.shift()?.stop(),
    wakeAll: () => { fx.wakeAll(); dozes.length = 0; },
    squirt: (team) => fx.squirt(team),
    rain: () => fx.rain(),
    smoke: (lv) => fx.smoke(lv),
    clear: () => fx.clear(),
    slow: (on = !slow) => { slow = on; fx.timeScale = slow ? 0.25 : 1; },
    reduced: (on = !reduced) => { reduced = on; fx.setReduced(on); },
    quality: (tier) => { q = tier; fx.setQuality(tier); },
    stress: () => { fx.win('w'); fx.rain({ count: 60, duration: 6 }); for (let k = 0; k < 4; k++) lab.capture(); setTimeout(() => { fx.win('b'); lab.promote(); }, 900); },
    gesture: (name, type, socket) => fx.gesture(name, actorOf((sq, a) => a.type === type && a.color === 'w') || actors()[0]?.[1], socket),
    freeze: (on = true) => { fx.timeScale = on ? 0 : slow ? 0.25 : 1; },
  };
  window.fxLab = lab;

  btn('capture', () => lab.capture());
  btn('check ▶', () => lab.checkStart());
  btn('check ■', () => lab.checkStop());
  btn('promote', () => lab.promote());
  btn('win W', () => lab.win('w'));
  btn('win B', () => lab.win('b'));
  btn('draw', () => lab.draw());
  btn('doze', () => lab.doze());
  btn('wakeAll', () => lab.wakeAll());
  btn('squirt M', () => lab.squirt('mustard'));
  btn('squirt K', () => lab.squirt('ketchup'));
  btn('rain', () => lab.rain());
  btn('smoke 0', () => lab.smoke(0));
  btn('smoke 1', () => lab.smoke(1));
  btn('smoke 2', () => lab.smoke(2));
  btn('stress', () => lab.stress());
  btn('clear', () => lab.clear());
  btn('peak ⟲', () => fx.resetPeak());
  btn('rook sq', () => lab.gesture('squirt', 'R', 'top'));
  btn('bish sizz', () => lab.gesture('sizzle', 'B', 'hand_R'));
  btn('queen kiss', () => lab.gesture('kiss', 'Q', 'mouth'));
  btn('king bonk', () => lab.gesture('bonk', 'K', 'hand_R'));
  const bSlow = btn('slow-mo', (b) => { lab.slow(); b.style.background = slow ? '#7DBA3C' : '#F2B705'; });
  const bRed = btn('reduced', (b) => { lab.reduced(); b.style.background = reduced ? '#7DBA3C' : '#F2B705'; });
  btn('quality', () => { const t = ['lite', 'regular', 'footlong']; lab.quality(t[(t.indexOf(q) + 1) % 3]); });
  void bSlow; void bRed;

  setInterval(() => {
    const s = fx.stats();
    avg = avg * 0.8 + s.ms * 0.2;
    const ri = world.renderer.info;
    out.textContent = `FX LAB  q=${q}${reduced ? ' reduced' : ''}${slow ? ' slow' : ''}\n` +
      `particles ${s.particles} (+${s.smoke} smoke)  dogs ${s.raindogs}\n` +
      `solid ${s.solid} soft ${s.soft}  fx draws ${s.draws}\n` +
      `programs ${ri.programs?.length ?? 0}  calls ${ri.render.calls}\n` +
      `update ${s.ms.toFixed(3)} ms  peak ${s.peakMs.toFixed(3)}  avg ${avg.toFixed(3)}`;
  }, 250);
  document.body.appendChild(el);
}
