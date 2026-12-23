// Board coordinates (files A-H, ranks 1-8) on the table around the board, branded into the wood:
// a soft scorched brown glyph with a pale lower lip, like a hot-iron stamp on the tabletop.
// Each seat sees its own near/left pair (World toggles the sets when the seat changes).
import * as THREE from 'three';

const LONG = 2048;
const SHORT = 128;

/** Builds the four label strips and adds them to the scene; resolves to { group, sets: { w, b } }. */
export async function makeCoords(scene, { tableY }) {
  try { await document.fonts.load('64px "Luckiest Guy"'); } catch { /* fallback font */ }
  const make = (labels, vertical) => {
    const cv = document.createElement('canvas');
    cv.width = vertical ? SHORT : LONG;
    cv.height = vertical ? LONG : SHORT;
    const g = cv.getContext('2d');
    g.font = '74px "Luckiest Guy", "Fredoka", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    labels.forEach((s, i) => {
      const c = (i + 0.5) / labels.length;
      const x = vertical ? SHORT / 2 : c * LONG;
      const y = (vertical ? c * LONG : SHORT / 2) + 4;
      // a thin cream deboss edge (the bevel of the burn catching light), heavier on the lower lip
      g.lineWidth = 9;
      g.strokeStyle = 'rgba(255,242,218,0.55)';
      g.strokeText(s, x, y + 1.5);
      g.fillStyle = 'rgba(255,242,218,0.8)';
      g.fillText(s, x, y + 4.5);
      // scorched core, slightly heavier than the font's own weight
      g.save();
      g.shadowColor = 'rgba(110,48,18,0.5)';
      g.shadowBlur = 6;
      g.lineWidth = 2.5;
      g.strokeStyle = 'rgba(78,34,12,0.95)';
      g.fillStyle = 'rgba(78,34,12,0.95)';
      g.strokeText(s, x, y);
      g.fillText(s, x, y);
      g.restore();
    });
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
    const geo = new THREE.PlaneGeometry(vertical ? 0.5 : 8, vertical ? 8 : 0.5);
    geo.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(geo, mat);
    m.renderOrder = 1;
    return m;
  };
  const files = 'ABCDEFGH'.split('');
  const ranksTopDown = '87654321'.split(''); // canvas top -> -Z (rank 8 side)
  const coords = new THREE.Group();
  coords.name = 'coords';
  const near = make(files, false);
  near.position.set(0, tableY + 0.004, 4.4);
  const far = make(files.slice().reverse(), false);
  far.rotation.y = Math.PI;
  far.position.set(0, tableY + 0.004, -4.4);
  const left = make(ranksTopDown, true);
  left.position.set(-4.26, tableY + 0.004, 0);
  const right = make(ranksTopDown.slice().reverse(), true);
  right.rotation.y = Math.PI;
  right.position.set(4.26, tableY + 0.004, 0);
  coords.add(near, far, left, right);
  const sets = { w: [near, left], b: [far, right] };
  scene.add(coords);
  return { group: coords, sets };
}
