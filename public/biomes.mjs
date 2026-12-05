import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { scorched } from './chunk-changes.mjs';
import { drawGuide, guideMesh, guideName } from './trail-guide.mjs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BIOMES, CELL, CHUNK, N, WATER, heightY } from './world.mjs';
import { instancedLambert, lambertMaterial, terrainMaterial, waterMaterial } from './gpu.mjs';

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

function distantLandmark(id) {
  const parts = [];
  const addCone = (r, h, seg, col, x, y, z, openEnded = true) => {
    const m = mesh(new THREE.ConeGeometry(r, h, seg, 1, openEnded), col, x, y, z);
    parts.push(m);
  };
  const addCyl = (rt, rb, h, seg, col, x, y, z) => {
    const m = mesh(new THREE.CylinderGeometry(rt, rb, h, seg, 1, true), col, x, y, z);
    parts.push(m);
  };
  if (id === 'woods') {
    addCyl(.36, .46, 2.5, 4, '#614533', 0, 1.25, 0);
    addCone(2.45, 3.9, 5, '#2d6248', 0, 3.35, 0);
    addCone(1.68, 3.6, 5, '#4b9569', 0, 5.25, 0);
  } else if (id === 'bog') {
    addCyl(.30, .42, 2.5, 4, '#e1d3bb', 0, 1.25, 0);
    addCone(1.65, 1.05, 6, '#a25072', 0, 2.95, 0);
    addCyl(.18, .26, 1.25, 4, '#e1d3bb', 1.45, .62, 0);
    addCone(.82, .55, 5, '#a25072', 1.45, 1.45, 0);
  } else if (id === 'ridge') {
    addCone(2.6, 5.3, 5, '#768f9f', 0, 2.65, 0);
    addCone(1.38, 2.85, 5, '#eaf1f4', 0, 4.02, 0);
    addCone(1.5, 2.4, 4, '#768f9f', 2.0, 1.2, .3);
  } else {
    for (const [x, s, a, col] of [[0, 1.15, .15, '#fff9f0'], [.9, .75, -.42, '#e8d3c1'], [-.75, .6, .48, '#f5ebe0']]) {
      const c = mesh(new THREE.OctahedronGeometry(s, 0), col, x, s * 1.15, 0);
      c.scale.y = 1.45; c.rotation.z = a; parts.push(c);
    }
  }
  const geo = combineParts(parts);
  parts.forEach(p => { p.geometry.dispose(); p.material.dispose(); });
  return geo;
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

// Cache the 3x3 chunk neighbourhood once so every border vertex/pixel reads O(1).
function neighborsOf(world, ch) {
  const nb = new Array(9);
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    nb[(dz + 1) * 3 + (dx + 1)] = dx === 0 && dz === 0 ? ch : world.chunk(ch.cx + dx, ch.cz + dz);
  }
  return nb;
}

function sampleNbY(nb, cx, cz, gx, gz) {
  const ncx = Math.floor(gx / N), ncz = Math.floor(gz / N);
  const c = nb[(ncz - cz + 1) * 3 + (ncx - cx + 1)];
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

const ATLAS_SIDE = 12; // 144 chunk slots (408x408 RGBA = 665 KB)
const SLOT_SIZE = N + 2;
const ATLAS_DIM = ATLAS_SIDE * SLOT_SIZE;

function fillChunkSlot(ch, nb, changes, closed, cDst, sDst, dstRowStride, sx, sy) {
  const S = SLOT_SIZE;
  const baseCellX = ch.cx * N, baseCellZ = ch.cz * N;
  const x0 = ch.cx * CHUNK, z0 = ch.cz * CHUNK;
  const hasClosed = closed.size > 0;

  const burns = changes.burns.length
    ? changes.burns.filter(b =>
        Math.abs(b.x - x0 - CHUNK / 2) <= CHUNK / 2 + b.radius + CELL * 2 &&
        Math.abs(b.z - z0 - CHUNK / 2) <= CHUNK / 2 + b.radius + CELL * 2)
    : [];

  for (let py = 0; py < S; py++) {
    const gz = baseCellZ + py - 1;
    const wz = (gz + 0.5) * CELL;
    const dz = Math.floor(gz / N) - ch.cz;
    const rowOff = (dz + 1) * 3;
    const dstRow = (sy + py) * dstRowStride + sx;
    for (let px = 0; px < S; px++) {
      const gx = baseCellX + px - 1;
      const wx = (gx + 0.5) * CELL;
      const c = nb[rowOff + (Math.floor(gx / N) - ch.cx) + 1];
      const lx = gx - c.cx * N, lz = gz - c.cz * N, ci = lz * N + lx;
      const e = c.ch[ci], bIdx = c.biome[ci];
      const isPool = c.pool[ci], isWalk = c.walk[ci];
      const isRoad = c.road[ci] && !(hasClosed && e < 0 && closed.has(`${gx}:${gz}`));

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
      const p = (dstRow + px) * 4;
      cDst[p] = Math.min(255, Math.max(0, r)); cDst[p + 1] = Math.min(255, Math.max(0, g)); cDst[p + 2] = Math.min(255, Math.max(0, b)); cDst[p + 3] = roadA;
      sDst[p] = wForest; sDst[p + 1] = wSand; sDst[p + 2] = wRock; sDst[p + 3] = wBog;
    }
  }
}

function groundData(ch, stride, nb, slotId) {
  const n = N / stride, x0 = ch.cx * CHUNK, z0 = ch.cz * CHUNK;
  const S = SLOT_SIZE, row = n + 1;
  const sx = (slotId % ATLAS_SIDE) * S;
  const sy = Math.floor(slotId / ATLAS_SIDE) * S;
  const invAtlas = 1 / ATLAS_DIM;
  const topVerts = row * row;
  const totalVerts = topVerts + 8 * row;
  const xyz = new Float32Array(totalVerts * 3);
  const norms = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const indices = new Uint16Array((n * n + 4 * n) * 6);
  const baseGx = ch.cx * N, baseGz = ch.cz * N;
  let vi = 0, ii = 0, minY = Infinity, maxY = -Infinity;

  // Main top terrain grid
  for (let j = 0; j <= n; j++) {
    const b = j * stride, gz = baseGz + b, vCoord = (sy + 1 + b) * invAtlas;
    const bz = b * CELL, wz = z0 + bz, hRow = b * (N + 1);
    for (let i = 0; i <= n; i++) {
      const a = i * stride, gx = baseGx + a, ax = a * CELL;
      const y = heightY(ch.heights[hRow + a], x0 + ax, wz);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      // Exact continuous world-space central-difference normal (identical on both sides of any chunk border!)
      const hL = sampleNbY(nb, ch.cx, ch.cz, gx - 1, gz), hR = sampleNbY(nb, ch.cx, ch.cz, gx + 1, gz);
      const hD = sampleNbY(nb, ch.cx, ch.cz, gx, gz - 1), hU = sampleNbY(nb, ch.cx, ch.cz, gx, gz + 1);
      const nx = hL - hR, ny = 2 * CELL, nz = hD - hU;
      const inv = 1 / Math.hypot(nx, ny, nz);
      const v3 = vi * 3, v2 = vi * 2;
      xyz[v3] = ax; xyz[v3 + 1] = y; xyz[v3 + 2] = bz;
      norms[v3] = nx * inv; norms[v3 + 1] = ny * inv; norms[v3 + 2] = nz * inv;
      // Inset UV onto [1, N+1] inside the chunk's atlas slot so border vertices sample the exact 50/50 seam
      uv[v2] = (sx + 1 + a) * invAtlas; uv[v2 + 1] = vCoord;
      if (i < n && j < n) {
        indices[ii++] = vi; indices[ii++] = vi + row; indices[ii++] = vi + 1;
        indices[ii++] = vi + 1; indices[ii++] = vi + row; indices[ii++] = vi + row + 1;
      }
      vi++;
    }
  }
  // Skirts close T-junctions against coarser neighbour chunks using DUPLICATED vertices
  // with the top terrain's own smooth normal (never sharing/bending top surface normals!).
  for (const edge of [i => [n - i, 0], i => [0, i], i => [i, n], i => [n, n - i]]) {
    let lastTop = 0, lastBot = 0;
    for (let i = 0; i <= n; i++) {
      const [ei, ej] = edge(i);
      const src = ej * row + ei, s3 = src * 3, s2 = src * 2;
      const top = vi++, t3 = top * 3, t2 = top * 2;
      xyz[t3] = xyz[s3]; xyz[t3 + 1] = xyz[s3 + 1]; xyz[t3 + 2] = xyz[s3 + 2];
      norms[t3] = norms[s3]; norms[t3 + 1] = norms[s3 + 1]; norms[t3 + 2] = norms[s3 + 2];
      uv[t2] = uv[s2]; uv[t2 + 1] = uv[s2 + 1];

      const bot = vi++, b3 = bot * 3, b2 = bot * 2;
      xyz[b3] = xyz[s3]; xyz[b3 + 1] = xyz[s3 + 1] - 4; xyz[b3 + 2] = xyz[s3 + 2];
      norms[b3] = norms[s3]; norms[b3 + 1] = norms[s3 + 1]; norms[b3 + 2] = norms[s3 + 2];
      uv[b2] = uv[s2]; uv[b2 + 1] = uv[s2 + 1];

      if (i) {
        indices[ii++] = lastTop; indices[ii++] = bot; indices[ii++] = lastBot;
        indices[ii++] = lastTop; indices[ii++] = top; indices[ii++] = bot;
      }
      lastTop = top; lastBot = bot;
    }
  }
  return { xyz, norms, uv, indices, verts: totalVerts, minY: minY - 4, maxY };
}

function packSpots(spots) {
  const n = spots.length;
  if (!n) return null;
  const tr = new Float32Array(n * 4), rot = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const [x, y, z, size, angle] = spots[i];
    tr[i * 4] = x; tr[i * 4 + 1] = y; tr[i * 4 + 2] = z; tr[i * 4 + 3] = size;
    rot[i * 2] = Math.cos(angle); rot[i * 2 + 1] = Math.sin(angle);
  }
  return { n, tr, rot };
}

function makeInstancedPool(protoGeo, mat, rank, scene, initCap = 128) {
  if (!protoGeo.boundingSphere) protoGeo.computeBoundingSphere();
  const bs = protoGeo.boundingSphere;
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = protoGeo.index;
  for (const [k, a] of Object.entries(protoGeo.attributes)) geo.setAttribute(k, a);
  let cap = initCap;
  let trArr = new Float32Array(cap * 4), rotArr = new Float32Array(cap * 2);
  let trAttr = new THREE.InstancedBufferAttribute(trArr, 4).setUsage(THREE.DynamicDrawUsage);
  let rotAttr = new THREE.InstancedBufferAttribute(rotArr, 2).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('iTransform', trAttr);
  geo.setAttribute('iRot', rotAttr);
  geo.instanceCount = 0;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
  const meshObj = new THREE.Mesh(geo, mat);
  meshObj.visible = false;
  meshObj.matrixAutoUpdate = false;
  meshObj.updateMatrix();
  meshObj.userData.rank = rank;
  scene.add(meshObj);
  return {
    mesh: meshObj,
    dirty: false,
    rebuild(chunks, getter) {
      let total = 0;
      for (const c of chunks) { const p = getter(c); if (p) total += p.n; }
      if (!total) { geo.instanceCount = 0; meshObj.visible = false; this.dirty = false; return; }
      if (total > cap) {
        while (cap < total) cap *= 2;
        trArr = new Float32Array(cap * 4); rotArr = new Float32Array(cap * 2);
        trAttr = new THREE.InstancedBufferAttribute(trArr, 4).setUsage(THREE.DynamicDrawUsage);
        rotAttr = new THREE.InstancedBufferAttribute(rotArr, 2).setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('iTransform', trAttr);
        geo.setAttribute('iRot', rotAttr);
      }
      let off = 0;
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      const br = bs.radius, bcy = bs.center.y;
      for (const c of chunks) {
        const p = getter(c);
        if (!p) continue;
        trArr.set(p.tr, off * 4);
        rotArr.set(p.rot, off * 2);
        const ptr = p.tr;
        for (let i = 0; i < p.n; i++) {
          const x = ptr[i * 4], y = ptr[i * 4 + 1], z = ptr[i * 4 + 2], s = ptr[i * 4 + 3];
          const r = br * s, sy = y + bcy * s;
          if (x - r < minX) minX = x - r; if (x + r > maxX) maxX = x + r;
          if (sy - r < minY) minY = sy - r; if (sy + r > maxY) maxY = sy + r;
          if (z - r < minZ) minZ = z - r; if (z + r > maxZ) maxZ = z + r;
        }
        off += p.n;
      }
      geo.instanceCount = total;
      trAttr.clearUpdateRanges(); trAttr.addUpdateRange(0, total * 4); trAttr.needsUpdate = true;
      rotAttr.clearUpdateRanges(); rotAttr.addUpdateRange(0, total * 2); rotAttr.needsUpdate = true;
      const mx = (minX + maxX) * 0.5, my = (minY + maxY) * 0.5, mz = (minZ + maxZ) * 0.5;
      geo.boundingSphere.center.set(mx, my, mz);
      geo.boundingSphere.radius = Math.hypot(maxX - mx, maxY - my, maxZ - mz);
      meshObj.visible = true;
      this.dirty = false;
    },
  };
}

export const waterTime = { value: 0 };
export function tickWater(t) { waterTime.value = t; }

// All terrain chunks share one 2D atlas and one merged BufferGeometry; chunk landmarks,
// bridge planks, water planes, and grass tufts each render in a single global instanced draw call.
export function addBiomes(scene, label, world, art, renderer) {
  const live = new Map(), prototypes = {}, distantPrototypes = {};
  const shade = instancedLambert({ vertexColors: true });

  for (const id of ['woods', 'salt', 'ridge', 'bog']) {
    const glbMesh = art?.models?.landmarks?.getObjectByName(id);
    if (glbMesh?.geometry) {
      prototypes[id] = glbMesh.geometry;
    } else {
      const parts = fallbackLandmark(id).children;
      prototypes[id] = combineParts(parts);
      parts.forEach(p => { p.geometry.dispose(); p.material.dispose(); });
    }
    distantPrototypes[id] = distantLandmark(id);
  }

  // Single 2D atlas holding color+road and biome splat weights for up to 144 live chunks.
  const colorAtlasData = new Uint8Array(ATLAS_DIM * ATLAS_DIM * 4);
  const splatAtlasData = new Uint8Array(ATLAS_DIM * ATLAS_DIM * 4);
  const colorAtlas = new THREE.DataTexture(colorAtlasData, ATLAS_DIM, ATLAS_DIM, THREE.RGBAFormat);
  colorAtlas.flipY = false;
  colorAtlas.minFilter = colorAtlas.magFilter = THREE.LinearFilter;
  colorAtlas.generateMipmaps = false;
  const splatAtlas = new THREE.DataTexture(splatAtlasData, ATLAS_DIM, ATLAS_DIM, THREE.RGBAFormat);
  splatAtlas.flipY = false;
  splatAtlas.minFilter = splatAtlas.magFilter = THREE.LinearFilter;
  splatAtlas.generateMipmaps = false;
  const slotCData = new Uint8Array(SLOT_SIZE * SLOT_SIZE * 4);
  const slotSData = new Uint8Array(SLOT_SIZE * SLOT_SIZE * 4);
  const slotCTex = new THREE.DataTexture(slotCData, SLOT_SIZE, SLOT_SIZE, THREE.RGBAFormat);
  slotCTex.flipY = false; slotCTex.generateMipmaps = false;
  const slotSTex = new THREE.DataTexture(slotSData, SLOT_SIZE, SLOT_SIZE, THREE.RGBAFormat);
  slotSTex.flipY = false; slotSTex.generateMipmaps = false;
  const slotCopyPos = new THREE.Vector2();
  let atlasUploaded = false;
  const freeSlots = Array.from({ length: ATLAS_SIDE * ATLAS_SIDE }, (_, i) => ATLAS_SIDE * ATLAS_SIDE - 1 - i);
  const useNodeTerrain = art?.tex?.grass && art?.tex?.road && art?.tex?.forest && art?.tex?.sand && art?.tex?.rock && art?.tex?.bog;
  const terrainMat = useNodeTerrain
    ? terrainMaterial(art.tex, colorAtlas, splatAtlas)
    : new THREE.MeshLambertMaterial({ map: colorAtlas });

  // Single merged terrain mesh for all loaded chunks, rebased on a 256m grid for float32 precision.
  let tVertCap = 16384, tIdxCap = 98304;
  let tPos = new Float32Array(tVertCap * 3), tNorm = new Float32Array(tVertCap * 3), tUv = new Float32Array(tVertCap * 2);
  let tIdx = new Uint32Array(tIdxCap);
  let tPosAttr = new THREE.BufferAttribute(tPos, 3).setUsage(THREE.DynamicDrawUsage);
  let tNormAttr = new THREE.BufferAttribute(tNorm, 3).setUsage(THREE.DynamicDrawUsage);
  let tUvAttr = new THREE.BufferAttribute(tUv, 2).setUsage(THREE.DynamicDrawUsage);
  let tIdxAttr = new THREE.BufferAttribute(tIdx, 1).setUsage(THREE.DynamicDrawUsage);
  const terrainGeo = new THREE.BufferGeometry();
  terrainGeo.setAttribute('position', tPosAttr);
  terrainGeo.setAttribute('normal', tNormAttr);
  terrainGeo.setAttribute('uv', tUvAttr);
  terrainGeo.setIndex(tIdxAttr);
  terrainGeo.setDrawRange(0, 0);
  terrainGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.visible = false;
  terrainMesh.matrixAutoUpdate = false;
  terrainMesh.userData.rank = 0;
  scene.add(terrainMesh);
  let terrainOriginX = 0, terrainOriginZ = 0, terrainDirty = false, atlasDirty = false;

  function rebuildTerrain(visibleChunks) {
    let totalV = 0, totalI = 0;
    for (const c of visibleChunks) { totalV += c.ground.verts; totalI += c.ground.indices.length; }
    if (!totalI) { terrainGeo.setDrawRange(0, 0); terrainMesh.visible = false; terrainDirty = false; return; }
    if (totalV > tVertCap) {
      while (tVertCap < totalV) tVertCap *= 2;
      tPos = new Float32Array(tVertCap * 3); tNorm = new Float32Array(tVertCap * 3); tUv = new Float32Array(tVertCap * 2);
      tPosAttr = new THREE.BufferAttribute(tPos, 3).setUsage(THREE.DynamicDrawUsage);
      tNormAttr = new THREE.BufferAttribute(tNorm, 3).setUsage(THREE.DynamicDrawUsage);
      tUvAttr = new THREE.BufferAttribute(tUv, 2).setUsage(THREE.DynamicDrawUsage);
      terrainGeo.setAttribute('position', tPosAttr);
      terrainGeo.setAttribute('normal', tNormAttr);
      terrainGeo.setAttribute('uv', tUvAttr);
    }
    if (totalI > tIdxCap) {
      while (tIdxCap < totalI) tIdxCap *= 2;
      tIdx = new Uint32Array(tIdxCap);
      tIdxAttr = new THREE.BufferAttribute(tIdx, 1).setUsage(THREE.DynamicDrawUsage);
      terrainGeo.setIndex(tIdxAttr);
    }
    let vOff = 0, iOff = 0;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const c of visibleChunks) {
      const gd = c.ground, dx = c.x0 - terrainOriginX, dz = c.z0 - terrainOriginZ;
      const srcPos = gd.xyz, nVerts = gd.verts;
      for (let i = 0, dst = vOff * 3; i < nVerts * 3; i += 3, dst += 3) {
        tPos[dst] = srcPos[i] + dx;
        tPos[dst + 1] = srcPos[i + 1];
        tPos[dst + 2] = srcPos[i + 2] + dz;
      }
      tNorm.set(gd.norms, vOff * 3);
      tUv.set(gd.uv, vOff * 2);
      const srcIdx = gd.indices, nIdx = srcIdx.length;
      for (let i = 0; i < nIdx; i++) tIdx[iOff + i] = srcIdx[i] + vOff;
      if (dx < minX) minX = dx; if (dx + CHUNK > maxX) maxX = dx + CHUNK;
      if (gd.minY < minY) minY = gd.minY; if (gd.maxY > maxY) maxY = gd.maxY;
      if (dz < minZ) minZ = dz; if (dz + CHUNK > maxZ) maxZ = dz + CHUNK;
      vOff += nVerts; iOff += nIdx;
    }
    tPosAttr.clearUpdateRanges(); tPosAttr.addUpdateRange(0, totalV * 3); tPosAttr.needsUpdate = true;
    tNormAttr.clearUpdateRanges(); tNormAttr.addUpdateRange(0, totalV * 3); tNormAttr.needsUpdate = true;
    tUvAttr.clearUpdateRanges(); tUvAttr.addUpdateRange(0, totalV * 2); tUvAttr.needsUpdate = true;
    tIdxAttr.clearUpdateRanges(); tIdxAttr.addUpdateRange(0, totalI); tIdxAttr.needsUpdate = true;
    terrainGeo.setDrawRange(0, totalI);
    const mx = (minX + maxX) * 0.5, my = (minY + maxY) * 0.5, mz = (minZ + maxZ) * 0.5;
    terrainGeo.boundingSphere.center.set(mx, my, mz);
    terrainGeo.boundingSphere.radius = Math.hypot(maxX - mx, maxY - my, maxZ - mz);
    terrainMesh.position.set(terrainOriginX, 0, terrainOriginZ);
    terrainMesh.updateMatrix();
    terrainMesh.updateMatrixWorld(true);
    terrainMesh.visible = true;
    terrainDirty = false;
  }

  // Global instanced pools for close/distant landmarks, bridge planks, grass tufts, and water.
  const landmarkIds = Object.keys(prototypes);
  const landmarkPools = {}, distantPools = {};
  for (const id of landmarkIds) {
    landmarkPools[id] = makeInstancedPool(prototypes[id], shade, 2, scene, 128);
    distantPools[id] = makeInstancedPool(distantPrototypes[id], shade, 2, scene, 128);
  }

  const plank = new THREE.BoxGeometry(CELL + .02, .22, CELL + .02);
  const woodOpts = art?.tex?.woodFence ? { map: art.tex.woodFence, color: '#e6d4bc' } : { color: '#8a5a35' };
  const wood = lambertMaterial(woodOpts);
  const deckWood = instancedLambert(woodOpts);
  const plankPool = makeInstancedPool(plank, deckWood, 1, scene, 64);

  const signPillar = new THREE.CylinderGeometry(.14, .18, 2.0, 7); signPillar.translate(0, 1.0, 0);
  const signBoard = new THREE.BoxGeometry(1.1, .52, .12); signBoard.translate(0, 1.72, 0);
  const signPostGeo = mergeGeometries([signPillar, signBoard]);
  signPillar.dispose(); signBoard.dispose();

  const grassCull = { value: new THREE.Vector3(0, 0, 400) };
  const tuft = makeGrassTuftGeo();
  const green = instancedLambert({ vertexColors: true, side: THREE.DoubleSide, keepFrontNormal: true, grassCull });
  const grassPool = makeInstancedPool(tuft, green, 5, scene, 512);

  // Single instanced draw call for all chunk water planes.
  const oceanProto = new THREE.PlaneGeometry(CHUNK, CHUNK);
  oceanProto.rotateX(-Math.PI / 2);
  const oceanGeo = new THREE.InstancedBufferGeometry();
  oceanGeo.index = oceanProto.index;
  for (const [k, a] of Object.entries(oceanProto.attributes)) oceanGeo.setAttribute(k, a);
  let wCap = 64, wArr = new Float32Array(wCap * 3);
  let wAttr = new THREE.InstancedBufferAttribute(wArr, 3).setUsage(THREE.DynamicDrawUsage);
  oceanGeo.setAttribute('iOffset', wAttr);
  oceanGeo.instanceCount = 0;
  oceanGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
  const oceanMat = waterMaterial(art?.tex?.water, waterTime, true);
  const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
  oceanMesh.visible = false;
  oceanMesh.matrixAutoUpdate = false;
  oceanMesh.updateMatrix();
  oceanMesh.userData.rank = 0;
  scene.add(oceanMesh);
  let waterDirty = false;

  function rebuildWater(visibleChunks) {
    let count = 0;
    for (const c of visibleChunks) if (c.hasWater) count++;
    if (!count) { oceanGeo.instanceCount = 0; oceanMesh.visible = false; waterDirty = false; return; }
    if (count > wCap) {
      while (wCap < count) wCap *= 2;
      wArr = new Float32Array(wCap * 3);
      wAttr = new THREE.InstancedBufferAttribute(wArr, 3).setUsage(THREE.DynamicDrawUsage);
      oceanGeo.setAttribute('iOffset', wAttr);
    }
    let idx = 0;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const c of visibleChunks) {
      if (!c.hasWater) continue;
      const wx = c.x0 + CHUNK / 2, wz = c.z0 + CHUNK / 2;
      wArr[idx * 3] = wx; wArr[idx * 3 + 1] = -0.10; wArr[idx * 3 + 2] = wz;
      if (c.x0 < minX) minX = c.x0; if (c.x0 + CHUNK > maxX) maxX = c.x0 + CHUNK;
      if (c.z0 < minZ) minZ = c.z0; if (c.z0 + CHUNK > maxZ) maxZ = c.z0 + CHUNK;
      idx++;
    }
    oceanGeo.instanceCount = count;
    wAttr.clearUpdateRanges(); wAttr.addUpdateRange(0, count * 3); wAttr.needsUpdate = true;
    const mx = (minX + maxX) * 0.5, mz = (minZ + maxZ) * 0.5;
    oceanGeo.boundingSphere.center.set(mx, -0.10, mz);
    oceanGeo.boundingSphere.radius = Math.hypot(maxX - mx, 1, maxZ - mz);
    oceanMesh.visible = true;
    waterDirty = false;
  }

  function build(ch, lod, changes, closed, version) {
    const group = new THREE.Group();
    const dispose = [];
    const nb = neighborsOf(world, ch);
    const slotId = freeSlots.pop();
    const sx = (slotId % ATLAS_SIDE) * SLOT_SIZE, sy = Math.floor(slotId / ATLAS_SIDE) * SLOT_SIZE;
    if (atlasUploaded && renderer?.copyTextureToTexture) {
      fillChunkSlot(ch, nb, changes, closed, slotCData, slotSData, SLOT_SIZE, 0, 0);
      slotCopyPos.set(sx, sy);
      renderer.copyTextureToTexture(slotCTex, colorAtlas, null, slotCopyPos);
      renderer.copyTextureToTexture(slotSTex, splatAtlas, null, slotCopyPos);
    } else {
      fillChunkSlot(ch, nb, changes, closed, colorAtlasData, splatAtlasData, ATLAS_DIM, sx, sy);
      atlasDirty = true;
    }

    const x0 = ch.cx * CHUNK, z0 = ch.cz * CHUNK;
    const ground = groundData(ch, 1 << lod, nb, slotId);
    terrainDirty = true;

    const deckSpots = [], hasClosed = closed.size > 0;
    for (let i = 0; i < N * N; i++) {
      if (ch.road[i] && ch.ch[i] < 0) {
        const x = x0 + (i % N + .5) * CELL, z = z0 + (Math.floor(i / N) + .5) * CELL;
        if (!hasClosed || !closed.has(world.cellOf(x, z))) deckSpots.push([x, .15, z, 1, 0]);
      }
    }
    const planks = packSpots(deckSpots);
    if (planks) plankPool.dirty = true;

    const hasWater = ch.ch.some(h => h < 0) || ch.pool.some(Boolean);
    if (hasWater) waterDirty = true;

    // trees and rocks stand as far as the ground does, so they fade in with the fog instead of popping
    const landmarks = {};
    for (const id of landmarkIds) {
      const spots = ch.objects.filter(s => s.zone === id).map(p => [p.x, world.groundY(p.x, p.z) - .06, p.z, p.size, p.x]);
      const packed = packSpots(spots);
      if (packed) {
        landmarks[id] = packed;
        (lod >= 2 ? distantPools[id] : landmarkPools[id]).dirty = true;
      }
    }

    let grassBuilt = false, grassData = null;
    const siteGroups = new Map();
    const entry = {
      lod,
      version,
      x0,
      z0,
      inView: true,
      slotId,
      ground,
      planks,
      hasWater,
      landmarks,
      grass: null,
      setLod(nextLod) {
        if (entry.lod === nextLod) return;
        const wasDistant = entry.lod >= 2, nowDistant = nextLod >= 2;
        entry.lod = nextLod;
        entry.ground = groundData(ch, 1 << nextLod, neighborsOf(world, ch), slotId);
        terrainDirty = true;
        if (wasDistant !== nowDistant) {
          for (const id of landmarkIds) if (landmarks[id]) { landmarkPools[id].dirty = true; distantPools[id].dirty = true; }
        }
        syncLod(nextLod);
      },
      remove() {
        scene.remove(group);
        dispose.forEach(fn => fn());
        freeSlots.push(slotId);
        terrainDirty = true;
        if (planks) plankPool.dirty = true;
        if (hasWater) waterDirty = true;
        for (const id of landmarkIds) if (landmarks[id]) (entry.lod >= 2 ? distantPools[id] : landmarkPools[id]).dirty = true;
        if (entry.grass) grassPool.dirty = true;
      },
    };

    function syncLod(level) {
      if (level === 0) {
        if (!grassBuilt) {
          grassBuilt = true;
          const spots = [];
          for (let i = 0; i < N * N; i++) {
            const bIdx = ch.biome[i];
            if (!ch.walk[i] || ch.road[i] || bIdx > 2) continue;
            const lx = i % N, lz = Math.floor(i / N);
            const x = x0 + (lx + .5) * CELL, z = z0 + (lz + .5) * CELL;
            if (hash(x, z) < .24 && !scorched(changes, x, z)) {
              spots.push([x, world.groundY(x, z) - .02, z, .72 + hash(z, x) * .68, hash(x * 3, z * 7) * Math.PI * 2]);
            }
          }
          grassData = packSpots(spots);
        }
        if (entry.grass !== grassData) { entry.grass = grassData; if (grassData) grassPool.dirty = true; }
      } else if (entry.grass) {
        entry.grass = null;
        grassPool.dirty = true;
      }

      for (const s of ch.sites) {
        if (s.memorial) continue;
        const show = s.guide ? level === 0 : level <= 1;
        let sg = siteGroups.get(s);
        if (show && !sg) {
          sg = new THREE.Group();
          const y = world.groundY(s.x, s.z);
          let post;
          if (s.guide) {
            post = guideMesh(THREE, art);
            post.position.set(s.x, y, s.z);
          } else {
            post = new THREE.Mesh(signPostGeo, wood);
            post.position.set(s.x, y, s.z);
            post.matrixAutoUpdate = false;
            post.updateMatrix();
          }
          sg.add(post);
          const sign = new THREE.Sprite(new THREE.SpriteMaterial({ map: label(s.guide ? guideName(s) : s.name, BIOMES.find(b => b.id === s.biome).ground) }));
          sign.position.set(s.x, y + (s.guide ? 2.7 : 3.0), s.z);
          sign.scale.set(4.6, 1.65, 1);
          sign.matrixAutoUpdate = false;
          sign.updateMatrix();
          sg.add(sign);
          dispose.push(() => { sign.material.map.dispose(); sign.material.dispose(); });
          group.add(sg);
          sg.updateMatrixWorld(true);
          siteGroups.set(s, sg);
        }
        if (sg) sg.visible = show;
      }
    }

    if (ch.sites.length) { scene.add(group); group.updateMatrixWorld(true); }
    syncLod(lod);
    return entry;
  }

  // Refined Steller's sea cow stone memorial plaque
  const sc = world.seaCow;
  const plaque = new THREE.Group();
  const stoneM = lambertMaterial({ color: '#8f877b' });
  const baseStone = new THREE.Mesh(new THREE.BoxGeometry(1.1, .35, .9), stoneM); baseStone.position.y = .175;
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(.65, 2.0, .52), stoneM); plinth.position.y = 1.25;
  plaque.add(new THREE.Mesh(combineParts([baseStone, plinth]), lambertMaterial({ vertexColors: true })));
  baseStone.geometry.dispose(); plinth.geometry.dispose(); stoneM.dispose();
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
  plaque.traverse(o => { o.matrixAutoUpdate = false; o.updateMatrix(); });
  scene.add(plaque);

  let prevCx8 = Infinity, prevCz8 = Infinity, prevRange = -1, prevDetail = -1, prevVersion = -1, queueDone = false;
  let lastCullX = Infinity, lastCullZ = Infinity, lastCullYaw = Infinity, lastCullPitch = Infinity, lastCullRange = -1;
  const cullSphere = new THREE.Sphere(new THREE.Vector3(), 52);
  const visibleChunks = [];
  return (x, z, range, detail, changes, closed, version, frustum, camYaw = NaN, camPitch = NaN) => {
    const gr = detail === 0 ? 9 : 20;
    grassCull.value.set(x, z, gr * gr);
    const ox = Math.round(x / 256) * 256, oz = Math.round(z / 256) * 256;
    if (ox !== terrainOriginX || oz !== terrainOriginZ) {
      terrainOriginX = ox; terrainOriginZ = oz; terrainDirty = true;
    }

    const cx8 = Math.floor(x / 8), cz8 = Math.floor(z / 8);
    if (!queueDone || cx8 !== prevCx8 || cz8 !== prevCz8 || range !== prevRange || detail !== prevDetail || version !== prevVersion) {
      queueDone = false;
      prevCx8 = cx8; prevCz8 = cz8; prevRange = range; prevDetail = detail; prevVersion = version;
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
      const budgetEnd = performance.now() + 4;
      let built = 0;
      for (const { cx, cz, id, level } of queue) {
        const cur = live.get(id);
        if (cur && cur.version === version) {
          cur.setLod(level);
        } else {
          cur?.remove();
          live.set(id, build(world.chunk(cx, cz), level, changes, closed, version));
        }
        built++;
        if (built >= 3 || performance.now() >= budgetEnd) break;
      }
      if (built >= queue.length) queueDone = true;
    }

    // Frustum-cull loaded chunks only when the camera moved/turned or chunk set changed.
    const camMoved = Math.abs(x - lastCullX) > 0.1 || Math.abs(z - lastCullZ) > 0.1 ||
      Math.abs(camYaw - lastCullYaw) > 0.002 || Math.abs(camPitch - lastCullPitch) > 0.002 || range !== lastCullRange;
    if (camMoved || terrainDirty || waterDirty || plankPool.dirty || grassPool.dirty ||
        landmarkIds.some(id => landmarkPools[id].dirty || distantPools[id].dirty)) {
      lastCullX = x; lastCullZ = z; lastCullYaw = camYaw; lastCullPitch = camPitch; lastCullRange = range;
      let visChanged = false;
      visibleChunks.length = 0;
      const sx = scene.position.x, sz = scene.position.z;
      for (const c of live.values()) {
        let vis = true;
        if (frustum) {
          cullSphere.center.set(c.x0 + CHUNK * 0.5 + sx, 4, c.z0 + CHUNK * 0.5 + sz);
          vis = frustum.intersectsSphere(cullSphere);
        }
        if (vis !== c.inView) { c.inView = vis; visChanged = true; }
        if (vis) visibleChunks.push(c);
      }
      if (visChanged) {
        terrainDirty = true;
        waterDirty = true;
        plankPool.dirty = true;
        grassPool.dirty = true;
        for (const id of landmarkIds) { landmarkPools[id].dirty = true; distantPools[id].dirty = true; }
      }
    }

    if (atlasDirty) {
      colorAtlas.needsUpdate = true;
      splatAtlas.needsUpdate = true;
      if (renderer?.initTexture && !atlasUploaded) {
        renderer.initTexture(colorAtlas);
        renderer.initTexture(splatAtlas);
        atlasUploaded = true;
      }
      atlasDirty = false;
    }
    if (terrainDirty) {
      // Front-to-back chunk order maximizes hardware early-Z rejection on overlapping hills.
      visibleChunks.sort((a, b) => {
        const dax = a.x0 + 32 - x, daz = a.z0 + 32 - z;
        const dbx = b.x0 + 32 - x, dbz = b.z0 + 32 - z;
        return (dax * dax + daz * daz) - (dbx * dbx + dbz * dbz);
      });
      rebuildTerrain(visibleChunks);
    }
    if (waterDirty) rebuildWater(visibleChunks);
    if (plankPool.dirty) plankPool.rebuild(visibleChunks, c => c.planks);
    if (grassPool.dirty) grassPool.rebuild(visibleChunks, c => c.grass);
    for (const id of landmarkIds) {
      if (landmarkPools[id].dirty) landmarkPools[id].rebuild(visibleChunks, c => c.lod < 2 ? c.landmarks[id] : null);
      if (distantPools[id].dirty) distantPools[id].rebuild(visibleChunks, c => c.lod >= 2 ? c.landmarks[id] : null);
    }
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
  const kelpMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
  const kelpGeos = new Map();
  for (const k of kelpOf(world)) {
    let geo = kelpGeos.get(k.h);
    if (!geo) {
      const s = new THREE.Mesh(new THREE.CylinderGeometry(.06, .1, k.h + 1.2, 5), stalk); s.position.y = (k.h + 1.2) / 2;
      const parts = [s];
      for (let i = 0; i < 3; i++) {
        const b = new THREE.Mesh(new THREE.PlaneGeometry(.35, 1.1), blade);
        b.position.set(0, k.h + .6 - i * .5, 0); b.rotation.set(.5, i * 2.1, .4); parts.push(b);
      }
      geo = combineParts(parts);
      parts.forEach(p => p.geometry.dispose());
      kelpGeos.set(k.h, geo);
    }
    const f = new THREE.Mesh(geo, kelpMat); f.position.set(k.x, -1.2, k.z); f.userData.phase = k.phase;
    fronds.push(f); pool.add(f);
  }
  stalk.dispose(); blade.dispose();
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
