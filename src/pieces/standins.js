// Stand-in pieces for types whose Blender model isn't built yet. Same contract shape as GLB assets
// (bones root/body as THREE.Bone, eye sockets), so the renderer, animator and picking treat them alike.
import * as THREE from 'three';
import { PIECE_METRICS } from './PieceAsset.js';
import { instantiate } from './loadGlbAsset.js';

const TEAM = {
  mustard: { sausage: '#BC5636', base: '#F3E7CE', band: '#EDB40E', lid: '#BC5636' },
  ketchup: { sausage: '#BC5636', base: '#3B3431', band: '#CD2A1E', lid: '#BC5636' },   // one brat on both teams
};

const cache = new Map();
function mat(color, coat = false) {
  const key = color + coat;
  if (!cache.has(key)) {
    cache.set(key, coat
      ? new THREE.MeshPhysicalMaterial({ color, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.14 })
      : new THREE.MeshStandardMaterial({ color, roughness: 0.55 }));
  }
  return cache.get(key);
}

function mesh(geo, m, y = 0) {
  const o = new THREE.Mesh(geo, m);
  o.position.y = y;
  o.castShadow = true;
  o.receiveShadow = true;
  return o;
}

function buildStandin(type, team, metrics) {
  const c = TEAM[team];
  const root = new THREE.Object3D();
  root.name = `${type}_${team}`;
  const rootBone = new THREE.Bone();
  rootBone.name = 'root';
  root.add(rootBone);
  const r = metrics.baseRadius;
  rootBone.add(mesh(new THREE.CylinderGeometry(r, r, 0.045, 32), mat(c.band), 0.0225));
  rootBone.add(mesh(new THREE.CylinderGeometry(r * 0.88, r * 0.9, 0.04, 32), mat(c.base), 0.065));
  const body = new THREE.Bone();
  body.name = 'body';
  body.position.y = 0.085;
  rootBone.add(body);
  const h = metrics.height - 0.085;
  const bodyR = Math.min(0.14, r * 0.62);
  const hatH = type === 'B' ? 0.3 : type === 'Q' ? 0.22 : type === 'R' ? 0.12 : 0.0;
  const len = Math.max(0.05, h - hatH - bodyR * 2);
  body.add(mesh(new THREE.CapsuleGeometry(bodyR, len, 8, 24), mat(type === 'R' ? (team === 'mustard' ? '#F2B705' : '#D7261E') : c.sausage, true), bodyR + len / 2));
  const top = bodyR * 2 + len;
  if (type === 'B') body.add(mesh(new THREE.CylinderGeometry(bodyR * 0.95, bodyR * 0.8, hatH, 24), mat('#FBFAF6'), top + hatH / 2 - 0.04));
  if (type === 'Q') body.add(mesh(new THREE.SphereGeometry(bodyR * 1.05, 20, 14), mat('#6FC23B', true), top + hatH / 2 - 0.02));
  if (type === 'R') body.add(mesh(new THREE.CylinderGeometry(bodyR * 0.95, bodyR * 0.95, hatH, 4, 1), mat(team === 'mustard' ? '#E9A800' : '#B81B14'), top + hatH / 2 - 0.03));
  if (type === 'N') body.rotation.x = 0;
  const eyeY = Math.min(metrics.eyeY, top - 0.02) - 0.085;
  if (type !== 'R') {
    for (const [name, sx] of [['eye_L', 1], ['eye_R', -1]]) {
      const s = new THREE.Object3D();
      s.name = `socket_${name}`;
      const x = sx * bodyR * 0.42;
      s.position.set(x, eyeY, Math.sqrt(bodyR * bodyR - x * x) - 0.006);
      s.rotation.y = Math.asin(x / bodyR);
      s.userData = { eye_radius: Math.max(0.022, bodyR * 0.24), eye_style: 'round', eye_lid: c.lid };
      body.add(s);
    }
  }
  const t = new THREE.Object3D();
  t.name = 'socket_top';
  t.position.y = metrics.height - 0.085;
  body.add(t);
  return root;
}

export function makeStandinAsset(type, team) {
  const metrics = PIECE_METRICS[type];
  const template = buildStandin(type, team, metrics);
  template.updateMatrixWorld(true);
  const eyes = [];
  template.traverse((o) => { if (o.name.startsWith('socket_eye')) eyes.push({ name: o.name.slice(7), radius: o.userData.eye_radius, style: o.userData.eye_style, lid: o.userData.eye_lid }); });
  return { type, team, template, metrics, bones: ['root', 'body'], eyes, standin: true, instantiate: () => instantiate(template) };
}
