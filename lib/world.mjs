// Also served as /world.mjs for the static simulator.
// Past the pasture fence the world is generated from the room's seed. The page and the
// score server both run this file, so every cow in a room and the server share one map.
// The generator only uses + - * / sqrt floor and integer hashing, which every JS engine
// computes the same way, so the map is identical in every browser and in node.
export const FENCE = 45;
export const EDGE = 200;
export const CELL = 2;
export const COW_RADIUS = 0.8;
export const SPAWN = { x: 0, z: 14 };
export const BARN = { x: -18, z: -30, w: 14, d: 11, h: 7 };
export const BRUSH_SPOT = { x: BARN.x - 3, z: BARN.z + BARN.d / 2 + 7 };
export const SEA_COW_R = 14;

const rect = (x1, z1, x2, z2) => ({ x1, z1, x2, z2 });
export const gates = [
  { x: -FENCE, z: 0 }, { x: FENCE, z: 0 },
  { x: 0, z: -FENCE }, { x: 0, z: FENCE },
];
export const fences = gates.flatMap(({ x, z }) => {
  const gap = 6;
  if (Math.abs(x) === FENCE) return [rect(x, -FENCE, x, z - gap), rect(x, z + gap, x, FENCE)];
  return [rect(-FENCE, z, x - gap, z), rect(x + gap, z, FENCE, z)];
});
const solids = [...fences, rect(BARN.x - BARN.w / 2, BARN.z - BARN.d / 2, BARN.x + BARN.w / 2, BARN.z + BARN.d / 2)];

export const BIOMES = [
  { id: 'pasture', name: 'Home Pasture', ground: '#8bc96b' },
  { id: 'meadow', name: 'Clover Meadow', ground: '#a9cf6b' },
  { id: 'woods', name: 'Whispering Woods', ground: '#4f8a5f' },
  { id: 'bog', name: 'Mushroom Bog', ground: '#8d7f99' },
  { id: 'salt', name: 'Salt Flats', ground: '#e3cba4' },
  { id: 'ridge', name: 'Snowy Peaks', ground: '#e8f0f3' },
  { id: 'coast', name: 'The Coast', ground: '#eedfae' },
];
export const WATER = { id: 'water', name: 'Open Water', ground: '#3f86a8' };
const B = Object.fromEntries(BIOMES.map((b, i) => [b.id, i]));

export const cleanRoom = r =>
  String(r || 'pasture').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40) || 'pasture';
export function roomSeed(room) {
  let h = 2166136261;
  for (const ch of cleanRoom(room)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

function hash(seed, x, z) {
  let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ seed;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(seed, x, z) {
  const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash(seed, xi, zi), b = hash(seed, xi + 1, zi), c = hash(seed, xi, zi + 1), d = hash(seed, xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(seed, x, z, octaves) {
  let sum = 0, amp = 0.5, norm = 0, f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += noise((seed + i * 1013) | 0, x * f + i * 17.3, z * f - i * 9.1) * amp;
    norm += amp; amp *= 0.5; f *= 2;
  }
  return sum / norm;
}
const smooth = (a, b, t) => { const k = Math.max(0, Math.min(1, (t - a) / (b - a))); return k * k * (3 - 2 * k); };
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// the warm side of the world turns with the seed, so rooms don't all have their desert in one place
const WARM = [[0, 1], [0.7071, 0.7071], [1, 0], [0.7071, -0.7071], [0, -1], [-0.7071, -0.7071], [-1, 0], [-0.7071, 0.7071]];

export const N = (EDGE * 2) / CELL; // cells per side
const V = N + 1; // height samples per side

// metres a height sample is lifted: hills out in the world, flat at home, shallow water floors
export function heightY(e, x, z) {
  if (e < 0) return Math.max(-3, e * 8);
  return e * 16 * smooth(FENCE, FENCE + 30, Math.max(Math.abs(x), Math.abs(z)));
}

// Sweep the cow's centre against walls expanded by her radius. After the first
// contact only the tangent component remains, so at most one more sweep is needed.
function sweep(fromX, fromZ, toX, toZ, radius) {
  const limit = EDGE - radius;
  let x = fromX, z = fromZ;
  let dx = Math.max(-limit, Math.min(limit, toX)) - x;
  let dz = Math.max(-limit, Math.min(limit, toZ)) - z;
  let distance = 0;
  for (let pass = 0; pass < 2 && (dx || dz); pass++) {
    let time = 1, faceX = null, faceZ = null;
    for (const wall of solids) {
      const x1 = wall.x1 - radius, x2 = wall.x2 + radius;
      const z1 = wall.z1 - radius, z2 = wall.z2 + radius;
      if ((!dx && (x <= x1 || x >= x2)) || (!dz && (z <= z1 || z >= z2))) continue;
      const nearX = dx > 0 ? x1 : x2, nearZ = dz > 0 ? z1 : z2;
      const enterX = dx ? (nearX - x) / dx : -Infinity;
      const enterZ = dz ? (nearZ - z) / dz : -Infinity;
      const exitX = dx ? ((dx > 0 ? x2 : x1) - x) / dx : Infinity;
      const exitZ = dz ? ((dz > 0 ? z2 : z1) - z) / dz : Infinity;
      const enter = Math.max(enterX, enterZ);
      if (enter < 0 || enter > time || enter >= Math.min(exitX, exitZ)) continue;
      if (enter < time) { faceX = null; faceZ = null; }
      time = enter;
      if (enterX === enter) faceX = nearX;
      if (enterZ === enter) faceZ = nearZ;
    }
    distance += Math.sqrt(dx * dx + dz * dz) * time;
    x = faceX ?? (x + dx * time);
    z = faceZ ?? (z + dz * time);
    dx = faceX === null ? dx * (1 - time) : 0;
    dz = faceZ === null ? dz * (1 - time) : 0;
  }
  return { x, z, distance };
}

// cheapest 8-way path over the cell grid. cost(i) is Infinity for cells it can't enter;
// a search that would cost more than max gives up.
function cheapest(start, goal, cost, max = Infinity) {
  if (start < 0 || goal < 0) return null;
  const g = new Float64Array(N * N).fill(Infinity), from = new Int32Array(N * N).fill(-1);
  const heap = [], gx = goal % N, gz = (goal / N) | 0;
  const guess = i => { const dx = Math.abs((i % N) - gx), dz = Math.abs(((i / N) | 0) - gz); return Math.max(dx, dz) + 0.4142 * Math.min(dx, dz); };
  const push = (f, i) => {
    heap.push([f, i, g[i]]);
    for (let k = heap.length - 1; k > 0;) {
      const p = (k - 1) >> 1;
      if (heap[p][0] <= heap[k][0]) break;
      [heap[p], heap[k]] = [heap[k], heap[p]]; k = p;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let k = 0; ;) {
        const l = 2 * k + 1, r = l + 1;
        let m = k;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]]; k = m;
      }
    }
    return top;
  };
  g[start] = 0; push(guess(start), start);
  while (heap.length) {
    const [f, i, gi] = pop();
    if (i === goal) break;
    if (gi > g[i] || f > max) continue; // a stale entry, or past the budget
    const x = i % N, z = (i / N) | 0;
    for (let oz = -1; oz <= 1; oz++) for (let ox = -1; ox <= 1; ox++) {
      if ((!ox && !oz) || x + ox < 0 || x + ox >= N || z + oz < 0 || z + oz >= N) continue;
      const j = i + ox + oz * N, c = cost(j);
      // diagonal steps can't squeeze between two blocked cells
      if (c === Infinity || (ox && oz && (cost(i + ox) === Infinity || cost(i + oz * N) === Infinity))) continue;
      const next = g[i] + c * (ox && oz ? 1.4142 : 1);
      if (next >= g[j]) continue;
      g[j] = next; from[j] = i;
      push(next + guess(j), j);
    }
  }
  if (g[goal] === Infinity) return null;
  const path = [];
  for (let i = goal; i >= 0; i = from[i]) path.push(i);
  return path.reverse();
}

export function makeWorld(seed) {
  seed = seed >>> 0;
  const r = rng(seed ^ 0x9e3779b9);
  const warm = WARM[seed % 8];
  const cellOf = (x, z) => {
    const i = Math.floor((x + EDGE) / CELL), j = Math.floor((z + EDGE) / CELL);
    return i < 0 || j < 0 || i >= N || j >= N ? -1 : j * N + i;
  };
  const centre = i => ({ x: -EDGE + (i % N) * CELL + CELL / 2, z: -EDGE + ((i / N) | 0) * CELL + CELL / 2 });
  const vert = (i, j) => j * V + i;
  const ring = (x, z) => Math.max(Math.abs(x), Math.abs(z));

  // height at every sample: rolling hills, mountain ranges, winding rivers, the sea all round, a flat home pasture
  const h = new Float32Array(V * V), temp = new Float32Array(V * V), wet = new Float32Array(V * V);
  for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
    const x = -EDGE + i * CELL, z = -EDGE + j * CELL, k = vert(i, j), hub = ring(x, z);
    let e = (fbm(seed, x / 70, z / 70, 5) - 0.45) * 1.6 + 0.12;
    e += Math.max(0, fbm((seed + 7) | 0, x / 110, z / 110, 4) - 0.56) * 4;
    const shore = 0.8 + (fbm((seed + 13) | 0, x / 40, z / 40, 3) - 0.5) * 0.3;
    e -= smooth(shore, shore + 0.22, hub / EDGE) * 1.6;
    const river = fbm((seed + 31) | 0, x / 120, z / 120, 3) - 0.5, wide = 0.014;
    if (Math.abs(river) < wide && hub > FENCE + 12 && e < 0.9) e = Math.min(e, -0.06 - (wide - Math.abs(river)) * 8);
    if (hub < FENCE + 12) e = Math.max(e, 0.12);
    else if (hub < FENCE + 28) e = Math.max(e, 0.12 * (1 - smooth(FENCE + 12, FENCE + 28, hub)));
    h[k] = e;
    temp[k] = 0.5 + ((x * warm[0] + z * warm[1]) / EDGE) * 0.45 + (fbm((seed + 53) | 0, x / 90, z / 90, 3) - 0.5) * 0.7 - Math.max(0, e - 0.3) * 0.6;
    wet[k] = fbm((seed + 97) | 0, x / 80, z / 80, 4);
  }
  const cellE = i => { const x = i % N, z = (i / N) | 0; return (h[vert(x, z)] + h[vert(x + 1, z)] + h[vert(x, z + 1)] + h[vert(x + 1, z + 1)]) / 4; };

  // Steller's sea cow gets a kelp pool cut into low ground, with her plaque on the inland side
  let seaCow = null;
  for (let tries = 0; tries < 6000 && !seaCow; tries++) {
    const i = Math.floor(r() * N * N), c = centre(i), e = cellE(i), hub = ring(c.x, c.z);
    if (e < 0.02 || e > 0.16 || hub < FENCE + 40 || hub > EDGE - 30) continue;
    const len = Math.sqrt(c.x * c.x + c.z * c.z);
    seaCow = { x: c.x, z: c.z, r: SEA_COW_R, plaque: { x: c.x - (c.x / len) * (SEA_COW_R + 5), z: c.z - (c.z / len) * (SEA_COW_R + 5) } };
  }
  seaCow ??= { x: 120, z: 0, r: SEA_COW_R, plaque: { x: 120 - SEA_COW_R - 5, z: 0 } };
  for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
    const dx = -EDGE + i * CELL - seaCow.x, dz = -EDGE + j * CELL - seaCow.z, d = Math.sqrt(dx * dx + dz * dz);
    const k = vert(i, j);
    if (d < SEA_COW_R + 1) h[k] = Math.min(h[k], -0.3);
    else if (d < SEA_COW_R + 6) h[k] = 0.02; // a low sandy shore all round
  }

  // per cell: height, biome, the sea cow's pool, and the fence and barn (which paths go round)
  const ch = new Float32Array(N * N), biome = new Uint8Array(N * N), pool = new Uint8Array(N * N), fenced = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) {
    const c = centre(i), k = vert(i % N, (i / N) | 0), e = cellE(i), t = temp[k], m = wet[k];
    ch[i] = e;
    const dx = c.x - seaCow.x, dz = c.z - seaCow.z, d = Math.sqrt(dx * dx + dz * dz);
    pool[i] = d < SEA_COW_R + 1 ? 1 : 0;
    if (ring(c.x, c.z) < FENCE) biome[i] = B.pasture;
    else if (e < 0.06 || d < SEA_COW_R + 6) biome[i] = B.coast;
    else if (e > 0.8 || t < 0.12) biome[i] = B.ridge;
    else if (t > 0.64 && m < 0.55) biome[i] = B.salt;
    else if (m > 0.57 && e < 0.4) biome[i] = B.bog;
    else if (m > 0.47) biome[i] = B.woods;
    else biome[i] = B.meadow;
  }
  for (const s of solids)
    for (let z = Math.floor((s.z1 - 0.01 + EDGE) / CELL); z <= Math.floor((s.z2 + 0.01 + EDGE) / CELL); z++)
      for (let x = Math.floor((s.x1 - 0.01 + EDGE) / CELL); x <= Math.floor((s.x2 + 0.01 + EDGE) / CELL); x++) fenced[z * N + x] = 1;

  // two places in each biome, far enough apart to feel like somewhere
  const sites = [];
  const d2 = (a, b) => (a.x - b.x) * (a.x - b.x) + (a.z - b.z) * (a.z - b.z);
  for (const id of ['meadow', 'woods', 'bog', 'salt', 'ridge', 'coast']) {
    let found = 0;
    for (let tries = 0; tries < 4000 && found < 2; tries++) {
      const i = Math.floor(r() * N * N), c = centre(i);
      if (biome[i] !== B[id] || ch[i] < 0.02 || pool[i] || ring(c.x, c.z) < FENCE + 20 || !sites.every(s => d2(s, c) > 50 * 50)) continue;
      sites.push({ ...c, biome: id, name: BIOMES[B[id]].name }); found++;
    }
  }
  sites.push({ ...seaCow.plaque, biome: 'coast', name: "steller's sea cow", memorial: true });

  // roads: each gate to its nearest place, every place joined up, plus a few loops so there's
  // always more than one way round. a road bridges the water it has to cross.
  const road = new Uint8Array(N * N);
  const roadCost = i => {
    if (pool[i] || fenced[i] || biome[i] === B.pasture) return Infinity;
    const x = i % N, z = (i / N) | 0;
    return road[i] ? 0.5 : ch[i] < 0 ? 14 : 1 + hash(seed, x, z) * 1.5 + Math.abs(ch[i]) * 3;
  };
  const lay = (a, b) => {
    const path = cheapest(cellOf(a.x, a.z), cellOf(b.x, b.z), roadCost);
    if (path) for (const i of path) road[i] = 1;
  };
  for (const g of gates) {
    const out = { x: g.x + Math.sign(g.x) * 3, z: g.z + Math.sign(g.z) * 3 };
    lay(out, sites.reduce((best, s) => (d2(out, s) < d2(out, best) ? s : best), sites[0]));
  }
  const joined = [0], links = new Set();
  while (joined.length < sites.length) {
    let best = null;
    for (const a of joined) for (let b = 0; b < sites.length; b++)
      if (!joined.includes(b) && (!best || d2(sites[a], sites[b]) < best[2])) best = [a, b, d2(sites[a], sites[b])];
    joined.push(best[1]); links.add(Math.min(best[0], best[1]) + ':' + Math.max(best[0], best[1]));
    lay(sites[best[0]], sites[best[1]]);
  }
  // loops: a second road to a place never shares the first road's water crossings,
  // so losing one bridge leaves another way there. the shortest few become loops.
  const loops = [];
  for (let a = 0; a < sites.length; a++) for (let b = a + 1; b < sites.length; b++)
    if (!links.has(a + ':' + b)) loops.push([a, b, d2(sites[a], sites[b])]);
  loops.sort((p, q) => p[2] - q[2]);
  const loopCost = i => (road[i] && ch[i] < 0 ? Infinity : roadCost(i));
  const scenic = [];
  for (const [a, b] of loops.slice(0, 6)) {
    const path = cheapest(cellOf(sites[a].x, sites[a].z), cellOf(sites[b].x, sites[b].z), loopCost);
    if (!path) continue;
    for (const i of path) { if (!road[i]) scenic.push(i); road[i] = 1; }
  }

  // things to find along the long way round: a wild patch partway down each loop road
  const finds = [];
  for (let k = 0; k < scenic.length && finds.length < 4; k += 9) {
    const i = scenic[k], c = centre(i);
    if (ch[i] < 0.02 || biome[i] === B.pasture || ![...sites, ...finds].every(s => d2(s, c) > 24 * 24)) continue;
    finds.push({ ...c, biome: BIOMES[biome[i]].id });
  }

  // a cow walks on dry land and roads. reach marks what she can get to from the spawn.
  const walk = new Uint8Array(N * N), reach = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) walk[i] = (ch[i] >= 0 || road[i]) && !pool[i] ? 1 : 0;
  const stack = [cellOf(SPAWN.x, SPAWN.z)];
  reach[stack[0]] = 1;
  while (stack.length) {
    const i = stack.pop(), x = i % N, z = (i / N) | 0;
    for (const j of [x > 0 ? i - 1 : -1, x < N - 1 ? i + 1 : -1, z > 0 ? i - N : -1, z < N - 1 ? i + N : -1])
      if (j >= 0 && !reach[j] && walk[j] && !fenced[j]) { reach[j] = 1; stack.push(j); }
  }

  // crossings a cow could lose: each bridge (a run of road over water) and each pasture gate
  const crossings = [];
  const seen = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) {
    if (seen[i] || !road[i] || ch[i] >= 0) continue;
    const run = [], todo = [i]; seen[i] = 1;
    while (todo.length) {
      const c = todo.pop(), x = c % N; run.push(c);
      for (const j of [x > 0 ? c - 1 : -1, x < N - 1 ? c + 1 : -1, c - N, c + N])
        if (j >= 0 && j < N * N && !seen[j] && road[j] && ch[j] < 0) { seen[j] = 1; todo.push(j); }
    }
    crossings.push({ kind: 'bridge', cells: run });
  }
  for (const g of gates) {
    const cells = [];
    for (let o = -7; o <= 7; o += 1) for (let d = -2; d <= 2; d += 1) {
      const i = g.x ? cellOf(g.x + d, g.z + o) : cellOf(g.x + o, g.z + d);
      if (i >= 0 && !cells.includes(i)) cells.push(i);
    }
    crossings.push({ kind: 'gate', cells });
  }
  // the places a cow has to be able to get to: the brush, the water's edge, and every site
  const goals = [BRUSH_SPOT, ...sites];
  const shoreline = [];
  for (let i = 0; i < N * N; i++) {
    if (!walk[i] || road[i]) continue;
    const x = i % N;
    if ([x > 0 ? i - 1 : -1, x < N - 1 ? i + 1 : -1, i - N, i + N].some(j => j >= 0 && j < N * N && !walk[j] && !pool[j])) shoreline.push(i);
  }
  const reachable = (avoid) => {
    const out = new Uint8Array(N * N), todo = [cellOf(SPAWN.x, SPAWN.z)];
    out[todo[0]] = 1;
    while (todo.length) {
      const i = todo.pop(), x = i % N;
      for (const j of [x > 0 ? i - 1 : -1, x < N - 1 ? i + 1 : -1, i - N, i + N])
        if (j >= 0 && j < N * N && !out[j] && walk[j] && !fenced[j] && !avoid.has(j)) { out[j] = 1; todo.push(j); }
    }
    return out;
  };
  const sound = shoreline.length > 0 && [new Set(), ...crossings.map(c => new Set(c.cells))].every(avoid => {
    const r = reachable(avoid);
    return goals.every(p => r[cellOf(p.x, p.z)]) && shoreline.some(i => r[i]);
  });

  const dry = (x, z, avoid) => { const i = cellOf(x, z); return i >= 0 && walk[i] === 1 && !avoid?.has(i); };
  const free = (x, z, rad, avoid) => dry(x, z, avoid) && dry(x + rad, z, avoid) && dry(x - rad, z, avoid) && dry(x, z + rad, avoid) && dry(x, z - rad, avoid);
  const line = (fromX, fromZ, toX, toZ, radius, avoid) => {
    const dx = toX - fromX, dz = toZ - fromZ, len = Math.sqrt(dx * dx + dz * dz), steps = Math.ceil(len / 0.4);
    let x = fromX, z = fromZ, distance = 0, blocked = false;
    for (let s = 0; s < steps; s++) {
      const nx = x + dx / steps, nz = z + dz / steps;
      if (free(nx, nz, radius, avoid)) { x = nx; z = nz; distance += len / steps; continue; }
      blocked = true;
      if (free(nx, z, radius, avoid)) { x = nx; distance += Math.abs(dx / steps); }
      else if (free(x, nz, radius, avoid)) { z = nz; distance += Math.abs(dz / steps); }
      else break;
    }
    return { x, z, distance, blocked };
  };
  const route = (fromX, fromZ, toX, toZ, max, avoid) => {
    const path = cheapest(cellOf(fromX, fromZ), cellOf(toX, toZ), i => (reach[i] && !avoid?.has(i) ? 1 : Infinity), max / CELL);
    return path && path.map(centre);
  };

  return {
    seed, ch, biome, road, walk, reach, pool, sites, seaCow, cellOf, centre, crossings, scenic, sound, finds,
    heights: h,
    biomeAt(x, z) {
      const i = cellOf(x, z);
      return i < 0 || !walk[i] ? WATER : BIOMES[biome[i]];
    },
    // ground height the page stands things on (bridges sit just above the water)
    groundY(x, z) {
      const i = cellOf(x, z);
      if (i >= 0 && road[i] && ch[i] < 0) return 0.25;
      const fx = Math.max(0, Math.min(N - 1e-6, (x + EDGE) / CELL)), fz = Math.max(0, Math.min(N - 1e-6, (z + EDGE) / CELL));
      const a = Math.floor(fx), b = Math.floor(fz), u = fx - a, v = fz - b;
      const y = (p, q) => heightY(h[vert(p, q)], -EDGE + p * CELL, -EDGE + q * CELL);
      return Math.max(0, y(a, b) * (1 - u) * (1 - v) + y(a + 1, b) * u * (1 - v) + y(a, b + 1) * (1 - u) * v + y(a + 1, b + 1) * u * v);
    },
    // fences and the barn stop a cow as before. water does too: she slides along the shore.
    // with a budget (the server's saved-up trot), a step the straight line can't make may
    // still go round the water, if a walk on land that short gets there.
    /** @param {Set<number>} [avoid] */
    travel(fromX, fromZ, toX, toZ, radius = COW_RADIUS, budget = 0, avoid = undefined) {
      const end = sweep(fromX, fromZ, toX, toZ, radius);
      if (!free(fromX, fromZ, radius, undefined) && !avoid?.size) return end; // stuck off the land (an old spot): let her walk out
      // A cow caught on the deck can leave it, but cannot enter it again.
      const caught = avoid?.has(cellOf(fromX, fromZ));
      const closed = caught ? undefined : avoid;
      const step = line(fromX, fromZ, end.x, end.z, radius, closed);
      if (!step.blocked) return end;
      if (budget > 0 && free(end.x, end.z, radius, closed)) {
        const path = route(fromX, fromZ, end.x, end.z, budget, closed);
        if (path) {
          let distance = 0, px = fromX, pz = fromZ;
          for (const p of [...path.slice(1, -1), end]) { distance += Math.sqrt((p.x - px) * (p.x - px) + (p.z - pz) * (p.z - pz)); px = p.x; pz = p.z; }
          if (distance <= budget) return { x: end.x, z: end.z, distance };
        }
      }
      return { x: step.x, z: step.z, distance: step.distance };
    },
    route: (fromX, fromZ, toX, toZ) => route(fromX, fromZ, toX, toZ, Infinity, undefined),
    // a walking route that stays off some cells (a lost bridge), or null
    routeAvoiding(fromX, fromZ, toX, toZ, avoid) {
      const path = cheapest(cellOf(fromX, fromZ), cellOf(toX, toZ), i => (reach[i] && !avoid.has(i) ? 1 : Infinity));
      return path && path.map(centre);
    },
  };
}

// a room's world is the first map from its seed where losing any one bridge or gate still
// leaves a way from the spawn to the brush, the water and every place. pages and server agree.
const worlds = new Map();
export function worldFor(room) {
  const seed = roomSeed(room);
  let w = worlds.get(seed);
  if (!w) {
    for (let k = 0; k < 40 && !w?.sound; k++) w = makeWorld((seed + Math.imul(k, 0x9e3779b1)) >>> 0);
    if (worlds.size >= 24) worlds.delete(worlds.keys().next().value);
    worlds.set(seed, w);
  }
  return w;
}
