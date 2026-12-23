// Particle core: ONE ShaderMaterial program shared by every sprite-like FX particle.
// Two meshes ("solid": depth-writing, cut-out edges; "soft": alpha-blended, no depth write) share the
// same shader source and flags, so they compile to the same program. A third, depth-only twin of
// "soft" (colorWrite off) writes the depth of the soft particles' cores for the depth of field. Both are `transparent` on
// purpose: three keys programs on the "opaque" flag, so a non-transparent twin would add a program.
//
// The simulation lives in fixed-capacity typed arrays (a ring: when full the oldest slot is reused).
// Per-instance GPU data is one interleaved Float32 buffer per mesh, 16 floats per particle:
//   iPos.xyz | iRot.xyzw | iSize.xy | iColor.rgba | iCell.xyz (cell index, mode, span)
// Modes: 0 billboard (iRot.x = roll), 1 oriented quad (iRot = quaternion), 2 velocity-stretched
// billboard (iRot.xyz = world velocity, iRot.w = stretch per unit speed; negative flips the cell).
// Mode + 4 makes the dark channel a fixed chocolate outline instead of a darker tint.
import * as THREE from 'three';
import { GRID } from './atlas.js';

const STRIDE = 16;

const VERT = /* glsl */ `
attribute vec3 iPos;
attribute vec4 iRot;
attribute vec2 iSize;
attribute vec4 iColor;
attribute vec3 iCell;
varying vec2 vUv;
varying vec4 vColor;
varying float vShade;
varying float vChoc;
void main() {
  vec2 c = position.xy;
  float m = iCell.y;
  vChoc = step(3.5, m);
  m -= 4.0 * vChoc;
  vShade = 1.0;
  vec4 mv;
  float flip = 1.0;
  if (m > 0.5 && m < 1.5) {
    vec3 p = vec3(c.x * iSize.x, c.y * iSize.y, 0.0);
    vec3 q = iRot.xyz;
    p += 2.0 * cross(q, cross(q, p) + iRot.w * p);
    vec3 n = vec3(0.0, 0.0, 1.0);
    n += 2.0 * cross(q, cross(q, n) + iRot.w * n);
    vShade = 0.66 + 0.4 * abs(dot(n, vec3(0.31, 0.89, 0.33)));
    mv = viewMatrix * vec4(iPos + p, 1.0);
  } else {
    mv = viewMatrix * vec4(iPos, 1.0);
    vec2 o;
    if (m > 1.5) {
      vec2 d = (mat3(viewMatrix) * iRot.xyz).xy;
      float l = length(d);
      vec2 ay = l > 1e-4 ? d / l : vec2(0.0, 1.0);
      flip = sign(iRot.w + 1e-6);
      float st = 1.0 + min(l * abs(iRot.w), 2.2);
      vec2 sc = vec2(c.x * iSize.x / sqrt(st), c.y * iSize.y * st);
      o = vec2(ay.y, -ay.x) * sc.x + ay * sc.y;
    } else {
      float s = sin(iRot.x), k = cos(iRot.x);
      vec2 sc = c * iSize;
      o = vec2(k * sc.x - s * sc.y, s * sc.x + k * sc.y);
    }
    mv.xy += o;
  }
  gl_Position = projectionMatrix * mv;
  float col = mod(iCell.x, ${GRID}.0);
  float row = floor(iCell.x / ${GRID}.0 + 0.001);
  vec2 uv = vec2(c.x + 0.5, flip > 0.0 ? c.y + 0.5 : 0.5 - c.y);
  vUv = vec2((col + uv.x * iCell.z) / ${GRID}.0, 1.0 - (row + 1.0 - uv.y) / ${GRID}.0);
  vColor = iColor;
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform float uSolid;
varying vec2 vUv;
varying vec4 vColor;
varying float vShade;
varying float vChoc;
void main() {
  vec4 t = texture2D(uMap, vUv);
  float a = t.a * vColor.a;
  if (uSolid > 1.5) {
    // depth-only twin of the soft layer: the opaque-ish cores write depth so the depth of field
    // focuses on the effect itself, not on whatever is behind it (edges stay soft)
    if (a < 0.5) discard;
  } else if (uSolid > 0.5) {
    if (t.a < 0.4 || vColor.a < 0.02) discard;
    a = smoothstep(0.4, 0.75, t.a) * vColor.a;
  } else if (a < 0.003) discard;
  vec3 base = vColor.rgb * vShade;
  vec3 dark = mix(base * 0.3 + vec3(0.012, 0.004, 0.0), vec3(0.05, 0.018, 0.008), vChoc);
  vec3 hi = max(vec3(1.0), base * 0.6 + 0.4); // only HDR (sparkle) tints push highlights past 1
  vec3 col = (base * t.r + hi * t.g + dark * t.b) / max(t.r + t.g + t.b, 1e-3);
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * @param {THREE.Texture} atlas
 * @param {number} capacity  particles per mesh
 */
export function createParticleMeshes(atlas, capacity) {
  const quad = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]);
  const make = (name, solid) => {
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(quad, 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    const buf = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * STRIDE), STRIDE, 1);
    buf.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iPos', new THREE.InterleavedBufferAttribute(buf, 3, 0));
    geo.setAttribute('iRot', new THREE.InterleavedBufferAttribute(buf, 4, 3));
    geo.setAttribute('iSize', new THREE.InterleavedBufferAttribute(buf, 2, 7));
    geo.setAttribute('iColor', new THREE.InterleavedBufferAttribute(buf, 4, 9));
    geo.setAttribute('iCell', new THREE.InterleavedBufferAttribute(buf, 3, 13));
    geo.instanceCount = 0;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 12);
    const mat = new THREE.ShaderMaterial({
      name: 'fx_particles',
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uMap: { value: atlas }, uSolid: { value: solid ? 1 : 0 } },
      transparent: true,
      depthWrite: solid,
      depthTest: true,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.frustumCulled = true;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = solid ? 5 : 6;
    mesh.matrixAutoUpdate = false;
    return { mesh, geo, buf, data: buf.array, n: 0 };
  };
  const solid = make('fx_solid', true);
  const soft = make('fx_soft', false);
  // same program (only a uniform differs); shares the soft geometry, so it follows its instance count
  const dMat = soft.mesh.material.clone();
  dMat.uniforms.uMap.value = atlas;
  dMat.uniforms.uSolid.value = 2;
  dMat.colorWrite = false;
  dMat.depthWrite = true;
  const dMesh = new THREE.Mesh(soft.geo, dMat);
  dMesh.name = 'fx_soft_depth';
  dMesh.castShadow = dMesh.receiveShadow = false;
  dMesh.renderOrder = 7;
  dMesh.matrixAutoUpdate = false;
  return { solid, soft, softDepth: { mesh: dMesh }, STRIDE };
}
