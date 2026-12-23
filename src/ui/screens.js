// Screens: the title (loading -> "Fire up the grill!" -> main menu) and the cards that open over
// it or over a game: setup, Meet the Dogs, Rules of the Grill and Condiments (settings).
// While any screen is open the game is paused (hud.block keeps the AI waiting) and the board keeps
// rendering behind: on the title it slowly orbits. Meet the Dogs leaves a transparent window in
// its card where the showcase draws a live turntable (src/render/showcase.js).
import { COPY, t } from '../content/copy.js';
import { BIOS, BIO_ORDER, AI_PORTRAITS, SECRET_BIOS } from '../content/bios.js';
import { h } from './dom.js';
import { GLYPH } from './hud.js';

const TEAM = { w: 'mustard', b: 'ketchup' };
const TEAM_LABEL = { w: COPY.setup.mustard, b: COPY.setup.ketchup };
const MENU_ICON = { resume: '▶️', ai: '🔥', '2p': '🍽️', meet: '🐶', rules: '📜', settings: '🧂' };

/** A mini board showing how a piece moves (dots = moves, rings = captures). */
export function moveDiagram(type, color = 'w', portrait = null) {
  const N = type === 'Q' || type === 'R' || type === 'B' ? 7 : 5;
  const c = (N - 1) / 2;
  const pr = type === 'P' ? N - 2 : c; // the pawn sits low and marches up
  const cells = [];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = x - c;
      const dy = pr - y; // > 0 = forward
      const ax = Math.abs(dx);
      const ay = Math.abs(dy);
      let kind = '';
      if (dx === 0 && dy === 0) kind = 'me';
      else if (type === 'K') kind = Math.max(ax, ay) === 1 ? 'go' : '';
      else if (type === 'Q') kind = dx === 0 || dy === 0 || ax === ay ? 'go' : '';
      else if (type === 'R') kind = dx === 0 || dy === 0 ? 'go' : '';
      else if (type === 'B') kind = ax === ay ? 'go' : '';
      else if (type === 'N') kind = ax * ay === 2 ? 'go' : '';
      else if (type === 'P') kind = dx === 0 && dy === 1 ? 'go' : dx === 0 && dy === 2 ? 'first' : ax === 1 && dy === 1 ? 'bite' : '';
      const me = kind === 'me'
        ? (portrait
          ? h('img', { class: 'portrait', src: portrait, alt: '', draggable: 'false' })
          : h('span', { class: `portrait glyph team-${TEAM[color]}`, 'data-ptype': type, 'data-pcolor': color }, GLYPH[type.toLowerCase()]))
        : null;
      cells.push(h('i', { class: `cell ${(x + y) % 2 ? 'dk' : 'lt'} ${kind}` }, me));
    }
  }
  return h('div', { class: `diagram n${N}`, style: `--n:${N}`, role: 'img', 'aria-label': BIOS[type]?.moves || type }, cells);
}

export function createScreens(root, { settings, hud, showcase, sfx = () => {}, events }) {
  const layer = h('div', { class: 'screen-layer' });
  root.insertBefore(layer, hud.layers.dialogs);
  const stack = []; // [{ name, el, onClose, opener, onKey }]
  const portrait = (type, color) => showcase?.portrait(type, color) || null;
  const pimg = (type, color, cls = '') => {
    const src = portrait(type, color);
    return src
      ? h('img', { class: `portrait ${cls}`, src, alt: '', draggable: 'false' })
      : h('span', { class: `portrait glyph team-${TEAM[color]} ${cls}`, 'data-ptype': type, 'data-pcolor': color, 'aria-hidden': 'true' }, GLYPH[type.toLowerCase()] ?? '🌭');
  };

  function sync() {
    const titleOpen = stack.some((s) => s.name === 'title');
    document.documentElement.dataset.screen = titleOpen ? 'title' : 'game';
    layer.dataset.top = stack.at(-1)?.name ?? '';
    if (stack.length) hud.block('screens');
    else hud.unblock('screens');
    hud.syncModal?.();
    events.onScreensChange?.({ title: titleOpen, top: stack.at(-1)?.name ?? null });
  }

  function push(entry) {
    stack.push(entry);
    layer.append(entry.el);
    sync();
    requestAnimationFrame(() => entry.el.classList.add('open'));
  }

  function remove(entry, { restoreFocus = true } = {}) {
    const i = stack.indexOf(entry);
    if (i < 0) return;
    stack.splice(i, 1);
    entry.onClose?.();
    entry.resize?.disconnect();
    entry.el.classList.remove('open');
    entry.el.classList.add('closing');
    // a closing screen takes no more presses or focus (a double press would act twice); focus inside
    // it (a name field after Start) lets go now rather than when the screen is gone. A card's backdrop
    // stays live to catch a second press (an inert one would pass it through to what's behind)
    if (entry.el.contains(document.activeElement)) document.activeElement.blur();
    if (entry.card) entry.card.inert = true;
    else entry.el.inert = true;
    setTimeout(() => entry.el.remove(), 260);
    sync();
    if (restoreFocus && entry.opener && document.contains(entry.opener)) entry.opener.focus?.({ preventScroll: true });
  }

  const find = (name) => stack.find((s) => s.name === name);

  // ================================================================== title
  let titleParts = null;
  function buildTitle() {
    // not live: the jokes rotate every 850 ms; the progress bar carries the state
    const line = h('div', { class: 'loading-line' }, COPY.app.loading[0]);
    const fill = h('i', { class: 'sausage-fill' });
    const loading = h('div', { class: 'title-loading' },
      h('div', { class: 'grill-bar', role: 'progressbar', 'aria-label': COPY.app.loadingLabel, 'aria-valuemin': '0', 'aria-valuemax': '100' },
        h('div', { class: 'sausage' }, fill, h('b', { class: 'grill-marks', 'aria-hidden': 'true' }))),
      line);
    const fire = h('button', { class: 'fire-btn', type: 'button', 'data-autofocus': true, onclick: () => fireUp() },
      h('span', { class: 'flame', 'aria-hidden': 'true' }, '🔥'), h('span', {}, COPY.app.fireUp));
    const menu = h('nav', { class: 'title-menu', 'aria-label': COPY.menu.mainMenu });
    const mute = h('button', { class: 'chip-btn title-mute', type: 'button', onclick: () => { hud.onMute?.(); paintMute(); } });
    const paintMute = () => {
      mute.textContent = settings.get('muted') ? '🔇' : '🔊';
      mute.title = settings.get('muted') ? COPY.actions.unmute : COPY.actions.mute;
      mute.setAttribute('aria-label', mute.title);
    };
    paintMute();
    const panel = h('div', { class: 'title-panel' },
      h('div', { class: 'title-logo' },
        h('div', { class: 'title-stand' }, t('menu.opening', { stand: COPY.app.stand })),
        h('h1', { class: 'title-word', 'aria-label': COPY.app.title },
          h('span', { class: 'w1' }, 'BECKY'), h('span', { class: 'w2' }, 'CHESS')),
        h('div', { class: 'title-tag' }, COPY.app.tagline)),
      loading, fire, menu);
    const el = h('section', { class: 'screen title-screen', 'data-phase': 'loading' }, panel, mute);
    let li = 0;
    const timer = setInterval(() => {
      li = (li + 1) % COPY.app.loading.length;
      line.textContent = COPY.app.loading[li];
    }, 850);
    titleParts = { el, line, fill, fire, menu, timer, paintMute };
    return el;
  }

  function renderMenu() {
    const P = titleParts;
    if (!P) return;
    const inGame = events.inGame();
    const items = [];
    if (inGame) items.push(['resume', COPY.menu.resume, () => api.resume(), 'primary']);
    items.push(['ai', COPY.menu.vsAI, () => api.openSetup('ai'), inGame ? '' : 'primary']);
    items.push(['2p', COPY.menu.twoPlayer, () => api.openSetup('2p'), '']);
    items.push(['meet', COPY.menu.meet, () => api.openMeet(), '']);
    items.push(['rules', COPY.menu.rules, () => api.openRules(), '']);
    items.push(['settings', COPY.menu.settings, () => api.openSettings(), '']);
    P.menu.replaceChildren(...items.map(([key, label, fn, cls], i) => h('button', {
      class: `menu-btn ${cls}`, type: 'button', 'data-menu': key, style: `--i:${i}`,
      onclick: () => { sfx('ui'); fn(); },
    }, h('span', { class: 'menu-icon', 'aria-hidden': 'true' }, MENU_ICON[key]), h('span', { class: 'menu-label' }, label))));
  }

  function fireUp() {
    const P = titleParts;
    if (!P || P.el.dataset.phase === 'menu') return;
    events.onFireUp?.();
    setPhase('menu');
  }

  function setPhase(phase) {
    const P = titleParts;
    if (!P) return;
    P.el.dataset.phase = phase;
    if (phase !== 'loading') clearInterval(P.timer);
    if (phase === 'ready') P.fire.focus({ preventScroll: true });
    if (phase === 'menu') {
      renderMenu();
      requestAnimationFrame(() => P.menu.querySelector('button')?.focus({ preventScroll: true }));
    }
  }

  // ================================================================== cards
  function openCard(name, build, { cls = '', dim = true, onClose = null, label = '' } = {}) {
    const old = find(name);
    if (old) remove(old, { restoreFocus: false });
    const opener = document.activeElement;
    const card = h('div', { class: `card card-${name} ${cls}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': label || name });
    const el = h('section', { class: `screen card-screen ${dim ? 'dim' : 'clear'}`, 'data-card': name });
    // only while it's open: a press on a closing backdrop mustn't close the screen underneath
    el.addEventListener('pointerdown', (e) => { if (e.target === el && stack.includes(entry)) api.back(); });
    el.append(card);
    const entry = { name, el, card, onClose, opener, onKey: null };
    build(card, entry);
    // .at-end: scrolled to the bottom, so phone.css drops its "more below" fade off the last content
    const atEnd = () => card.classList.toggle('at-end', card.scrollTop + card.clientHeight >= card.scrollHeight - 2);
    card.addEventListener('scroll', atEnd, { passive: true });
    entry.resize = new ResizeObserver(atEnd);
    entry.resize.observe(card);
    push(entry);
    sfx('dialog');
    const focus = card.querySelector('[data-autofocus]') || card.querySelector('button, input, [tabindex]');
    focus?.focus({ preventScroll: true });
    return entry;
  }

  const closeBtn = (label = COPY.meet.back) => h('button', { class: 'card-close', type: 'button', 'aria-label': label, title: label, onclick: () => api.back() }, '✕');

  // ------------------------------------------------------------------ setup
  function openSetup(mode = 'ai') {
    return openCard('setup', (card) => {
      let level = Math.max(1, Math.min(5, Number(settings.get('level')) || 2));
      let side = settings.get('side') || 'w';
      const nameIn = h('input', { class: 'name-in', type: 'text', maxlength: '18', spellcheck: 'false', autocomplete: 'off', value: settings.get('nameVsAi') || COPY.setup.defaultName, 'aria-label': COPY.setup.nameLabel });
      const p1In = h('input', { class: 'name-in', type: 'text', maxlength: '18', spellcheck: 'false', autocomplete: 'off', value: settings.get('name1') || COPY.setup.p1Default, 'aria-label': COPY.setup.p1Label });
      const p2In = h('input', { class: 'name-in', type: 'text', maxlength: '18', spellcheck: 'false', autocomplete: 'off', value: settings.get('name2') || COPY.setup.p2Default, 'aria-label': COPY.setup.p2Label });
      for (const inp of [nameIn, p1In, p2In]) {
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') start(); });
        // an on-screen keyboard slides up over the lower half: keep the field in view once it settles
        inp.addEventListener('focus', () => setTimeout(() => inp.scrollIntoView?.({ block: 'center', behavior: 'smooth' }), 350));
        inp.setAttribute('enterkeyhint', 'go');
      }
      const tabs = h('div', { class: 'tabs', role: 'group', 'aria-label': COPY.setup.modeGroup });
      const body = h('div', { class: 'setup-body' });
      const summary = h('p', { class: 'setup-summary', 'aria-live': 'polite' });

      const tab = (m, label) => h('button', {
        type: 'button', class: `tab ${mode === m ? 'on' : ''}`, 'aria-pressed': mode === m ? 'true' : 'false', 'data-mode': m,
        onclick: () => { if (mode !== m) { mode = m; sfx('select'); draw(); } },
      }, label);

      const aiColor = () => (side === 'b' ? 'w' : 'b');
      // ladder portraits wear the team you picked (Random shows Mustard)
      const pickColor = () => (side === 'b' ? 'b' : 'w');
      const rung = (ai, i) => {
        const lvl = i + 1;
        return h('button', {
          type: 'button', class: `rung ${level === lvl ? 'on' : ''}`, 'aria-pressed': level === lvl ? 'true' : 'false', 'data-level': lvl,
          onclick: () => { level = lvl; sfx('select'); draw(`[data-level="${lvl}"]`); },
        },
        h('span', { class: 'rung-portrait', 'data-ptype': AI_PORTRAITS[lvl], 'aria-hidden': 'true' },
          h('span', { class: 'rung-portrait-cut' }, pimg(AI_PORTRAITS[lvl], pickColor()))),
        h('b', { class: 'rung-name' }, ai.name),
        h('span', { class: 'spice', role: 'img', 'aria-label': `${COPY.setup.spice}: ${lvl} of 5` },
          [1, 2, 3, 4, 5].map((k) => h('i', { class: k <= lvl ? 'hot' : '' }, '🌶'))),
        h('small', {}, ai.blurb));
      };
      const sideBtn = (s, label, note) => h('button', {
        type: 'button', class: `side side-${s} ${side === s ? 'on' : ''}`, 'aria-pressed': side === s ? 'true' : 'false', 'data-side': s,
        onclick: () => { side = s; sfx('select'); draw(`[data-side="${s}"]`); },
      }, h('span', { class: `team-chip chip-${s}`, 'aria-hidden': 'true' }), h('span', {}, h('b', {}, label), note ? h('small', {}, note) : null));

      function aiBody() {
        const ai = COPY.ai[level - 1];
        summary.textContent = side === 'r'
          ? t('setup.randomSummary', { random: COPY.setup.random })
          : `${t('setup.yourTeam', { team: TEAM_LABEL[side].replace('Team ', '') })} · ${t('setup.aiTeam', { ai: ai.name, team: TEAM_LABEL[aiColor()] })}`;
        return [
          h('h3', {}, COPY.setup.heading),
          h('div', { class: 'ladder' }, COPY.ai.map(rung)),
          h('h3', {}, COPY.setup.teamHeading),
          h('div', { class: 'sides' },
            sideBtn('w', COPY.setup.mustard, COPY.setup.mustardNote),
            sideBtn('b', COPY.setup.ketchup, COPY.setup.ketchupNote),
            sideBtn('r', COPY.setup.random, COPY.setup.randomNote)),
          h('label', { class: 'name-row' }, h('span', {}, COPY.setup.nameLabel), nameIn),
          summary,
        ];
      }
      function twoBody() {
        summary.textContent = '';
        return [
          h('h3', {}, COPY.setup.twoHeading),
          h('div', { class: 'two-names' },
            h('label', { class: 'name-row' }, h('span', { class: 'team-chip chip-w', 'aria-hidden': 'true' }), h('span', {}, COPY.setup.p1Label), p1In),
            h('label', { class: 'name-row' }, h('span', { class: 'team-chip chip-b', 'aria-hidden': 'true' }), h('span', {}, COPY.setup.p2Label), p2In)),
          toggleRow('cameraSwing', COPY.settings.cameraSwing),
          h('p', { class: 'setup-note' }, COPY.setup.twoNote),
        ];
      }
      function draw(focusSel = null) {
        tabs.replaceChildren(tab('ai', COPY.setup.vsTab), tab('2p', COPY.setup.twoTab));
        body.replaceChildren(...(mode === 'ai' ? aiBody() : twoBody()));
        body.dataset.mode = mode;
        if (focusSel) body.querySelector(focusSel)?.focus({ preventScroll: true });
      }

      async function start() {
        if (events.gameInProgress()) {
          const ok = await hud.confirm({ title: COPY.confirm.newTitle, yes: COPY.confirm.newYes, no: COPY.confirm.newNo });
          if (!ok) return;
        }
        let opts;
        if (mode === 'ai') {
          const name = nameIn.value.trim() || COPY.setup.defaultName;
          // remember a typed name; the default is stored as '' so it can change later
          settings.set('nameVsAi', name === COPY.setup.defaultName ? '' : name);
          settings.set('level', level);
          settings.set('side', side);
          const human = side === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : side;
          if (side === 'r') hud.toast(t('setup.randomToast', { team: TEAM_LABEL[human] }));
          opts = { mode: 'ai', level, human, names: { [human]: name } };
        } else {
          const n1 = p1In.value.trim() || COPY.setup.p1Default;
          const n2 = p2In.value.trim() || COPY.setup.p2Default;
          settings.set('name1', n1 === COPY.setup.p1Default ? '' : n1);
          settings.set('name2', n2 === COPY.setup.p2Default ? '' : n2);
          opts = { mode: '2p', human: 'w', names: { w: n1, b: n2 } };
        }
        api.closeAll();
        events.onStart(opts);
      }

      draw();
      card.append(
        closeBtn(),
        h('h2', {}, mode === '2p' ? COPY.menu.twoPlayer : COPY.menu.vsAI),
        tabs, body,
        h('div', { class: 'dialog-buttons' },
          h('button', { class: 'act primary big', type: 'button', 'data-autofocus': true, 'data-start': true, onclick: start }, COPY.setup.start),
          h('button', { class: 'link-btn', type: 'button', onclick: () => api.back() }, COPY.setup.back)),
      );
      // the heading follows the tab
      const h2 = card.querySelector('h2');
      tabs.addEventListener('click', () => { h2.textContent = mode === '2p' ? COPY.menu.twoPlayer : COPY.menu.vsAI; });
    }, { label: COPY.setup.heading });
  }

  // ------------------------------------------------------------------ toggles shared by setup + settings
  function toggleRow(key, label) {
    const sw = h('button', { type: 'button', role: 'switch', class: 'switch', 'data-setting': key, 'aria-label': label });
    const paint = () => sw.setAttribute('aria-checked', String(!!settings.get(key)));
    sw.addEventListener('click', () => { settings.set(key, !settings.get(key)); paint(); sfx('ui'); });
    paint();
    const row = h('div', { class: 'set-row set-toggle', 'data-row': key }, h('span', { class: 'set-label' }, label), sw);
    // the whole row is the target, not just the little switch
    row.addEventListener('click', (e) => { if (e.target !== sw && !sw.contains(e.target)) sw.click(); });
    return row;
  }

  // ------------------------------------------------------------------ Meet the Dogs
  function openMeet(type = 'K', color = 'w') {
    // the secret menu (Corny) joins the line-up once Corn Dog Mode has been found this session
    const secret = !!showcase?.world?.cornFound;
    const ORDER = secret ? [...BIO_ORDER, 'C'] : BIO_ORDER;
    const BIO = secret ? { ...BIOS, ...SECRET_BIOS } : BIOS;
    let cur = ORDER.includes(type) ? type : 'K';
    let col = color === 'b' ? 'b' : 'w';
    let pokes = 0;
    return openCard('meet', (card, entry) => {
      const stage = h('div', { class: 'meet-stage', role: 'img', 'aria-label': BIO[cur].name });
      const hint = h('div', { class: 'meet-hint' }, COPY.meet.spin);
      const teamBtns = h('div', { class: 'team-toggle', role: 'group', 'aria-label': COPY.meet.teamGroup });
      const info = h('div', { class: 'meet-info', 'aria-live': 'polite' });
      const tabs = h('nav', { class: 'meet-tabs', 'aria-label': COPY.meet.title });

      // the tabs and team buttons are aria-pressed toggles, repainted on every change: focus moves to the
      // new copy of the pressed one, so a keyboard press doesn't drop focus to the page
      const repaint = (box, kids, sel) => {
        const had = box.contains(document.activeElement);
        box.replaceChildren(...kids);
        if (had) box.querySelector(sel)?.focus({ preventScroll: true });
      };
      const paintTeam = () => repaint(teamBtns, ['w', 'b'].map((c) => h('button', {
        type: 'button', class: `team-btn team-${TEAM[c]} ${col === c ? 'on' : ''}`, 'aria-pressed': col === c ? 'true' : 'false',
        onclick: () => { if (col !== c) { col = c; sfx('select'); show(); } },
      }, h('span', { class: `team-chip chip-${c}`, 'aria-hidden': 'true' }), TEAM_LABEL[c])), '[aria-pressed="true"]');
      const paintTabs = () => repaint(tabs, ORDER.map((ty) => h('button', {
        type: 'button', class: `meet-tab ${cur === ty ? 'on' : ''}`, 'aria-pressed': cur === ty ? 'true' : 'false', 'data-type': ty, title: BIO[ty].name,
        onclick: () => { if (cur !== ty) { cur = ty; sfx('select'); show(); } },
      }, pimg(ty, col), h('span', { class: 'meet-tab-label' }, ty === 'C' ? COPY.meet.secretTab : BIO[ty].role.split(' · ')[0].replace('The ', '')))), '[aria-pressed="true"]');
      const paintInfo = () => {
        const b = BIO[cur];
        info.replaceChildren(
          h('div', { class: 'meet-role' }, b.role),
          h('h2', { class: 'meet-name' }, b.name),
          h('p', { class: 'meet-team' }, b.team[TEAM[col]]),
          h('p', { class: 'meet-bio' }, b.bio),
          h('div', { class: 'meet-moves' },
            cur === 'C' ? pimg('C', col, 'meet-secret') : moveDiagram(cur, col, portrait(cur, col)),
            h('div', {}, h('h4', {}, COPY.meet.howMoves), h('p', {}, b.moves), h('p', { class: 'meet-worth' }, b.worth))),
          h('div', { class: 'meet-stats' }, b.stats.map(([label, n]) => h('div', { class: 'stat' },
            h('span', { class: 'stat-label' }, label),
            h('span', { class: 'meter', role: 'img', 'aria-label': `${n} of 5` }, [1, 2, 3, 4, 5].map((k) => h('i', { class: k <= n ? 'on' : '' })))))),
          h('p', { class: 'meet-likes' }, h('b', {}, `${COPY.meet.likes}: `), b.likes),
          h('p', { class: 'meet-likes' }, h('b', {}, `${COPY.meet.dislikes}: `), b.dislikes),
        );
        stage.setAttribute('aria-label', b.name);
      };
      function show() {
        pokes = 0;
        paintTeam();
        paintTabs();
        paintInfo();
        showcase?.setPiece(cur, col);
      }
      const step = (d) => {
        const i = ORDER.indexOf(cur);
        cur = ORDER[(i + d + ORDER.length) % ORDER.length];
        sfx('select');
        show();
        tabs.querySelector(`[data-type="${cur}"]`)?.focus({ preventScroll: true });
      };
      entry.onKey = (e) => {
        if (e.key === 'ArrowRight') { step(1); return true; }
        if (e.key === 'ArrowLeft') { step(-1); return true; }
        return false;
      };

      // drag to spin, click to poke
      let drag = null;
      stage.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        try { stage.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        drag = { id: e.pointerId, x: e.clientX, x0: e.clientX, y0: e.clientY, t: performance.now(), vx: 0 };
        stage.classList.add('grabbing');
      });
      stage.addEventListener('pointermove', (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const dx = e.clientX - drag.x;
        const now = performance.now();
        drag.vx = drag.vx * 0.6 + (dx / Math.max(1, now - drag.t)) * 1000 * 0.4;
        drag.t = now;
        drag.x = e.clientX;
        if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 4) showcase?.spin(dx);
      });
      const end = (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const moved = Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0);
        stage.classList.remove('grabbing');
        if (moved < 5) {
          if (showcase?.poke()) {
            pokes++;
            sfx('poke');
            const p = showcase.topToClient() || { x: e.clientX, y: e.clientY - 40 };
            hud.pop(pokes % 5 === 0 ? COPY.pop.poked5 : t('pop.poke'), p, 'poke');
          }
        } else {
          showcase?.release(drag.vx);
        }
        drag = null;
      };
      stage.addEventListener('pointerup', end);
      stage.addEventListener('pointercancel', end);

      card.append(
        closeBtn(),
        h('div', { class: 'meet-left' },
          h('div', { class: 'meet-stage-frame' }, stage, hint),
          teamBtns),
        info,
        tabs,
      );
      show();
      showcase?.startLive(stage, cur, col);
    }, { dim: false, cls: 'wide', label: COPY.meet.title, onClose: () => showcase?.stopLive() });
  }

  // ------------------------------------------------------------------ Rules of the Grill
  function openRules() {
    return openCard('rules', (card) => {
      const R = COPY.rules;
      const sections = R.sections.map((sec) => {
        const kids = [h('h3', {}, sec.h)];
        if (sec.pieces) {
          kids.push(h('div', { class: 'rules-pieces' }, BIO_ORDER.map((ty) => h('div', { class: 'rules-piece' },
            moveDiagram(ty, 'w', portrait(ty, 'w')),
            h('div', {}, h('b', {}, BIOS[ty].name), h('small', {}, BIOS[ty].role.split(' · ')[0]), h('p', {}, BIOS[ty].moves))))));
        }
        for (const p of sec.p || []) kids.push(h('p', { html: p }));
        if (sec.keys) {
          // the undo chord follows the device's own modifier key (⌘ on Apple keyboards, Ctrl elsewhere)
          const mod = /Mac|iPhone|iPad|iPod/i.test(navigator.userAgentData?.platform || navigator.platform || '') ? '⌘' : 'Ctrl+';
          kids.push(h('dl', { class: 'keys key-hint' }, sec.keys.map(([k, v]) => [h('dt', {}, h('kbd', {}, k.replace('{mod}', mod))), h('dd', {}, v)])));
        }
        return h('section', { class: 'rules-sec' }, kids);
      });
      card.append(
        closeBtn(),
        h('h2', {}, R.title),
        h('div', { class: 'rules-scroll', tabindex: '0' },
          h('p', { class: 'rules-intro' }, R.intro),
          sections,
          h('p', { class: 'credits' }, R.credits)),
        h('div', { class: 'dialog-buttons' }, h('button', { class: 'act primary', type: 'button', 'data-autofocus': true, onclick: () => api.back() }, R.done)),
      );
    }, { cls: 'wide', label: COPY.rules.title });
  }

  // ------------------------------------------------------------------ Condiments (settings)
  function openSettings() {
    return openCard('settings', (card) => {
      const S = COPY.settings;
      const seg = (key, label, options) => {
        // options: [[value, label], ...]; value may be null/true/false
        const group = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label });
        const paint = () => {
          const v = settings.get(key);
          for (const b of group.children) {
            const on = b.dataset.v === JSON.stringify(v);
            b.classList.toggle('on', on);
            b.setAttribute('aria-checked', on ? 'true' : 'false');
          }
        };
        for (const [v, l] of options) {
          group.append(h('button', {
            type: 'button', role: 'radio', 'data-v': JSON.stringify(v), 'data-setting': key,
            onclick: () => { settings.set(key, v); paint(); sfx('ui'); },
          }, l));
        }
        paint();
        return h('div', { class: 'set-row col' }, h('span', { class: 'set-label' }, label), group);
      };
      const slider = (key, label) => {
        const out = h('output', { class: 'set-val' });
        const inp = h('input', { type: 'range', min: '0', max: '100', step: '1', value: String(Math.round((settings.get(key) ?? 0) * 100)), 'aria-label': label, 'data-setting': key });
        const paint = () => { out.textContent = `${inp.value}%`; inp.style.setProperty('--p', `${inp.value}%`); };
        inp.addEventListener('input', () => { settings.set(key, Number(inp.value) / 100); paint(); });
        inp.addEventListener('change', () => sfx(key === 'music' ? 'ui' : 'select'));
        paint();
        return h('div', { class: 'set-row' }, h('span', { class: 'set-label' }, label), h('span', { class: 'slider' }, inp, out));
      };
      const group = (title, ...rows) => h('section', { class: 'set-group' }, h('h3', {}, title), rows);
      const G = S.groups;
      card.append(
        closeBtn(S.done),
        h('h2', {}, S.title),
        h('div', { class: 'settings-grid' },
          group(G.play,
            toggleRow('dollops', S.dollops),
            toggleRow('coords', S.coords),
            toggleRow('autoQueen', S.autoQueen)),
          group(G.sound,
            toggleRow('muted', S.muted),
            slider('master', S.master),
            slider('sfx', S.sound),
            toggleRow('musicOn', S.musicOn),
            slider('music', S.music)),
          group(G.motion,
            seg('animSpeed', S.animSpeed, [['slow', S.animOptions.slow], ['normal', S.animOptions.normal], ['fast', S.animOptions.fast]]),
            toggleRow('cameraSwing', S.cameraSwing),
            toggleRow('swipeOrbit', S.swipeOrbit),
            toggleRow('invertOrbit', S.invertOrbit),
            seg('reducedMotion', S.reducedMotion, [[null, S.reducedOptions.system], [true, S.reducedOptions.on], [false, S.reducedOptions.off]])),
          group(G.graphics,
            seg('graphics', S.graphics, [['auto', S.graphicsOptions.auto], ['lite', S.graphicsOptions.lite], ['regular', S.graphicsOptions.regular], ['footlong', S.graphicsOptions.footlong]]),
            h('p', { class: 'set-note' }, S.graphicsNote))),
        h('div', { class: 'dialog-buttons' }, h('button', { class: 'act primary', type: 'button', 'data-autofocus': true, onclick: () => api.back() }, S.done)),
      );
    }, { cls: 'wide', label: COPY.settings.title });
  }

  // ================================================================== api
  const api = {
    /** The title in its loading phase (boot). */
    showTitle({ phase = 'loading' } = {}) {
      let entry = find('title');
      if (!entry) {
        entry = { name: 'title', el: buildTitle(), onClose: null, opener: null };
        // the title always sits at the bottom of the stack
        stack.unshift(entry);
        layer.prepend(entry.el);
        sync();
        requestAnimationFrame(() => entry.el.classList.add('open'));
      }
      setPhase(phase);
      return entry;
    },
    setProgress(p) {
      if (!titleParts) return;
      const v = Math.max(0, Math.min(1, p));
      titleParts.fill.style.width = `${(v * 100).toFixed(1)}%`;
      titleParts.el.querySelector('.grill-bar')?.setAttribute('aria-valuenow', String(Math.round(v * 100)));
    },
    /** Loading finished: show "Fire up the grill!". */
    ready() {
      api.setProgress(1);
      if (titleParts && titleParts.el.dataset.phase === 'loading') setPhase('ready');
    },
    /** The main menu over a game in progress (or the title, if nothing is running). */
    openMenu() {
      const had = !!find('title');
      api.showTitle({ phase: 'menu' });
      if (had) renderMenu();
    },
    resume() {
      api.closeAll();
      events.onResume?.();
    },
    openSetup, openMeet, openRules, openSettings,
    /** Esc / backdrop click: close the top card; on the in-game menu, resume. */
    back() {
      const top = stack.at(-1);
      if (!top) return false;
      if (top.name === 'title') {
        if (titleParts?.el.dataset.phase === 'ready') { fireUp(); return true; }
        if (events.inGame()) { api.resume(); return true; }
        return false;
      }
      remove(top);
      if (stack.at(-1)?.name === 'title') {
        // the menu is rebuilt, so focus its new copy of the button that opened the card
        const key = top.opener?.dataset?.menu;
        renderMenu();
        if (key) titleParts?.menu.querySelector(`[data-menu="${key}"]`)?.focus({ preventScroll: true });
      }
      return true;
    },
    closeAll() {
      for (const e of [...stack].reverse()) remove(e, { restoreFocus: false });
      if (titleParts) {
        clearInterval(titleParts.timer);
        titleParts = null;
      }
    },
    isOpen: () => stack.length > 0,
    /** A card (not just the title) is open: it is modal. */
    modalOpen: () => stack.some((s) => s.name !== 'title'),
    /** Only the top screen takes focus and presses; with a HUD dialog up, none do. */
    setBehind(dialogUp) {
      const top = stack.at(-1);
      for (const s of stack) s.el.inert = dialogUp || s !== top;
    },
    top: () => stack.at(-1)?.name ?? null,
    titlePhase: () => titleParts?.el.dataset.phase ?? null,
    /** Keyboard hook (input/index.js): returns true when the key was used by a screen. */
    onKey(e) {
      const top = stack.at(-1);
      if (!top) return false;
      if (e.key === 'Escape') return api.back();
      return !!top.onKey?.(e);
    },
    /** Portraits arrived (showcase): swap the glyph placeholders in open screens for images. */
    refreshPortraits() {
      for (const el of layer.querySelectorAll('.portrait.glyph[data-ptype]')) {
        const src = portrait(el.dataset.ptype, el.dataset.pcolor);
        if (!src) continue;
        const cls = el.className.split(' ').filter((c) => c && c !== 'glyph' && !c.startsWith('team-')).join(' ');
        el.replaceWith(h('img', { class: cls, src, alt: '', draggable: 'false' }));
      }
    },
    paintMute: () => titleParts?.paintMute(),
  };
  return api;
}
