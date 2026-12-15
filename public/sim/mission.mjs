import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MISSION, rng } from '../world.mjs';

// One curtain wall wraps all four sides. Paint the offices once, not as individual meshes.
function curtainWall() {
  const random = rng(535);
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 27 * 80;
  const ctx = canvas.getContext('2d');
  const lights = document.createElement('canvas');
  lights.width = canvas.width / 2;
  lights.height = canvas.height / 2;
  const glow = lights.getContext('2d');
  glow.scale(2, 2);
  glow.fillStyle = '#ffe3a0';
  const sky = ctx.createLinearGradient(0, 0, 0, canvas.height);
  sky.addColorStop(0, '#3979bf');
  sky.addColorStop(.48, '#68ade5');
  sky.addColorStop(.76, '#aed3ef');
  sky.addColorStop(1, '#446781');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let floor = 0; floor < 25; floor++) {
    const y = floor * 80;
    // Keep lights in the wings, clear of the slit and the two glass fins.
    const lit = floor >= 2 && random() < .4 ? (random() < .5 ? 3 : 15) + Math.floor(random() * 4) : -5;
    for (let i = 0; i < 24; i++) {
      const x = i * 32;
      ctx.fillStyle = `rgba(12,56,91,${random() * .12 + (i < 12 ? .02 : .09)})`;
      ctx.fillRect(x, y, 32, 80);
      if (i >= lit && i < lit + 3) {
        ctx.fillStyle = '#ffe4a5';
        ctx.fillRect(x, y + 18, 32, 60);
        glow.fillRect(x + 2, y + 18, 30, 60);
      }
      ctx.fillStyle = '#1546844a';
      ctx.fillRect(x, y, 32, 12);
      ctx.fillRect(x, y, 2, 80);
    }
    ctx.fillStyle = '#d1eaf193';
    ctx.fillRect(0, y, 768, 2);
  }
  // Double-height lobby, paired doors and the address above the doors.
  ctx.fillStyle = '#173749';
  ctx.fillRect(0, 2000, 768, 160);
  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = i % 4 === 0 ? '#547e8c' : '#86acb4';
    ctx.fillRect(i * 48 + 2, 2004, 44, 150);
  }
  ctx.fillStyle = '#193548';
  ctx.fillRect(276, 2002, 216, 158);
  ctx.fillStyle = '#fff1cc';
  for (const ink of [ctx, glow]) {
    ink.font = '500 44px sans-serif';
    ink.textAlign = 'center';
    ink.fillText('535', 384, 2051);
  }
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = '#88afbc';
    ctx.fillRect(292 + i * 47, 2091, 43, 69);
    ctx.fillStyle = '#fff3cc';
    ctx.fillRect(292 + i * 47 + (i % 2 ? 5 : 35), 2118, 3, 28);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const emissiveMap = new THREE.CanvasTexture(lights);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshLambertMaterial({ map, vertexColors: true, emissiveMap, emissive: '#fff0dc', emissiveIntensity: .8 });
}

// The two outer glass walls sweep up past the inset middle floors.
function towerGeometry(w, d, h) {
  const parts = [];
  function section(first, last, wing = 0) {
    const g = new THREE.BoxGeometry(2, 2, 2, 1, last - first, 1);
    const { position, normal, uv } = g.attributes;
    const colors = [];
    const lobby = first === 0;
    for (let i = 0; i < position.count; i++) {
      const floor = first + Math.round((position.getY(i) + 1) * (last - first) / 2);
      const x = position.getX(i), z = position.getZ(i);
      const taper = Math.max(0, (floor - 14) / 13);
      const tip = Math.max(0, (floor - 25) / 2);
      const inner = 3 + 3 * taper;
      const outer = w / 2 - 5 * taper - 6 * tip;
      let edge = x * inner;
      if (lobby) edge = x * w / 2;
      else if (wing) edge = wing * (x === wing ? outer : inner);
      const depth = d / 2 - 2 * taper - (lobby || wing ? 0 : 3.2);
      position.setXYZ(i, edge, h * floor / 27, z * depth);

      // The darker inset and its returns use the unlit middle four bays.
      const reveal = !lobby && (!wing || normal.getX(i) === -wing);
      const u = normal.getZ(i) ? .5 + normal.getZ(i) * edge / w : uv.getX(i);
      uv.setXY(i, reveal ? (10 + 4 * uv.getX(i)) / 24 : u, floor / 27);
      if (reveal) colors.push(.13, .23, .38);
      else colors.push(1, 1, 1);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.computeVertexNormals();
    parts.push(g);
  }
  section(0, 2);
  section(2, 25);
  section(2, 27, -1);
  section(2, 27, 1);
  const shell = mergeGeometries(parts);
  for (const g of parts) g.dispose();
  return shell;
}

export function buildMission(pasture) {
  const { x, z, w, d, h } = MISSION;
  const group = new THREE.Group();
  group.name = '535 Mission';
  group.position.set(x, 0, z);
  group.add(new THREE.Mesh(towerGeometry(w, d, h), curtainWall()));

  const trim = [];
  for (let side = 0; side < 4; side++) {
    const front = (side % 2 ? w : d) / 2, width = side % 2 ? d : w;
    const add = (a, b, c, x, y, z) => trim.push(new THREE.BoxGeometry(a, b, c)
      .translate(x, y, z).rotateY(side * Math.PI / 2));
    add(11, .25, .44, 0, 4.4, front + .1);
    add(width, .35, .32, 0, 8.35, front);
    for (const i of [-2, -1, 1, 2]) add(.54, 8.3, .48, i * width * .235, 4.15, front);
  }
  group.add(new THREE.Mesh(mergeGeometries(trim), new THREE.MeshLambertMaterial({ color: '#ccdce1' })));
  for (const g of trim) g.dispose();
  group.traverse(o => {
    o.userData.rank = 0;
    o.matrixAutoUpdate = false;
    o.updateMatrix();
  });
  pasture.add(group);
}
