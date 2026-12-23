// AI level table (see docs/engine-notes.md).

export const LEVEL_COUNT = 5;
export const ENGINE_VERSION = '1.0.0';

/**
 * mode 'fixed': every root move searched with a full window to `depth`, then
 *   root noise + random-move chance + softmax over the top N.
 * mode 'id': iterative deepening PVS with aspiration windows.
 * timeMs is the default budget (for 'fixed' levels it is only a safety cap).
 */
export const LEVELS = Object.freeze({
  1: Object.freeze({
    name: "Lil' Smokie", mode: 'fixed', depth: 1, quiescence: false,
    noise: 250, randomMove: 0.30, temperature: 150, topN: 0, timeMs: 2000,
  }),
  2: Object.freeze({
    name: 'Ballpark Frank', mode: 'fixed', depth: 2, quiescence: true,
    noise: 120, randomMove: 0.10, temperature: 60, topN: 6, timeMs: 2000,
  }),
  3: Object.freeze({
    name: 'Brad Wurst', mode: 'fixed', depth: 3, quiescence: true,
    noise: 50, randomMove: 0.03, temperature: 25, topN: 4, timeMs: 2000,
  }),
  4: Object.freeze({
    name: 'Madame Chicago', mode: 'id', maxDepth: 6, timeMs: 600, noise: 10,
  }),
  5: Object.freeze({
    name: 'The Wurst-Case Scenario', mode: 'id', maxDepth: 64, timeMs: 1500, noise: 0,
    openingPlies: 6, openingMargin: 15,
  }),
  hint: Object.freeze({ name: 'Hint', mode: 'id', maxDepth: 8, timeMs: 800, noise: 0 }),
  eval: Object.freeze({ name: 'Eval', mode: 'id', maxDepth: 64, timeMs: 300, noise: 0 }),
});

export function levelConfig(level) {
  const key = typeof level === 'string' && /^\d+$/.test(level) ? Number(level) : level;
  const cfg = LEVELS[key];
  if (!cfg) throw new Error(`Unknown level: ${level}`);
  return cfg;
}

/** Time budget in ms that a request will use (used by the client watchdog). */
export function budgetFor(request) {
  if (request && typeof request.timeMs === 'number') return request.timeMs;
  return levelConfig(request ? request.level : 5).timeMs;
}
