// Settings store: localStorage key beckyChess.settings.v1 with an in-memory fallback
// (Safari on file:// can throw on storage access).
const KEY = 'beckyChess.settings.v1';

export const SETTING_DEFAULTS = {
  dollops: true,
  coords: true,
  autoQueen: false,
  animSpeed: 'normal', // slow | normal | fast
  cameraSwing: true,
  swipeOrbit: true,
  invertOrbit: false,
  reducedMotion: null, // null = follow the OS
  graphics: 'auto',
  master: 0.8,
  sfx: 0.8,
  music: 0.45,
  muted: false,
  musicOn: true,
  // player names: '' means "use the default" (Challenger / Challenger 1 / Challenger 2)
  nameVsAi: '',
  name1: '',
  name2: '',
  level: 2,
  side: 'w',
};

const SPEEDS = { slow: 0.75, normal: 1, fast: 1.6 };

export function createSettings({ params = null } = {}) { // params: URL flags, debug build only
  let stored = {};
  try {
    stored = JSON.parse(globalThis.localStorage?.getItem(KEY) || '{}') || {};
  } catch {
    stored = {};
  }
  const values = { ...SETTING_DEFAULTS, ...stored };
  const subs = new Set();
  const save = () => {
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify(values));
    } catch {
      /* in-memory only */
    }
  };
  const mq = globalThis.matchMedia ? globalThis.matchMedia('(prefers-reduced-motion: reduce)') : null;
  return {
    get: (k) => values[k],
    all: () => ({ ...values }),
    set(k, v) {
      if (values[k] === v) return;
      values[k] = v;
      save();
      for (const fn of subs) fn(k, v);
    },
    onChange(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    /** Animation speed multiplier (?fast makes everything near-instant for tests). */
    speed() {
      if (__DEV__ && params?.has('fast')) return 12;
      return SPEEDS[values.animSpeed] ?? 1;
    },
    reducedMotion() {
      return values.reducedMotion ?? !!mq?.matches;
    },
  };
}
