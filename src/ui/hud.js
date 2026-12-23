// HUD: the DOM overlay around the 3D board. It renders controller.view() snapshots and turns button
// clicks into controller calls. Dialogs (promotion, confirm, game over, new game) return promises.
import { COPY, t } from '../content/copy.js';
import { h } from './dom.js';

export const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const ORDER = { q: 0, r: 1, b: 2, n: 3, p: 4 };

export function createHud(root, { settings }) {
  let ctl = null;
  let view = null;
  const order = String(Math.floor(Math.random() * 9000 + 1000)).padStart(4, '0');

  // ---------------------------------------------------------------- skeleton
  const statusText = h('span', { class: 'status-text' });
  // not a live region: #sr-live announces each move once (src/game/controller.js)
  const status = h('div', { class: 'status' }, statusText);
  const muteBtn = h('button', { class: 'chip-btn', type: 'button', onclick: () => api.onMute?.() });
  function paintMute() {
    const muted = settings.get('muted');
    const label = muted ? COPY.actions.unmute : COPY.actions.mute;
    muteBtn.textContent = muted ? '🔇' : '🔊';
    // no key hint where there are no keys
    muteBtn.title = document.documentElement.dataset.input === 'touch' ? label : `${label} (M)`;
    muteBtn.setAttribute('aria-label', label);
  }
  paintMute();
  const chip = (icon, label, fn, cls = '') => h('button', { class: `chip-btn ${cls}`, type: 'button', title: label, 'aria-label': label, onclick: () => { api.onUi?.(); fn(); } }, icon);
  const drawerBtns = {
    bag: chip('🛍️', COPY.bag.title, () => toggleDrawer('bag'), 'compact-only'),
    receipt: chip('🧾', COPY.actions.receipt, () => toggleDrawer('receipt'), 'compact-only'),
  };
  drawerBtns.bag.dataset.drawer = 'bag';
  drawerBtns.receipt.dataset.drawer = 'receipt';
  const top = h('header', { class: 'hud-top' },
    h('div', { class: 'brand' }, h('span', { class: 'logo' }, COPY.app.title), h('span', { class: 'tagline' }, COPY.app.tagline)),
    status,
    h('div', { class: 'top-actions' },
      drawerBtns.bag, drawerBtns.receipt,
      chip('🧂', COPY.menu.settings, () => api.screens?.openSettings()),
      muteBtn,
      chip('☰', COPY.actions.menu, () => api.screens?.openMenu(), 'menu-chip')));

  const plate = (color) => {
    const name = h('div', { class: 'plate-name' });
    const team = h('div', { class: 'plate-team' }, color === 'w' ? COPY.setup.mustard : COPY.setup.ketchup);
    const dots = h('div', { class: 'thinking-dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));
    const bag = h('div', { class: 'bag' });
    const diff = h('div', { class: 'bag-diff' });
    const el = h('section', { class: `plate plate-${color}` },
      h('div', { class: 'plate-head' }, h('div', { class: `team-chip chip-${color}` }), h('div', {}, name, team), dots),
      h('div', { class: 'bag-title' }, COPY.bag.title), bag, diff);
    return { el, name, bag, diff };
  };
  const plates = { w: plate('w'), b: plate('b') };
  const left = h('aside', { class: 'rail rail-left' }, plates.b.el, plates.w.el);

  const rows = h('ol', { class: 'receipt-rows' });
  const receipt = h('section', { class: 'receipt' },
    h('div', { class: 'receipt-head' }, h('b', {}, COPY.receipt.header), h('span', {}, t('receipt.order', { order }))),
    h('div', { class: 'receipt-scroll' }, rows),
    h('div', { class: 'receipt-foot' }, COPY.receipt.footer),
    h('button', { class: 'link-btn', type: 'button', onclick: () => copyPgn() }, COPY.receipt.print));

  // phone layouts show the icon and a one-word label; the desktop rails show the full label only
  const ACT_ICON = { undo: '↩️', hint: '👃', flip: '🔄', recenter: '🎯', draw: '🤝', resign: '🧻', newGame: '🌭', more: '⋯' };
  const actRun = {
    undo: () => ctl.undo(), hint: () => ctl.hint(), flip: () => ctl.flip(), recenter: () => ctl.recenter(),
    draw: () => ctl.offerDraw(), resign: () => ctl.resign(), newGame: () => api.confirmNewGame(), more: () => openMore(),
  };
  const btn = (key, label, cls = '') => h('button', { class: `act act-${key} ${cls}`, type: 'button', 'data-act': key, 'aria-label': label, onclick: () => { api.onUi?.(); actRun[key](); } },
    h('span', { class: 'act-ico', 'aria-hidden': 'true' }, ACT_ICON[key]),
    h('span', { class: 'act-full' }, label),
    COPY.actionsShort[key] ? h('span', { class: 'act-short', 'aria-hidden': 'true' }, COPY.actionsShort[key]) : null);
  const actions = h('div', { class: 'actions' },
    btn('undo', COPY.actions.undo),
    btn('hint', COPY.actions.hint),
    btn('flip', COPY.actions.flip),
    btn('recenter', COPY.actions.recenter),
    btn('draw', COPY.actions.draw),
    btn('resign', COPY.actions.resign, 'warn'),
    btn('newGame', COPY.actions.newGame, 'primary'),
    btn('more', COPY.actions.more, 'phone-only'));
  const right = h('aside', { class: 'rail rail-right' }, receipt, actions);

  const slot = h('div', { id: 'board-slot', 'aria-hidden': 'true' });
  const pops = h('div', { class: 'pop-layer', 'aria-hidden': 'true' });
  const toasts = h('div', { class: 'toast-layer', role: 'status' });
  const dialogs = h('div', { class: 'dialog-layer' });
  const hud = h('div', { class: 'hud' }, top, left, slot, right);
  root.append(hud, pops, toasts, dialogs);

  // compact layout: the plates (Doggy Bags) and the receipt become slide-over drawers
  let drawer = null;
  function toggleDrawer(name) {
    drawer = drawer === name ? null : name;
    left.classList.toggle('drawer-open', drawer === 'bag');
    receipt.classList.toggle('drawer-open', drawer === 'receipt');
    drawerBtns.bag.setAttribute('aria-pressed', drawer === 'bag' ? 'true' : 'false');
    drawerBtns.receipt.setAttribute('aria-pressed', drawer === 'receipt' ? 'true' : 'false');
  }
  slot.addEventListener('pointerdown', () => drawer && toggleDrawer(drawer));
  // a press anywhere outside an open drawer (the board, the bars) closes it
  window.addEventListener('pointerdown', (e) => {
    if (!drawer || !(e.target instanceof Element)) return;
    if (e.target.closest('.rail-left, .receipt, [data-drawer]')) return;
    toggleDrawer(drawer);
  }, true);

  // pause blockers: screens (title, setup, Meet the Dogs…) hold the AI while open
  const blockers = new Set();
  const flushWaiters = () => {
    if (dialog?.blocking || blockers.size) return;
    while (dialogWaiters.length) dialogWaiters.shift()();
  };

  // character portraits (src/render/showcase.js), glyphs until they're ready
  let portraitOf = () => null;
  const pieceIcon = (ty, color, cls = '') => {
    const src = portraitOf(ty.toUpperCase(), color);
    return src
      ? h('img', { class: `piece-icon ${cls}`, src, alt: ty, draggable: 'false' })
      : h('span', { class: `piece-icon glyph ${cls}` }, GLYPH[ty.toLowerCase()]);
  };

  // ---------------------------------------------------------------- dialogs
  let dialog = null; // {el, resolve, blocking, cancelValue, opener}
  let dialogId = 0;
  const dialogWaiters = [];
  // a modal (a dialog here, or a card screen) keeps Tab and presses to itself: what's behind is inert
  const stage = document.getElementById('stage');
  function syncModal() {
    const modal = !!dialog || !!api.screens?.modalOpen();
    hud.inert = modal;
    if (stage) stage.inert = modal;
    api.screens?.setBehind(!!dialog);
  }
  function openDialog(content, { cancelValue = null, blocking = true, cls = '' } = {}) {
    const opener = document.activeElement;
    closeDialogs();
    return new Promise((resolve) => {
      const card = h('div', { class: `dialog ${cls}`, role: 'dialog', 'aria-modal': 'true' }, content);
      const titles = [...card.querySelectorAll('.over-title, h2')];
      for (const x of titles) x.id ||= `dialog-title-${++dialogId}`;
      if (titles.length) card.setAttribute('aria-labelledby', titles.map((x) => x.id).join(' '));
      const el = h('div', { class: `dialog-backdrop ${cls ? `bd-${cls.split(' ')[0]}` : ''}` }, card);
      dialogs.append(el);
      dialog = { el, resolve, blocking, cancelValue, opener };
      syncModal();
      api.onDialog?.();
      requestAnimationFrame(() => el.classList.add('open'));
      const focus = card.querySelector('[data-autofocus]') || card.querySelector('button');
      focus?.focus({ preventScroll: true });
    });
  }
  function settle(value) {
    if (!dialog) return;
    const d = dialog;
    dialog = null;
    d.el.classList.remove('open');
    d.el.classList.add('closing');
    // a closing dialog takes no more presses or focus (a double press would act twice); only the card
    // goes inert, since an inert backdrop would let the second press through to the HUD or board
    d.el.firstElementChild.inert = true;
    setTimeout(() => d.el.remove(), 200);
    syncModal();
    // focus goes back where it was, so Esc and the shortcuts keep working
    const o = d.opener;
    if (o && o !== document.body && o.isConnected && !o.closest('[inert]')) o.focus?.({ preventScroll: true });
    d.resolve(value);
    flushWaiters();
  }
  function closeDialogs() {
    if (dialog) settle(dialog.cancelValue);
  }

  // phone layouts: the actions that don't fit the bar live in a bottom sheet
  let more = null;
  function openMore() {
    const item = (key, label, cls = '') => h('button', {
      class: `act sheet-act ${cls}`, type: 'button', 'data-more': key, disabled: view && !view.can[key],
      onclick: () => { settle(null); api.onUi?.(); actRun[key](); },
    }, h('span', { class: 'act-ico', 'aria-hidden': 'true' }, ACT_ICON[key]), h('span', {}, label));
    const p = openDialog([
      h('h2', {}, COPY.actions.moreTitle),
      h('div', { class: 'sheet-grid' },
        item('draw', COPY.actions.draw),
        item('resign', COPY.actions.resign, 'warn'),
        item('newGame', COPY.actions.newGame, 'primary')),
      h('button', { class: 'link-btn', type: 'button', 'data-autofocus': true, onclick: () => settle(null) }, COPY.actions.close),
    ], { blocking: false, cls: 'sheet' });
    more = dialog.el;
    p.then(() => { more = null; });
    return p;
  }

  function copyPgn() {
    let pgn = ctl?.game.pgn({ Event: 'Becky Chess', Site: COPY.app.stand, White: ctl.mode === 'ai' && ctl.human === 'b' ? ctl.aiName : ctl.names.w, Black: ctl.mode === 'ai' && ctl.human === 'w' ? ctl.aiName : ctl.names.b });
    // resignations and agreed draws end the game outside the rules engine, which would print "*"
    const r = ctl?.result?.result;
    if (pgn && r && /\[Result "\*"\]/.test(pgn)) pgn = pgn.replace('[Result "*"]', `[Result "${r}"]`).replace(/ \*\s*$/, ` ${r}\n`);
    const done = () => api.toast(COPY.receipt.copied);
    try {
      navigator.clipboard.writeText(pgn).then(done, () => { fallbackCopy(pgn); done(); });
    } catch {
      fallbackCopy(pgn);
      done();
    }
  }
  function fallbackCopy(text) {
    const ta = h('textarea', { style: 'position:fixed;left:-9999px' });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    try { document.execCommand('copy'); } catch { /* ignore */ }
    ta.remove();
  }

  // ---------------------------------------------------------------- render
  function renderBag(p, pieces, color) {
    const sorted = [...pieces].sort((a, b) => ORDER[a] - ORDER[b]);
    const key = sorted.join('') + color + (portraitOf('P', color) ? 'i' : 'g');
    if (p.bag.dataset.key === key) return;
    p.bag.dataset.key = key;
    p.bag.replaceChildren(...sorted.map((ty) => pieceIcon(ty, color, `bag-piece type-${ty}`)));
  }

  const api = {
    root, slot,
    layers: { pops, toasts, dialogs },
    screens: null, // set by main.js (src/ui/screens.js)
    bind(controller) { ctl = controller; },
    block(key) { blockers.add(key); },
    unblock(key) {
      blockers.delete(key);
      flushWaiters();
    },
    /** True while a screen or blocking dialog holds the game. */
    paused: () => blockers.size > 0 || !!dialog?.blocking,
    screenOpen: () => !!api.screens?.isOpen(),
    setPortraits(fn) {
      portraitOf = fn || (() => null);
      if (view) api.update(view);
    },
    pieceIcon,
    closeDrawers() { if (drawer) toggleDrawer(drawer); },
    /** Which team's seat the camera is nearer (phone layouts put that plate below the board). */
    setSeat(seat) { if (hud.dataset.bottom !== seat) hud.dataset.bottom = seat; },
    update(v) {
      view = v;
      statusText.textContent = v.status.text;
      status.dataset.tone = v.status.tone;
      const nameOf = (c) => (v.mode === 'ai' && c !== v.human ? v.aiName : v.names[c]);
      for (const c of ['w', 'b']) {
        const p = plates[c];
        p.name.textContent = nameOf(c);
        p.el.classList.toggle('active', !v.result && v.turn === c && v.state !== 'TITLE');
        p.el.classList.toggle('thinking', v.thinking && v.turn === c);
        // the pieces a side has captured are the other color's
        const took = v.captured[c === 'w' ? 'b' : 'w'];
        renderBag(p, took, c === 'w' ? 'b' : 'w');
        const d = v.material[c] - v.material[c === 'w' ? 'b' : 'w'];
        p.diff.textContent = d > 0 ? (d >= 3 ? t('bag.up', { n: d }) : t('bag.upSmall', { n: d })) : '';
      }
      // receipt
      const hist = v.history;
      const want = Math.ceil(hist.length / 2);
      while (rows.children.length > want) rows.lastChild.remove();
      for (let i = 0; i < want; i++) {
        const w = hist[i * 2]?.san ?? '';
        const b = hist[i * 2 + 1]?.san ?? '';
        let row = rows.children[i];
        if (!row) {
          row = h('li', {}, h('span', { class: 'mv-n' }, `${i + 1}.`), h('span', { class: 'mv-w' }), h('span', { class: 'mv-b' }), h('span', { class: 'mv-price' }));
          rows.append(row);
        }
        row.children[1].textContent = w;
        row.children[2].textContent = b;
        row.children[3].textContent = `$${(((i * 37 + 3) % 9) + 1)}.${String((i * 53 + 49) % 100).padStart(2, '0')}`;
      }
      if (!hist.length && !rows.children.length) rows.dataset.empty = COPY.receipt.empty;
      rows.parentElement.scrollTop = rows.parentElement.scrollHeight;
      for (const el of actions.querySelectorAll('[data-act]')) if (el.dataset.act !== 'more') el.disabled = !v.can[el.dataset.act];
      if (more) for (const el of more.querySelectorAll('[data-more]')) el.disabled = !v.can[el.dataset.more];
      paintMute();
    },
    pop(text, at, kind = 'capture') {
      if (!at) return;
      const el = h('div', { class: `pop pop-${kind}` }, text);
      el.style.left = `${Math.round(at.x)}px`;
      el.style.top = `${Math.round(at.y)}px`;
      pops.append(el);
      // keep it on screen: a pop near the edge of a narrow window slides inward
      const W = window.innerWidth;
      const half = el.offsetWidth / 2 + (W < 700 ? 14 : 6); // a phone gets a wider inset
      if (half * 2 < W) el.style.left = `${Math.round(Math.min(W - half, Math.max(half, at.x)))}px`;
      const top = el.offsetHeight * 1.8 + 8;
      if (at.y < top) el.style.top = `${Math.round(top)}px`;
      setTimeout(() => el.remove(), 1500);
    },
    toast(text) {
      const el = h('div', { class: 'toast' }, text);
      toasts.append(el);
      setTimeout(() => el.classList.add('out'), 2600);
      setTimeout(() => el.remove(), 3000);
    },
    announce(text) {
      const live = document.getElementById('sr-live');
      if (live) live.textContent = text;
    },
    dialogOpen: () => (dialog ? dialog.el.querySelector('.dialog')?.className.replace('dialog', '').trim() || 'dialog' : null),
    dismissDialog: () => closeDialogs(),
    closeDialogs,
    syncModal,
    whenNoDialog: () => (dialog?.blocking || blockers.size ? new Promise((r) => dialogWaiters.push(r)) : Promise.resolve()),

    askPromotion(color) {
      const team = color === 'w' ? 'mustard' : 'ketchup';
      const choice = (p) => h('button', { class: `promo-choice team-${team}`, type: 'button', 'data-promo': p, onclick: () => settle(p) },
        pieceIcon(p, color, 'promo-glyph'), h('span', {}, COPY.promo[p.toUpperCase()]));
      return openDialog([
        h('h2', {}, COPY.promo.title),
        h('p', {}, COPY.promo.subtitle),
        h('div', { class: 'promo-grid' }, ['q', 'r', 'b', 'n'].map(choice)),
        h('button', { class: 'link-btn', type: 'button', onclick: () => settle(null) }, COPY.promo.cancel),
      ], { cls: 'promo' });
    },

    confirm({ title, yes, no }) {
      return openDialog([
        h('h2', {}, title),
        h('div', { class: 'dialog-buttons' },
          h('button', { class: 'act primary', type: 'button', 'data-autofocus': true, onclick: () => settle(true) }, yes),
          h('button', { class: 'act', type: 'button', onclick: () => settle(false) }, no)),
      ], { cancelValue: false, cls: 'confirm' });
    },

    showGameOver({ title, line, sub, humanWon, reason }) {
      const tone = reason === 'checkmate' || reason === 'resign' ? (humanWon ? 'win' : 'lose') : 'draw';
      openDialog([
        h('div', { class: 'over-title' }, title),
        h('h2', {}, line),
        sub ? h('p', {}, sub) : null,
        h('div', { class: 'dialog-buttons' },
          h('button', { class: 'act primary', type: 'button', 'data-autofocus': true, onclick: () => { settle(null); ctl.rematch(); } }, COPY.result.rematch),
          h('button', { class: 'act', type: 'button', onclick: () => { settle(null); api.openSetup(); } }, COPY.result.newGame),
          h('button', { class: 'link-btn', type: 'button', onclick: () => settle(null) }, COPY.result.admire)),
      ], { blocking: false, cls: `gameover tone-${tone}` });
    },

    /** "Fresh Batch": the setup screen (it asks before tossing a game in progress). */
    confirmNewGame() {
      api.openSetup();
    },

    openSetup() {
      closeDialogs();
      api.screens?.openSetup(ctl?.mode || 'ai');
    },

  };
  return api;
}
