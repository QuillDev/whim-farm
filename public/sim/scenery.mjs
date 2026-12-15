import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BARN, MISSION, rng } from '../world.mjs';
import { lambertMaterial } from '../gpu.mjs';
import { orchard } from './orchard.mjs';

// Bake once per pasture. Opaque foliage and pennants share a draw, as do
// the patches of shade underneath the trees, barn and brush.
export function dressPasture(group, seed) {
  const random = rng(seed ^ 0x63696472);
  const shapes = [], shade = [], windows = [];
  const leaf = new THREE.IcosahedronGeometry(1, 1);
  const bark = new THREE.CylinderGeometry(0.26, 0.46, 1, 7).toNonIndexed();
  const disk = new THREE.CircleGeometry(1, 16).rotateX(-Math.PI / 2);
  const paint = new THREE.Color();
  function piece(geo, color, x, y, z, w, h, d, angle = 0) {
    const g = geo.clone().scale(w, h, d).rotateZ(angle).translate(x, y, z);
    g.deleteAttribute('uv');
    const colors = new Float32Array(g.attributes.position.count * 3);
    paint.set(color);
    for (let i = 0; i < colors.length; i += 3) paint.toArray(colors, i);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    shapes.push(g);
  }
  function shadow(x, z, w, d) {
    shade.push(disk.clone().scale(w, 1, d).translate(x, 0.016, z));
  }
  for (const [x, z] of orchard) {
    const h = 5.5 + random() * 3.6;
    piece(bark, '#855036', x, h / 2, z, 1, h, 1);
    shadow(x + 0.45, z, h * 0.61, h * 0.48);
    const colors = random() > 0.3 ? ['#398443', '#76b63f', '#a1cc43'] : ['#225f50', '#44985a', '#79bf53'];
    for (let i = 0; i < 5; i++) {
      const r = h * (0.34 + random() * 0.09);
      const a = i * Math.PI / 2 + x;
      const spread = i === 4 ? 0 : h * 0.29;
      piece(leaf, colors[i === 4 ? 2 : i % 2], x + Math.cos(a) * spread, i === 4 ? h * 1.29 : h * 0.98,
        z + Math.sin(a) * spread, r, r * 0.91, r, a);
    }
  }
  shade.push(new THREE.PlaneGeometry(MISSION.w + 4, MISSION.d + 3).rotateX(-Math.PI / 2)
    .translate(MISSION.x + 1, 0.016, MISSION.z));
  const { x, z, w, d } = BARN;
  shade.push(new THREE.PlaneGeometry(w + 3.8, d + 2.4).rotateX(-Math.PI / 2).translate(x + 1, 0.016, z));
  for (const side of [-1, 1]) {
    for (const offset of [-3.2, 0, 3.2]) {
      for (const row of [-1, 1]) for (const col of [-1, 1]) {
        windows.push(new THREE.PlaneGeometry(0.57, 0.61).rotateY(side * Math.PI / 2)
          .translate(x + side * (w / 2 + 0.105), 4.1 + row * 0.36, z + offset + col * 0.35));
      }
    }
    for (let i = 0; i < 6; i++) {
      piece(leaf, i % 2 ? '#5ea240' : '#45843c', x + side * (3.55 + i * 0.65),
        0.31, z + d / 2 + 0.19, 0.66, 0.48 + random() * 0.52, 0.55);
    }
  }

  // A pair of curved strings of festival flags across the gable.
  const flag = new THREE.BufferGeometry();
  flag.setAttribute('position', new THREE.Float32BufferAttribute([-0.4, 0, 0, 0, -1, 0.1, 0.4, 0, 0], 3));
  flag.computeVertexNormals();
  const colors = ['#ffd135', '#fff8d9', '#36c9c0', '#ff8971'];
  for (const side of [-1, 1]) for (let i = 0; i < 8; i++) {
    const t = (i + 0.5) / 8;
    piece(flag, colors[i % 4], x + side * 6.8 * t, 10.45 - 3.2 * t - 1.12 * Math.sin(t * Math.PI),
      z + d / 2 + 0.52, 1, 0.92, 1, -side * Math.atan((3.2 + 3.52 * Math.cos(t * Math.PI)) / 6.8));
  }
  const add = (parts, material) => {
    const mesh = new THREE.Mesh(mergeGeometries(parts), material);
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    for (const g of parts) g.dispose();
    return mesh;
  };
  add(shapes, lambertMaterial({ vertexColors: true }));
  add(shade, new THREE.MeshBasicMaterial({ color: '#243044', transparent: true, opacity: 0.3, depthWrite: false, toneMapped: false }));
  add(windows, new THREE.MeshBasicMaterial({ color: '#ffc469', toneMapped: false }));
  for (const g of [leaf, bark, disk, flag]) g.dispose();
}
