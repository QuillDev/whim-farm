import * as THREE from 'three';

// Subdivide the original planar faces. Keeping their positions and longitudes
// preserves the projected artwork, including the seam and cap of the sphere.
export function subdivideSky(sphere) {
  const p = sphere.attributes.position, uv = sphere.attributes.uv;
  const positions = [], coords = [], indices = [];
  for (let face = 0; face < sphere.index.count; face += 3) {
    const a = sphere.index.getX(face), b = sphere.index.getX(face + 1), c = sphere.index.getX(face + 2);
    const n = Math.max(p.getY(a), p.getY(b), p.getY(c)) > 0.001 ? 6 : 1;
    const start = positions.length / 3;
    for (let row = 0; row <= n; row++) {
      for (let col = 0; col <= n - row; col++) {
        const v = row / n, w = col / n, u = 1 - v - w;
        positions.push(u * p.getX(a) + v * p.getX(b) + w * p.getX(c),
          u * p.getY(a) + v * p.getY(b) + w * p.getY(c), u * p.getZ(a) + v * p.getZ(b) + w * p.getZ(c));
        coords.push(u * uv.getX(a) + v * uv.getX(b) + w * uv.getX(c), 0);
        const i = start + row * (n + 1) - row * (row - 1) / 2 + col;
        if (row + col < n) indices.push(i, i + n + 1 - row, i + 1);
        if (row + col < n - 1) indices.push(i + 1, i + n + 1 - row, i + n + 2 - row);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(coords, 2));
  geometry.setIndex(indices);
  return geometry;
}
