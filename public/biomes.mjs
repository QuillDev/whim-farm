import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cuteCowMaterial } from './sim/cow-material.mjs';
import { conifer, daisies, fireweed } from './foliage.mjs';
import { scorched } from './chunk-changes.mjs';
import { guideMesh, guideName } from './trail-guide.mjs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BIOMES, CELL, CHUNK, N, heightY } from './world.mjs';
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
export const foodColor = zone => zone.startsWith('storm-') ? '#ffe270' : zone.startsWith('wagon:') ? '#e3c15a' : styles[zone].food;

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
  if (id === 'salt') {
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
  if (id === 'bog') {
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
  const rootC = new THREE.Color('#397342'), midC = new THREE.Color('#76ba45'), tipC = new THREE.Color('#d7e861');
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

// Linear RGB bytes, indexed by the material ids the ground atlas stores.
const GROUND_BY_BIOME = [
  [47, 111, 24],   // pasture
  [81, 134, 29],   // clover meadow
  [25, 73, 36],    // forest floor
  [65, 52, 74],    // plum-grey bog
  [184, 163, 132], // salt flats
  [156, 181, 197], // alpine snow and granite
  [159, 128, 75],  // coastal sand
];

const RIVERBED = [45, 82, 78];
const BRIDGE_DECK = [90, 58, 36];
const TRAIL = [156, 119, 74];
const RIVER = 7, DECK = 8, PATH = 9;
const GROUND_PALETTE = [...GROUND_BY_BIOME, RIVERBED, BRIDGE_DECK, TRAIL];

// Ground atlas: TEX texels per 2 m cell, one padded cell around each chunk slot.
const TEX = 2;
const ATLAS_SIDE = 16; // 256 chunk slots (1088x1088 RGBA = 4.7 MB)
const SLOT_SIZE = N + 2;
const SLOT_TEX = SLOT_SIZE * TEX;
const ATLAS_DIM = ATLAS_SIDE * SLOT_TEX;

// Biome borders are hard, rounded contours between solid fills, baked once per chunk.
// Each cell has one material (biome, riverbed, deck or trail; specks of one or two cells
// are voted away, water and roads keep their exact cells). A quadratic B-spline of each
// material's cells gives a smooth coverage field; the material with the most coverage owns
// each point. Every texel stores the two materials that meet near it (R, G, lower id first;
// R bit 7 flags a junction where neighbouring texels name another pair),
// burn scar strength (B) and coverage(R) - coverage(G) (A). The shader reads the ids from
// the nearest texel and the filtered A channel, so the border runs where A crosses zero,
// antialiased over one pixel. Interior texels borrow a neighbour's pair so the filtered
// value keeps its sign up to the line.
const TENT = [1, 2, 3, 2, 1];
const CELL_LO = -3, CELLS = N + 6;           // spline cells, relative to the chunk's first cell
const RAW_LO = CELL_LO - 2, RAWS = CELLS + 4; // plus the despeckle vote's reach
const MARGIN = 3, GRID = SLOT_TEX + 2 * MARGIN;
const FLAG = SLOT_TEX + 2;
const finalA = new Int8Array(FLAG * FLAG), finalB = new Int8Array(FLAG * FLAG), finalD = new Float32Array(FLAG * FLAG);
const raw = new Uint8Array(RAWS * RAWS), cells = new Uint8Array(CELLS * CELLS);
const votes = new Float32Array(GROUND_BY_BIOME.length);
const pairA = new Int8Array(GRID * GRID), pairB = new Int8Array(GRID * GRID);
const edge = new Float32Array(GRID * GRID), owner = new Int8Array(GRID * GRID);
const mats = new Int8Array(9), weights = new Float32Array(9);

function fillChunkSlot(ch, nb, changes, closed, dst, rowStride, sx, sy) {
  const baseCellX = ch.cx * N, baseCellZ = ch.cz * N;
  const x0 = ch.cx * CHUNK, z0 = ch.cz * CHUNK;
  const hasClosed = closed.size > 0;

  const burns = changes.burns.length
    ? changes.burns.filter(b =>
        Math.abs(b.x - x0 - CHUNK / 2) <= CHUNK / 2 + b.radius + CELL * 3 &&
        Math.abs(b.z - z0 - CHUNK / 2) <= CHUNK / 2 + b.radius + CELL * 3)
    : [];

  for (let ry = 0; ry < RAWS; ry++) {
    const gz = baseCellZ + RAW_LO + ry, ncz = Math.floor(gz / N);
    for (let rx = 0; rx < RAWS; rx++) {
      const gx = baseCellX + RAW_LO + rx, ncx = Math.floor(gx / N);
      const c = nb[(ncz - ch.cz + 1) * 3 + ncx - ch.cx + 1];
      const ci = (gz - ncz * N) * N + gx - ncx * N, e = c.ch[ci];
      const isRoad = c.road[ci] && !(hasClosed && e < 0 && closed.has(`${gx}:${gz}`));
      raw[ry * RAWS + rx] = c.pool[ci] || (e < 0 && !isRoad) ? RIVER : isRoad ? (e < 0 ? DECK : PATH) : c.biome[ci];
    }
  }
  for (let fy = 0; fy < CELLS; fy++) for (let fx = 0; fx < CELLS; fx++) {
    const own = raw[(fy + 2) * RAWS + fx + 2];
    if (own >= RIVER) { cells[fy * CELLS + fx] = own; continue; }
    votes.fill(0);
    for (let dy = 0; dy < 5; dy++) for (let dx = 0; dx < 5; dx++) {
      const m = raw[(fy + dy) * RAWS + fx + dx];
      if (m < RIVER) votes[m] += TENT[dy] * TENT[dx];
    }
    let best = own;
    for (let m = 0; m < votes.length; m++) if (votes[m] > votes[best]) best = m;
    cells[fy * CELLS + fx] = best;
  }

  // Coverage at every texel centre, with a margin so neighbours can lend their pair.
  const wx = [0, 0, 0], wz = [0, 0, 0];
  for (let gy = 0; gy < GRID; gy++) {
    const tz = (gy - MARGIN + 0.5) / TEX - 1 - 0.5, iz = Math.round(tz), fz = tz - iz;
    wz[0] = 0.5 * (0.5 - fz) ** 2; wz[1] = 0.75 - fz * fz; wz[2] = 0.5 * (0.5 + fz) ** 2;
    for (let gx = 0; gx < GRID; gx++) {
      const tx = (gx - MARGIN + 0.5) / TEX - 1 - 0.5, ix = Math.round(tx), fx = tx - ix;
      wx[0] = 0.5 * (0.5 - fx) ** 2; wx[1] = 0.75 - fx * fx; wx[2] = 0.5 * (0.5 + fx) ** 2;
      let kinds = 0;
      for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) {
        const m = cells[(iz + dy - 1 - CELL_LO) * CELLS + ix + dx - 1 - CELL_LO], w = wz[dy] * wx[dx];
        let k = 0;
        while (k < kinds && mats[k] !== m) k++;
        if (k === kinds) { mats[kinds] = m; weights[kinds++] = 0; }
        weights[k] += w;
      }
      let b1 = 0, b2 = -1;
      for (let k = 1; k < kinds; k++) {
        if (weights[k] > weights[b1]) { b2 = b1; b1 = k; }
        else if (b2 < 0 || weights[k] > weights[b2]) b2 = k;
      }
      const i = gy * GRID + gx;
      owner[i] = mats[b1];
      if (b2 < 0) { pairA[i] = pairB[i] = -1; edge[i] = 1; continue; }
      const lo = mats[b1] < mats[b2] ? b1 : b2, hi = lo === b1 ? b2 : b1;
      pairA[i] = mats[lo]; pairB[i] = mats[hi]; edge[i] = weights[lo] - weights[hi];
    }
  }
  // Final pair for every slot texel and a one-texel ring around it.
  for (let fy = 0; fy < FLAG; fy++) for (let fx = 0; fx < FLAG; fx++) {
    const gy = fy - 1 + MARGIN, gx = fx - 1 + MARGIN, i = gy * GRID + gx, m = owner[i];
    let A = pairA[i], B = pairB[i], d = edge[i];
    if (A < 0) {
      // A one-material texel takes the nearest neighbouring pair that includes it.
      A = B = m; d = 1;
      search: for (let r = 1; r <= 2; r++) for (let oy = -r; oy <= r; oy++) for (let ox = -r; ox <= r; ox++) {
        const j = (gy + oy) * GRID + gx + ox, pa = pairA[j];
        if (pa < 0 || (pa !== m && pairB[j] !== m)) continue;
        A = pa; B = pairB[j]; d = m === pa ? 1 : -1;
        break search;
      }
    }
    const k = fy * FLAG + fx;
    finalA[k] = A; finalB[k] = B; finalD[k] = d;
  }
  for (let ty = 0; ty < SLOT_TEX; ty++) {
    const wzp = z0 + ((ty + 0.5) / TEX - 1) * CELL;
    const dstRow = (sy + ty) * rowStride + sx;
    for (let tx = 0; tx < SLOT_TEX; tx++) {
      const k = (ty + 1) * FLAG + tx + 1, A = finalA[k], B = finalB[k];
      // Junction flag (R bit 7): a neighbour names another pair, so the shader's 2x2 texel
      // footprint may span two pairs and it has to vote among them.
      let junction = 0;
      for (let oy = -1; oy <= 1 && !junction; oy++) for (let ox = -1; ox <= 1; ox++) {
        const j = k + oy * FLAG + ox;
        if (finalA[j] !== A || finalB[j] !== B) { junction = 128; break; }
      }
      let burn = 0;
      const wxp = x0 + ((tx + 0.5) / TEX - 1) * CELL;
      for (const bn of burns) {
        const dist = Math.hypot(wxp - bn.x, wzp - bn.z);
        if (dist < bn.radius) burn = Math.max(burn, dist < bn.radius - 4 ? 1 : (bn.radius - dist) / 4);
      }
      const p = (dstRow + tx) * 4;
      dst[p] = A | junction; dst[p + 1] = B;
      dst[p + 2] = Math.round(burn * 255);
      dst[p + 3] = Math.round((finalD[k] * 0.5 + 0.5) * 255);
    }
  }
}

const PADDED_N = N + 3;
const paddedY = new Float32Array(PADDED_N * PADDED_N);

function chunkGroundY(ch, x, z) {
  const V = N + 1;
  const fx = x / CELL, fz = z / CELL, a = Math.floor(fx), b = Math.floor(fz);
  const lx = a - ch.cx * N, lz = b - ch.cz * N;
  const ci = lz * N + lx;
  if (ch.road[ci] && ch.ch[ci] < 0) return 0.25;
  const u = fx - a, v = fz - b, vertex = lz * V + lx;
  const y00 = heightY(ch.heights[vertex], a * CELL, b * CELL);
  const y10 = heightY(ch.heights[vertex + 1], (a + 1) * CELL, b * CELL);
  const y01 = heightY(ch.heights[vertex + V], a * CELL, (b + 1) * CELL);
  const y11 = heightY(ch.heights[vertex + V + 1], (a + 1) * CELL, (b + 1) * CELL);
  const top = y00 + (y10 - y00) * u;
  const bot = y01 + (y11 - y01) * u;
  return Math.max(0, top + (bot - top) * v);
}

function groundData(ch, stride, nb, slotId) {
  const n = N / stride, x0 = ch.cx * CHUNK, z0 = ch.cz * CHUNK;
  const S = SLOT_SIZE, row = n + 1;
  const sx = (slotId % ATLAS_SIDE) * SLOT_TEX;
  const sy = Math.floor(slotId / ATLAS_SIDE) * SLOT_TEX;
  const invAtlas = 1 / ATLAS_DIM;
  const topVerts = row * row;
  const totalVerts = topVerts + 8 * row;
  const xyz = new Float32Array(totalVerts * 3);
  const norms = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const indices = new Uint16Array((n * n + 4 * n) * 6);
  const baseGx = ch.cx * N, baseGz = ch.cz * N;
  let vi = 0, ii = 0, minY = Infinity, maxY = -Infinity;

  if (stride === 1) {
    // Precompute the (N+3)x(N+3) height field once so each vertex calls heightY 1x instead of 5x.
    const V = N + 1;
    const chH = ch.heights;
    for (let b = 0; b <= N; b++) {
      const wz = z0 + b * CELL, hRow = b * V, gRow = (b + 1) * PADDED_N + 1;
      for (let a = 0; a <= N; a++) paddedY[gRow + a] = heightY(chH[hRow + a], x0 + a * CELL, wz);
    }
    for (let b = 0; b <= N; b++) {
      const gz = baseGz + b, gRow = (b + 1) * PADDED_N;
      paddedY[gRow] = sampleNbY(nb, ch.cx, ch.cz, baseGx - 1, gz);
      paddedY[gRow + N + 2] = sampleNbY(nb, ch.cx, ch.cz, baseGx + N + 1, gz);
    }
    for (let a = 0; a <= N; a++) {
      const gx = baseGx + a;
      paddedY[a + 1] = sampleNbY(nb, ch.cx, ch.cz, gx, baseGz - 1);
      paddedY[(N + 2) * PADDED_N + a + 1] = sampleNbY(nb, ch.cx, ch.cz, gx, baseGz + N + 1);
    }
    for (let j = 0; j <= n; j++) {
      const vCoord = (sy + TEX * (1 + j)) * invAtlas, bz = j * CELL, gRow = (j + 1) * PADDED_N;
      for (let i = 0; i <= n; i++) {
        const gIdx = gRow + i + 1;
        const y = paddedY[gIdx];
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        const nx = paddedY[gIdx - 1] - paddedY[gIdx + 1];
        const ny = 2 * CELL;
        const nz = paddedY[gIdx - PADDED_N] - paddedY[gIdx + PADDED_N];
        const inv = 1 / Math.hypot(nx, ny, nz);
        const v3 = vi * 3, v2 = vi * 2;
        xyz[v3] = i * CELL; xyz[v3 + 1] = y; xyz[v3 + 2] = bz;
        norms[v3] = nx * inv; norms[v3 + 1] = ny * inv; norms[v3 + 2] = nz * inv;
        uv[v2] = (sx + TEX * (1 + i)) * invAtlas; uv[v2 + 1] = vCoord;
        if (i < n && j < n) {
          indices[ii++] = vi; indices[ii++] = vi + row; indices[ii++] = vi + 1;
          indices[ii++] = vi + 1; indices[ii++] = vi + row; indices[ii++] = vi + row + 1;
        }
        vi++;
      }
    }
  } else {
    const V = N + 1, chH = ch.heights;
    for (let j = 0; j <= n; j++) {
      const b = j * stride, gz = baseGz + b, vCoord = (sy + TEX * (1 + b)) * invAtlas;
      const bz = b * CELL, wz = z0 + bz, hRow = b * V;
      const innerZ = b > 0 && b < N;
      for (let i = 0; i <= n; i++) {
        const a = i * stride, gx = baseGx + a, ax = a * CELL, wx = x0 + ax;
        const y = heightY(chH[hRow + a], wx, wz);
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        const hL = a > 0 ? heightY(chH[hRow + a - 1], wx - CELL, wz) : sampleNbY(nb, ch.cx, ch.cz, gx - 1, gz);
        const hR = a < N ? heightY(chH[hRow + a + 1], wx + CELL, wz) : sampleNbY(nb, ch.cx, ch.cz, gx + 1, gz);
        const hD = innerZ ? heightY(chH[hRow - V + a], wx, wz - CELL) : sampleNbY(nb, ch.cx, ch.cz, gx, gz - 1);
        const hU = innerZ ? heightY(chH[hRow + V + a], wx, wz + CELL) : sampleNbY(nb, ch.cx, ch.cz, gx, gz + 1);
        const nx = hL - hR, ny = 2 * CELL, nz = hD - hU;
        const inv = 1 / Math.hypot(nx, ny, nz);
        const v3 = vi * 3, v2 = vi * 2;
        xyz[v3] = ax; xyz[v3 + 1] = y; xyz[v3 + 2] = bz;
        norms[v3] = nx * inv; norms[v3 + 1] = ny * inv; norms[v3 + 2] = nz * inv;
        uv[v2] = (sx + TEX * (1 + a)) * invAtlas; uv[v2 + 1] = vCoord;
        if (i < n && j < n) {
          indices[ii++] = vi; indices[ii++] = vi + row; indices[ii++] = vi + 1;
          indices[ii++] = vi + 1; indices[ii++] = vi + row; indices[ii++] = vi + row + 1;
        }
        vi++;
      }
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

  for (const [id, snag] of [['woods', false], ['snag', true]]) {
    prototypes[id] = conifer(snag, false);
    distantPrototypes[id] = conifer(snag, true);
  }
  for (const id of ['salt', 'ridge', 'bog']) {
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

  // See fillChunkSlot for the texel layout.
  const colorAtlasData = new Uint8Array(ATLAS_DIM * ATLAS_DIM * 4);
  const colorAtlas = new THREE.DataTexture(colorAtlasData, ATLAS_DIM, ATLAS_DIM, THREE.RGBAFormat);
  colorAtlas.flipY = false;
  colorAtlas.minFilter = colorAtlas.magFilter = THREE.LinearFilter;
  colorAtlas.generateMipmaps = false;
  const slotCData = new Uint8Array(SLOT_TEX * SLOT_TEX * 4);
  const slotCTex = new THREE.DataTexture(slotCData, SLOT_TEX, SLOT_TEX, THREE.RGBAFormat);
  slotCTex.flipY = false; slotCTex.generateMipmaps = false;
  const slotCopyPos = new THREE.Vector2();
  let atlasUploaded = false;
  const freeSlots = Array.from({ length: ATLAS_SIDE * ATLAS_SIDE }, (_, i) => ATLAS_SIDE * ATLAS_SIDE - 1 - i);
  const terrainMat = terrainMaterial(colorAtlas, GROUND_PALETTE);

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
  const woodOpts = { color: '#987655' };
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
  const daisyPool = makeInstancedPool(daisies(), green, 5, scene);
  const grassPool = makeInstancedPool(tuft, green, 5, scene, 512);
  const flowerPool = makeInstancedPool(fireweed(), green, 5, scene);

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
  const oceanMat = waterMaterial(waterTime, true);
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

  let activeBurn = null;

  function build(ch, lod, changes, closed, version) {
    const group = new THREE.Group();
    const dispose = [];
    const nb = neighborsOf(world, ch);
    const slotId = freeSlots.pop();
    const sx = (slotId % ATLAS_SIDE) * SLOT_TEX, sy = Math.floor(slotId / ATLAS_SIDE) * SLOT_TEX;
    if (atlasUploaded && renderer?.copyTextureToTexture) {
      fillChunkSlot(ch, nb, changes, closed, slotCData, SLOT_TEX, 0, 0);
      // WebGPU copies GPU textures; upload the refilled staging slots before each copy.
      if (renderer.backend?.isWebGPUBackend) {
        slotCTex.needsUpdate = true;
      }
      slotCopyPos.set(sx, sy);
      renderer.copyTextureToTexture(slotCTex, colorAtlas, null, slotCopyPos);
    } else {
      fillChunkSlot(ch, nb, changes, closed, colorAtlasData, ATLAS_DIM, sx, sy);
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
    const byKind = {};
    for (const p of ch.objects) {
      const id = p.zone === 'woods' && scorched(changes, p.x, p.z) ? 'snag' : p.zone;
      (byKind[id] ??= []).push([p.x, chunkGroundY(ch, p.x, p.z) - .06, p.z, p.size, p.x]);
    }
    for (const [id, spots] of Object.entries(byKind)) {
      landmarks[id] = packSpots(spots);
      (lod >= 2 ? distantPools[id] : landmarkPools[id]).dirty = true;
    }

    let grassBuilt = false, grassData = null, removed = false;
    const flowerSpots = [];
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
      flowers: null,
      syncFlowers() {
        if (entry.lod !== 0 || !flowerSpots.length) return;
        const growing = activeBurn ? flowerSpots.filter(([x, , z]) =>
          Math.hypot(x - activeBurn.x, z - activeBurn.z) > activeBurn.radius) : flowerSpots;
        entry.flowers = packSpots(growing);
        flowerPool.dirty = true;
      },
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
        if (removed) return;
        removed = true;
        scene.remove(group);
        dispose.forEach(fn => fn());
        if (slotId !== undefined) freeSlots.push(slotId);
        terrainDirty = true;
        if (planks) plankPool.dirty = true;
        if (hasWater) waterDirty = true;
        for (const id of landmarkIds) if (landmarks[id]) (entry.lod >= 2 ? distantPools[id] : landmarkPools[id]).dirty = true;
        if (entry.grass) grassPool.dirty = true;
        if (entry.flowers) flowerPool.dirty = true;
      },
    };

    function syncLod(level) {
      if (level === 0) {
        if (!grassBuilt) {
          grassBuilt = true;
          const spots = [], blooms = [];
          for (let i = 0; i < N * N; i++) {
            const bIdx = ch.biome[i];
            if (!ch.walk[i] || ch.road[i] || bIdx > 2) continue;
            const lx = i % N, lz = Math.floor(i / N);
            const x = x0 + (lx + .5) * CELL, z = z0 + (lz + .5) * CELL;
            const burned = scorched(changes, x, z);
            // Coarse gaps break up the flowers into drifts along the open trail.
            const density = burned ? (hash(Math.floor(x / 6), Math.floor(z / 6)) < .28 ? .10 : .59) : .37;
            if (hash(x, z) >= density) continue;
            const px = x + hash(x, z + 2) * 1.4 - .7, pz = z + hash(x + 2, z) * 1.4 - .7;
            const size = hash(z, x);
            const scale = burned ? .72 + size * .68 : .37 + size * .65;
            if (!burned && bIdx < 2 && hash(z + 7, x) < .23) {
              blooms.push([x, chunkGroundY(ch, x, z), z, .8 + size * .55, x + z]);
            }
            (burned ? flowerSpots : spots).push([px, chunkGroundY(ch, px, pz) - .02, pz, scale, hash(x * 3, z * 7) * Math.PI * 2]);
          }
          grassData = packSpots(spots);
          entry.daisies = packSpots(blooms);
        }
        if (entry.grass !== grassData) { entry.grass = grassData; if (grassData) grassPool.dirty = true; }
        entry.syncFlowers();
      } else {
        if (entry.grass) { entry.grass = null; grassPool.dirty = true; }
        if (entry.flowers) { entry.flowers = null; flowerPool.dirty = true; }
      }

      for (const s of ch.sites) {
        if (s.memorial) continue;
        const show = !s.guide || level <= 1;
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

  const LOD_HOLD = 12;
  const lodAt = d => d < 84 ? 0 : d < 176 ? 1 : 2;
  let prevCx8 = Infinity, prevCz8 = Infinity, prevRange = -1, prevDetail = -1, prevVersion = -1, queueDone = false;
  let lastCullX = Infinity, lastCullZ = Infinity, lastCullYaw = Infinity, lastCullPitch = Infinity, lastCullRange = -1;
  const cullSphere = new THREE.Sphere(new THREE.Vector3(), 52);
  const visibleChunks = [];
  return (x, z, range, detail, changes, closed, version, frustum, camYaw = NaN, camPitch = NaN, burning = null) => {
    // When the fire passes, reveal only the flower batch. Terrain and trees
    // continue to follow the persisted chunk snapshot's version.
    if (activeBurn?.id !== burning?.id) {
      activeBurn = burning;
      for (const c of live.values()) c.syncFlowers();
    }
    grassCull.value.set(x, z, Math.min(72, Math.max(36, range * 0.3)));
    const ox = Math.round(x / 256) * 256, oz = Math.round(z / 256) * 256;
    if (ox !== terrainOriginX || oz !== terrainOriginZ) {
      terrainOriginX = ox; terrainOriginZ = oz; terrainDirty = true;
    }

    const cx8 = Math.floor(x / 8), cz8 = Math.floor(z / 8);
    if (!queueDone || cx8 !== prevCx8 || cz8 !== prevCz8 || range !== prevRange || detail !== prevDetail || version !== prevVersion) {
      queueDone = false;
      prevCx8 = cx8; prevCz8 = cz8; prevRange = range; prevDetail = detail; prevVersion = version;
      const want = new Map(), queue = [];
      const reach = range + LOD_HOLD;
      for (let cz = Math.floor((z - reach) / CHUNK); cz <= Math.floor((z + reach) / CHUNK); cz++) {
        for (let cx = Math.floor((x - reach) / CHUNK); cx <= Math.floor((x + reach) / CHUNK); cx++) {
          const d = Math.hypot(Math.max(0, Math.abs(x - (cx + .5) * CHUNK) - CHUNK / 2), Math.max(0, Math.abs(z - (cz + .5) * CHUNK) - CHUNK / 2));
          const id = `${cx}:${cz}`, cur = live.get(id);
          // A chunk keeps its level and stays loaded until the player is LOD_HOLD past a ring, so walking along one never flickers.
          if (d > (cur ? reach : range)) continue;
          let level = lodAt(d);
          if (cur && lodAt(d - LOD_HOLD) <= cur.lod && cur.lod <= lodAt(d + LOD_HOLD)) level = cur.lod;
          want.set(id, level);
          if (cur?.lod !== level || cur?.version !== version) queue.push({ cx, cz, id, d, level });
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
    if (camMoved || terrainDirty || waterDirty || plankPool.dirty || grassPool.dirty || flowerPool.dirty ||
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
        if (vis !== c.inView) {
          c.inView = vis;
          visChanged = true;
          if (c.hasWater) waterDirty = true;
          if (c.planks) plankPool.dirty = true;
          if (c.grass) grassPool.dirty = true;
          if (c.flowers) flowerPool.dirty = true;
          const pools = c.lod >= 2 ? distantPools : landmarkPools;
          for (const id of landmarkIds) if (c.landmarks[id]) pools[id].dirty = true;
        }
        if (vis) visibleChunks.push(c);
      }
      if (visChanged) terrainDirty = true;
    }

    if (atlasDirty) {
      colorAtlas.needsUpdate = true;
      if (renderer?.initTexture && !atlasUploaded) {
        renderer.initTexture(colorAtlas);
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
    if (flowerPool.dirty) flowerPool.rebuild(visibleChunks, c => c.flowers);
    if (grassPool.dirty) {
      grassPool.rebuild(visibleChunks, c => c.grass);
      daisyPool.rebuild(visibleChunks, c => c.grass && c.daisies);
    }
    for (const id of landmarkIds) {
      if (landmarkPools[id].dirty) landmarkPools[id].rebuild(visibleChunks, c => c.lod < 2 ? c.landmarks[id] : null);
      if (distantPools[id].dirty) distantPools[id].rebuild(visibleChunks, c => c.lod >= 2 ? c.landmarks[id] : null);
    }
    return live.size;
  };
}

// Steller's sea cow, about 9 m long (public/sea-cow.glb, built by art/sea-cow.py), in a kelp pool.
// She rides high, her bark-dark back breaking the surface, beating a slow fluke.
export function makeSeaCow(world) {
  const pool = new THREE.Group(), cow = new THREE.Group(), fronds = [], ripples = [], sc = world.seaCow;
  const waterMat = waterMaterial(waterTime);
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
  let seaCowLoading = false;
  function loadSeaCow() {
    if (seaCowLoading) return;
    seaCowLoading = true;
    new GLTFLoader().load(new URL('./sea-cow.glb', import.meta.url).href, gltf => {
      gltf.scene.traverse(o => {
        if (!o.isMesh) return;
        o.material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
        o.castShadow = true;
      });
      fluke = gltf.scene.getObjectByName('fluke');
      cow.add(gltf.scene);
      cow.updateMatrixWorld(true);
    });
  }
  pool.userData.update = (now, t) => {
    loadSeaCow();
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

const forageMatCache = new Map();
function sharedForageMat(color) {
  const key = color || '#ffffff';
  let mat = forageMatCache.get(key);
  if (!mat) {
    mat = lambertMaterial({ vertexColors: true, color: key });
    forageMatCache.set(key, mat);
  }
  return mat;
}
let sharedFlowerGeo, sharedFlowerMat;

export function createForage(spot, label, art) {
  const group = new THREE.Group(), tint = foodColor(spot.zone);
  const fMod = art?.models?.forage;
  if (spot.zone.startsWith('wagon:')) {
    // Chuck wagon: a little round bale.
    const bale = mesh(new THREE.CylinderGeometry(.42, .42, .6, 12), tint, 0, .42, 0);
    bale.rotation.z = Math.PI / 2;
    group.add(bale);
  } else if (fMod) {
    const part = (name, material) => {
      const src = fMod.getObjectByName(name);
      if (!src?.geometry) return null;
      const m = new THREE.Mesh(src.geometry, material);
      m.userData.sharedGeo = true;
      m.userData.sharedMat = true;
      return m;
    };
    if (spot.zone === 'salt') {
      const c = part('salt_lick', sharedForageMat(tint));
      if (c) group.add(c);
    } else if (spot.zone === 'find') {
      const cluster = part('truffles', cuteCowMaterial());
      const distant = part('truffles_far', cuteCowMaterial());
      if (cluster && distant) {
        const lod = new THREE.LOD();
        lod.autoUpdate = false;
        lod.addLevel(cluster, 0).addLevel(distant, 14, 0.12);
        group.add(lod);
      } else if (cluster) group.add(cluster);
    } else if (spot.zone === 'bog') {
      const st = part('mush_stem', sharedForageMat()), cp = part('mush_cap', sharedForageMat(tint));
      if (st) group.add(st);
      if (cp) group.add(cp);
    } else {
      const lf = part('bush_foliage', sharedForageMat()), fr = part('bush_fruit', sharedForageMat(tint));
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
  if (spot.zone === 'storm-woods') {
    sharedFlowerGeo ||= fireweed();
    sharedFlowerMat ||= lambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const flowers = new THREE.Mesh(sharedFlowerGeo, sharedFlowerMat);
    flowers.userData.sharedGeo = true;
    flowers.userData.sharedMat = true;
    flowers.scale.setScalar(1.7);
    flowers.position.x = .64;
    group.add(flowers);
    group.userData.flowers = flowers;
  }
  const marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: label(spot.name + ' +' + spot.pts, '#fff4d4') }));
  marker.scale.set(3.2, 1.15, 1); marker.position.y = 2.25; group.add(marker);
  group.userData.zone = spot.zone; group.userData.name = spot.name;
  return group;
}
