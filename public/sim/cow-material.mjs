import * as THREE from 'three';

let coat;
export function cuteCowMaterial() {
  if (coat) return coat;
  // Bake the two light bands once; both renderers sample the same matcap.
  const size = 64;
  const rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (2 * x + 1) / size - 1;
      const ny = (2 * y + 1) / size - 1;
      const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
      const light = -0.35 * nx + 0.65 * ny + 0.67 * nz;
      const band = 0.54 * THREE.MathUtils.smoothstep(light, 0.20, 0.26)
        + 0.46 * THREE.MathUtils.smoothstep(light, 0.73, 0.78);
      const i = (y * size + x) * 4;
      rgba[i] = 142 + 111 * band;
      rgba[i + 1] = 127 + 121 * band;
      rgba[i + 2] = 137 + 104 * band;
      rgba[i + 3] = 255;
    }
  }
  const matcap = new THREE.DataTexture(rgba, size, size);
  matcap.magFilter = matcap.minFilter = THREE.LinearFilter;
  matcap.needsUpdate = true;
  coat = new THREE.MeshMatcapMaterial({ matcap, vertexColors: true });
  return coat;
}

// The near body paints its coat from the GLB's own texture (curved patch mask); everything else keeps the shared coat.
const bodies = new Map();
export function cuteCowBodyMaterial(map) {
  if (!map) return cuteCowMaterial();
  let body = bodies.get(map);
  if (!body) {
    body = cuteCowMaterial().clone();
    body.map = map;
    bodies.set(map, body);
  }
  return body;
}
