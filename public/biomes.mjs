import * as THREE from 'three';
import { EDGE, gates, zones } from './world.mjs';

const styles = {
  woods: { ink: '#254d42', glyph: '♠', food: '#573157' },
  salt:  { ink: '#ac805d', glyph: '◇', food: '#de895e' },
  ridge: { ink: '#5988a4', glyph: '▲', food: '#3477aa' },
  bog:   { ink: '#795570', glyph: '☂', food: '#e8a04a' },
};
export const foodColor = zone => styles[zone].food;

// a kelp pool in the far corner of the salt flats, for Steller's sea cow (described 1741, gone by 1768)
export const SEA_COW = { x: 74, z: 31, r: 8 };
export function seaCowAt(t) {
  const a = t / 25;
  return { x: SEA_COW.x + Math.cos(a) * 3.5, z: SEA_COW.z + Math.sin(a) * 3.5, yaw: -a };
}
const kelp = Array.from({ length: 14 }, (_, i) => {
  const a = i * 2.4, d = SEA_COW.r * (.55 + (i % 3) * .14);
  return { x: SEA_COW.x + Math.cos(a) * d, z: SEA_COW.z + Math.sin(a) * d, h: 1.2 + (i % 4) * .35 };
});

// Keep landmark silhouettes and clear approaches in the same places in both views.
const landmarks = [];
for (const zone of zones.slice(1)) {
  const gate = gates.find(g => g.zone === zone.id);
  for (let z = zone.z1 + 6; z < zone.z2 - 2; z += 10) {
    for (let x = zone.x1 + 6; x < zone.x2 - 2; x += 11) {
      const noise = Math.sin(x * 43 + z * 17);
      const px = x + noise * 3, pz = z + Math.cos(z * 37 + x) * 3;
      if (gate.x ? Math.abs(pz) < 10 : Math.abs(px) < 10) continue;
      if (Math.hypot(px - SEA_COW.x, pz - SEA_COW.z) < SEA_COW.r + 3) continue;
      landmarks.push({ zone: zone.id, x: px, z: pz, size: 0.85 + (noise + 1) * 0.35 });
    }
  }
}

function mesh(geometry, color, x, y, z) {
  const obj = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color, flatShading: true }));
  obj.position.set(x, y, z);
  return obj;
}
function landmark(id) {
  const group = new THREE.Group();
  const cone = (radius, height, sides, color, x, y, z) =>
    mesh(new THREE.ConeGeometry(radius, height, sides), color, x, y, z);
  if (id === 'woods') {
    group.add(mesh(new THREE.CylinderGeometry(.3, .45, 2.5, 7), '#695040', 0, 1.25, 0),
      cone(2.4, 4.3, 8, '#285b49', 0, 3.4, 0), cone(1.65, 3.6, 8, '#40775b', 0, 5.2, 0));
  } else if (id === 'salt') {
    for (const [x, size, angle] of [[0, 1.3, .18], [1, .85, -.45], [-.8, .65, .5]]) {
      const crystal = mesh(new THREE.OctahedronGeometry(size), '#faeada', x, size, 0);
      crystal.scale.y = 1.6; crystal.rotation.z = angle; group.add(crystal);
    }
  } else if (id === 'ridge') {
    group.add(cone(2.8, 4.4, 5, '#7896a9', 0, 2.2, 0), cone(1.54, 2.42, 5, '#f0f9fc', 0, 3.23, 0),
      cone(1.6, 2.4, 5, '#9fbac5', 2, 1.2, .5));
  } else {
    for (const [x, h] of [[0, 2.4], [1.4, 1.1]]) {
      const cap = mesh(new THREE.SphereGeometry(h * .66, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2), '#985875', x, h, 0);
      cap.scale.y = .65;
      group.add(mesh(new THREE.CylinderGeometry(.22, .36, h, 7), '#e6cfb4', x, h / 2, 0), cap);
    }
  }
  return group;
}

export function addBiomes(scene, label) {
  const transform = new THREE.Object3D(), matrix = new THREE.Matrix4();
  for (const zone of zones.slice(1)) {
    const ground = mesh(new THREE.PlaneGeometry(zone.x2 - zone.x1, zone.z2 - zone.z1),
      zone.ground, (zone.x1 + zone.x2) / 2, .018, (zone.z1 + zone.z2) / 2);
    ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
    const spots = landmarks.filter(p => p.zone === zone.id);
    for (const part of landmark(zone.id).children) {
      part.updateMatrix();
      const batch = new THREE.InstancedMesh(part.geometry, part.material, spots.length);
      spots.forEach((p, index) => {
        transform.position.set(p.x, 0, p.z); transform.rotation.y = p.x;
        transform.scale.setScalar(p.size); transform.updateMatrix();
        batch.setMatrixAt(index, matrix.multiplyMatrices(transform.matrix, part.matrix));
      });
      batch.castShadow = batch.receiveShadow = true; scene.add(batch);
    }
    const gate = gates.find(g => g.zone === zone.id);
    const sign = new THREE.Sprite(new THREE.SpriteMaterial({ map: label(zone.name, zone.ground) }));
    sign.position.set(gate.x, 3.6, gate.z); sign.scale.set(6, 2.25, 1); scene.add(sign);
  }
  const pool = mesh(new THREE.CircleGeometry(SEA_COW.r, 40), '#4d8fae', SEA_COW.x, .04, SEA_COW.z);
  pool.rotation.x = -Math.PI / 2; pool.receiveShadow = true; scene.add(pool);
  for (const k of kelp) scene.add(mesh(new THREE.CylinderGeometry(.07, .12, k.h, 5), '#5b6b2e', k.x, k.h / 2, k.z));
  const plaque = new THREE.Group();
  plaque.add(mesh(new THREE.BoxGeometry(.25, 1.1, .25), '#8c8478', 0, .55, 0));
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 192;
  const c = cv.getContext('2d'); c.fillStyle = '#e9e4da'; c.fillRect(0, 0, 512, 192);
  c.fillStyle = '#2b2a28'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = "800 56px system-ui, sans-serif"; c.fillText("steller's sea cow", 256, 70);
  c.font = "700 44px system-ui, sans-serif"; c.fillText('1741 to 1768', 256, 135);
  const face = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv) }));
  face.scale.set(3, 1.125, 1); face.position.y = 1.6; plaque.add(face);
  plaque.position.set(SEA_COW.x - 5, 0, SEA_COW.z - SEA_COW.r - 1.5); scene.add(plaque);
  // Low stone curbs mark the outer world boundary.
  for (const side of [-EDGE, EDGE]) {
    scene.add(mesh(new THREE.BoxGeometry(EDGE * 2, .8, .45), '#928b7e', 0, .4, side),
      mesh(new THREE.BoxGeometry(.45, .8, EDGE * 2), '#928b7e', side, .4, 0));
  }
}

// big, slow and gentle: a broad grey back riding just above the water, a wide fluke behind
export function makeSeaCow() {
  const cow = new THREE.Group(), hide = '#8a847b', dark = '#6b665f';
  const body = mesh(new THREE.SphereGeometry(1, 14, 10), hide, 0, .3, 0);
  body.scale.set(1.5, .75, 3.4); cow.add(body);
  const head = mesh(new THREE.SphereGeometry(.7, 10, 8), hide, 0, .2, 3.4);
  head.scale.set(1, .8, 1.1); cow.add(head);
  cow.add(mesh(new THREE.BoxGeometry(.9, .4, .5), dark, 0, .05, 4.1));
  for (const side of [-1, 1]) {
    const flipper = mesh(new THREE.BoxGeometry(1.2, .12, .45), dark, side * 1.6, .1, 1.8);
    flipper.rotation.y = side * .4; cow.add(flipper);
  }
  const fluke = mesh(new THREE.BoxGeometry(3, .14, .9), dark, 0, .2, -3.7);
  cow.add(fluke);
  cow.userData.fluke = fluke;
  return cow;
}

export function createForage(spot, label) {
  const group = new THREE.Group(), tint = foodColor(spot.zone);
  if (spot.zone === 'salt') {
    const chunk = mesh(new THREE.DodecahedronGeometry(.85), tint, 0, .65, 0);
    chunk.scale.set(1.35, .85, 1); group.add(chunk);
  } else if (spot.zone === 'bog') {
    for (const [x, z, h] of [[0, 0, .9], [.55, .35, .55], [-.4, .4, .65]]) {
      group.add(mesh(new THREE.CylinderGeometry(.12, .18, h, 6), '#fff1cf', x, h / 2, z),
        mesh(new THREE.ConeGeometry(h * .7, h * .5, 9), tint, x, h, z));
    }
  } else {
    group.add(mesh(new THREE.IcosahedronGeometry(.88), '#466f4c', 0, .6, 0));
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4;
      group.add(mesh(new THREE.SphereGeometry(.2, 8, 5), tint, Math.sin(a) * .66, .85 + (i % 3) * .13, Math.cos(a) * .66));
    }
  }
  const marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: label(spot.name + ' +' + spot.pts, '#fff1cb') }));
  marker.scale.set(3.2, 1.2, 1); marker.position.y = 2.4; group.add(marker);
  group.userData.zone = spot.zone; group.userData.name = spot.name;
  return group;
}

export function drawTerrain(g, X, Y, k, fences, detail) {
  for (const zone of zones) {
    g.fillStyle = zone.ground;
    g.fillRect(X(zone.x1), Y(zone.z1), (zone.x2 - zone.x1) * k, (zone.z2 - zone.z1) * k);
  }
  if (detail) {
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const p of landmarks) {
      g.fillStyle = styles[p.zone].ink; g.font = 'bold ' + Math.max(10, 3.2 * k * p.size) + 'px sans-serif';
      g.fillText(styles[p.zone].glyph, X(p.x), Y(p.z));
    }
    g.font = 'bold 12px system-ui, sans-serif'; g.lineWidth = 3;
    g.strokeStyle = '#fffdf7'; g.fillStyle = '#2b2a28';
    for (const gate of gates) {
      const name = zones.find(zone => zone.id === gate.zone).name;
      const x = X(gate.x), y = Y(gate.z) - 10;
      g.strokeText(name, x, y); g.fillText(name, x, y);
    }
  }
  g.fillStyle = '#4d8fae'; g.beginPath(); g.arc(X(SEA_COW.x), Y(SEA_COW.z), SEA_COW.r * k, 0, Math.PI * 2); g.fill();
  if (detail) {
    g.fillStyle = '#5b6b2e';
    for (const p of kelp) { g.beginPath(); g.arc(X(p.x), Y(p.z), Math.max(1.5, .25 * k), 0, Math.PI * 2); g.fill(); }
    const s = seaCowAt(performance.now() / 1000);
    g.save(); g.translate(X(s.x), Y(s.z)); g.rotate(-s.yaw);
    g.fillStyle = '#6f6a63'; g.beginPath(); g.ellipse(0, 0, 1.5 * k, 3.6 * k, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#57524c'; g.fillRect(-1.5 * k, -4.1 * k, 3 * k, .9 * k);
    g.restore();
    g.font = 'bold 12px system-ui, sans-serif'; g.lineWidth = 3; g.strokeStyle = '#fffdf7'; g.fillStyle = '#2b2a28';
    const lx = X(SEA_COW.x), ly = Y(SEA_COW.z - SEA_COW.r) - 10;
    g.strokeText("steller's sea cow, 1741 to 1768", lx, ly); g.fillText("steller's sea cow, 1741 to 1768", lx, ly);
  }
  g.lineWidth = detail ? 3 : 2; g.strokeStyle = '#825736'; g.beginPath();
  for (const f of fences) { g.moveTo(X(f.x1), Y(f.z1)); g.lineTo(X(f.x2), Y(f.z2)); }
  g.stroke();
  g.strokeStyle = '#716c62'; g.strokeRect(X(-EDGE), Y(-EDGE), EDGE * 2 * k, EDGE * 2 * k);
}
