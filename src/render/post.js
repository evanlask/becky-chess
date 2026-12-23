// Post-processing for Becky Chess.
//
// The scene renders into a 4x MSAA half-float target (linear HDR + a depth texture). Then:
//   1. prep     full -> half res: colour + signed circle of confusion (CoC) from depth
//   2. bloom    13-tap downsample chain (threshold on the first step) + tent upsample, additive
//   3. dof      separable gather blur at half res (H then V), weighted so sharp things don't bleed
//   4. composite to the canvas: DOF blend, bloom add, tone mapping, sRGB, dither
// Five programs, shared by every quality tier; tiers only change uniforms, loop counts and target
// sizes, so switching never compiles a shader. The showcase (Meet the Dogs, portraits) renders into
// an auxiliary target and goes through the same composite program with DOF and bloom off.
//
// If the GPU can't render to half-float targets (or can't multisample them), the scene target falls
// back to 8-bit sRGB: MSAA + tone mapping and the colour grade, without bloom or depth of field.
import * as THREE from 'three';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

// shared CoC model: signed blur radius in HALF-res pixels (far > 0, near < 0)
const COC = /* glsl */ `
uniform float uNear;
uniform float uFar;
uniform vec4 uFocus;   // x: sharp-zone near distance, y: sharp-zone far distance, z: 1/far ramp, w: 1/near ramp
uniform vec2 uMaxCoc;  // x: max far radius, y: max near radius (half-res px)
float viewDist(float depth) {
  return (uNear * uFar) / ((uFar - uNear) * depth - uFar) * -1.0;
}
float cocOf(float depth) {
  float d = viewDist(depth);
  if (d > uFocus.y) return uMaxCoc.x * clamp((d - uFocus.y) * uFocus.z, 0.0, 1.0);
  if (d < uFocus.x) return -uMaxCoc.y * clamp((uFocus.x - d) * uFocus.w, 0.0, 1.0);
  return 0.0;
}
// DOF blends in "toe space": the Neutral tone mapper subtracts an offset driven by the darkest
// channel, so a linear blend of two saturated complementary colours (a brown dog over a blue bed)
// gets a larger offset than either and prints as a dark maroon fringe. Blending after the toe
// (and undoing it exactly before tone mapping) keeps every blur a plain mix of what you see.
vec3 toeEnc(vec3 c) { float x = min(c.r, min(c.g, c.b)); return c - (x < 0.08 ? x - 6.25 * x * x : 0.04); }
vec3 toeDec(vec3 y) {
  float m = max(min(y.r, min(y.g, y.b)), 0.0);
  float x = m < 0.04 ? sqrt(m / 6.25) : m + 0.04;
  return y + (x < 0.08 ? x - 6.25 * x * x : 0.04);
}`;

const PREP = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uSrcTexel;
varying vec2 vUv;
${COC}
// clamp to [0, 256]: toeEnc of a negative colour (MSAA edge extrapolation, NaN) is a huge positive one,
// which the blur spreads into a bright disc that blinks as the camera moves
vec3 src(vec2 uv) { vec3 c = texture2D(tColor, uv).rgb; return clamp(c, vec3(0.0), vec3(256.0)); }
float hot(vec3 c) { return max(dot(c, vec3(0.2126, 0.7152, 0.0722)) - 1.0, 0.0); } // HDR part only: LDR edges blend as before
void main() {
  vec2 o = uSrcTexel * 0.5;
  vec2 u0 = vUv + vec2(-o.x, -o.y), u1 = vUv + vec2(o.x, -o.y), u2 = vUv + vec2(-o.x, o.y), u3 = vUv + vec2(o.x, o.y);
  float c0 = cocOf(texture2D(tDepth, u0).x), c1 = cocOf(texture2D(tDepth, u1).x);
  float c2 = cocOf(texture2D(tDepth, u2).x), c3 = cocOf(texture2D(tDepth, u3).x);
  // favour blurry samples so in-focus silhouettes don't leave a halo of their colour on the background
  float w0 = 0.02 + abs(c0), w1 = 0.02 + abs(c1), w2 = 0.02 + abs(c2), w3 = 0.02 + abs(c3);
  vec3 s0 = src(u0), s1 = src(u1), s2 = src(u2), s3 = src(u3);
  // and favour dim samples a little (Karis): a sub-pixel glint or seam that the camera moves on and
  // off of can't flash a whole blur disc
  w0 /= 1.0 + hot(s0); w1 /= 1.0 + hot(s1); w2 /= 1.0 + hot(s2); w3 /= 1.0 + hot(s3);
  vec3 col = (toeEnc(s0) * w0 + toeEnc(s1) * w1 + toeEnc(s2) * w2 + toeEnc(s3) * w3) / (w0 + w1 + w2 + w3);
  float cf = max(max(c0, c1), max(c2, c3));
  float cn = min(min(c0, c1), min(c2, c3));
  gl_FragColor = vec4(col, -cn > cf ? cn : cf);
}`;

const BLUR = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 uTexel;
uniform vec2 uDir;
uniform float uTaps;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(tInput, vUv);
  float r = abs(c.a);
  if (r < 0.35) { gl_FragColor = c; return; }
  float stepPx = r / uTaps;
  vec3 sum = c.rgb;
  float wsum = 1.0;
  for (int i = 1; i <= 10; i++) {
    float fi = float(i);
    if (fi > uTaps) break;
    float d = fi * stepPx;
    float x = fi / (uTaps + 1.0);
    float g = exp(-2.2 * x * x);
    vec2 off = uDir * uTexel * d;
    vec4 a = texture2D(tInput, vUv + off);
    vec4 b = texture2D(tInput, vUv - off);
    // a sample only counts if its own blur reaches this pixel: sharp pieces stay out of the background
    float wa = g * clamp(abs(a.a) - d + 1.0, 0.0, 1.0);
    float wb = g * clamp(abs(b.a) - d + 1.0, 0.0, 1.0);
    sum += a.rgb * wa + b.rgb * wb;
    wsum += wa + wb;
  }
  gl_FragColor = vec4(sum / wsum, c.a);
}`;

const DOWN = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 uTexel;
uniform float uPrefilter;
uniform vec2 uThresh; // threshold, knee
uniform float uGlow;  // bloom gain of glow-marked pixels (scene alpha = 1 - glow)
varying vec2 vUv;
// prefilter (first step, reading the full-res scene): glow materials (bulbs, neon) always bloom;
// anything else only above a high threshold (hot glints). Per tap, so one bright texel can't flicker.
vec3 tap(vec2 o) {
  vec4 s = texture2D(tInput, vUv + o * uTexel);
  if (uPrefilter < 0.5) return s.rgb;
  vec3 c = min(s.rgb, vec3(24.0));
  float br = max(c.r, max(c.g, c.b));
  float soft = clamp(br - uThresh.x + uThresh.y, 0.0, 2.0 * uThresh.y);
  soft = soft * soft / (4.0 * uThresh.y + 1e-4);
  float k = max(soft, br - uThresh.x) / max(br, 1e-4);
  // glow halo keeps the emitter's hue: near-white cores (the neon tube) give less, saturated light more,
  // and the halo is pushed toward the colour, so red neon blooms red-pink, not pink-white
  float mn = min(c.r, min(c.g, c.b));
  float wh = mn / max(br, 1e-4);
  vec3 hue = max(mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 1.4), 0.0);
  return c * k + hue * (clamp(1.0 - s.a, 0.0, 1.0) * uGlow * (1.0 - 0.6 * wh));
}
void main() {
  vec3 a = tap(vec2(-2.0, 2.0)), b = tap(vec2(0.0, 2.0)), c = tap(vec2(2.0, 2.0));
  vec3 d = tap(vec2(-2.0, 0.0)), e = tap(vec2(0.0, 0.0)), f = tap(vec2(2.0, 0.0));
  vec3 g = tap(vec2(-2.0, -2.0)), h = tap(vec2(0.0, -2.0)), i = tap(vec2(2.0, -2.0));
  vec3 j = tap(vec2(-1.0, 1.0)), k = tap(vec2(1.0, 1.0)), l = tap(vec2(-1.0, -1.0)), m = tap(vec2(1.0, -1.0));
  vec3 col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  gl_FragColor = vec4(col, 1.0);
}`;

const UP = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 uTexel;
uniform float uRadius;
varying vec2 vUv;
vec3 tap(vec2 o) { return texture2D(tInput, vUv + o * uTexel * uRadius).rgb; }
void main() {
  vec3 s = tap(vec2(0.0)) * 4.0
    + (tap(vec2(-1.0, 0.0)) + tap(vec2(1.0, 0.0)) + tap(vec2(0.0, -1.0)) + tap(vec2(0.0, 1.0))) * 2.0
    + tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0));
  gl_FragColor = vec4(s / 16.0, 1.0);
}`;

const COMPOSITE = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform sampler2D tBlur;
uniform sampler2D tBloom;
uniform float uDof;
uniform float uBloom;
uniform float uMode;    // 0 normal, 1 un-premultiplied colour (portraits), 2 coverage as grey (portraits)
uniform float uDither;
uniform vec2 uTexel;    // 1 / tColor size (for sharpening)
uniform float uSharpen; // contrast-adaptive sharpening, 0 = off (render scale 1)
uniform vec3 uWhite;    // white balance (linear multiplier, before tone mapping)
uniform vec4 uGrade;    // x: saturation, y: S-curve amount, z: split-tone amount, w: vignette
uniform vec3 uWarm;     // highlight tint (display linear)
uniform vec3 uCool;     // shadow tint (display linear)
varying vec2 vUv;
${COC}
uniform vec2 uHalfTexel; // 1 / tBlur size
// Depth-aware upsample of the half-res blur: of the four nearest half-res texels, trust the ones whose
// blur radius matches this pixel's (alpha = signed CoC), so a sharp silhouette's texels don't print a
// stair-stepped fringe or halo on the blurred background next to it (and vice versa).
vec3 blurAt(float c) {
  vec2 p = vUv / uHalfTexel - 0.5;
  vec2 f = fract(p);
  vec2 b = (floor(p) + 0.5) * uHalfTexel;
  vec4 t0 = texture2D(tBlur, b), t1 = texture2D(tBlur, b + vec2(uHalfTexel.x, 0.0));
  vec4 t2 = texture2D(tBlur, b + vec2(0.0, uHalfTexel.y)), t3 = texture2D(tBlur, b + uHalfTexel);
  float tol = 0.25 + 0.15 * c;
  vec4 w = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y) * 4.0 + 1e-3;
  w /= 1.0 + vec4(abs(abs(t0.a) - c), abs(abs(t1.a) - c), abs(abs(t2.a) - c), abs(abs(t3.a) - c)) / tol;
  return (t0.rgb * w.x + t1.rgb * w.y + t2.rgb * w.z + t3.rgb * w.w) / (w.x + w.y + w.z + w.w);
}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
// HDR-safe CAS (after AMD FidelityFX CAS): runs on x/(1+x), so highlights don't ring
vec3 cmp(vec3 x) { return x / (1.0 + x); }
vec3 sharpen(vec3 c) {
  vec3 a = cmp(texture2D(tColor, vUv + vec2(0.0, -uTexel.y)).rgb);
  vec3 b = cmp(texture2D(tColor, vUv + vec2(-uTexel.x, 0.0)).rgb);
  vec3 d = cmp(texture2D(tColor, vUv + vec2(uTexel.x, 0.0)).rgb);
  vec3 e = cmp(texture2D(tColor, vUv + vec2(0.0, uTexel.y)).rgb);
  vec3 m = cmp(c);
  vec3 mn = min(min(min(a, b), min(d, e)), m);
  vec3 mx = max(max(max(a, b), max(d, e)), m);
  vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, 1e-4), 0.0, 1.0));
  vec3 w = -amp * mix(0.08, 0.16, uSharpen);
  // clamp to the local range: no overshoot, so no dark or bright halos at silhouettes
  vec3 s = clamp((m + (a + b + d + e) * w) / (1.0 + 4.0 * w), mn, min(mx, vec3(0.999)));
  return s / (1.0 - s);
}
void main() {
  vec4 sharp = texture2D(tColor, vUv);
  vec3 col = sharp.rgb;
  if (uSharpen > 0.0 && uMode < 0.5) col = sharpen(col);
  if (uDof > 0.5) {
    float c = abs(cocOf(texture2D(tDepth, vUv).x));
    float t = smoothstep(0.3, 1.4, c);
    if (t > 0.0) col = toeDec(mix(toeEnc(max(col, vec3(0.0))), blurAt(c), t));
  }
  if (uBloom > 0.0) col += texture2D(tBloom, vUv).rgb * uBloom;
  if (uMode > 0.5) col /= max(sharp.a, 1e-3);
  gl_FragColor = vec4(max(col * uWhite, vec3(0.0)), 1.0);
  #include <tonemapping_fragment>
  // grade in display space: saturation, then warm highlights / cool shadows (luma preserving)
  vec3 g = gl_FragColor.rgb;
  float y = dot(g, vec3(0.2126, 0.7152, 0.0722));
  g = max(mix(vec3(y), g, uGrade.x), 0.0);
  float hi = smoothstep(0.05, 0.85, y);
  vec3 tint = mix(uCool, uWarm, hi);
  g *= mix(vec3(1.0), tint / max(dot(tint, vec3(0.2126, 0.7152, 0.0722)), 1e-3), uGrade.z);
  gl_FragColor.rgb = clamp(g, 0.0, 1.0);
  #include <colorspace_fragment>
  // gentle S-curve on luma only (sRGB, pivot 0.5): contrast without pushing hues (yellow -> amber)
  vec3 s = gl_FragColor.rgb;
  float l = dot(s, vec3(0.2126, 0.7152, 0.0722));
  float lc = mix(l, l * l * (3.0 - 2.0 * l), uGrade.y);
  gl_FragColor.rgb = clamp(s * (lc / max(l, 1e-4)), 0.0, 1.0);
  if (uGrade.w > 0.0) {
    vec2 q = (vUv - 0.5) * vec2(1.0, 0.82);
    gl_FragColor.rgb *= 1.0 - uGrade.w * smoothstep(0.12, 0.62, dot(q, q) * 2.2);
  }
  if (uMode > 1.5) gl_FragColor = vec4(vec3(sharp.a), 1.0);
  gl_FragColor.rgb += (ign(gl_FragCoord.xy) - 0.5) * (uDither / 255.0);
}`;

export const POST_TIERS = Object.freeze({
  lite: { scale: 0.6, maxPixels: 2.2e6, dofTaps: 4, bloomLevels: 0 },
  regular: { scale: 0.8, maxPixels: 4.8e6, dofTaps: 6, bloomLevels: 4 },
  footlong: { scale: 1.0, maxPixels: 9.0e6, dofTaps: 8, bloomLevels: 5 },
});

function makeTarget(w, h, type, opts = {}) {
  return new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
    type, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
    colorSpace: type === THREE.UnsignedByteType ? THREE.SRGBColorSpace : THREE.NoColorSpace, ...opts,
  });
}

export class Post {
  /**
   * @param {THREE.WebGLRenderer} renderer
   */
  constructor(renderer, { tier = 'regular' } = {}) {
    this.renderer = renderer;
    const ext = renderer.extensions;
    this.hdr = ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float');
    // MAX_SAMPLES is a global limit; a format can allow fewer (some GPUs multisample RGBA16F at 0 or 2x
    // only, and asking for more leaves an incomplete framebuffer: black frames)
    const gl = renderer.getContext();
    const fmtMax = (fmt) => {
      try {
        const v = gl.getInternalformatParameter(gl.RENDERBUFFER, fmt, gl.SAMPLES);
        return v && v.length ? Math.max(...v) : 0;
      } catch {
        return 0;
      }
    };
    const want = Math.min(4, renderer.capabilities.maxSamples || 4, fmtMax(gl.DEPTH_COMPONENT24) || 4);
    if (this.hdr && fmtMax(gl.RGBA16F) < 2) this.hdr = false; // keep MSAA (8-bit) over bloom and DOF
    // the 8-bit scene target is sRGB (colorSpace below), which three allocates as SRGB8_ALPHA8
    this.samples = Math.min(want, fmtMax(this.hdr ? gl.RGBA16F : gl.SRGB8_ALPHA8));
    this.type = this.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this._verified = false; // the first scene target is checked for completeness (see setSize)
    this.tier = POST_TIERS[tier] ? tier : 'regular';
    this.opts = { ...POST_TIERS[this.tier] };
    this.bloomOn = true; // the safety net may switch it off
    this.enabled = true;
    // look
    this.look = {
      // bloom: glow-marked pixels (bulbs, neon) at `glow` gain; anything else only above `threshold` (hot glints)
      bloomStrength: 0.32, threshold: 3.0, knee: 0.6, glow: 1.5, bloomRadius: 1.0,
      farBlur: 0.0085, nearBlur: 0.004, // max blur radius as a fraction of the render height
      farRamp: 0.55, nearRamp: 0.4, // how far past the sharp zone (x zone distance) blur reaches max
      dither: 1,
      // colour grade (post_composite): white balance, saturation, S-curve, split tone, vignette
      white: [1, 1, 1], saturation: 1.04, curve: 0.12,  /* higher reads warm pastry and frank skin too orange */ split: 0, vignette: 0.1,
      warm: [1.0, 0.93, 0.82], cool: [0.86, 0.93, 1.0],
      sharpen: 0, // set from the render scale by World (contrast-adaptive sharpening below 1)
    };
    this.focusBox = new THREE.Box3(new THREE.Vector3(-5.9, -0.45, -4.4), new THREE.Vector3(5.9, 1.8, 4.4));
    this.width = 0;
    this.height = 0;
    this.scene = null;
    this.depth = null;
    this.half = [];
    this.mips = [];
    this.aux = new Map(); // "WxH" -> MSAA target for the showcase

    // fullscreen triangle
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad = new THREE.Mesh(geo);
    this.quad.frustumCulled = false;
    this.fsScene = new THREE.Scene();
    this.fsScene.add(this.quad);
    this.fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    const cocUniforms = () => ({
      uNear: { value: 0.1 }, uFar: { value: 100 }, uFocus: { value: new THREE.Vector4(5, 30, 0.1, 0.1) }, uMaxCoc: { value: new THREE.Vector2(6, 3) },
    });
    const mat = (name, fragmentShader, uniforms, extra = {}) => new THREE.ShaderMaterial({
      name, vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...extra,
    });
    this.black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this.black.needsUpdate = true;
    this.mPrep = mat('post_prep', PREP, { tColor: { value: null }, tDepth: { value: null }, uSrcTexel: { value: new THREE.Vector2() }, ...cocUniforms() });
    this.mBlur = mat('post_blur', BLUR, { tInput: { value: null }, uTexel: { value: new THREE.Vector2() }, uDir: { value: new THREE.Vector2(1, 0) }, uTaps: { value: 6 } });
    this.mDown = mat('post_down', DOWN, { tInput: { value: null }, uTexel: { value: new THREE.Vector2() }, uPrefilter: { value: 0 }, uThresh: { value: new THREE.Vector2(1.15, 0.45) }, uGlow: { value: 1 } });
    this.mUp = mat('post_up', UP, { tInput: { value: null }, uTexel: { value: new THREE.Vector2() }, uRadius: { value: 1 } }, { blending: THREE.AdditiveBlending });
    this.mComp = mat('post_composite', COMPOSITE, {
      tColor: { value: null }, tDepth: { value: null }, tBlur: { value: this.black }, tBloom: { value: this.black },
      uDof: { value: 1 }, uBloom: { value: 0 }, uMode: { value: 0 }, uDither: { value: 1 }, ...cocUniforms(),
      uTexel: { value: new THREE.Vector2() }, uHalfTexel: { value: new THREE.Vector2(1, 1) }, uSharpen: { value: 0 }, uWhite: { value: new THREE.Vector3(1, 1, 1) },
      uGrade: { value: new THREE.Vector4(1, 0, 0, 0) }, uWarm: { value: new THREE.Vector3(1, 1, 1) }, uCool: { value: new THREE.Vector3(1, 1, 1) },
    }, { toneMapped: true });
    this._corner = new THREE.Vector3();
    this.stats = { focusNear: 0, focusFar: 0 };
  }

  get bloomActive() {
    return this.hdr && this.bloomOn && this.opts.bloomLevels > 0;
  }

  setTier(tier) {
    if (!POST_TIERS[tier]) return;
    this.tier = tier;
    this.opts = { ...POST_TIERS[tier] };
    this._allocMips();
  }

  /** The GPU context came back: check the scene target's completeness again (the new context may not attach it). */
  onContextRestored() {
    // The targets died with the old context, and three sets each one up again on its next use, so they're kept:
    // dispose() now would delete their old GL objects in the new context, which only logs warnings
    this._verified = false;
    if (!this.scene) return;
    if (this._complete()) { this._verified = true; return; }
    const { width, height } = this;
    this.width = 0; // rebuild at the same size, stepping down a format (see setSize)
    this.setSize(width, height);
  }

  /** Drawing-buffer pixel size (already includes the pixel ratio). */
  setSize(w, h) {
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    if (w === this.width && h === this.height && this.scene) return;
    this.width = w;
    this.height = h;
    this._allocScene(w, h);
    // a format the driver claims but can't attach shows up here, once: step down rather than draw black
    while (!this._verified) {
      if (this._complete()) this._verified = true;
      else if (this.hdr) { this.hdr = false; this.type = THREE.UnsignedByteType; this._allocScene(w, h); }
      else if (this.samples) { this.samples = 0; this._allocScene(w, h); }
      else this._verified = true; // nothing left to try
    }
    for (const t of this.half) t.dispose();
    const hw = Math.max(1, w >> 1);
    const hh = Math.max(1, h >> 1);
    // the half-res pair holds the DOF blur (HDR path only)
    this.half = this.hdr ? [makeTarget(hw, hh, this.type), makeTarget(hw, hh, this.type)] : [];
    this._allocMips();
  }

  _allocScene(w, h) {
    this.scene?.dispose();
    this.depth?.dispose();
    this.depth = new THREE.DepthTexture(w, h);
    this.depth.type = THREE.UnsignedIntType;
    this.scene = new THREE.WebGLRenderTarget(w, h, {
      type: this.type, samples: this.samples, depthBuffer: true, depthTexture: this.depth,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
      colorSpace: this.hdr ? THREE.NoColorSpace : THREE.SRGBColorSpace,
    });
    this.scene.texture.name = 'post_scene';
  }

  /** Whether the scene target's framebuffer is complete (binds it once; restores the previous target). */
  _complete() {
    const r = this.renderer;
    const gl = r.getContext();
    if (gl.isContextLost()) return true; // can't tell now; checked again after a restore (onContextRestored)
    const prev = r.getRenderTarget();
    r.setRenderTarget(this.scene);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    r.setRenderTarget(prev);
    return ok;
  }

  _allocMips() {
    for (const t of this.mips) t.dispose();
    this.mips = [];
    if (!this.hdr || !this.width) return;
    let w = this.width >> 1;
    let h = this.height >> 1;
    // only the levels this tier's bloom uses (Lite: none); the sizes per level don't depend on the count
    for (let i = 0; i < this.opts.bloomLevels; i++) {
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
      this.mips.push(makeTarget(w, h, this.type));
    }
  }

  /** The scene target, for compileAsync warm-up (programs are keyed by target colour space). */
  get target() {
    return this.scene;
  }

  /** Colour-grade uniforms for the composite. `main`: the full-screen game view (vignette, sharpening). */
  _grade(C, tex, main) {
    const L = this.look;
    C.uTexel.value.set(1 / tex.image.width, 1 / tex.image.height);
    C.uSharpen.value = main ? L.sharpen : 0;
    C.uWhite.value.fromArray(L.white);
    C.uGrade.value.set(L.saturation, L.curve, L.split, main ? L.vignette : 0);
    C.uWarm.value.fromArray(L.warm);
    C.uCool.value.fromArray(L.cool);
  }

  _pass(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.fsScene, this.fsCam);
  }

  /** Sharp zone: the view-depth range of the focus box (board + trays + the tallest piece). */
  _focus(camera, u) {
    camera.updateMatrixWorld();
    const inv = camera.matrixWorldInverse;
    const b = this.focusBox;
    let near = Infinity;
    let far = 0;
    for (let i = 0; i < 8; i++) {
      this._corner.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(inv);
      const d = -this._corner.z;
      near = Math.min(near, d);
      far = Math.max(far, d);
    }
    near = Math.max(camera.near, near);
    const L = this.look;
    const halfH = this.height * 0.5;
    u.uNear.value = camera.near;
    u.uFar.value = camera.far;
    u.uFocus.value.set(near, far, 1 / Math.max(0.5, far * L.farRamp), 1 / Math.max(0.5, near * L.nearRamp));
    u.uMaxCoc.value.set(L.farBlur * halfH, L.nearBlur * halfH);
    this.stats.focusNear = near;
    this.stats.focusFar = far;
  }

  /** Main path: scene -> post -> canvas. */
  render(scene, camera) {
    const r = this.renderer;
    if (!this.enabled || !this.scene) {
      r.setRenderTarget(null);
      r.render(scene, camera);
      return;
    }
    const prevAuto = r.autoClear;
    r.autoClear = true;
    r.setRenderTarget(this.scene);
    r.render(scene, camera);
    r.autoClear = false;

    const L = this.look;
    const C = this.mComp.uniforms;
    if (!this.hdr) {
      // 8-bit fallback: MSAA + tone mapping only
      C.tColor.value = this.scene.texture;
      C.tDepth.value = this.depth;
      C.tBlur.value = this.black;
      C.tBloom.value = this.black;
      C.uDof.value = 0;
      C.uBloom.value = 0;
      C.uMode.value = 0;
      C.uDither.value = L.dither;
      this._grade(C, this.scene.texture, true);
      this._pass(this.mComp, null);
      r.autoClear = prevAuto;
      return;
    }
    // 1. prep (half res colour + CoC)
    const P = this.mPrep.uniforms;
    P.tColor.value = this.scene.texture;
    P.tDepth.value = this.depth;
    P.uSrcTexel.value.set(1 / this.width, 1 / this.height);
    this._focus(camera, P);
    const [A, B] = this.half;
    this._pass(this.mPrep, A);

    // 2. bloom from the sharp scene: glow materials + very hot glints only
    let bloomTex = this.black;
    if (this.bloomActive) {
      const n = Math.min(this.opts.bloomLevels, this.mips.length);
      const D = this.mDown.uniforms;
      D.uThresh.value.set(L.threshold, L.knee);
      D.uGlow.value = L.glow;
      let src = A;
      for (let i = 0; i < n; i++) {
        // the first step reads the full-res scene (its alpha carries the glow mask) at half-res tap spacing
        D.tInput.value = i === 0 ? this.scene.texture : src.texture;
        D.uTexel.value.set(1 / src.width, 1 / src.height);
        D.uPrefilter.value = i === 0 ? 1 : 0;
        this._pass(this.mDown, this.mips[i]);
        src = this.mips[i];
      }
      const U = this.mUp.uniforms;
      U.uRadius.value = L.bloomRadius;
      for (let i = n - 1; i > 0; i--) {
        U.tInput.value = this.mips[i].texture;
        U.uTexel.value.set(1 / this.mips[i].width, 1 / this.mips[i].height);
        this._pass(this.mUp, this.mips[i - 1]);
      }
      bloomTex = this.mips[0].texture;
    }

    // 3. DOF blur: A -> B (horizontal) -> A (vertical)
    const Bu = this.mBlur.uniforms;
    Bu.uTaps.value = this.opts.dofTaps;
    Bu.uTexel.value.set(1 / A.width, 1 / A.height);
    Bu.tInput.value = A.texture;
    Bu.uDir.value.set(1, 0);
    this._pass(this.mBlur, B);
    Bu.tInput.value = B.texture;
    Bu.uDir.value.set(0, 1);
    this._pass(this.mBlur, A);

    // 4. composite to the canvas
    C.tColor.value = this.scene.texture;
    C.tDepth.value = this.depth;
    C.tBlur.value = A.texture;
    C.uHalfTexel.value.set(1 / A.width, 1 / A.height);
    C.tBloom.value = bloomTex;
    C.uDof.value = 1;
    C.uBloom.value = this.bloomActive ? L.bloomStrength : 0;
    C.uMode.value = 0;
    C.uDither.value = L.dither;
    for (const k of ['uNear', 'uFar']) C[k].value = P[k].value;
    C.uFocus.value.copy(P.uFocus.value);
    C.uMaxCoc.value.copy(P.uMaxCoc.value);
    this._grade(C, this.scene.texture, true);
    this._pass(this.mComp, null);
    r.autoClear = prevAuto;
  }

  // ------------------------------------------------------------------ showcase (aux) path
  _auxTarget(w, h) {
    const key = `${w}x${h}`;
    let t = this.aux.get(key);
    if (!t) {
      // keep at most two sizes alive (portraits + the live turntable)
      if (this.aux.size >= 2) {
        const [k0, t0] = this.aux.entries().next().value;
        t0.dispose();
        this.aux.delete(k0);
      }
      t = new THREE.WebGLRenderTarget(w, h, {
        type: this.type, samples: this.samples, depthBuffer: true,
        minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
        colorSpace: this.hdr ? THREE.NoColorSpace : THREE.SRGBColorSpace,
      });
      this.aux.set(key, t);
    }
    return t;
  }

  /**
   * Render a scene into an offscreen target of w x h device pixels. With `transparent`, the clear is
   * (0,0,0,0) and the scene background is ignored, so alpha holds coverage (for portraits).
   */
  renderAux(scene, camera, w, h, { transparent = false } = {}) {
    const r = this.renderer;
    const t = this._auxTarget(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
    const bg = scene.background;
    const prevColor = r.getClearColor(new THREE.Color());
    const prevAlpha = r.getClearAlpha();
    const prevAuto = r.autoClear;
    if (transparent) {
      scene.background = null;
      r.setClearColor(0x000000, 0);
    }
    r.autoClear = true;
    r.setRenderTarget(t);
    r.render(scene, camera);
    r.setRenderTarget(null);
    if (transparent) {
      scene.background = bg;
      r.setClearColor(prevColor, prevAlpha);
    }
    r.autoClear = prevAuto;
    this._lastAux = t;
    return t;
  }

  /**
   * Composite the last aux render into a CSS-pixel rectangle of the canvas (x, y from the bottom-left).
   * mode 0: normal; 1: un-premultiplied colour; 2: coverage as grey.
   */
  blitAux(x, y, w, h, mode = 0) {
    const r = this.renderer;
    const t = this._lastAux;
    if (!t) return;
    const C = this.mComp.uniforms;
    C.tColor.value = t.texture;
    C.tDepth.value = null;
    C.tBlur.value = this.black;
    C.tBloom.value = this.black;
    C.uDof.value = 0;
    C.uBloom.value = 0;
    C.uMode.value = mode;
    C.uDither.value = mode === 0 ? this.look.dither : 0;
    this._grade(C, t.texture, false);
    const prevAuto = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(null);
    r.setScissorTest(true);
    r.setScissor(x, y, w, h);
    r.setViewport(x, y, w, h);
    this.quad.material = this.mComp;
    r.render(this.fsScene, this.fsCam);
    r.setScissorTest(false);
    const size = r.getSize(new THREE.Vector2());
    r.setViewport(0, 0, size.x, size.y);
    r.autoClear = prevAuto;
  }

  dispose() {
    this.scene?.dispose();
    this.depth?.dispose();
    for (const t of [...this.half, ...this.mips, ...this.aux.values()]) t.dispose();
    for (const m of [this.mPrep, this.mBlur, this.mDown, this.mUp, this.mComp]) m.dispose();
  }
}
