// Corn Dog Mode badges: a little cream medallion with the piece's letter (K Q R B N P), worn at the
// corndog's socket_badge so every corn dog still reads as its chess piece. One canvas atlas (6 types x
// 2 teams), one shared material, a pre-mapped disc geometry per cell.
import * as THREE from 'three';

const TYPES = ['K', 'Q', 'R', 'B', 'N', 'P'];
const CELL = 128;
const INK = { w: { ring: '#E8A800', ink: '#6B3A0C' }, b: { ring: '#C8321F', ink: '#5E1A10' } };

export function createBadgeKit() {
  const cv = document.createElement('canvas');
  cv.width = CELL * TYPES.length;
  cv.height = CELL * 2;
  const g = cv.getContext('2d');
  ['w', 'b'].forEach((color, row) => {
    TYPES.forEach((type, col) => {
      const cx = col * CELL + CELL / 2;
      const cy = row * CELL + CELL / 2;
      g.fillStyle = INK[color].ring;
      g.beginPath(); g.arc(cx, cy, CELL * 0.5, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#FFF4DC';
      g.beginPath(); g.arc(cx, cy, CELL * 0.4, 0, Math.PI * 2); g.fill();
      g.fillStyle = INK[color].ink;
      g.font = `${Math.round(CELL * 0.56)}px "Luckiest Guy", Fredoka, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(type, cx, cy + CELL * 0.05);
    });
  });
  const map = new THREE.CanvasTexture(cv);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.4, metalness: 0 });
  mat.name = 'corn_badge';
  const geo = { w: {}, b: {} };
  ['w', 'b'].forEach((color, row) => {
    TYPES.forEach((type, col) => {
      const d = new THREE.CircleGeometry(1, 28);
      const uv = d.attributes.uv;
      // CanvasTexture flips Y: row 0 (Mustard) is the top half of the atlas (v 0.5..1)
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (col + uv.getX(i)) / TYPES.length, (1 - row) * 0.5 + uv.getY(i) * 0.5);
      geo[color][type] = d;
    });
  });
  return { mat, geo, map };
}
