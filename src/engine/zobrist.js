// Zobrist keys as two 32-bit halves, generated from a seeded mulberry32.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

/** Uniform float in [0, 1) from a mulberry32 stream. */
export function makeRng(seed) {
  const next = mulberry32(seed);
  return () => next() / 4294967296;
}

const rnd = mulberry32(0xbecc7c4e);
const r32 = () => rnd() | 0;

// Indexed by piece code * 128 + square.
export const Z_PIECE_LO = new Int32Array(16 * 128);
export const Z_PIECE_HI = new Int32Array(16 * 128);
for (let i = 0; i < 16 * 128; i++) {
  Z_PIECE_LO[i] = r32();
  Z_PIECE_HI[i] = r32();
}

// Indexed by the full 4-bit castling-rights value.
export const Z_CASTLE_LO = new Int32Array(16);
export const Z_CASTLE_HI = new Int32Array(16);
{
  const bitLo = [r32(), r32(), r32(), r32()];
  const bitHi = [r32(), r32(), r32(), r32()];
  for (let c = 0; c < 16; c++) {
    let lo = 0;
    let hi = 0;
    for (let b = 0; b < 4; b++) {
      if (c & (1 << b)) {
        lo ^= bitLo[b];
        hi ^= bitHi[b];
      }
    }
    Z_CASTLE_LO[c] = lo;
    Z_CASTLE_HI[c] = hi;
  }
}

// Indexed by en passant file.
export const Z_EP_LO = new Int32Array(8);
export const Z_EP_HI = new Int32Array(8);
for (let f = 0; f < 8; f++) {
  Z_EP_LO[f] = r32();
  Z_EP_HI[f] = r32();
}

export const Z_SIDE_LO = r32();
export const Z_SIDE_HI = r32();
