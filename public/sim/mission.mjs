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
  sky.addColorStop(0, '#4882ae');
  sky.addColorStop(.48, '#9fcde0');
  sky.addColorStop(.76, '#e7e5cf');
  sky.addColorStop(1, '#52768a');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let floor = 0; floor < 25; floor++) {
    const y = floor * 80;
    const lit = random() < .45 ? Math.floor(random() * 21) : -5;
    for (let i = 0; i < 24; i++) {
      const x = i * 32;
      ctx.fillStyle = `rgba(12,56,91,${random() * .22 + (i < 12 ? .04 : .18)})`;
      ctx.fillRect(x, y, 32, 80);
      if (i >= lit && i < lit + 3) {
        ctx.fillStyle = '#ffe4a5';
        ctx.fillRect(x, y + 18, 32, 60);
        glow.fillRect(x + 2, y + 18, 30, 60);
      }
      ctx.fillStyle = '#22466780';
      ctx.fillRect(x, y, 32, 16);
      ctx.fillRect(x, y, 2, 80);
    }
    ctx.fillStyle = '#d1eaf1';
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
  return new THREE.MeshLambertMaterial({ map, emissiveMap, emissive: '#fff0dc', emissiveIntensity: .8 });
}

export function buildMission(pasture) {
  const { x, z, w, d, h } = MISSION;
  const group = new THREE.Group();
  group.name = '535 Mission';
  group.position.set(x, 0, z);
  const shell = new THREE.BoxGeometry(w, h, d, 2, 27, 2).translate(0, h / 2, 0);
  // The lobby stays square. Above it the glass folds into shallow facets and narrows at the crown.
  const p = shell.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = Math.max(0, (p.getY(i) / h * 27 - 2) / 25);
    const fold = 4 * t * (1 - t);
    p.setX(i, p.getX(i) * (1 - .14 * t + (p.getZ(i) === 0 ? .08 * fold : 0)));
    p.setZ(i, p.getZ(i) * (1 - .07 * t + (p.getX(i) === 0 ? .08 * fold : 0)));
  }
  shell.computeVertexNormals();
  group.add(new THREE.Mesh(shell, curtainWall()));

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
