// Scene lighting from art/light-rig.json (shared with the Blender bakes).
import * as THREE from 'three';
import RIG from '../../art/light-rig.json';

export { RIG };

/** Render-only look of the studio environment (the rig's key direction and colour drive it). */
export const STUDIO = { intensity: 0.7, keyBox: 60, pane: 0.4, fill: 0.8, kicker: 30, kickerW: 0.35, top: 12, dome: 0.9, sheen: 1.1, rimBoost: 1 };

// Smoother soft shadows: three's PCF is 5 noise-rotated taps, which leaves a mottled, dithered edge
// (no TAA here to resolve it). When the light's shadow.radius > 1.5 (a uniform, so tiers never
// compile) use a fixed 4x4 grid of hardware-filtered taps instead: noise-free penumbrae. Lite Bite sets
// radius 1.4 and keeps the cheap 5-tap path. Radius > 3.9 (Footlong) takes a 5x5 tent-weighted grid. Global chunk edit: same programs, just different code.
{
  const C = THREE.ShaderChunk;
  const from = 'float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;';
  const i = C.shadowmap_pars_fragment.indexOf(from);
  const j = C.shadowmap_pars_fragment.indexOf(') * 0.2;', i);
  if (i > 0 && j > i) {
    const orig = C.shadowmap_pars_fragment.slice(i, j + ') * 0.2;'.length);
    C.shadowmap_pars_fragment = C.shadowmap_pars_fragment.slice(0, i) + `if ( shadowRadius > 3.9 ) {
					// Footlong: 5x5 tent-weighted grid (1 2 3 2 1)^2 / 81, a wide penumbra with no banding
					float sGrid = 0.0;
					vec2 st = radius * 0.5;
					for ( int y = 0; y < 5; y ++ ) for ( int x = 0; x < 5; x ++ ) {
						float w = ( 3.0 - abs( float( x ) - 2.0 ) ) * ( 3.0 - abs( float( y ) - 2.0 ) );
						sGrid += w * texture( shadowMap, vec3( shadowCoord.xy + ( vec2( float( x ), float( y ) ) - 2.0 ) * st, shadowCoord.z ) );
					}
					shadow = sGrid * ( 1.0 / 81.0 );
				} else if ( shadowRadius > 1.5 ) {
					float sGrid = 0.0;
					vec2 st = radius * 0.5;
					for ( int y = 0; y < 4; y ++ ) for ( int x = 0; x < 4; x ++ ) {
						sGrid += texture( shadowMap, vec3( shadowCoord.xy + ( vec2( float( x ), float( y ) ) - 1.5 ) * st, shadowCoord.z ) );
					}
					shadow = sGrid * ( 1.0 / 16.0 );
				} else {
					${orig}
				}` + C.shadowmap_pars_fragment.slice(j + ') * 0.2;'.length);
  }
}

/** three.js direction TOWARD the light from azimuth/elevation (degrees). */
export function lightDir(azDeg, elDeg, out = new THREE.Vector3()) {
  const a = THREE.MathUtils.degToRad(azDeg);
  const e = THREE.MathUtils.degToRad(elDeg);
  return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
}

/**
 * Image-based light: a small "product photography in Becky's kitchen" studio built in code and
 * prefiltered into a PMREM (GPU-only: rebuild after context loss). It's what the glossy vinyl reflects:
 *   - a warm window-shaped softbox in the key light's direction (the kitchen window is on +X, where the
 *     sun comes from), split into four panes so highlights read as a window
 *   - a broad cool fill opposite, a tall kicker strip for silhouettes, a soft overhead strip
 *   - a dome in the kitchen's colours: warm cream ceiling, teal and mustard cabinets at the horizon,
 *     honey-wood table bounce below
 * Everything is MeshBasicMaterial (released after the bake, so no program outlives it).
 */
export function makeEnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const scene = new THREE.Scene();
  const lin = (hex, k = 1) => new THREE.Color(hex).multiplyScalar(k);
  // dome: colour by direction
  const dome = new THREE.SphereGeometry(30, 48, 24);
  const pos = dome.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const ceil = lin('#F7EBD6', 1.05);
  const wallA = lin('#EAD9BC', 0.8); // cream tile
  // the lower half stays light and low-saturation: glossy silhouettes reflect it at grazing angles,
  // and a dark or saturated floor there draws dark outlines and an orange cast
  const teal = lin('#8CC2B6', 0.62);
  const mustard = lin('#E9CC86', 0.66);
  const table = lin('#DDBE98', 0.66);
  const floor = lin('#C9B39A', 0.55);
  const c = new THREE.Color();
  const h = new THREE.Color();
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const az = Math.atan2(v.x, v.z);
    if (v.y > 0.12) c.copy(wallA).lerp(ceil, THREE.MathUtils.smoothstep(v.y, 0.12, 0.75));
    else if (v.y > -0.08) {
      // cabinet band: teal and mustard doors around the room
      h.copy(teal).lerp(mustard, 0.5 + 0.5 * Math.sin(az * 3.0 + 0.6));
      c.copy(h).lerp(wallA, THREE.MathUtils.smoothstep(v.y, -0.02, 0.12));
    } else c.copy(teal).lerp(mustard, 0.5).lerp(table, THREE.MathUtils.smoothstep(-v.y, 0.08, 0.3)).lerp(floor, THREE.MathUtils.smoothstep(-v.y, 0.55, 1.0) * 0.6);
    col.set([c.r, c.g, c.b], i * 3);
  }
  dome.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mats = [];
  const basic = (color, extra = {}) => {
    const m = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, ...extra });
    mats.push(m);
    return m;
  };
  scene.add(new THREE.Mesh(dome, basic(new THREE.Color(1, 1, 1).multiplyScalar(STUDIO.dome), { vertexColors: true, side: THREE.BackSide })));
  const geos = [dome];
  const panel = (w, hgt, color, azDeg, elDeg, dist = 14) => {
    const g = new THREE.PlaneGeometry(w, hgt);
    geos.push(g);
    const m = new THREE.Mesh(g, basic(color));
    m.position.copy(lightDir(azDeg, elDeg)).multiplyScalar(dist);
    m.lookAt(0, 0, 0);
    scene.add(m);
    return m;
  };
  const k = RIG.key;
  const E = STUDIO;
  // key window: 2x2 panes
  const win = lin(k.color, E.keyBox);
  const kw = new THREE.Group();
  for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const g = new THREE.PlaneGeometry(3.1 * E.pane, 2.3 * E.pane);
    geos.push(g);
    const m = new THREE.Mesh(g, basic(win));
    m.position.set(x * 1.65 * E.pane, y * 1.25 * E.pane, 0);
    kw.add(m);
  }
  kw.position.copy(lightDir(k.azimuthDeg, k.elevationDeg)).multiplyScalar(14);
  kw.lookAt(0, 0, 0);
  scene.add(kw);
  panel(16, 7, lin('#D6E6F5', E.fill), k.azimuthDeg + 180, 18, 15); // cool fill
  panel(E.kickerW, 12, lin('#FFF4E6', E.kicker), k.azimuthDeg + 215, 22, 13); // kicker strip
  panel(10, 1.6 * E.pane, lin('#FFF1DC', E.top), 0, 84, 13); // overhead strip
  // broad, dim softboxes behind each seat's view of the board: a soft lacquer sheen streaks across
  // the square tops from either side of the table
  panel(12, 5, lin('#FFF6EA', E.sheen), 180, 46, 15);
  panel(12, 5, lin('#FFF6EA', E.sheen), 0, 46, 15);
  const env = pmrem.fromScene(scene, 0.03, 0.1, 100).texture;
  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose(); // frees their one-off programs
  pmrem.dispose();
  return env;
}

/**
 * Shadow-map resolution (per tier: World.setQuality). The biases are kept in shadow texels, so a sharper
 * map gets proportionally less normal offset (no light leaks at contacts, no acne on the rounded tops).
 * Reallocates the map (GPU memory only; no shader compiles).
 */
export function setShadowSize(key, size, { biasTexels = SHADOW_BIAS.normal, depthBias = SHADOW_BIAS.depth } = {}) {
  const sh = key.shadow;
  const k = RIG.key;
  const texel = (k.shadow.frustumHalfWidth * 2) / size;
  sh.bias = depthBias * (2048 / size);
  sh.normalBias = texel * biasTexels;
  if (sh.mapSize.x === size) return;
  sh.mapSize.set(size, size);
  sh.map?.dispose();
  sh.map = null;
}
// normalBias in shadow texels, depth bias at 2048 (scaled with the texel size)
export const SHADOW_BIAS = { normal: RIG.key.shadow.normalBiasTexels, depth: RIG.key.shadow.bias };

/** `env: false` leaves scene.environment for the caller to set later (World does it after the GLBs decode). */
export function createLights(scene, renderer, { shadowSize = 2048, env: withEnv = true } = {}) {
  const k = RIG.key;
  const key = new THREE.DirectionalLight(k.color, k.intensity);
  key.name = 'key';
  key.position.copy(lightDir(k.azimuthDeg, k.elevationDeg)).multiplyScalar(16);
  key.target.position.set(0, 0, 0);
  key.castShadow = true;
  const sh = key.shadow;
  const half = k.shadow.frustumHalfWidth;
  Object.assign(sh.camera, { left: -half, right: half, top: half, bottom: -half, near: 2, far: 34 });
  sh.camera.updateProjectionMatrix();
  setShadowSize(key, shadowSize);
  sh.radius = 2.5;
  scene.add(key, key.target);

  const f = RIG.fill;
  const fill = new THREE.HemisphereLight(f.sky, f.ground, f.intensity);
  fill.name = 'fill';
  scene.add(fill);

  const r = RIG.rim;
  const rim = new THREE.DirectionalLight(r.color, r.intensity * STUDIO.rimBoost); // shadowless: no new programs
  rim.name = 'rim';
  rim.position.copy(lightDir(r.azimuthDeg, r.elevationDeg)).multiplyScalar(16);
  scene.add(rim);

  const env = withEnv ? makeEnvironment(renderer) : null;
  scene.environment = env;
  scene.environmentIntensity = STUDIO.intensity;
  return { key, fill, rim, env, studio: STUDIO };
}
