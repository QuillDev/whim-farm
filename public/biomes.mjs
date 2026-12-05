import * as THREE from 'three';
import { uniform } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { scorched } from './chunk-changes.mjs';
import { drawGuide, guideMesh, guideName } from './trail-guide.mjs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BIOMES, CELL, CHUNK, N, WATER, heightY } from './world.mjs';
import { terrainMaterial, waterMaterial } from './gpu.mjs';

const styles = {
  meadow: { food: '#d44b82' },
  woods:  { food: '#753875' },
  salt:   { food: '#e69062' },
  ridge:  { food: '#3b88c3' },
  bog:    { food: '#eeaa4a' },
  coast:  { food: '#84ad3c' },
  find:   { food: '#6b472d' },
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
function mesh(geometry, color, x, y, z) {
  const obj = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color, flatShading: true }));
  obj.position.set(x, y, z);
  return obj;
}
function fallbackLandmark(id) {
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

const ROAD = '#b08a5a';
// one colour per cell, for the 2D maps
function cellColour(world, i) {
  if (world.pool[i]) return WATER.ground;
  if (world.road[i]) return world.ch[i] < 0 ? '#7a5434' : ROAD;
  if (!world.walk[i]) return WATER.ground;
  return BIOMES[world.biome[i]].ground;
}

// Bake static parts into a single vertex-coloured mesh. Keep animated children separate.
export function combineParts(parts) {
  const tmp = parts.map(p => {
    const g = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry.clone();
    p.updateMatrix(); g.applyMatrix4(p.matrix); g.deleteAttribute('uv');
    const color = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < color.length; i += 3) p.material.color.toArray(color, i);
    g.setAttribute('color', new THREE.BufferAttribute(color, 3)); return g;
  });
  const geo = mergeGeometries(tmp); tmp.forEach(g => g.dispose()); return geo;
}

// Build a lush 3-blade crossed grass clump geometry with root-to-tip vertex colour gradient.
function makeGrassTuftGeo() {
  const pos = [], norm = [], col = [], idx = [];
  const rootC = new THREE.Color('#397438'), midC = new THREE.Color('#5ea348'), tipC = new THREE.Color('#92cc5b');
  const blades = [
    { a: 0.0,  h: 0.44, w: 0.09, lean: 0.14 },
    { a: 2.1,  h: 0.36, w: 0.08, lean: 0.12 },
    { a: 4.2,  h: 0.40, w: 0.085, lean: 0.15 },
  ];
  for (const b of blades) {
    const base = pos.length / 3;
    const ca = Math.cos(b.a), sa = Math.sin(b.a);
    const lx = -sa * b.w, lz = ca * b.w;
    const ox = ca * 0.04, oz = sa * 0.04;
    // 5 vertices per curved tapering grass blade: bottom L/R, mid L/R, tip
    const pts = [
      [ox - lx, 0, oz - lz, rootC],
      [ox + lx, 0, oz + lz, rootC],
      [ox + ca * b.lean * 0.45 - lx * 0.6, b.h * 0.55, oz + sa * b.lean * 0.45 - lz * 0.6, midC],
      [ox + ca * b.lean * 0.45 + lx * 0.6, b.h * 0.55, oz + sa * b.lean * 0.45 + lz * 0.6, midC],
      [ox + ca * b.lean, b.h, oz + sa * b.lean, tipC],
    ];
    for (const [x, y, z, c] of pts) {
      pos.push(x, y, z);
      norm.push(0, 1, 0); // Soft upward normal so grass blades blend with terrain sun lighting
      col.push(c.r, c.g, c.b);
    }
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

// Sample terrain height continuously across chunk boundaries (for exact seamless normals).
function sampleWorldY(world, ch, gx, gz) {
  const ncx = Math.floor(gx / N), ncz = Math.floor(gz / N);
  const c = (ncx === ch.cx && ncz === ch.cz) ? ch : world.chunk(ncx, ncz);
  const la = gx - ncx * N, lb = gz - ncz * N;
  return heightY(c.heights[lb * (N + 1) + la], gx * CELL, gz * CELL);
}

// Padded (N+2)x(N+2) biome tint + splat weight textures so linear filtering crosses chunk borders seamlessly.
const TINT_BY_BIOME = [
  [244, 255, 228], // 0 pasture: fresh sunlit green
  [255, 249, 206], // 1 meadow: warm golden clover meadow
  [234, 246, 232], // 2 woods: cool forest emerald
  [238, 224, 246], // 3 bog: misty plum-sage
  [250, 238, 224], // 4 salt: pale warm mineral salt
  [244, 250, 255], // 5 ridge: crisp alpine snow/granite
  [255, 242, 208], // 6 coast: warm golden beach sand
];

function buildChunkTextures(ch, changes, closed, world) {
  const S = N + 2;
  const cData = new Uint8Array(S * S * 4);
  const sData = new Uint8Array(S * S * 4);
  const baseCellX = ch.cx * N, baseCellZ = ch.cz * N;
  const x0 = ch.cx * CHUNK, z0 = ch.cz * CHUNK;

  // Cache the 3x3 chunk neighbourhood once so every border pixel reads O(1)
  const nb = [];
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    nb.push(dx === 0 && dz === 0 ? ch : world.chunk(ch.cx + dx, ch.cz + dz));
  }
  const chunkAt = (gx, gz) => {
    const dx = Math.floor(gx / N) - ch.cx, dz = Math.floor(gz / N) - ch.cz;
    return nb[(dz + 1) * 3 + (dx + 1)];
  };

  const burns = changes.burns.length
    ? changes.burns.filter(b =>
        Math.abs(b.x - x0 - CHUNK / 2) <= CHUNK / 2 + b.radius + CELL * 2 &&
        Math.abs(b.z - z0 - CHUNK / 2) <= CHUNK / 2 + b.radius + CELL * 2)
    : [];

  for (let py = 0; py < S; py++) {
    const gz = baseCellZ + py - 1;
    const wz = (gz + 0.5) * CELL;
    // DataTexture has flipY=false by default: row 0 is v=0 (south/bottom = +Z), row S-1 is v=1 (north/top = -Z).
    // Wait: we set flipY = true below so py=0 corresponds to v=1 (-Z), matching pushVertex uv = 1 - (1+b)/S!
    for (let px = 0; px < S; px++) {
      const gx = baseCellX + px - 1;
      const wx = (gx + 0.5) * CELL;
      const c = chunkAt(gx, gz);
      const lx = gx - c.cx * N, lz = gz - c.cz * N, ci = lz * N + lx;
      const e = c.ch[ci], bIdx = c.biome[ci];
      const isPool = c.pool[ci], isWalk = c.walk[ci];
      const cellKey = `${gx}:${gz}`;
      const isRoad = c.road[ci] && !(e < 0 && closed.has(cellKey));

      let r, g, b, roadA = 0;
      let wForest = 0, wSand = 0, wRock = 0, wBog = 0;
      if (isPool || (!isWalk && !isRoad)) {
        // Underwater sandy riverbed tint
        r = 128; g = 176; b = 186; wSand = 255;
      } else {
        const tint = TINT_BY_BIOME[bIdx] || TINT_BY_BIOME[0];
        // Subtle elevation warmth (higher hills slightly crisper, lowlands richer)
        const s = Math.max(0.86, Math.min(1.06, 1.02 - Math.max(0, e) * 0.10));
        r = tint[0] * s; g = tint[1] * s; b = tint[2] * s;
        if (bIdx === 2) wForest = 255;
        else if (bIdx === 3) wBog = 255;
        else if (bIdx === 4 || bIdx === 6) wSand = 255;
        else if (bIdx === 5) wRock = 255;
        if (isRoad) {
          roadA = 255;
          if (e < 0) { r = 184; g = 148; b = 112; }
          else { r = 248; g = 236; b = 216; }
        }
      }
      // Composite wildfire burn scars smoothly without Canvas2D premultiplication
      for (const bn of burns) {
        const d = Math.hypot(wx - bn.x, wz - bn.z);
        if (d < bn.radius * 1.15) {
          const k = Math.max(0, Math.min(1, 1 - (d - bn.radius * 0.45) / (bn.radius * 0.7)));
          const a = k * 0.85;
          r = r * (1 - a) + 74 * a; g = g * (1 - a) + 60 * a; b = b * (1 - a) + 56 * a;
        }
      }
      const p = (py * S + px) * 4;
      cData[p] = Math.min(255, Math.max(0, r)); cData[p + 1] = Math.min(255, Math.max(0, g)); cData[p + 2] = Math.min(255, Math.max(0, b)); cData[p + 3] = roadA;
      sData[p] = wForest; sData[p + 1] = wSand; sData[p + 2] = wRock; sData[p + 3] = wBog;
    }
  }

  // Raw DataTextures never premultiply alpha, so RGBA can carry both RGB tint and A road/bog weights cleanly!
  const colorMap = new THREE.DataTexture(cData, S, S, THREE.RGBAFormat);
  colorMap.flipY = true;
  colorMap.minFilter = colorMap.magFilter = THREE.LinearFilter;
  colorMap.generateMipmaps = false;
  colorMap.needsUpdate = true;

  const splatMap = new THREE.DataTexture(sData, S, S, THREE.RGBAFormat);
  splatMap.flipY = true;
  splatMap.minFilter = splatMap.magFilter = THREE.LinearFilter;
  splatMap.generateMipmaps = false;
  splatMap.needsUpdate = true;

  return { colorMap, splatMap };
}

function groundMesh(ch, stride, changes, closed, world, art) {
  const n = N / stride, x0 = ch.cx * CHUNK, z0 = ch.cz * CHUNK;
  const xyz = [], norms = [], uv = [], indices = [];
  const S = N + 2;

  function pushVertex(i, j, drop = 0) {
    const a = i * stride, b = j * stride;
    const gx = ch.cx * N + a, gz = ch.cz * N + b;
    const y = heightY(ch.heights[b * (N + 1) + a], x0 + a * CELL, z0 + b * CELL) - drop;
    // Exact continuous world-space central-difference normal (identical on both sides of any chunk border!)
    const hL = sampleWorldY(world, ch, gx - 1, gz), hR = sampleWorldY(world, ch, gx + 1, gz);
    const hD = sampleWorldY(world, ch, gx, gz - 1), hU = sampleWorldY(world, ch, gx, gz + 1);
    const nx = hL - hR, ny = 2 * CELL, nz = hD - hU;
    const inv = 1 / Math.hypot(nx, ny, nz);
    xyz.push(a * CELL, y, b * CELL);
    norms.push(nx * inv, ny * inv, nz * inv);
    // Inset UV onto [1/(N+2), (N+1)/(N+2)] so border vertices sample the exact 50/50 seam between chunks
    uv.push((1 + a) / S, 1 - (1 + b) / S);
    return xyz.length / 3 - 1;
  }

  // Main top terrain grid
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const v = pushVertex(i, j);
    if (i < n && j < n) indices.push(v, v + n + 1, v + 1, v + 1, v + n + 1, v + n + 2);
  }
  // Skirts close T-junctions against coarser neighbour chunks using DUPLICATED vertices
  // with the top terrain's own smooth normal (never sharing/bending top surface normals!).
  for (const edge of [i => [n - i, 0], i => [0, i], i => [i, n], i => [n, n - i]]) {
    let lastTop, lastBot;
    for (let i = 0; i <= n; i++) {
      const [a, b] = edge(i);
      const top = pushVertex(a, b, 0);
      const bot = pushVertex(a, b, 4);
      if (i) indices.push(lastTop, bot, lastBot, lastTop, top, bot);
      lastTop = top; lastBot = bot;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norms, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeBoundingSphere();

  const { colorMap, splatMap } = buildChunkTextures(ch, changes, closed, world);
  const useNode = art?.tex?.grass && art?.tex?.road && art?.tex?.forest && art?.tex?.sand && art?.tex?.rock && art?.tex?.bog;
  const mat = useNode
    ? terrainMaterial(art.tex, colorMap, splatMap)
    : new THREE.MeshLambertMaterial({ map: colorMap });

  const obj = new THREE.Mesh(geo, mat);
  obj.position.set(x0, 0, z0);
  obj.userData.rank = 0;
  obj.userData.disposeTextures = () => { colorMap.dispose(); splatMap.dispose(); };
  return obj;
}

const waterTime = uniform(0);
export function tickWater(t) { waterTime.value = t; }

// Chunk geometries and label textures are owned by their chunk. The instanced prototypes
// live for the session; eviction releases only each batch's instance buffers.
export function addBiomes(scene, label, world, art) {
  const live = new Map(), prototypes = {};
  const shade = new THREE.MeshLambertMaterial({ vertexColors: true });

  for (const id of ['woods', 'salt', 'ridge', 'bog']) {
    const glbMesh = art?.models?.landmarks?.getObjectByName(id);
    if (glbMesh?.geometry) {
      prototypes[id] = glbMesh.geometry;
    } else {
      const parts = fallbackLandmark(id).children;
      prototypes[id] = combineParts(parts);
      parts.forEach(p => { p.geometry.dispose(); p.material.dispose(); });
    }
  }

  const plank = new THREE.BoxGeometry(CELL + .02, .22, CELL + .02);
  const wood = art?.tex?.woodFence
    ? new THREE.MeshLambertMaterial({ map: art.tex.woodFence, color: '#e6d4bc' })
    : new THREE.MeshLambertMaterial({ color: '#8a5a35' });
  const tuft = makeGrassTuftGeo();
  const green = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const ocean = new THREE.PlaneGeometry(CHUNK, CHUNK);
  const blue = art?.tex?.water
    ? waterMaterial(art.tex.water, waterTime)
    : new THREE.MeshLambertMaterial({ color: WATER.ground });
  const dummy = new THREE.Object3D();

  function build(ch, lod, changes, closed, version) {
    const group = new THREE.Group();
    const ground = groundMesh(ch, 1 << lod, changes, closed, world, art);
    const dispose = [];
    group.add(ground);
    dispose.push(() => { ground.geometry.dispose(); ground.userData.disposeTextures?.(); ground.material.dispose(); });

    function batch(geo, mat, spots, rank) {
      if (!spots.length) return;
      const m = new THREE.InstancedMesh(geo, mat, spots.length);
      spots.forEach(([x, y, z, size, angle], i) => {
        dummy.position.set(x, y, z); dummy.scale.setScalar(size); dummy.rotation.y = angle; dummy.updateMatrix();
        m.setMatrixAt(i, dummy.matrix);
      });
      m.computeBoundingSphere(); m.userData.rank = rank; m.userData.grass = geo === tuft;
      group.add(m); dispose.push(() => m.dispose());
    }

    const deck = [], grass = new Map(), x0 = ch.cx * CHUNK, z0 = ch.cz * CHUNK;
    for (let i = 0; i < N * N; i++) {
      const x = x0 + (i % N + .5) * CELL, z = z0 + (Math.floor(i / N) + .5) * CELL;
      if (ch.road[i] && ch.ch[i] < 0 && !closed.has(world.cellOf(x, z))) deck.push([x, .15, z, 1, 0]);
      // Lush grass tufts on pasture, meadow, and woodland floor (never on snow, salt, or sand)
      const bIdx = ch.biome[i];
      if (lod === 0 && ch.walk[i] && !ch.road[i] && bIdx <= 2 && hash(x, z) < .24 && !scorched(changes, x, z)) {
        const tile = `${Math.floor(x / 16)}:${Math.floor(z / 16)}`;
        if (!grass.has(tile)) grass.set(tile, []);
        grass.get(tile).push([x, world.groundY(x, z) - .02, z, .72 + hash(z, x) * .68, hash(x * 3, z * 7) * Math.PI * 2]);
      }
    }
    batch(plank, wood, deck, 1);
    for (const tile of grass.values()) batch(tuft, green, tile, 5);
    if (ch.ch.some(h => h < 0) || ch.pool.some(Boolean)) {
      const sea = new THREE.Mesh(ocean, blue);
      sea.rotation.x = -Math.PI / 2;
      sea.position.set(x0 + CHUNK / 2, -.10, z0 + CHUNK / 2);
      sea.userData.rank = 0;
      group.add(sea);
    }
    // trees and rocks stand as far as the ground does, so they fade in with the fog instead of popping
    for (const id of Object.keys(prototypes)) {
      batch(prototypes[id], shade, ch.objects.filter(s => s.zone === id).map(p => [p.x, world.groundY(p.x, p.z) - .06, p.z, p.size, p.x]), 2);
    }
    for (const s of ch.sites) {
      if (s.memorial || lod > 1 || (s.guide && lod !== 0)) continue;
      const y = world.groundY(s.x, s.z);
      let post;
      if (s.guide) {
        post = guideMesh(THREE, art);
        post.position.set(s.x, y, s.z);
      } else {
        // Charming wooden trail signpost instead of a plain grey block
        post = new THREE.Group();
        const pillar = new THREE.Mesh(new THREE.CylinderGeometry(.14, .18, 2.0, 7), wood);
        pillar.position.y = 1.0;
        const board = new THREE.Mesh(new THREE.BoxGeometry(1.1, .52, .12), wood);
        board.position.set(0, 1.72, 0);
        post.add(pillar, board);
        post.position.set(s.x, y, s.z);
        dispose.push(() => { pillar.geometry.dispose(); board.geometry.dispose(); });
      }
      group.add(post);
      const sign = new THREE.Sprite(new THREE.SpriteMaterial({ map: label(s.guide ? guideName(s) : s.name, BIOMES.find(b => b.id === s.biome).ground) }));
      sign.position.set(s.x, y + (s.guide ? 2.7 : 3.0), s.z);
      sign.scale.set(4.6, 1.65, 1);
      group.add(sign);
      dispose.push(() => { sign.material.map.dispose(); sign.material.dispose(); });
    }
    scene.add(group);
    return { lod, version, remove() { scene.remove(group); dispose.forEach(fn => fn()); } };
  }

  // Refined Steller's sea cow stone memorial plaque
  const sc = world.seaCow;
  const plaque = new THREE.Group();
  const stoneM = new THREE.MeshLambertMaterial({ color: '#8f877b' });
  const baseStone = new THREE.Mesh(new THREE.BoxGeometry(1.1, .35, .9), stoneM); baseStone.position.y = .175;
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(.65, 2.0, .52), stoneM); plinth.position.y = 1.25;
  plaque.add(baseStone, plinth);
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 384;
  const g = cv.getContext('2d');
  g.fillStyle = '#f6efe2';
  g.beginPath(); g.roundRect(12, 12, 1000, 360, 28); g.fill();
  g.strokeStyle = '#6b5e4f'; g.lineWidth = 10; g.stroke();
  g.fillStyle = '#2d2620'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = "800 104px Georgia, serif"; g.fillText("steller's sea cow", 512, 142);
  g.fillStyle = '#63574a'; g.font = "600 76px system-ui, sans-serif"; g.fillText('1741 — 1768', 512, 268);
  const faceTex = new THREE.CanvasTexture(cv); faceTex.colorSpace = THREE.SRGBColorSpace;
  const face = new THREE.Sprite(new THREE.SpriteMaterial({ map: faceTex }));
  face.scale.set(6.0, 2.25, 1); face.position.y = 3.45; plaque.add(face);
  plaque.position.set(sc.plaque.x, world.groundY(sc.plaque.x, sc.plaque.z), sc.plaque.z);
  scene.add(plaque);

  let previous = '';
  return (x, z, range, detail, changes, closed, version) => {
    const key = `${Math.floor(x / 8)}:${Math.floor(z / 8)}:${range}:${detail}:${version}`;
    if (key === previous) return live.size;
    previous = '';
    const want = new Map(), queue = [];
    for (let cz = Math.floor((z - range) / CHUNK); cz <= Math.floor((z + range) / CHUNK); cz++) {
      for (let cx = Math.floor((x - range) / CHUNK); cx <= Math.floor((x + range) / CHUNK); cx++) {
        const d = Math.hypot(Math.max(0, Math.abs(x - (cx + .5) * CHUNK) - CHUNK / 2), Math.max(0, Math.abs(z - (cz + .5) * CHUNK) - CHUNK / 2));
        if (d > range) continue;
        const lod = d < 18 ? 0 : d < 42 ? 1 : d < 80 ? 2 : 3;
        const level = lod === 0 ? 0 : Math.min(3, lod + (detail === 0 ? 1 : 0)), id = `${cx}:${cz}`;
        want.set(id, level);
        if (live.get(id)?.lod !== level || live.get(id)?.version !== version) queue.push({ cx, cz, id, d, level });
      }
    }
    for (const [id, c] of live) if (!want.has(id)) { c.remove(); live.delete(id); }
    queue.sort((a, b) => a.d - b.d);
    for (const { cx, cz, id, level } of queue.slice(0, 3)) {
      live.get(id)?.remove();
      live.set(id, build(world.chunk(cx, cz), level, changes, closed, version));
    }
    if (queue.length <= 3) previous = key;
    return live.size;
  };
}

// Steller's sea cow, about 9 m long (public/sea-cow.glb, built by art/sea-cow.py), in a kelp pool.
// She rides high, her bark-dark back breaking the surface, beating a slow fluke.
export function makeSeaCow(load, world, art) {
  const pool = new THREE.Group(), cow = new THREE.Group(), fronds = [], ripples = [], sc = world.seaCow;
  const waterMat = art?.tex?.water
    ? waterMaterial(art.tex.water, waterTime)
    : new THREE.MeshLambertMaterial({ color: '#3f7f9c' });
  const water = new THREE.Mesh(new THREE.CircleGeometry(sc.r, 48), waterMat);
  water.position.set(sc.x, -.04, sc.z);
  water.rotation.x = -Math.PI / 2;
  pool.add(water);
  const stalk = new THREE.MeshLambertMaterial({ color: '#566d2d', flatShading: true });
  const blade = new THREE.MeshLambertMaterial({ color: '#799337', flatShading: true, side: THREE.DoubleSide });
  for (const k of kelpOf(world)) {
    const f = new THREE.Group(); f.position.set(k.x, -1.2, k.z); f.userData.phase = k.phase;
    const s = new THREE.Mesh(new THREE.CylinderGeometry(.06, .1, k.h + 1.2, 5), stalk); s.position.y = (k.h + 1.2) / 2; f.add(s);
    for (let i = 0; i < 3; i++) {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(.35, 1.1), blade);
      b.position.set(0, k.h + .6 - i * .5, 0); b.rotation.set(.5, i * 2.1, .4); f.add(b);
    }
    fronds.push(f); pool.add(f);
  }
  const ringMat = () => new THREE.MeshBasicMaterial({ color: '#eef8fc', transparent: true, opacity: 0, depthWrite: false });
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
    for (const r of ripples) {
      const age = (t / 3 + r.userData.offset) % 1;
      if (age < r.userData.age || !r.userData.age) r.position.set(s.x, -.02, s.z);
      r.userData.age = age;
      r.scale.setScalar(1.5 + age * 6); r.material.opacity = .45 * (1 - age);
    }
  };
  return pool;
}

export function createForage(spot, label, art) {
  const group = new THREE.Group(), tint = foodColor(spot.zone);
  const fMod = art?.models?.forage;
  if (fMod) {
    const part = (name, color) => {
      const src = fMod.getObjectByName(name);
      if (!src?.geometry) return null;
      const m = new THREE.Mesh(src.geometry, new THREE.MeshLambertMaterial({
        vertexColors: true, color: color || '#ffffff',
      }));
      m.userData.sharedGeo = true;
      return m;
    };
    if (spot.zone === 'salt') {
      const c = part('salt_lick', tint);
      if (c) group.add(c);
    } else if (spot.zone === 'bog' || spot.zone === 'find') {
      const st = part('mush_stem'), cp = part('mush_cap', tint);
      if (st) group.add(st);
      if (cp) group.add(cp);
    } else {
      const lf = part('bush_foliage'), fr = part('bush_fruit', tint);
      if (lf) group.add(lf);
      if (fr) group.add(fr);
    }
  } else {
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
  }
  const marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: label(spot.name + ' +' + spot.pts, '#fff4d4') }));
  marker.scale.set(3.2, 1.15, 1); marker.position.y = 2.25; group.add(marker);
  group.userData.zone = spot.zone; group.userData.name = spot.name;
  return group;
}

// One image per generated chunk, shared by the 2D flat view and the minimap.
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

// Composite sparse saved damage over the immutable atlas (the generator stays seed-only).
const damagedMaps = new WeakMap();
function localMap(ch, changes, closed, world) {
  const base = atlasOf(ch);
  if (!changes.burns.length && !closed.size) return base;
  const cached = damagedMaps.get(ch); if (cached?.closed === closed) return cached.image;
  const x0 = ch.cx * CHUNK, z0 = ch.cz * CHUNK, burns = changes.burns.filter(b => Math.abs(b.x - x0 - CHUNK / 2) <= CHUNK / 2 + b.radius && Math.abs(b.z - z0 - CHUNK / 2) <= CHUNK / 2 + b.radius);
  const holes = []; for (const key of closed) { const p = world.centre(key); if (p.x >= x0 && p.x < x0 + CHUNK && p.z >= z0 && p.z < z0 + CHUNK) holes.push(p); }
  if (!burns.length && !holes.length) { damagedMaps.set(ch, { closed, image: base }); return base; }
  const cv = document.createElement('canvas'); cv.width = cv.height = N; const g = cv.getContext('2d'); g.drawImage(base, 0, 0);
  for (const b of burns) { g.fillStyle = '#554747'; g.beginPath(); g.arc((b.x - x0) / CELL, (b.z - z0) / CELL, b.radius / CELL, 0, Math.PI * 2); g.fill(); }
  for (const p of holes) { g.fillStyle = WATER.ground; g.fillRect(Math.floor((p.x - x0) / CELL), Math.floor((p.z - z0) / CELL), 1, 1); }
  damagedMaps.set(ch, { closed, image: cv }); return cv;
}
export function drawTerrain(g, X, Y, k, fences, detail, world, changes, closed) {
  g.imageSmoothingEnabled = !detail;
  const chunks = [];
  const minX = Math.floor(-X(0) / (k * CHUNK)), maxX = Math.floor((g.canvas.width - X(0)) / (k * CHUNK));
  const minZ = Math.floor(-Y(0) / (k * CHUNK)), maxZ = Math.floor((g.canvas.height - Y(0)) / (k * CHUNK));
  for (let cz = minZ; cz <= maxZ; cz++) for (let cx = minX; cx <= maxX; cx++) {
    const ch = world.chunk(cx, cz); chunks.push(ch); g.drawImage(localMap(ch, changes, closed, world), X(cx * CHUNK), Y(cz * CHUNK), CHUNK * k + .5, CHUNK * k + .5);
    if (detail) for (const p of ch.objects) { g.fillStyle = { woods: '#285b49', ridge: '#7896a9', bog: '#985875', salt: '#faeada' }[p.zone]; g.beginPath(); g.arc(X(p.x), Y(p.z), Math.max(1, p.size * k * .82), 0, Math.PI * 2); g.fill(); }
  }
  const sc = world.seaCow;
  if (detail) {
    g.fillStyle = '#5b6b2e';
    for (const p of kelpOf(world)) { g.beginPath(); g.arc(X(p.x), Y(p.z), Math.max(1.5, .25 * k), 0, Math.PI * 2); g.fill(); }
    g.fillStyle = '#8c8478'; g.fillRect(X(sc.plaque.x - .25), Y(sc.plaque.z - .25), .5 * k, .5 * k);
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
    for (const ch of chunks) for (const s of ch.sites) if (s.guide) drawGuide(g, X, Y, k, s); else if (!s.memorial) { g.strokeText(s.name, X(s.x), Y(s.z) - 8); g.fillText(s.name, X(s.x), Y(s.z) - 8); }
  }
  g.lineWidth = detail ? 3 : 1.5; g.strokeStyle = '#825736'; g.beginPath();
  for (const f of fences) { g.moveTo(X(f.x1), Y(f.z1)); g.lineTo(X(f.x2), Y(f.z2)); }
  g.stroke();
}
