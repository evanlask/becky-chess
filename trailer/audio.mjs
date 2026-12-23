// Offline trailer audio: the game's own polka + SFX, rendered with the audio module's renderOffline
// (OfflineAudioContext) in the trailer Chrome, written as a 48 kHz stereo WAV.
// The audio module is bundled from src/audio (read only) so this works against any game build.
import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { Tab, ensureChrome } from './lib/cdp.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

export const MIX = { master: 0.9, sfx: 0.85, music: 0.62 };
export const MUSIC = { intensity: 0.9, fromStep: 0 };

async function buildPage() {
  const dir = path.join(HERE, 'build');
  fs.mkdirSync(dir, { recursive: true });
  const r = await esbuild.build({
    stdin: { contents: "import { renderOffline, BPM } from './src/audio/index.js'; window.__audio = { renderOffline, BPM };", resolveDir: ROOT },
    bundle: true, format: 'iife', write: false, logLevel: 'silent',
  });
  const file = path.join(dir, 'audio.html');
  fs.writeFileSync(file, `<!doctype html><meta charset="utf-8"><title>trailer audio</title><script>${r.outputFiles[0].text}</script>`);
  return file;
}

const PAGE_FN = `async (spec) => {
  const { buffer } = await window.__audio.renderOffline(spec);
  const n = buffer.length, ch = buffer.numberOfChannels, sr = buffer.sampleRate;
  const data = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o, s) => { for (let i = 0; i < s.length; i++) data.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); data.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, ch, true); data.setUint32(24, sr, true);
  data.setUint32(28, sr * ch * 2, true); data.setUint16(32, ch * 2, true); data.setUint16(34, 16, true); str(36, 'data'); data.setUint32(40, n * ch * 2, true);
  const chans = [...Array(ch)].map((_, c) => buffer.getChannelData(c));
  let peak = 0, o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
    const v = Math.max(-1, Math.min(1, chans[c][i])); peak = Math.max(peak, Math.abs(v));
    data.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2;
  }
  const bytes = new Uint8Array(data.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return JSON.stringify({ peak, wav: btoa(bin) });
}`;

/** cues: [{ at (s), cue, opts }]. Writes `out` (WAV). */
export async function renderAudio({ seconds, cues, out, mix = MIX, music = MUSIC }) {
  const page = await buildPage();
  await ensureChrome();
  const tab = await Tab.open();
  try {
    await tab.send('Page.enable');
    await tab.send('Page.navigate', { url: pathToFileURL(page).href });
    for (let i = 0; i < 50 && !(await tab.eval('!!window.__audio').catch(() => false)); i++) await new Promise((r) => setTimeout(r, 100));
    const spec = { seconds, sampleRate: 48000, chain: 'mix', volumes: mix, music, cues: cues.map((c) => ({ cue: c.cue, at: c.at, opts: c.opts || {} })), jitter: false };
    const res = JSON.parse(await tab.eval(`(${PAGE_FN})(${JSON.stringify(spec)})`));
    fs.writeFileSync(out, Buffer.from(res.wav, 'base64'));
    return { peak: res.peak };
  } finally {
    await tab.close();
  }
}
