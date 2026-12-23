// GLB loading from the models embedded in the HTML (packed handles from glbpack.js, or plain bytes).
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

let loader = null;

function getLoader() {
  if (!loader) {
    loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder); // wasm is embedded in the module; no useWorkers()
  }
  return loader;
}

/** Parse an embedded GLB. @param {Uint8Array | {bytes(): Promise<Uint8Array>}} src @returns {Promise<import('three/addons/loaders/GLTFLoader.js').GLTF>} */
export async function parseGlb(src) {
  const bytes = src instanceof Uint8Array ? src : await src.bytes();
  const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength;
  const buf = whole ? bytes.buffer : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return new Promise((resolve, reject) => getLoader().parse(buf, '', resolve, reject));
}
