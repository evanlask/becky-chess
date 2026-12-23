#!/usr/bin/env node
// Becky Chess trailer renderer: drives the real game frame by frame and streams frames into ffmpeg.
//
//   node trailer/render.mjs [--page dist/becky-chess.debug.html] [--cut poc|full] [--out trailer/out/poc.mp4]
//        --shots a,b,c        render just these shots (in this order) instead of a cut
//        --stills id@t,id@t   look-dev: save PNG stills (shot id @ local seconds) to trailer/out/stills/
//        --png                lossless frame grabs (slower; default JPEG q95)
//        --crf 16             x264 quality       --preset slow
//        --no-audio           skip the offline audio render
//        --keep               keep the intermediate video/audio files
//        --kill               kill the trailer Chrome when done
//        --web                also write <out>-web.mp4, capped for README uploads (10 MB)
//        --web-src file.mp4   only make the web encode of an existing render (no capture)
//        --web-height 720 --web-fps 30 --web-mb 9.5   web encode size, rate and byte budget
//
// Time is virtual (trailer/lib/vclock.js), so the result is identical however slow the machine is.
// Chrome: headless, port 9392 (TRAILER_CDP_PORT), own profile.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Tab, ensureChrome, killChrome } from './lib/cdp.mjs';
import { SHOTS, CUTS, BAR } from './shots.mjs';
import { renderAudio } from './audio.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const FFMPEG = process.env.FFMPEG || 'ffmpeg'; // on PATH, or set FFMPEG
const FPS = 60;
const DT = 1 / FPS;

// ---------------------------------------------------------------- args
const argv = process.argv.slice(2);
const opt = {};
for (let i = 0; i < argv.length; i++) {
  if (!argv[i].startsWith('--')) continue;
  const k = argv[i].slice(2);
  const n = argv[i + 1];
  if (n === undefined || n.startsWith('--')) opt[k] = true; else { opt[k] = n; i++; }
}
const PAGE = path.resolve(ROOT, opt.page || 'dist/becky-chess.debug.html'); // the debug build: the trailer drives window.beckyChess
const CUT = opt.cut || 'poc';
const OUT = path.resolve(ROOT, opt.out || `trailer/out/${CUT}.mp4`);
const SIZE = (opt.size || '1920x1080').split('x').map(Number);
const ids = opt.shots ? opt.shots.split(',') : CUTS[CUT];
if (!ids) throw new Error(`unknown cut ${CUT}`);
for (const id of ids) if (!SHOTS[id]) throw new Error(`unknown shot ${id}`);
const STILLS = opt.stills ? opt.stills.split(',').map((s) => { const [id, t] = s.split('@'); return { id, t: Number(t) }; }) : null;

// ---------------------------------------------------------------- timeline
function buildTimeline(list) {
  let t = 0;
  const shots = list.map((id) => {
    const s = SHOTS[id];
    const dur = s.dur ?? s.bars * BAR;
    const frames = Math.round(dur * FPS);
    const out = { ...s, id, start: t, frames, dur: frames / FPS };
    t += frames / FPS;
    return out;
  });
  const els = [];
  const sfx = [];
  shots.forEach((s, i) => {
    for (const e of s.mg || []) els.push({ ...e, t0: s.start + e.t0, t1: s.start + Math.min(e.t1, s.dur) });
    for (const c of s.sfx || []) sfx.push({ ...c, at: s.start + c.at });
    if (i > 0 && (s.in === 'wipe' || s.in === 'wipe-rev')) {
      const mid = 0.36, dur = 0.8;
      els.push({ kind: 'wipe', t0: s.start - mid, t1: s.start - mid + dur, mid, dir: s.in === 'wipe-rev' ? -1 : 1 });
      sfx.push({ at: s.start - mid + 0.05, cue: 'undo', opts: { intensity: 0.55 } });
    } else if (i > 0 && s.in === 'flash') {
      els.push({ kind: 'flash', t0: s.start, t1: s.start + 0.18 });
    }
  });
  return { shots, els, sfx, dur: t };
}

// ---------------------------------------------------------------- page control
const read = (f) => fs.readFileSync(path.join(HERE, 'lib', f), 'utf8');
let tab = null;
let pageKind = null;

async function openTab() {
  await ensureChrome();
  tab = await Tab.open();
  await tab.send('Page.enable');
  await tab.send('Runtime.enable');
  tab.on('Runtime.exceptionThrown', (p) => console.warn('  page exception:', (p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || '').split('\n')[0]));
  tab.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') console.warn('  page error:', p.args.map((a) => a.value ?? a.description).join(' ').split('\n')[0]); });
  await tab.send('Emulation.setDeviceMetricsOverride', { width: SIZE[0], height: SIZE[1], deviceScaleFactor: 1, mobile: false });
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: read('vclock.js') + '\n' + read('mograph.js') });
}

async function load(kind, els, t = tab) {
  const q = 'debug=1&nobench&tier=footlong&nomusic' + (kind === 'game' ? '&mode=2p' : '');
  await t.send('Page.navigate', { url: `${pathToFileURL(PAGE).href}?${q}` });
  const t0 = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 200));
    const st = await t.eval('window.beckyChess ? JSON.stringify(beckyChess.status()) : null').catch(() => null);
    const s = st && JSON.parse(st);
    if (s && s.phase === 'ready' && s.portraits && s.fonts === 'ok') break;
    if (s && s.phase === 'error') throw new Error('game failed to boot: ' + s.errors.join('; '));
    if (Date.now() - t0 > 60000) throw new Error('game did not boot in 60 s: ' + st);
  }
  await t.eval(read('director.js') + '; __V.manual(); __TR.init(); __TR.pin()');
  await t.eval(`__MG.load(${JSON.stringify(els)})`);
  if (t === tab) pageKind = kind;
}

/** Live footage for a `device` element: boot the game in its own tab at a phone viewport (DPR, mobile
 *  and touch emulation, so the game picks its phone layout and touch UI by itself), play the shot's
 *  `live` script under the virtual clock and keep every frame (JPEG, in memory) plus its sound cues. */
async function captureLive(s, frames) {
  const L = s.live;
  const [w, h] = L.size || [390, 844];
  const lt = await Tab.open();
  try {
    await lt.send('Page.enable');
    await lt.send('Runtime.enable');
    lt.on('Runtime.exceptionThrown', (p) => console.warn('  live page exception:', (p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || '').split('\n')[0]));
    await lt.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: L.dpr || 3, mobile: true, screenWidth: w, screenHeight: h });
    await lt.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await lt.send('Emulation.setEmulatedMedia', { features: [{ name: 'pointer', value: 'coarse' }, { name: 'any-pointer', value: 'coarse' }, { name: 'hover', value: 'none' }, { name: 'any-hover', value: 'none' }] });
    await lt.send('Page.addScriptToEvaluateOnNewDocument', { source: read('vclock.js') + '\n' + read('mograph.js') });
    await load(L.page || 'game', [], lt);
    if (L.setup) { const r = await lt.eval(`__TR.run(${JSON.stringify(L.setup)})`); if (!r.done) console.warn(`  ${s.id}: live setup still running after ${r.frames} frames`); }
    await lt.eval(`__TR.hud(${JSON.stringify(L.hud || 'game')}, []); __TR.preroll(${L.pre || 0})`);
    const info = JSON.parse(await lt.eval('JSON.stringify({ layout: document.documentElement.dataset.layout, input: document.documentElement.dataset.input, dpr: devicePixelRatio, w: innerWidth, h: innerHeight })'));
    console.log(`  ${s.id}: live ${info.w}x${info.h} @${info.dpr}x  layout=${info.layout} input=${info.input}`);
    await lt.eval(`__TR.cues.length = 0; __TR.recording = true; __TR.shot(${JSON.stringify({ id: s.id + ':live', dur: s.dur, cam: L.cam ?? null, events: L.events || [] })})`);
    const imgs = [];
    for (let k = 0; k < frames; k++) {
      await lt.eval(`__TR.frame(${k * DT}, ${s.start + k * DT})`);
      const r = await lt.send('Page.captureScreenshot', { format: 'jpeg', quality: 92, optimizeForSpeed: true });
      imgs.push(r.data);
    }
    const got = JSON.parse(await lt.eval('JSON.stringify({ cues: __TR.cues, errors: __TR.errors.splice(0) })'));
    return { imgs, ...got };
  } finally {
    await lt.close();
  }
}

// ---------------------------------------------------------------- encoder
function encoder(file) {
  const args = ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', opt.png ? 'png' : 'mjpeg', '-i', '-',
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
    '-c:v', 'libx264', '-preset', opt.preset || 'slow', '-crf', String(opt.crf || 16), '-tune', 'animation',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-r', String(FPS), '-movflags', '+faststart', file];
  const p = spawn(FFMPEG, args, { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((res, rej) => p.on('close', (c) => (c === 0 ? res() : rej(new Error('ffmpeg exited ' + c)))));
  return {
    write: (buf) => new Promise((res) => { if (p.stdin.write(buf)) res(); else p.stdin.once('drain', res); }),
    end: () => { p.stdin.end(); return done; },
  };
}

async function grab() {
  const r = await tab.send('Page.captureScreenshot', opt.png ? { format: 'png', optimizeForSpeed: true } : { format: 'jpeg', quality: 95, optimizeForSpeed: true });
  return Buffer.from(r.data, 'base64');
}

// ---------------------------------------------------------------- web encode
/** A README-sized copy: two-pass H.264 High at a bitrate computed from the byte budget, so it lands
 *  just under the upload cap however long the cut is. Picture-only downscale (lanczos) + fps drop. */
async function webEncode(src, out) {
  const height = Number(opt['web-height'] || 720);
  const fps = Number(opt['web-fps'] || 30);
  const budget = Number(opt['web-mb'] || 9.5) * 1e6; // bytes; the cap is 10 MB, leave room for the container
  const abps = 128000;
  const probe = await new Promise((res, rej) => {
    const p = spawn(FFMPEG.replace(/ffmpeg(\.exe)?$/i, 'ffprobe$1'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', src]);
    let o = ''; p.stdout.on('data', (d) => (o += d)); p.on('close', (c) => (c === 0 ? res(Number(o)) : rej(new Error('ffprobe failed'))));
  });
  const vbps = Math.floor((budget * 8 * 0.985) / probe - abps);
  const log = out.replace(/\.mp4$/, '') + '.x264';
  const common = ['-y', '-loglevel', 'error', '-i', src, '-map', '0:v', '-vf', `fps=${fps},scale=-2:${height}:flags=lanczos,format=yuv420p`,
    '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'slower', '-tune', 'animation', '-b:v', String(vbps), '-maxrate', String(Math.round(vbps * 2.2)), '-bufsize', String(vbps * 4),
    '-g', String(fps * 4), '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-passlogfile', log];
  const run = (args) => new Promise((res, rej) => { const p = spawn(FFMPEG, args, { stdio: 'inherit' }); p.on('close', (c) => (c === 0 ? res() : rej(new Error('web encode failed ' + c)))); });
  await run([...common, '-pass', '1', '-an', '-f', 'mp4', '/dev/null']);
  await run([...common, '-pass', '2', '-map', '0:a?', '-c:a', 'aac', '-b:a', String(abps), '-ar', '48000', '-movflags', '+faststart', out]);
  for (const f of fs.readdirSync(path.dirname(log))) if (f.startsWith(path.basename(log))) fs.rmSync(path.join(path.dirname(log), f), { force: true });
  const size = fs.statSync(out).size;
  console.log(`web: ${path.relative(ROOT, out)}  ${height}p${fps}  ${(size / 1e6).toFixed(2)} MB  (video ${(vbps / 1000).toFixed(0)} kb/s)${size > 10e6 ? '  OVER 10 MB' : ''}`);
  return size;
}
const webOut = (f) => opt['web-out'] ? path.resolve(ROOT, opt['web-out']) : f.replace(/\.mp4$/, '') + '-web.mp4';
if (opt['web-src']) {
  const src = path.resolve(ROOT, opt['web-src']);
  await webEncode(src, webOut(src));
  process.exit(0);
}

// ---------------------------------------------------------------- main
const TL = buildTimeline(ids);
console.log(`trailer: ${ids.join(' → ')}  (${TL.dur.toFixed(2)} s, ${Math.round(TL.dur * FPS)} frames) from ${path.relative(ROOT, PAGE)}`);
fs.mkdirSync(path.dirname(OUT), { recursive: true });
const tmpVideo = OUT.replace(/\.mp4$/, '') + '.video.mp4';
const tmpAudio = OUT.replace(/\.mp4$/, '') + '.wav';
const T0 = Date.now();
await openTab();
const enc = STILLS ? null : encoder(tmpVideo);
const cues = [];
const errors = [];
try {
  for (const s of TL.shots) {
    const wantStills = STILLS?.filter((x) => x.id === s.id);
    if (STILLS && !wantStills.length) continue;
    const ts = Date.now();
    if (s.fresh || s.page !== pageKind) await load(s.page, TL.els);
    if (s.setup) { const r = await tab.eval(`__TR.run(${JSON.stringify(s.setup)})`); if (!r.done) console.warn(`  ${s.id}: setup still running after ${r.frames} frames`); }
    await tab.eval(`__TR.hud(${JSON.stringify(s.hud || 'clean')}, ${JSON.stringify(s.hide || [])}); __TR.preroll(${s.pre || 0})`);
    const want = STILLS ? Math.min(s.frames, Math.ceil(Math.max(...wantStills.map((x) => x.t)) * FPS) + 2) : s.frames;
    const live = s.live ? await captureLive(s, want) : null;
    await tab.eval(`__TR.cues.length = 0; __TR.recording = true; __TR.shot(${JSON.stringify({ id: s.id, dur: s.dur, cam: s.cam ?? null, events: s.events || [] })})`);
    for (let k = 0; k < s.frames; k++) {
      if (live) await tab.eval(`__MG.image(${JSON.stringify(s.live.name || 'live')}, 'data:image/jpeg;base64,${live.imgs[Math.min(k, live.imgs.length - 1)]}')`);
      await tab.eval(`__TR.frame(${k * DT}, ${s.start + k * DT})`);
      if (enc) await enc.write(await grab());
      else for (const st of wantStills) if (Math.abs(st.t - k * DT) < DT / 2) {
        const f = path.join(ROOT, 'trailer/out/stills', `${s.id}@${st.t}.png`);
        fs.mkdirSync(path.dirname(f), { recursive: true });
        const r = await tab.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(f, Buffer.from(r.data, 'base64'));
        console.log('  still', path.relative(ROOT, f));
      }
      if (STILLS && k * DT > Math.max(...wantStills.map((x) => x.t))) break;
    }
    const got = JSON.parse(await tab.eval('JSON.stringify({ cues: __TR.cues, errors: __TR.errors.splice(0) })'));
    await tab.eval('__TR.recording = false; 1');
    const mute = s.mute === true ? () => true : (c) => (s.mute || []).includes(c.cue);
    cues.push(...got.cues.filter((c) => !mute(c)));
    errors.push(...got.errors);
    if (live) {
      const lmute = s.live.mute === true ? () => true : (c) => (s.live.mute || []).includes(c.cue);
      cues.push(...live.cues.filter((c) => !lmute(c)));
      errors.push(...live.errors);
      for (const e of live.errors) console.warn('  live event error:', e);
    }
    for (const e of got.errors) console.warn('  event error:', e);
    console.log(`  ${s.id.padEnd(8)} ${s.dur.toFixed(2)} s  ${s.frames} frames  ${got.cues.length} cues  ${((Date.now() - ts) / 1000).toFixed(1)} s`);
  }
} finally {
  if (enc) await enc.end();
  await tab.close();
  if (opt.kill && STILLS) killChrome();
}
if (STILLS) process.exit(0);

// ---------------------------------------------------------------- audio + mux
const allCues = [...cues, ...TL.sfx].sort((a, b) => a.at - b.at);
fs.writeFileSync(OUT.replace(/\.mp4$/, '') + '.cues.json', JSON.stringify({ duration: TL.dur, shots: TL.shots.map((s) => ({ id: s.id, start: +s.start.toFixed(3), dur: +s.dur.toFixed(3) })), cues: allCues }, null, 1));
if (opt['no-audio']) {
  fs.renameSync(tmpVideo, OUT);
} else {
  const ta = Date.now();
  await renderAudio({ seconds: TL.dur, cues: allCues, out: tmpAudio });
  console.log(`  audio    ${allCues.length} cues + polka  ${((Date.now() - ta) / 1000).toFixed(1)} s`);
  await new Promise((res, rej) => {
    const p = spawn(FFMPEG, ['-y', '-loglevel', 'error', '-i', tmpVideo, '-i', tmpAudio, '-map', '0:v', '-map', '1:a', '-c:v', 'copy',
      '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-t', TL.dur.toFixed(4), '-movflags', '+faststart', OUT], { stdio: 'inherit' });
    p.on('close', (c) => (c === 0 ? res() : rej(new Error('mux failed ' + c))));
  });
  if (!opt.keep) { fs.rmSync(tmpVideo, { force: true }); fs.rmSync(tmpAudio, { force: true }); }
}
if (opt.web) await webEncode(OUT, webOut(OUT));
if (opt.kill) killChrome();
console.log(`done: ${path.relative(ROOT, OUT)}  in ${((Date.now() - T0) / 1000).toFixed(0)} s${errors.length ? `  (${errors.length} event errors)` : ''}`);
