// Material patches shared by every Blender-built mesh.
//  * _ao vertex attribute (baked in Blender) darkens indirect light (and a little direct diffuse)
//  * palette textures: nearest filtering, no mipmaps (swatches are 4x4 texels; mips would bleed)
//  * board blocks: per-vertex _wear blends paint to bare wood
import * as THREE from 'three';

const PALETTE_KEYS = ['map', 'roughnessMap', 'metalnessMap', 'emissiveMap'];

// MSAA + baked vertex colours: an edge pixel's fragment shader runs at the pixel centre even when only
// one sample is covered, so per-vertex light (Col) and AO are extrapolated past the triangle and can go
// negative (or overshoot) where the bake has steep gradients. Those pixels are invisible on their own
// (tone mapping clamps them) but they twinkle as the camera moves and the DOF/bloom passes blow them up.
// Centroid sampling keeps the varyings inside the triangle. Global chunk edit: same programs.
for (const k of ['color_pars_vertex', 'color_pars_fragment']) {
  THREE.ShaderChunk[k] = THREE.ShaderChunk[k].replace('varying vec4 vColor;', 'centroid varying vec4 vColor;');
}
const AO_VARY = 'centroid varying float vBeckyAO;';

export function fixPaletteTextures(mat) {
  for (const k of PALETTE_KEYS) {
    const tex = mat[k];
    if (!tex || tex.userData.beckyFixed) continue;
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.anisotropy = 1;
    tex.userData.beckyFixed = true;
    tex.needsUpdate = true;
  }
}

/** Procedural micro-detail on/off (a uniform, so tiers never compile): World sets it per tier. */
export const MICRO = { value: 1 };

// Shared GLSL: cheap value noise and a 3D wood-grain pattern (UV-independent: driven by position).
export const GRAIN_GLSL = /* glsl */ `
float bHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float bNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(bHash(i), bHash(i + vec3(1, 0, 0)), f.x), mix(bHash(i + vec3(0, 1, 0)), bHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(bHash(i + vec3(0, 0, 1)), bHash(i + vec3(1, 0, 1)), f.x), mix(bHash(i + vec3(0, 1, 1)), bHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
// grain runs along X: growth rings around an axis parallel to X, wobbled by noise. Returns ~[-1, 1].
// fine: amount of fine fibre noise. Both layers fade out by screen-space frequency (fade.x..fade.y
// cycles per pixel), so the pattern disappears before it can alias or crawl.
float bWood(vec3 p, float rings, float fine, vec2 fade) {
  float n = bNoise(p * vec3(0.6, 3.0, 3.0)) * 2.0;
  float ph = (length(p.yz + vec2(2.7, 1.3)) + n * 0.035) * rings;
  float fw = fwidth(ph);
  float r = sin(ph * 6.2831853) * (1.0 - smoothstep(fade.x, fade.y, fw));
  float f = fine > 0.0 ? (bNoise(p * vec3(1.5, 40.0, 40.0)) - 0.5) * fine * (1.0 - smoothstep(fade.x, fade.y, fw * 40.0 / rings)) : 0.0;
  return r * 0.75 + f;
}`;

/**
 * Patch a material to use the baked `_ao` attribute. Idempotent.
 *  - AO on indirect light (and a little direct diffuse), as before
 *  - specular occlusion (Lagarde) from the same AO on env reflections AND clearcoat, plus a little on
 *    direct specular, so creases stop glowing
 *  - `piece`: two cheap material cues keyed off the palette, no new programs:
 *      sheen   rough texels (buns, pastry, fabric) get a soft, warm grazing-angle velvet
 *      sss     red/brown texels (sausages, ketchup) get a warm wrapped terminator and redder shade
 *  - `wood`: world-space grain and a soft varnish sheen (the honey-wood table top)
 */
export function patchAO(mat, { direct = 0.3, specular = 0.7, piece = false, wood = false } = {}) {
  if (mat.userData.beckyAO) return mat;
  mat.userData.beckyAO = true;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer);
    if (wood) shader.uniforms.uMicro = MICRO;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float _ao;\n'+AO_VARY+'' + (wood ? '\nvarying vec3 vBeckyW;' : ''))
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBeckyAO = _ao;' + (wood ? '\nvBeckyW = (modelMatrix * vec4(transformed, 1.0)).xyz;' : ''));
    let fs = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n'+AO_VARY+'\nfloat beckySSS = 0.0;');
    if (wood) {
      fs = fs.replace('#include <common>', '#include <common>\nvarying vec3 vBeckyW;\nuniform float uMicro;\n' + GRAIN_GLSL)
        .replace('#include <color_fragment>', `#include <color_fragment>
          float woodG = uMicro > 0.0 ? bWood(vBeckyW * vec3(0.5, 1.0, 1.0), 5.0, 0.6, vec2(0.12, 0.33)) : 0.0;
          diffuseColor.rgb *= 1.0 + 0.07 * woodG;`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = 0.62 + 0.08 * woodG;`);
    }
    if (piece) {
      // wrap lighting on the warm, red parts: light bleeds a little past the terminator, tinted red
      fs = fs.replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
        void RE_Direct_Becky( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
          RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
          if ( beckySSS > 0.0 ) {
            float nl = dot( geometryNormal, directLight.direction );
            float wrapped = saturate( ( nl + 0.45 ) / 1.45 );
            float extra = max( wrapped * wrapped * 1.2 - saturate( nl ), 0.0 );
            reflectedLight.directDiffuse += directLight.color * extra * BRDF_Lambert( material.diffuseColor ) * vec3( 1.0, 0.42, 0.28 ) * beckySSS;
          }
        }
        #undef RE_Direct
        #define RE_Direct RE_Direct_Becky`);
      fs = fs.replace('#include <lights_fragment_begin>', `{
          vec3 a = diffuseColor.rgb;
          beckySSS = smoothstep( 2.2, 3.3, a.r / ( a.g + 0.02 ) ) * smoothstep( 0.04, 0.14, a.r ) * ( 1.0 - metalnessFactor );
        }
        #include <lights_fragment_begin>`);
    }
    fs = fs.replace(
      '#include <aomap_fragment>',
      `#include <aomap_fragment>
        {
          float ao = vBeckyAO;
          float nv = saturate( dot( geometryNormal, geometryViewDir ) );
          reflectedLight.indirectDiffuse *= ao;
          reflectedLight.indirectSpecular *= mix( 1.0, computeSpecularOcclusion( nv, ao, material.roughness ), ${specular.toFixed(3)} );
          reflectedLight.directDiffuse *= mix( 1.0, ao, ${direct.toFixed(3)} );
          reflectedLight.directSpecular *= mix( 1.0, ao, 0.5 );
          ${wood ? `// table: firmer contact darkening under the board, trays and pieces
          reflectedLight.indirectDiffuse *= mix( 1.0, ao, 0.6 );
          reflectedLight.indirectSpecular *= ao * ao;
          reflectedLight.directDiffuse *= mix( 1.0, ao, 0.25 );
          // deeper cast shadows (the board's drop shadow): where the key light is blocked, direct light is
          // a small share of the total, so take 15% off the fill there (sunlit wood is barely touched)
          {
            float dL = dot( reflectedLight.directDiffuse, vec3( 0.2126, 0.7152, 0.0722 ) );
            float iL = dot( reflectedLight.indirectDiffuse, vec3( 0.2126, 0.7152, 0.0722 ) );
            float inShade = 1.0 - smoothstep( 0.15, 0.6, dL / max( dL + iL, 1e-4 ) );
            reflectedLight.indirectDiffuse *= 1.0 - 0.15 * inShade;
            reflectedLight.indirectSpecular *= 1.0 - 0.15 * inShade;
          }` : ''}
          #ifdef USE_CLEARCOAT
            float nvc = saturate( dot( geometryClearcoatNormal, geometryViewDir ) );
            clearcoatSpecularIndirect *= computeSpecularOcclusion( nvc, ao, material.clearcoatRoughness );
            clearcoatSpecularDirect *= mix( 1.0, ao, 0.6 );
          #endif
          ${piece ? `
          // sss: shade on the red parts stays saturated instead of going grey-brown
          reflectedLight.indirectDiffuse *= mix( vec3( 1.0 ), vec3( 1.12, 0.94, 0.88 ), beckySSS );
          // sheen: soft-touch velvet on rough texels (buns, pastry, fabric), from the ambient light
          float sheenMask = smoothstep( 0.6, 0.74, roughnessFactor ) * ( 1.0 - metalnessFactor );
          float rim = pow( 1.0 - nv, 3.0 );
          reflectedLight.indirectSpecular += ( irradiance + iblIrradiance ) * RECIPROCAL_PI * vec3( 1.0, 0.9, 0.75 ) * ( 0.55 * rim * sheenMask * ao );` : ''}
        }`,
    );
    shader.fragmentShader = fs;
  };
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => (prevKey ? prevKey() : '') + `|ao${direct}${specular}${piece ? 'p' : ''}${wood ? 'w' : ''}`;
  mat.needsUpdate = true;
  return mat;
}

/** Board block material: instance color is the paint; _wear exposes bare wood; streaky grain. */
export function makeBlockMaterial(src, { wood = '#C99A62' } = {}) {
  const mat = src.clone();
  fixPaletteTextures(mat);
  mat.vertexColors = true;
  mat.roughness = 1.0;
  mat.metalness = 0.0;
  mat.userData.beckyAO = false;
  const woodColor = new THREE.Color(wood);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWood = { value: woodColor };
    shader.uniforms.uMicro = MICRO;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float _ao;\nattribute float _wear;\n'+AO_VARY+'\nvarying float vWear;\nvarying vec3 vBlockPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBeckyAO = _ao;\nvWear = _wear;\nvBlockPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uWood;\n'+AO_VARY+'\nvarying float vWear;\nvarying vec3 vBlockPos;')
      .replace('#include <common>', '#include <common>\nuniform float uMicro;\n' + GRAIN_GLSL)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // painted wood: the grain shows faintly through the paint and fully where it's worn to bare wood
        // wide, soft bands on the square tops (faded by distance); a little more on the sides
        float topFace = smoothstep(-0.04, -0.012, vBlockPos.y);
        float grainV = uMicro > 0.0 ? bWood(vBlockPos, 9.0, 0.12, vec2(0.05, 0.14)) : 0.0;
        // worn paint: a crisp, noise-broken chip edge instead of a soft blotchy blend
        // the vertical corner edges carry ~0.53-0.63 wear in the bake, which made a continuous bare-wood
        // strip down every corner (read as tape or a seam): below the top rim, pull wear back so only
        // the noise peaks break through as small nicks
        // and keep chips on the top rim only, so no block grows a drip down a corner
        float rimB = smoothstep(-0.06, -0.015, vBlockPos.y);
        float chip = vWear - 0.2 * (1.0 - rimB) + (uMicro > 0.0 ? (bNoise(vBlockPos * 18.0) - 0.5) * 0.14 : -0.03);
        float w = smoothstep(0.58, 0.64, chip);
        vec3 woodCol = uWood * (0.88 + 0.12 * grainV);
        // sides: a low-frequency painted-wood grain (rings around X, so it streaks along the side faces),
        // same screen-frequency fade as the tops; the tops keep their quiet +-1.6%
        float grainS = uMicro > 0.0 && topFace < 1.0 ? bWood(vBlockPos * vec3(0.7, 1.0, 1.0), 6.0, 0.0, vec2(0.05, 0.14)) : 0.0;
        diffuseColor.rgb *= 1.0 + 0.016 * topFace * grainV + (1.0 - topFace) * (0.03 * grainV + 0.1 * grainS);
        diffuseColor.rgb = mix(diffuseColor.rgb, woodCol, w);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(0.46, 0.8, w) + 0.03 * grainV; // satin lacquer on the paint, dry bare wood`,
      )
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
        float nvB = saturate(dot(geometryNormal, geometryViewDir));
        reflectedLight.indirectDiffuse *= vBeckyAO;
        reflectedLight.indirectSpecular *= computeSpecularOcclusion(nvB, vBeckyAO, material.roughness);
        reflectedLight.directDiffuse *= mix(1.0, vBeckyAO, 0.35);
        reflectedLight.directSpecular *= mix(1.0, vBeckyAO, 0.5);`,
      );
  };
  mat.customProgramCacheKey = () => 'becky-block2';
  mat.needsUpdate = true;
  return mat;
}
