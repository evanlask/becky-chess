// Controller: the game state machine. It owns the rules (engine Game), whose turn it is, the AI,
// undo/hint/draw/resign, and tells the World what to animate and the HUD what to show.
//
// States: TITLE -> IDLE <-> SELECTED <-> DRAGGING -> (PROMO_PENDING) -> ANIMATING -> (CAMERA_SWING)
//         -> AI_THINKING -> ANIMATING -> IDLE ... -> GAME_OVER
// Every async continuation checks the generation counter `gen`, which goes up on any move, undo,
// new game, resign or load, so stale callbacks (AI replies, hints, timers) can never act.
import { COPY, t } from '../content/copy.js';
import { PIECE_METRICS } from '../pieces/PieceAsset.js';

export const S = {
  TITLE: 'TITLE', IDLE: 'IDLE', SELECTED: 'SELECTED', DRAGGING: 'DRAGGING', PROMO: 'PROMO_PENDING',
  ANIM: 'ANIMATING', AI: 'AI_THINKING', SWING: 'CAMERA_SWING', OVER: 'GAME_OVER',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const other = (c) => (c === 'w' ? 'b' : 'w');
const TEAM_NAME = { w: COPY.setup.mustard, b: COPY.setup.ketchup };
const pieceName = (type) => PIECE_METRICS[type.toUpperCase()]?.name ?? type;

export class Controller {
  constructor({ world, engine, ui, settings, audio = null, game }) {
    this.world = world;
    this.engine = engine;
    this.ui = ui;
    this.settings = settings;
    this.audio = audio;
    this.game = game;
    this.state = S.TITLE;
    this.mode = 'ai';
    this.human = 'w';
    this.level = 2;
    this.names = { w: COPY.setup.p1Default, b: COPY.setup.p2Default };
    this.gen = 0;
    this.selected = null;
    this.targets = [];
    this.pendingPromo = null;
    this.hintMove = null;
    this.result = null;
    this.aiJob = null;
    this.lastMove = null;
    this.flash = null;
    this.statusText = '';
    this.statusTone = 'normal';
    this.pokes = new Map();
    this.idleWaiters = [];
    this.stats = { aiMoves: 0, aiFallbacks: 0, illegal: 0 };
    this.lastActive = performance.now();
    this._dozeNext = 0;
  }

  /** How many pieces on the board are dozing right now. */
  get dozers() {
    let n = 0;
    for (const a of this.world.actors.values()) if (a.doze) n++;
    return n;
  }

  /** The FX layer is live (not the ?nofx stub, not missing). */
  get fxOn() {
    return !!this.world.fx?.meshes?.solid;
  }

  // ------------------------------------------------------------------ queries
  get aiName() {
    return COPY.ai[this.level - 1]?.name ?? 'The Grill';
  }

  isAITurn() {
    return this.mode === 'ai' && !this.result && this.game.turn() !== this.human;
  }

  interactive() {
    return (this.state === S.IDLE || this.state === S.SELECTED) && !this.result && !this.ui.paused?.() &&
      (this.mode === '2p' || this.game.turn() === this.human);
  }

  /** May the player pick this square's piece up right now? */
  canGrab(sq) {
    if (!sq || !this.interactive()) return false;
    const p = this.game.get(sq);
    return !!p && p.color === this.game.turn() && this.game.legalMovesFrom(sq).length > 0;
  }

  canUndo() {
    if (this.state === S.PROMO || this.state === S.TITLE || this.state === S.SWING) return false;
    const h = this.game.history();
    if (!h.length) return false;
    if (this.mode === '2p') return true;
    return h.some((m) => m.color === this.human);
  }

  captured() {
    const out = { w: [], b: [] };
    for (const m of this.game.history()) if (m.captured) out[other(m.color)].push(m.captured);
    return out;
  }

  view() {
    const h = this.game.history();
    const mat = this.game.material();
    const live = this.state !== S.TITLE;
    const decided = this.decided;
    return {
      state: this.state, mode: this.mode, level: this.level, human: this.human, turn: this.game.turn(),
      names: { ...this.names }, aiName: this.aiName, status: { text: this.statusText, tone: this.statusTone },
      history: h.map((m) => ({ san: m.san, color: m.color })), captured: this.captured(), material: mat,
      result: this.result,
      thinking: this.state === S.AI,
      can: {
        undo: live && this.canUndo(),
        hint: live && this.interactive() && !this._drawPending,
        resign: live && !decided && h.length > 0 && this.state !== S.PROMO,
        draw: live && !decided && this.interactive() && h.length > 1 && !this._drawPending,
        flip: live && !this.world.rig.swinging,
        recenter: live,
        newGame: live,
      },
    };
  }

  snapshot() {
    return {
      state: this.state, gen: this.gen, fen: this.game.fen(), turn: this.game.turn(), mode: this.mode, level: this.level,
      human: this.human, selected: this.selected, targets: this.targets.map((m) => m.uci),
      history: this.game.uciHistory(), san: this.game.history().map((m) => m.san), status: this.game.status(),
      result: this.result, pendingPromo: this.pendingPromo, hint: this.hintMove?.uci ?? null,
      statusText: this.statusText, busy: this.world.busy, dialog: this.ui.dialogOpen?.() ?? null, stats: { ...this.stats },
    };
  }

  // ------------------------------------------------------------------ plumbing
  _emit() {
    const v = this.view();
    this.ui.update(v);
    this.onView?.(v);
    if (this._isSettled()) {
      const ws = this.idleWaiters;
      this.idleWaiters = [];
      for (const w of ws) w();
    }
  }

  _isSettled() {
    return (this.state === S.IDLE || this.state === S.SELECTED || this.state === S.OVER || this.state === S.PROMO || this.state === S.TITLE) && !this.world.busy;
  }

  /** Resolves once the game waits for a human (or is over) and nothing animates. */
  waitIdle(timeoutMs = 20000) {
    if (this._isSettled()) return Promise.resolve(this.snapshot());
    return new Promise((resolve) => {
      const t0 = performance.now();
      const tick = () => {
        if (this._isSettled()) return resolve(this.snapshot());
        if (performance.now() - t0 > timeoutMs) return resolve({ timeout: true, ...this.snapshot() });
        setTimeout(tick, 50);
      };
      tick();
    });
  }

  sfx(cue, opts) {
    try { this.audio?.play(cue, opts); } catch { /* audio must never break the game */ }
  }

  _setStatus(text, tone = 'normal') {
    this.statusText = text;
    this.statusTone = tone;
  }

  /** Temporary status line (illegal move, take-backsies…) that reverts after a moment. */
  _flashStatus(text, tone = 'warn', ms = 2600) {
    const g = this.gen;
    const prev = [this.statusText, this.statusTone];
    this._setStatus(text, tone);
    this._emit();
    clearTimeout(this._flashTimer);
    this._flashTimer = setTimeout(() => {
      if (g === this.gen && this.statusText === text) {
        this._setStatus(...prev);
        this._emit();
      }
    }, ms);
  }

  _turnStatus() {
    const st = this.game.status();
    const turn = this.game.turn();
    if (st.inCheck) return this._setStatus(t('status.check'), 'check');
    if (this.mode === 'ai') {
      if (turn === this.human) this._setStatus(t('status.yourTurn', { name: this.names[this.human] }));
      else this._setStatus(t('status.aiThinking', { ai: this.aiName }), 'thinking');
    } else {
      this._setStatus(turn === 'w' ? t('status.turnMustard') : t('status.turnKetchup'));
    }
  }

  _announce(mi) {
    let s = mi.castle
      ? t('a11y.castled', { team: TEAM_NAME[mi.color], side: mi.castle === 'K' ? 'kingside' : 'queenside' })
      : mi.captured
        ? t('a11y.captured', { piece: pieceName(mi.piece), victim: pieceName(mi.captured), to: mi.to })
        : t('a11y.moved', { piece: pieceName(mi.piece), from: mi.from, to: mi.to });
    if (mi.promotion) s += '. ' + t('a11y.promoted', { piece: pieceName('p'), to: pieceName(mi.promotion) });
    if (mi.mate) s += t('a11y.mate');
    else if (mi.check) s += t('a11y.check');
    this.ui.announce(s);
  }

  // ------------------------------------------------------------------ game lifecycle
  /** The title backdrop: the start position, nobody's turn, nothing interactive (pokes still work). */
  async showTitleBoard({ animate = false } = {}) {
    const g = ++this.gen;
    this._cancelAI();
    this.game.reset();
    this.result = null;
    this.pendingPromo = null;
    this.lastMove = null;
    this.pokes.clear();
    this._clearSelection();
    this._clearHint();
    this.world.resetMoods();
    this.world.fx?.clear();
    this.world.setTint('lastMove', []);
    this.world.setCheck(null);
    this.ui.closeDialogs();
    this.state = S.TITLE;
    this._setStatus('');
    this._emit();
    await this.world.reconcile(this.game.pieces(), this.captured(), { animate });
    if (g !== this.gen) return;
    this._emit();
  }

  /** opts: {mode:'ai'|'2p', level, human:'w'|'b', fen, names, animate, wave} */
  async newGame(opts = {}) {
    const g = ++this.gen;
    this._cancelAI();
    if (opts.mode) this.mode = opts.mode;
    if (opts.level) this.level = Math.max(1, Math.min(5, opts.level | 0));
    if (opts.human) this.human = opts.human;
    if (opts.names) this.names = { ...this.names, ...opts.names };
    this.game.reset(opts.fen || undefined);
    this.result = null;
    this.pendingPromo = null;
    this.lastMove = null;
    this.pokes.clear();
    this._clearSelection();
    this._clearHint();
    this.world.resetMoods();
    this.world.fx?.clear();
    this.world.setTint('lastMove', []);
    this.ui.closeDialogs();
    this.state = S.ANIM;
    this._setStatus(t('app.loading'));
    this._emit();
    const seat = this.mode === '2p' ? this.game.turn() : this.human;
    const animate = opts.animate !== false;
    const settle = this.world.reconcile(this.game.pieces(), this.captured(), { animate });
    await Promise.all([
      opts.wave && animate ? settle.then(() => g === this.gen && this.world.wave()) : settle,
      this.world.rig.recenter(seat, animate && !this.settings.reducedMotion() ? 1.0 : 0),
    ]);
    if (g !== this.gen) return;
    if (animate) this.world.cueAll('gameStart');
    this._afterPosition();
  }

  /** The position settled (after a move, undo or new game): check, game over, or whose turn. */
  _afterPosition() {
    const st = this.game.status();
    const turn = this.game.turn();
    this.world.setCheck(st.inCheck && !st.over ? this.game.kingSquare(turn) : null);
    if (st.over) return this._gameOver(st);
    if (this.isAITurn()) return this._aiTurn();
    this.state = S.IDLE;
    this._turnStatus();
    this._emit();
  }

  // ------------------------------------------------------------------ input -> intent
  /**
   * Which piece under the pointer counts right now (world.pick lists every silhouette the ray
   * touches, nearest first). Pieces you can't act on are see-through, so the square behind them
   * decides: choosing a piece, only your own pieces count; with one selected, captures and your
   * other pieces count, and the selected (lifted) piece only when it's in front.
   */
  resolvePick(hit) {
    if (!hit) return { pieceSq: null, planeSq: null };
    const planeSq = hit.planeSq ?? null;
    const hits = hit.hits || (hit.pieceSq ? [{ sq: hit.pieceSq }] : []);
    const first = (pred) => hits.find((h) => pred(h.sq))?.sq ?? null;
    if (this.state === S.TITLE || !this.interactive()) return { pieceSq: hits[0]?.sq ?? null, planeSq, hits };
    const turn = this.game.turn();
    const own = (sq) => this.game.get(sq)?.color === turn;
    if (this.selected) {
      if (hits[0]?.sq === this.selected) return { pieceSq: this.selected, planeSq, hits };
      const capturable = (sq) => this.targets.some((m) => m.to === sq || m.captureSquare === sq);
      return { pieceSq: first((sq) => capturable(sq) || own(sq)), planeSq, hits };
    }
    return { pieceSq: first(own) ?? hits[0]?.sq ?? null, planeSq, hits };
  }

  /** A click: pieceSq = the piece under the pointer that counts (resolvePick), planeSq = board square under it. */
  tapAt({ pieceSq = null, planeSq = null } = {}) {
    if (this.state === S.PROMO) return;
    if (this.state === S.TITLE || !this.interactive()) {
      const sq = pieceSq || planeSq;
      if (sq && this.game.get(sq)) this._poke(sq);
      return;
    }
    const turn = this.game.turn();
    const own = (sq) => sq && this.game.get(sq)?.color === turn;
    if (this.selected) {
      const isTarget = (sq) => sq && this.targets.some((m) => m.to === sq);
      // 1. clicking a capturable piece captures it (en passant: clicking the pawn itself works too)
      if (isTarget(pieceSq)) return this.commitMove(this.selected, pieceSq);
      const ep = pieceSq && this.targets.find((m) => m.captureSquare === pieceSq && m.to !== pieceSq);
      if (ep) return this.commitMove(this.selected, ep.to);
      // 2. the selected piece's own (lifted) hit volume never blocks the squares behind it
      if (pieceSq === this.selected) {
        if (!planeSq || planeSq === this.selected) return this.deselect();
        pieceSq = null;
      }
      // 3. another of your pieces under the pointer: switch to it (what you see is what you get)
      if (own(pieceSq)) return this.select(pieceSq);
      // 4. the board square under the pointer
      if (isTarget(planeSq)) return this.commitMove(this.selected, planeSq);
      if (!pieceSq && planeSq === this.selected) return this.deselect();
      if (own(planeSq)) return this.select(planeSq);
      const to = pieceSq || planeSq;
      if (to) return this._illegal(this.selected, to);
      return this.deselect();
    }
    if (own(pieceSq)) return this.select(pieceSq);
    if (own(planeSq)) return this.select(planeSq);
    const sq = pieceSq || planeSq;
    if (sq && this.game.get(sq)) this._poke(sq);
  }

  select(sq) {
    if (!this.interactive()) return;
    const moves = this.game.legalMovesFrom(sq);
    this.selected = sq;
    this.targets = moves;
    this.state = S.SELECTED;
    this.world.setTint('selected', sq);
    this.world.setLift(sq, 0.12);
    if (this.settings.get('dollops')) this.world.showTargets(sq, moves);
    else this.world.clearTargets();
    this.world.setThreatened(moves.filter((m) => m.captured).map((m) => m.captureSquare || m.to));
    this.world.setGaze(sq);
    this.sfx(moves.length ? 'select' : 'poke');
    if (moves.length) this.world.actors.get(sq)?.cue('select');
    else this._poke(sq, true);
    this._emit();
  }

  deselect({ quiet = false } = {}) {
    if (!this.selected) return;
    if (this.state === S.DRAGGING) {
      // Esc mid-drag: put the piece back down before letting go of the selection
      this._dragOver = null;
      this.world.setTint('target', null);
      this.world.cancelDrag();
    }
    if (!quiet) this.world.actors.get(this.selected)?.cue('deselect');
    this._clearSelection();
    if (this.state === S.SELECTED || this.state === S.DRAGGING) this.state = S.IDLE;
    if (!quiet) this.sfx('deselect');
    this._emit();
  }

  _clearSelection() {
    this.selected = null;
    this.targets = [];
    this.world.setTint('selected', null);
    this.world.setTint('target', null);
    this.world.setTint('hover', null);
    this.world.setLift(null, 0);
    this.world.clearTargets();
    this.world.setThreatened([]);
    this.world.setGaze(null);
  }

  /** Pointer hover (no buttons). Returns the CSS cursor to show. */
  hoverAt({ pieceSq = null, planeSq = null } = {}) {
    if (!this.interactive()) {
      this.world.setTint('hover', null);
      return 'default';
    }
    let cursor = 'default';
    let hover = null;
    let markerHover = null;
    if (this.selected) {
      const mv = [pieceSq, planeSq].map((s) => s && this.targets.find((m) => m.to === s || m.captureSquare === s)).find(Boolean);
      if (mv) { markerHover = mv.to; hover = mv.captureSquare && mv.captureSquare !== mv.to ? mv.captureSquare : mv.to; cursor = 'pointer'; }
    }
    if (!hover && this.canGrab(pieceSq)) { hover = pieceSq; cursor = 'grab'; }
    else if (!hover && this.canGrab(planeSq)) { hover = planeSq; cursor = 'grab'; }
    this.world.markers.setHover(markerHover);
    if (hover !== this._hover) {
      this._hover = hover;
      this.world.setTint('hover', hover && hover !== this.selected ? hover : null);
      if (!this.selected) this.world.setLift(hover && this.canGrab(hover) ? hover : null, 0.07);
    }
    return cursor;
  }

  dragStart(sq) {
    if (!this.canGrab(sq)) return false;
    if (this.selected !== sq) this.select(sq);
    if (!this.world.beginDrag(sq)) return false;
    this.state = S.DRAGGING;
    this._emit();
    return true;
  }

  dragMove(clientX, clientY) {
    if (this.state !== S.DRAGGING) return;
    const over = this.world.dragTo(clientX, clientY);
    const legal = over && this.targets.some((m) => m.to === over) ? over : null;
    this.world.setTint('target', legal);
    this.world.markers.setHover(legal);
    this._dragOver = over;
  }

  dragEnd() {
    if (this.state !== S.DRAGGING) return;
    const from = this.selected;
    const over = this._dragOver;
    this._dragOver = null;
    this.world.setTint('target', null);
    this.state = S.SELECTED;
    if (!this.interactive()) {
      // a screen or dialog opened mid-drag: no move, just put the piece back
      this.world.cancelDrag();
      this._emit();
      return null;
    }
    if (over && over !== from && this.targets.some((m) => m.to === over)) {
      return this.commitMove(from, over, null, { viaDrag: true });
    }
    this.world.cancelDrag();
    if (over && over !== from) return this._illegal(from, over, { viaDrag: true });
    this._emit();
  }

  dragCancel() {
    if (this.state !== S.DRAGGING) return;
    this._dragOver = null;
    this.world.setTint('target', null);
    this.world.cancelDrag();
    this.state = S.SELECTED;
    this._emit();
  }

  // ------------------------------------------------------------------ moves
  async commitMove(from, to, promotion = null, { viaDrag = false } = {}) {
    if (!this.interactive() && this.state !== S.DRAGGING && this.state !== S.PROMO) return null;
    const cands = this.game.legalMovesFrom(from).filter((m) => m.to === to);
    if (!cands.length) return this._illegal(from, to, { viaDrag });
    if (cands.length > 1 && !promotion) {
      if (this.settings.get('autoQueen')) promotion = 'q';
      else return this._askPromotion(from, to, viaDrag);
    }
    const mi = this.game.move({ from, to, promotion: promotion || undefined });
    if (!mi) return this._illegal(from, to, { viaDrag });
    return this._playMove(mi, { small: viaDrag });
  }

  async _askPromotion(from, to, viaDrag) {
    const g = this.gen;
    const color = this.game.turn();
    this.state = S.PROMO;
    this.pendingPromo = { from, to };
    const a = this.world.actors.get(from);
    this._clearSelection();
    if (a) {
      a.dragging = false;
      const dest = this.world.squarePos(to);
      const src = this.world.squarePos(from);
      const capture = !!this.game.get(to);
      const p = capture ? src.clone().lerp(dest, 0.55) : dest;
      this.world.endDrag();
      a.hopTo(p, { height: viaDrag ? 0.12 : 0.32 });
    }
    this._setStatus(t('status.promoteAsk'));
    this._emit();
    const choice = await this.ui.askPromotion(color);
    if (g !== this.gen) return null;
    this.pendingPromo = null;
    if (!choice) {
      if (a) a.hopTo(this.world.squarePos(from), { height: 0.3 });
      this.state = S.IDLE;
      this._turnStatus();
      this._emit();
      return null;
    }
    const mi = this.game.move({ from, to, promotion: choice });
    if (!mi) {
      this.state = S.IDLE;
      return this._illegal(from, to, {});
    }
    return this._playMove(mi, { small: true });
  }

  _illegal(from, to, { viaDrag = false } = {}) {
    this.stats.illegal++;
    this.world.actors.get(from)?.cue('illegal');
    if (from && to && this.game.leavesKingInCheck(from, to)) {
      this.sfx('illegal');
      const k = this.game.kingSquare(this.game.turn());
      this.world.flashKing(k);
      this._flashStatus(t('status.illegalCheck'), 'warn');
      if (viaDrag && this.selected) this.state = S.SELECTED;
      return null;
    }
    this._flashStatus(t('status.illegal'), 'warn', 1800);
    this.deselect({ quiet: true });
    return null;
  }

  /** A kitchen prop was clicked (easter eggs live in src/render/kitchen.js). */
  propClicked(name) {
    const cue = this.world.kitchen?.react(name);
    const fx = this.world.fx;
    const bottle = name === 'bottle_mustard' || name === 'bottle_ketchup';
    if (bottle && this.fxOn) fx.squirt(name.slice('bottle_'.length)); // its sound comes from onFx('squirt:start')
    else if (cue) this.sfx(cue);
    if (name === 'roller_grill') fx?.smoke(2);
    this.stats.props = (this.stats.props || 0) + 1;
    this.onProp?.(name);
  }

  // ------------------------------------------------------------------ FX sounds + idle doze
  /** FX events -> sounds: rain bounces, squirts and their splats, confetti pops. */
  onFx(name, info) {
    if (name === 'rain:bounce') this.sfx('land', { intensity: Math.min(1, (info?.speed ?? 4) / 9.5) });
    else if (name === 'squirt:start') this.sfx('squirt');
    else if (name === 'squirt:splat') this.sfx('land', { intensity: 0.2 });
    else if (name === 'confetti:pop') this.sfx('confetti', { intensity: info?.kind === 'firework' ? 0.6 : 0.9 });
  }

  /** Any player input: restart the idle clock and wake whoever nodded off. */
  noteActivity(now = performance.now()) {
    this.lastActive = now;
    this._dozeNext = 0;
    if (!this.world.wakeAll()) return;
    if (this.statusTone === 'doze') {
      this._turnStatus();
      this._emit();
    }
  }

  /**
   * About once a second. After `after` seconds without input, pieces nod off one at a time (Zzz),
   * up to eight; any input wakes them all (noteActivity).
   */
  tickIdle(now = performance.now(), after = 60) {
    const st = this.state;
    if (!(st === S.IDLE || st === S.SELECTED || st === S.OVER || st === S.TITLE) || this.world.busy) return;
    const n = this.dozers;
    if ((now - this.lastActive) / 1000 < after || now < this._dozeNext || n >= 8) return;
    const awake = [];
    for (const a of this.world.actors.values()) if (!a.doze && !a.busy && !a.topple && a._lift < 0.02) awake.push(a);
    const a = awake[Math.floor(Math.random() * awake.length)];
    if (!a || !this.world.doze(a)) return;
    if ([0, 1, 2, 4, 7].includes(n)) this.sfx('snore', { intensity: 0.55 });
    if (n === 0 && (st === S.IDLE || st === S.SELECTED) && this.statusTone === 'normal') {
      this._setStatus(t('status.doze'), 'doze');
      this._emit();
    }
    this._dozeNext = now + (n < 1 ? 700 : 3000 + Math.random() * 2500);
  }

  _poke(sq, own = false) {
    const a = this.world.actors.get(sq);
    if (!a) return;
    const n = (this.pokes.get(a) || 0) + 1;
    this.pokes.set(a, n);
    a.face.jiggle(1);
    a.cue('poke');
    a.shake = Math.max(a.shake, 0.35);
    if (!own) this.sfx('poke');
    if (n % 5 === 0) this.ui.pop(COPY.pop.poked5, this.world.pieceToClient(sq), 'poke');
    else if (n >= 2 && !own) this.ui.pop(t('pop.poke'), this.world.pieceToClient(sq), 'poke');
  }

  /** Play a move the rules accepted (human or AI). */
  async _playMove(mi, { small = false } = {}) {
    const g = ++this.gen;
    this._clearSelection();
    this._clearHint();
    this.state = S.ANIM;
    this.lastMove = [mi.from, mi.to];
    this.world.setTint('lastMove', [mi.from, mi.to]);
    this.world.setCheck(null);
    this.world.resetMoods();
    this._announce(mi);
    const st = this.game.status();
    if (!st.over && this.isAITurn()) {
      this._startAISearch(g);
      this._setStatus(t('status.aiThinking', { ai: this.aiName }), 'thinking');
    }
    this._emit();
    const ok = await this.world.animateMove(mi, (name, d) => this._onAnim(name, d, mi), { small });
    if (g !== this.gen) return mi;
    await this.world.reconcile(this.game.pieces(), this.captured(), { animate: true, stagger: false });
    if (g !== this.gen) return mi;
    if (!ok) console.warn('animateMove: no actor on', mi.from);
    if (mi.check && !mi.mate) {
      this.sfx('check');
      this.ui.pop(COPY.pop.check, this.world.pieceToClient(this.game.kingSquare(this.game.turn())), 'check');
    }
    if (this.mode === '2p' && !st.over && this.settings.get('cameraSwing') && !this.settings.reducedMotion()) {
      this.state = S.SWING;
      this._emit();
      await this.world.rig.swingTo(this.world.rig.seatAz(this.game.turn()), { duration: 0.8 / Math.min(2, this.settings.speed()) });
      if (g !== this.gen) return mi;
    }
    this._afterPosition();
    return mi;
  }

  _onAnim(name, d, mi) {
    if (name === 'hop') this.sfx('hop', { variant: d.knight ? 1 : 0 });
    else if (name === 'land') this.sfx('land');
    else if (name === 'capture') {
      this.sfx('capture', { intensity: 0.85 });
      // the comic word bursts in 3D (FX); en passant keeps its special HTML banner
      if (this.fxOn) {
        this.world.fx.capture({
          at: this.world.squarePos(d.square), attackerColor: mi.color,
          victimType: d.victim?.type, victimColor: d.victim?.color ?? other(mi.color), word: mi.enPassant ? false : undefined,
        });
      }
      if (mi.enPassant || !this.fxOn) {
        const txt = mi.enPassant ? COPY.pop.enPassant : t('pop.capture');
        this.ui.pop(txt, this.world.pieceToClient(mi.to), mi.enPassant ? 'special' : 'capture');
      }
    } else if (name === 'castle') {
      this.sfx('castle');
      this.ui.pop(COPY.pop.castle, this.world.pieceToClient(mi.to), 'special');
    } else if (name === 'promote') {
      this.sfx('promote');
      if (d.actor) this.world.fx?.promote(d.actor);
      this.ui.pop(COPY.pop.promote, this.world.pieceToClient(mi.to), 'special');
    }
  }

  // ------------------------------------------------------------------ AI
  _startAISearch(g) {
    const level = this.level;
    const req = { startFen: this.game.startFen(), moves: this.game.uciHistory(), level };
    // the lower levels "think" a beat so the reply doesn't feel instant (skipped under ?fast for tests)
    const minMs = this.settings.speed() > 5 ? 0 : level <= 3 ? 700 + Math.random() * 500 : 300;
    const p = this.engine.search(req).then((res) => ({ res }), (err) => ({ err }));
    this.aiJob = { g, p, t0: performance.now(), minMs };
  }

  _cancelAI() {
    if (this.aiJob) {
      this.aiJob = null;
      try { this.engine.cancel(); } catch { /* ignore */ }
    }
  }

  async _aiTurn() {
    const g = this.gen;
    if (!this.aiJob || this.aiJob.g !== g) this._startAISearch(g);
    const job = this.aiJob;
    this.state = S.AI;
    this._setStatus(t('status.aiThinking', { ai: this.aiName }), 'thinking');
    this._emit();
    const out = await job.p;
    if (g !== this.gen) return;
    const wait = job.minMs - (performance.now() - job.t0);
    if (wait > 0) await sleep(wait);
    if (g !== this.gen) return;
    await this.ui.whenNoDialog();
    if (g !== this.gen) return;
    this.aiJob = null;
    const legal = this.game.legalMoves();
    let mi = null;
    const uci = out.res?.uci;
    if (uci && legal.some((m) => m.uci === uci)) mi = this.game.move(uci);
    if (!mi && legal.length) {
      // never stall: something went wrong in the search, so play any legal move
      this.stats.aiFallbacks++;
      if (out.err && !out.err.cancelled) console.warn('AI search failed:', out.err.message || out.err);
      mi = this.game.move(legal[Math.floor(Math.random() * legal.length)].uci);
    }
    if (!mi) return this._afterPosition();
    this.stats.aiMoves++;
    return this._playMove(mi);
  }

  // ------------------------------------------------------------------ actions
  async undo() {
    if (!this.canUndo()) return;
    const g = ++this.gen;
    const wasThinking = this.state === S.AI || !!this.aiJob;
    this._cancelAI();
    this.ui.closeDialogs();
    this.result = null;
    this.pendingPromo = null;
    this._clearSelection();
    this._clearHint();
    this.world.resetMoods();
    this.world.fx?.clear();
    let n = 1;
    if (this.mode === 'ai' && !wasThinking && this.game.turn() === this.human) n = 2;
    for (let i = 0; i < n && this.game.history().length; i++) this.game.undo();
    // in AI mode never land on the AI's turn (e.g. the AI moved first)
    if (this.mode === 'ai' && this.game.turn() !== this.human && this.game.history().length) this.game.undo();
    const h = this.game.history();
    this.lastMove = h.length ? [h[h.length - 1].from, h[h.length - 1].to] : null;
    this.world.setTint('lastMove', this.lastMove || []);
    this.state = S.ANIM;
    this.sfx('undo');
    this._emit();
    // 2-player: the camera goes back to whoever is to move again
    const rig = this.world.rig;
    const seat = rig.seatAz(this.game.turn());
    const off = Math.abs(Math.atan2(Math.sin(seat - rig.az), Math.cos(seat - rig.az)));
    const swing = this.mode === '2p' && off > 0.01 && this.settings.get('cameraSwing') && !this.settings.reducedMotion()
      ? rig.swingTo(seat, { duration: 0.8 / Math.min(2, this.settings.speed()) }) : null;
    await Promise.all([this.world.reconcile(this.game.pieces(), this.captured(), { animate: true, stagger: false }), swing]);
    if (g !== this.gen) return;
    this._afterPosition();
    if (this.state === S.IDLE) this._flashStatus(t('status.undo'), 'normal', 1800);
  }

  async hint() {
    if (!this.interactive() || this._drawPending) return;
    const g = this.gen;
    this._setStatus(t('status.hintThinking'), 'thinking');
    this.sfx('hint');
    this._emit();
    let res = null;
    try {
      res = await this.engine.search({ startFen: this.game.startFen(), moves: this.game.uciHistory(), level: 'hint' });
    } catch {
      res = null;
    }
    if (g !== this.gen) return;
    const m = res?.uci && this.game.legalMoves().find((x) => x.uci === res.uci);
    if (!m) {
      this._turnStatus();
      this._emit();
      return;
    }
    this.hintMove = m;
    this.world.showHint(m.from, m.to);
    this._setStatus(t('status.hint', { san: m.san }));
    this._emit();
  }

  _clearHint() {
    this.hintMove = null;
    this.world.hideHint();
  }

  /** The game is decided: a result is shown, or the committed position is already over (mate/draw animating in). */
  get decided() {
    return !!this.result || this.game.status().over;
  }

  async resign() {
    if (this.decided || !this.game.history().length) return;
    const g = this.gen;
    const ok = await this.ui.confirm({ title: COPY.confirm.resignTitle, yes: COPY.confirm.resignYes, no: COPY.confirm.resignNo });
    if (!ok || g !== this.gen || this.decided) return; // e.g. the mate landed while the confirm was open
    ++this.gen;
    this._cancelAI();
    const loser = this.mode === 'ai' ? this.human : this.game.turn();
    const winner = other(loser);
    this._gameOver({ over: true, result: winner === 'w' ? '1-0' : '0-1', reason: 'resign', winner, loser });
  }

  async offerDraw() {
    if (!this.interactive() || this.decided || this._drawPending) return;
    const g = this.gen;
    let accept = false;
    if (this.mode === '2p') {
      const asker = this.names[this.game.turn()];
      accept = await this.ui.confirm({ title: t('confirm.drawOffer2P', { name: asker }), yes: COPY.confirm.drawYes, no: COPY.confirm.drawNo });
    } else {
      this._drawPending = true; // no second offer or hint while the AI weighs it (a hint would cancel it)
      this._setStatus(t('status.aiThinking', { ai: this.aiName }), 'thinking');
      this._emit();
      let res = null;
      try {
        res = await this.engine.search({ startFen: this.game.startFen(), moves: this.game.uciHistory(), level: 'eval' });
      } catch {
        res = null;
      } finally {
        this._drawPending = false;
      }
      if (g !== this.gen) { this._emit(); return; }
      // score is from the side to move (the human); flip it for the AI
      const ai = res ? (res.mate != null ? (res.mate > 0 ? -100000 : 100000) : -res.score) : 0;
      accept = ai <= -150 || (Math.abs(ai) <= 30 && this.game.moveNumber() > 40);
      this.ui.toast(accept ? t('confirm.drawAIAccept', { ai: this.aiName }) : t('confirm.drawAIDecline', { ai: this.aiName }));
      this._turnStatus();
      this._emit();
    }
    if (!accept || g !== this.gen || this.decided) return;
    ++this.gen;
    this._gameOver({ over: true, result: '1/2-1/2', reason: 'agreed', winner: null });
  }

  flip() {
    if (this.world.rig.swinging) return;
    this.world.rig.swingTo(this.world.rig.az + Math.PI, { duration: this.settings.reducedMotion() ? 0 : 0.8 });
  }

  recenter() {
    const seat = this.mode === '2p' ? this.game.turn() : this.human;
    this.world.rig.recenter(seat, this.settings.reducedMotion() ? 0 : 0.6);
  }

  rematch() {
    const human = this.mode === 'ai' ? other(this.human) : this.human;
    const names = this.mode === '2p' ? { w: this.names.b, b: this.names.w } : { [human]: this.names[this.human] };
    return this.newGame({ human, names });
  }

  // ------------------------------------------------------------------ game over
  _gameOver(st) {
    this._cancelAI();
    this._clearSelection();
    this._clearHint();
    this.state = S.OVER;
    const reason = st.reason;
    const winner = st.winner ?? null;
    this.result = { result: st.result, reason, winner };
    this.world.setCheck(null);
    const g = this.gen;
    let title;
    let line;
    let sub = '';
    const humanWon = this.mode === '2p' ? true : winner === this.human;
    if (reason === 'checkmate' || reason === 'resign') {
      const loser = st.loser ?? other(winner);
      const loserKing = this.game.kingSquare(loser);
      this.world.topple(loserKing);
      this.world.celebrate(winner);
      this.world.defeat(loser);
      // a human (or 2-player) win gets the full confetti show; losing to the AI gets you condimented
      if (humanWon) this.world.fx?.win(winner);
      else this.world.fx?.squirt(winner === 'w' ? 'mustard' : 'ketchup', this.world.squarePos(loserKing));
      if (reason === 'checkmate') this.ui.pop(COPY.pop.mate, this.world.pieceToClient(this.game.kingSquare(loser)), 'mate');
      const winName = this.mode === '2p' ? this.names[winner] : winner === this.human ? this.names[this.human] : this.aiName;
      if (this.mode === 'ai' && !humanWon) {
        title = reason === 'checkmate' ? COPY.result.loseTitle : COPY.result.reasonLabel.resign;
        line = reason === 'resign' ? t('result.resigned', { name: this.names[this.human] }) : t('result.lose');
        sub = t('result.loseSub', { ai: this.aiName });
      } else {
        title = reason === 'checkmate' ? COPY.result.winTitle : COPY.result.reasonLabel.resign;
        line = this.mode === '2p' ? t('result.twoPWin', { name: winName }) : t('result.win', { name: winName });
        sub = reason === 'resign'
          ? t('result.resigned', { name: this.mode === '2p' ? this.names[other(winner)] : this.aiName })
          : t('result.winSub');
      }
      this.sfx(humanWon ? 'win' : 'lose');
      if (humanWon && !this.fxOn) this.sfx('confetti'); // otherwise FX pops drive it (onFx)
    } else {
      this.world.slumpAll(true);
      title = COPY.result.drawTitle;
      line = {
        stalemate: COPY.result.stalemate, threefold: COPY.result.threefold, 'fifty-move': COPY.result.fiftyMove,
        'insufficient-material': COPY.result.insufficient, agreed: COPY.result.agreed,
      }[reason] || COPY.result.agreed;
      sub = COPY.result.reasonLabel[reason] || '';
      this.sfx('draw');
      this.world.fx?.draw();
    }
    this._setStatus(`${title} ${line}`, 'over');
    this._emit();
    setTimeout(() => {
      if (g !== this.gen || this.state !== S.OVER) return;
      this.ui.showGameOver({ title, line, sub, reason, winner, humanWon, result: st.result });
    }, this.settings.speed() > 5 ? 50 : 1300);
  }
}
