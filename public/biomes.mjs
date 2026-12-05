import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BIOMES, CELL, EDGE, N, WATER, heightY } from './world.mjs';

const styles = {
  meadow: { food: '#c2477a' },
  woods: { food: '#573157' },
  salt:  { food: '#de895e' },
  ridge: { food: '#3477aa' },
  bog:   { food: '#e8a04a' },
  coast: { food: '#7a9a3a' },
  find:  { food: '#5a3b26' },
};
export const foodColor = zone => zone.startsWith('storm-') ? '#ffe270' : styles[zone].food;

// Steller's sea cow (described 1741, gone by 1768) swims a slow ring in her kelp pool
export function seaCowAt(t, world) {
  const a = t / 40, s = world.seaCow;
  return { x: s.x + Math.cos(a) * 6, z: s.z + Math.sin(a) * 6, yaw: -a };
}
// her body is a capsule along her length (head at +z in her frame), so cows bump off her instead of through her
export function pushOffSeaCow(p, r, t, world) {
  const s = seaCowAt(t, world), ax = Math.sin(s.yaw), az = Math.cos(s.yaw);
  const along = Math.max(-2.6, Math.min(3.1, (p.x - s.x) * ax + (p.z - s.z) * az));
  const dx = p.x - s.x - ax * along, dz = p.z - s.z - az * along, d = Math.hypot(dx, dz), min = r + 1.6;
  if (d < min && d > 0.0001) { p.x += dx / d * (min - d); p.z += dz / d * (min - d); }
}
const kelpOf = world => Array.from({ length: 22 }, (_, i) => {
  // a fringe near the shore, clear of her swim ring (6 m out, she is 3 m wide)
  const a = i * 2.4, d = 9.6 + (i % 3) * 1.3, s = world.seaCow;
  return { x: s.x + Math.cos(a) * d, z: s.z + Math.sin(a) * d, h: .7 + (i % 5) * .2, phase: i * 1.7 };
});

const hash = (x, z) => { let h = Math.imul(x, 73856093) ^ Math.imul(z, 19349663); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const DENSITY = { woods: .09, bog: .035, ridge: .03, salt: .02, meadow: .006 };
const LOOK = { woods: 'woods', bog: 'bog', ridge: 'ridge', salt: 'salt', meadow: 'woods' };
// trees, crystals, peaks and mushrooms scattered by cell, off the roads and clear of the places
function landmarksOf(world) {
  const out = [];
  for (let i = 0; i < N * N; i++) {
    const b = BIOMES[world.biome[i]].id, x = i % N, z = (i / N) | 0;
    if (!DENSITY[b] || !world.walk[i] || world.ch[i] < 0.03 || hash(x, z) > DENSITY[b]) continue;
    if ([i, i - 1, i + 1, i - N, i + N].some(j => world.road[j])) continue;
    const c = world.centre(i);
    if (world.sites.some(s => Math.hypot(s.x - c.x, s.z - c.z) < 6)) continue;
    out.push({ zone: LOOK[b], x: c.x, z: c.z, size: (b === 'meadow' ? .55 : .7) + hash(z, x) * .7 });
  }
  return out;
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

const ROAD = '#b08a5a', BED = '#a8b88a';
// one colour per cell, for the ground mesh and the maps
function cellColour(world, i) {
  if (world.pool[i]) return WATER.ground;
  if (world.road[i]) return world.ch[i] < 0 ? '#7a5434' : ROAD;
  if (!world.walk[i]) return WATER.ground;
  return BIOMES[world.biome[i]].ground;
}

export function addBiomes(scene, label, world) {
  // the ground: one mesh over the whole map, lifted by the generated heights, coloured by biome
  const geo = new THREE.PlaneGeometry(EDGE * 2, EDGE * 2, N, N);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position, cols = new Float32Array(pos.count * 3), c = new THREE.Color();
  for (let v = 0; v < pos.count; v++) {
    const x = pos.getX(v), z = pos.getZ(v);
    const ci = Math.min(N - 1, Math.round((x + EDGE) / CELL)), cj = Math.min(N - 1, Math.round((z + EDGE) / CELL));
    const i = cj * N + ci, e = world.heights[v];
    pos.setY(v, heightY(e, x, z));
    if (e < 0 && !world.road[i]) c.set(BED).lerp(new THREE.Color('#2f6f8f'), Math.min(1, -e * 1.5));
    else c.set(cellColour(world, i));
    const shade = .92 + hash(ci, cj) * .12 - (e > 0.5 ? (e - .5) * .1 : 0);
    cols.set([c.r * shade, c.g * shade, c.b * shade], v * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.computeVertexNormals();
  const ground = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
  ground.receiveShadow = true; scene.add(ground);
  // the sea, the rivers and the lakes share one surface just under the pasture
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600), new THREE.MeshLambertMaterial({ color: '#3f86a8' }));
  sea.rotation.x = -Math.PI / 2; sea.position.y = -0.12; scene.add(sea);

  // bridges: planks over every road cell that crosses water
  const planks = [];
  for (let i = 0; i < N * N; i++) if (world.road[i] && world.ch[i] < 0) planks.push(world.centre(i));
  if (planks.length) {
    const deck = new THREE.InstancedMesh(new THREE.BoxGeometry(CELL + .05, .18, CELL + .05), new THREE.MeshLambertMaterial({ color: '#8a5a35' }), planks.length);
    const m = new THREE.Matrix4();
    planks.forEach((p, k) => deck.setMatrixAt(k, m.makeTranslation(p.x, .15, p.z)));
    deck.castShadow = deck.receiveShadow = true; scene.add(deck);
  }

  // landmarks go in 50 m chunks, so the camera only draws the chunks in view and phones keep up
  const transform = new THREE.Object3D(), matrix = new THREE.Matrix4(), chunks = new Map();
  for (const p of landmarksOf(world)) {
    const key = p.zone + ':' + Math.floor(p.x / 50) + ':' + Math.floor(p.z / 50);
    if (!chunks.has(key)) chunks.set(key, []);
    chunks.get(key).push(p);
  }
  const parts = Object.fromEntries(['woods', 'salt', 'ridge', 'bog'].map(id => [id, landmark(id).children]));
  for (const [key, spots] of chunks) {
    for (const part of parts[key.split(':')[0]]) {
      part.updateMatrix();
      const batch = new THREE.InstancedMesh(part.geometry, part.material, spots.length);
      spots.forEach((p, index) => {
        transform.position.set(p.x, world.groundY(p.x, p.z), p.z); transform.rotation.y = p.x;
        transform.scale.setScalar(p.size); transform.updateMatrix();
        batch.setMatrixAt(index, matrix.multiplyMatrices(transform.matrix, part.matrix));
      });
      batch.computeBoundingSphere(); scene.add(batch);
    }
  }

  // a waystone with its biome's name at each place
  for (const s of world.sites) {
    if (s.memorial) continue;
    const y = world.groundY(s.x, s.z);
    scene.add(mesh(new THREE.BoxGeometry(.6, 1.8, .4), '#8c8478', s.x, y + .9, s.z));
    const sign = new THREE.Sprite(new THREE.SpriteMaterial({ map: label(s.name, BIOMES.find(b => b.id === s.biome).ground) }));
    sign.position.set(s.x, y + 3.2, s.z); sign.scale.set(5, 1.9, 1); scene.add(sign);
  }

  const sc = world.seaCow;
  const plaque = new THREE.Group();
  plaque.add(mesh(new THREE.BoxGeometry(.5, 2.2, .5), '#8c8478', 0, 1.1, 0));
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 384;
  const g = cv.getContext('2d'); g.fillStyle = '#e9e4da'; g.fillRect(0, 0, 1024, 384);
  g.strokeStyle = '#6b665f'; g.lineWidth = 14; g.strokeRect(7, 7, 1010, 370);
  g.fillStyle = '#2b2a28'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = "800 112px system-ui, sans-serif"; g.fillText("steller's sea cow", 512, 140);
  g.font = "700 88px system-ui, sans-serif"; g.fillText('1741 to 1768', 512, 270);
  const face = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv) }));
  face.scale.set(6.4, 2.4, 1); face.position.y = 3.4; plaque.add(face);
  plaque.position.set(sc.plaque.x, world.groundY(sc.plaque.x, sc.plaque.z), sc.plaque.z); scene.add(plaque);
}

// Steller's sea cow, about 9 m long (public/sea-cow.glb, built by art/sea-cow.py), in a kelp pool.
// She rides high, her bark-dark back breaking the surface, beating a slow fluke.
export function makeSeaCow(load, world) {
  const pool = new THREE.Group(), cow = new THREE.Group(), fronds = [], ripples = [], sc = world.seaCow;
  const water = mesh(new THREE.CircleGeometry(sc.r, 48), '#3f7f9c', sc.x, -.05, sc.z);
  water.rotation.x = -Math.PI / 2; water.receiveShadow = true; pool.add(water);
  const stalk = new THREE.MeshLambertMaterial({ color: '#5b6b2e', flatShading: true }), blade = new THREE.MeshLambertMaterial({ color: '#7d8a35', flatShading: true, side: THREE.DoubleSide });
  for (const k of kelpOf(world)) {
    const f = new THREE.Group(); f.position.set(k.x, -1.2, k.z); f.userData.phase = k.phase;
    const s = new THREE.Mesh(new THREE.CylinderGeometry(.06, .1, k.h + 1.2, 5), stalk); s.position.y = (k.h + 1.2) / 2; f.add(s);
    for (let i = 0; i < 3; i++) {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(.35, 1.1), blade);
      b.position.set(0, k.h + .6 - i * .5, 0); b.rotation.set(.5, i * 2.1, .4); f.add(b);
    }
    fronds.push(f); pool.add(f);
  }
  const ringMat = () => new THREE.MeshBasicMaterial({ color: '#e8f4f8', transparent: true, opacity: 0, depthWrite: false });
  for (let i = 0; i < 4; i++) {
    const r = new THREE.Mesh(new THREE.RingGeometry(.9, 1.05, 40), ringMat());
    r.rotation.x = -Math.PI / 2; r.renderOrder = 2; r.userData.offset = i / 4; ripples.push(r); pool.add(r);
  }
  pool.add(cow);
  let fluke = null;
  if (load) new GLTFLoader().load(new URL('./sea-cow.glb', import.meta.url).href, gltf => {
    gltf.scene.traverse(o => {
      if (!o.isMesh) return;
      o.material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
      o.castShadow = true;
    });
    fluke = gltf.scene.getObjectByName('fluke');
    cow.add(gltf.scene);
  });
  pool.userData.update = (now, t) => {
    const s = seaCowAt(now, world);
    cow.position.set(s.x, .4 + Math.sin(t * .45) * .15, s.z);
    cow.rotation.set(-.06 + Math.sin(t * .9 + 1) * .03, s.yaw, Math.sin(t * .3) * .08);
    if (fluke) fluke.rotation.x = .35 + Math.sin(t * .9) * .35;
    for (const f of fronds) { f.rotation.x = Math.sin(t * .7 + f.userData.phase) * .12; f.rotation.z = Math.cos(t * .5 + f.userData.phase) * .1; }
    // rings spread from her back as it breaks the surface
    for (const r of ripples) {
      const age = (t / 3 + r.userData.offset) % 1;
      if (age < r.userData.age || !r.userData.age) r.position.set(s.x, -.03, s.z);
      r.userData.age = age;
      r.scale.setScalar(1.5 + age * 6); r.material.opacity = .45 * (1 - age);
    }
  };
  return pool;
}

export function createForage(spot, label) {
  const group = new THREE.Group(), tint = foodColor(spot.zone);
  if (spot.zone === 'salt') {
    const chunk = mesh(new THREE.DodecahedronGeometry(.85), tint, 0, .65, 0);
    chunk.scale.set(1.35, .85, 1); group.add(chunk);
  } else if (spot.zone === 'bog' || spot.zone === 'find') {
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

// the whole map as one pixel per cell, drawn once and scaled onto the flat view and the minimap
const atlases = new WeakMap();
function atlasOf(world) {
  let cv = atlases.get(world);
  if (cv) return cv;
  cv = document.createElement('canvas'); cv.width = cv.height = N;
  const g = cv.getContext('2d'), img = g.createImageData(N, N), c = { r: 0, g: 0, b: 0 };
  for (let i = 0; i < N * N; i++) {
    const hex = cellColour(world, i), e = world.ch[i];
    let s = 1;
    if (world.walk[i] && !world.road[i]) s = 1.04 - Math.max(0, e) * .22;
    c.r = parseInt(hex.slice(1, 3), 16) * s; c.g = parseInt(hex.slice(3, 5), 16) * s; c.b = parseInt(hex.slice(5, 7), 16) * s;
    img.data.set([c.r, c.g, c.b, 255], i * 4);
  }
  g.putImageData(img, 0, 0);
  atlases.set(world, cv);
  return cv;
}

export function drawTerrain(g, X, Y, k, fences, detail, world) {
  g.imageSmoothingEnabled = !detail;
  g.drawImage(atlasOf(world), X(-EDGE), Y(-EDGE), EDGE * 2 * k, EDGE * 2 * k);
  const sc = world.seaCow;
  if (detail) {
    g.fillStyle = '#5b6b2e';
    for (const p of kelpOf(world)) { g.beginPath(); g.arc(X(p.x), Y(p.z), Math.max(1.5, .25 * k), 0, Math.PI * 2); g.fill(); }
    const s = seaCowAt(performance.now() / 1000, world);
    g.save(); g.translate(X(s.x), Y(s.z)); g.rotate(-s.yaw); g.scale(k, k);
    g.fillStyle = '#3e3833';
    for (const side of [-1, 1]) { g.beginPath(); g.ellipse(side * 1.6, 2.4, .35, .7, side * .6, 0, Math.PI * 2); g.fill(); }
    g.beginPath(); g.moveTo(0, -3.9); g.lineTo(2.2, -5.5); g.lineTo(1.3, -5.4); g.lineTo(0, -4.8);
    g.lineTo(-1.3, -5.4); g.lineTo(-2.2, -5.5); g.closePath(); g.fill();
    g.fillStyle = '#4d463f'; g.beginPath(); g.moveTo(0, -4.2);
    g.bezierCurveTo(1.2, -3.6, 1.8, -1, 1.6, 0); g.bezierCurveTo(1.5, 2, 1, 3, .8, 3.6);
    g.bezierCurveTo(.6, 4.4, .4, 4.7, 0, 4.7); g.bezierCurveTo(-.4, 4.7, -.6, 4.4, -.8, 3.6);
    g.bezierCurveTo(-1, 3, -1.5, 2, -1.6, 0); g.bezierCurveTo(-1.8, -1, -1.2, -3.6, 0, -4.2); g.fill();
    g.restore();
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 3; g.strokeStyle = '#fffdf7'; g.fillStyle = '#2b2a28';
    g.font = 'bold 15px system-ui, sans-serif';
    const lx = X(sc.x), ly = Y(sc.z - sc.r) - 10;
    g.strokeText("steller's sea cow, 1741 to 1768", lx, ly); g.fillText("steller's sea cow, 1741 to 1768", lx, ly);
    g.font = 'bold 12px system-ui, sans-serif';
    for (const s of world.sites) if (!s.memorial) { g.strokeText(s.name, X(s.x), Y(s.z) - 8); g.fillText(s.name, X(s.x), Y(s.z) - 8); }
  }
  g.lineWidth = detail ? 3 : 1.5; g.strokeStyle = '#825736'; g.beginPath();
  for (const f of fences) { g.moveTo(X(f.x1), Y(f.z1)); g.lineTo(X(f.x2), Y(f.z2)); }
  g.stroke();
}
