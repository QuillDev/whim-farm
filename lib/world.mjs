// Also served as /world.mjs for the static simulator.
// Past the pasture fence the world is generated from the room's seed. The page and the
// score server both run this file, so every cow in a room and the server share one map.
// The generator only uses + - * / sqrt floor and integer hashing, which every JS engine
// computes the same way, so the map is identical in every browser and in node.
import { movementFor } from './collision.mjs';

export const FENCE = 45;
export const CHUNK = 64;
export const CELL = 2;
export const N = CHUNK / CELL;
export const SWIM_PACE = .5;
export const COW_RADIUS = 0.8;
export const SPAWN = { x: 0, z: 14 };
export const BARN = { x: -18, z: -30, w: 14, d: 11, h: 7 };
export const MISSION = { x: 21, z: -23, w: 39, d: 27, h: 378 * .3048 };
// The glass lobby sits behind two rows of piers under the upper floors.
export const LOBBY = { x: MISSION.x + 3.75, z: MISSION.z - 2.625, w: MISSION.w - 7.5, d: MISSION.d - 5.25 };
export const PIERS = [[-17, 1], [-17, -8], [-7.5, 11], [1.5, 11], [10.5, 11]]
  .map(([x, z]) => ({ x: MISSION.x + x, z: MISSION.z + z, w: .96, d: .96 }));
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
const V = N + 1;
const key = (i, j) => `${i}:${j}`;
const cellOf = (x, z) => key(Math.floor(x / CELL), Math.floor(z / CELL));
function centre(cell) {
  const [i, j] = cell.split(':').map(Number);
  return { x: (i + .5) * CELL, z: (j + .5) * CELL };
}
const hub = (x, z) => Math.max(Math.abs(x), Math.abs(z));
export function heightY(e, x, z) {
  if (e < 0) return Math.max(-3, e * 8);
  return e * 16 * smooth(FENCE, FENCE + 30, hub(x, z));
}

// Each district has a crossroads and shares one pass with each of its four neighbours.
// The four districts touching the pasture put their crossroads outside the fence.
// This makes a loop around every block, without needing a map of neighbouring chunks.
function crossroads(seed, cx, cz) {
  const home = (cx === -1 || cx === 0) && (cz === -1 || cz === 0);
  return {
    x: home ? (cx === -1 ? -55 : 55) : cx * CHUNK + 29 + 2 * Math.floor(hash(seed, cx, cz) * 4),
    z: home ? (cz === -1 ? -55 : 55) : cz * CHUNK + 29 + 2 * Math.floor(hash(seed + 1, cx, cz) * 4),
  };
}
const dist = (x, z, p) => Math.sqrt((x - p.x) ** 2 + (z - p.z) ** 2);
const mix = (a, b, t) => a + (b - a) * t;
const DENSITY = { woods: .055, bog: .03, ridge: .018, salt: .02, meadow: .006 };
// The first walk from home introduces every biome and a guide beside the memorial.
const RING = [[1,0], [0,1], [-1,1], [-2,0], [-2,-1], [-1,-2], [0,-2], [1,-1]];
const INTRO = ['coast','woods','ridge','coast','meadow','salt','bog','meadow'];

function bridgesOf(cx, cz, ch, road) {
  const crossings = [], seen = new Uint8Array(N * N);
  for (let i = 0; i < road.length; i++) {
    if (seen[i] || !road[i] || ch[i] >= 0) continue;
    const todo = [i], cells = []; seen[i] = 1;
    while (todo.length) {
      const c = todo.pop(), x = c % N, z = Math.floor(c / N);
      cells.push(key(cx * N + x, cz * N + z));
      for (const j of [x > 0 ? c - 1 : -1, x < N - 1 ? c + 1 : -1, c - N, c + N]) {
        if (j >= 0 && j < road.length && !seen[j] && road[j] && ch[j] < 0) { seen[j] = 1; todo.push(j); }
      }
    }
    crossings.push({ kind: 'bridge', cells });
  }
  return crossings;
}

// Ease steep banks over several cells without filling water or moving the shoreline.
const PAD = 6, STRIDE = V + 2 * PAD;
const bands = [-PAD, 0, V, V + PAD];
function surface(raw) {
  let src = raw, dst = new Float32Array(raw.length);
  for (let pass = 1; pass <= PAD; pass++) {
    for (let j = pass; j < STRIDE - pass; j++) for (let i = pass; i < STRIDE - pass; i++) {
      const k = j * STRIDE + i, h = src[k];
      if (h <= 0) { dst[k] = h; continue; }
      const l = src[k - 1], r = src[k + 1], u = src[k - STRIDE], d = src[k + STRIDE];
      const mean = (2 * h + l + r + u + d) / 6;
      // Soften rises steeper than one metre per metre. Never raise a water's edge.
      const low = Math.min(l, r, u, d);
      const excess = Math.max(0, mean - Math.max(0, low) - CELL / 16);
      const eased = mean - .65 * excess;
      dst[k] = low <= 0 ? Math.min(h, Math.max(.02, eased)) : eased;
    }
    [src, dst] = [dst, src];
  }
  const heights = new Float32Array(V * V);
  for (let j = 0; j < V; j++) {
    const start = (j + PAD) * STRIDE + PAD;
    heights.set(src.subarray(start, start + V), j * V);
  }
  return heights;
}

export function makeWorld(seed) {
  seed >>>= 0;
  const intro = new Map(RING.map(([cx, cz], i) => [key(cx, cz), INTRO[(i + 8 - seed % 8) % 8]]));
  const [mx, mz] = RING[seed % 8], guide = crossroads(seed, mx, mz);
  const sx = mx >= 0 ? 1 : -1, sz = mz >= 0 ? 1 : -1;
  const seaCow = { x: guide.x + sx * 21, z: guide.z + sz * 21, r: SEA_COW_R,
    plaque: { x: guide.x + sx * 7, z: guide.z + sz * 7 } };

  function terrain(cx, cz) {
    const left = cx * CHUNK, top = cz * CHUNK, right = left + CHUNK, bottom = top + CHUNK;
    const node = crossroads(seed, cx, cz), district = intro.get(key(cx, cz));
    const memorial = cx === mx && cz === mz;
    const passes = [
      { x: left, z: (node.z + crossroads(seed, cx - 1, cz).z) / 2 },
      { x: right, z: (node.z + crossroads(seed, cx + 1, cz).z) / 2 },
      { x: (node.x + crossroads(seed, cx, cz - 1).x) / 2, z: top },
      { x: (node.x + crossroads(seed, cx, cz + 1).x) / 2, z: bottom },
    ];
    const bend = (pos, mid, end, v, far, wiggle) => {
      const t = (pos - mid) / (end - mid);
      return mix(v, far, t * t * (3 - 2 * t)) + wiggle * t * (1 - t);
    };
    const wiggleX = (hash(seed + 2, cx, cz) - .5) * 24, wiggleZ = (hash(seed + 3, cx, cz) - .5) * 24;
    const eastWest = x => { const p = passes[x < node.x ? 0 : 1]; return bend(x, node.x, p.x, node.z, p.z, wiggleX); };
    const northSouth = z => { const p = passes[z < node.z ? 2 : 3]; return bend(z, node.z, p.z, node.x, p.x, wiggleZ); };
    const tidal = district === 'coast' && !memorial ? { x: node.x + 19, z: eastWest(node.x + 19) } : null;

    function elevation(x, z) {
      let e = (fbm(seed, x / 95, z / 95, 4) - .42) * 1.6;
      e += Math.max(0, noise(seed + 7, x / 145, z / 145) - .57) * 2.6;
      const river = Math.abs(fbm(seed + 31, x / 110, z / 110, 2) - .5);
      e = mix(Math.min(e, -.09), e, smooth(.011, .032, river));
      const dn = dist(x, z, node);
      if (district) {
        const target = district === 'ridge' ? .8 : district === 'coast' ? .04 : .24;
        e = mix(target, e, smooth(12, 25, dn));
      }
      // Dry junctions and passes split water crossings into individual arms. A
      // flood can remove one arm; the other three still enter the same road net.
      e = Math.max(e, mix(.04, -1, smooth(13, 22, dn)));
      for (const p of passes) e = Math.max(e, mix(.04, -1, smooth(5, 10, dist(x, z, p))));
      e = Math.max(e, mix(.12, -1, smooth(72, 86, hub(x, z))));
      if (tidal) e = mix(-.18, e, smooth(3, 7, dist(x, z, tidal)));
      const ds = dist(x, z, seaCow);
      if (ds < SEA_COW_R + 8) {
        const shore = mix(-.32, .04, smooth(SEA_COW_R - 2, SEA_COW_R + 2, ds));
        e = mix(shore, e, smooth(SEA_COW_R + 5, SEA_COW_R + 8, ds));
      }
      return e;
    }
    return { node, district, memorial, eastWest, northSouth, elevation };
  }

  function generate(cx, cz) {
    const left = cx * CHUNK, top = cz * CHUNK;
    const center = terrain(cx, cz);
    const { node, district, memorial, eastWest, northSouth } = center;
    // Sample past the edges so both sides of a border smooth the same neighbourhood.
    const raw = new Float32Array(STRIDE * STRIDE);
    for (let dz = 0; dz < 3; dz++) for (let dx = 0; dx < 3; dx++) {
      const { elevation } = dx === 1 && dz === 1 ? center : terrain(cx + dx - 1, cz + dz - 1);
      for (let j = bands[dz]; j < bands[dz + 1]; j++) for (let i = bands[dx]; i < bands[dx + 1]; i++) {
        raw[(j + PAD) * STRIDE + i + PAD] = elevation(left + i * CELL, top + j * CELL);
      }
    }
    const ch = new Float32Array(N * N);
    const biome = new Uint8Array(N * N), walk = new Uint8Array(N * N), pool = new Uint8Array(N * N), road = new Uint8Array(N * N);
    const finds = [], sites = [], objects = [];
    const findX = node.x + (node.x - left < CHUNK / 2 ? 10 : -10);
    const find = { x: findX, z: eastWest(findX) };
    const ewZ = new Float64Array(N);
    const nsX = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      ewZ[i] = eastWest(left + (i + .5) * CELL);
      nsX[i] = northSouth(top + (i + .5) * CELL);
    }
    for (let j = 0; j < N; j++) {
      const z = top + (j + .5) * CELL, roadX = nsX[j], jN = j * N, jV = (j + PAD) * STRIDE + PAD;
      for (let i = 0; i < N; i++) {
        const x = left + (i + .5) * CELL, k = jN + i, v = jV + i;
        const e = ch[k] = (raw[v] + raw[v + 1] + raw[v + STRIDE] + raw[v + STRIDE + 1]) / 4;
        const m = fbm(seed + 97, x / 90, z / 90, 2), t = noise(seed + 53, x / 110, z / 110);
        const ds = dist(x, z, seaCow), dn = dist(x, z, node), h = hub(x, z);
        const zone = h < FENCE ? 'pasture' : district && dn < 17 ? district : ds < SEA_COW_R + 7 || e < .07 ? 'coast'
          : e > .65 || t < .16 ? 'ridge' : t > .62 && m < .55 ? 'salt' : m > .59 && e < .4 ? 'bog' : m > .48 ? 'woods' : 'meadow';
        biome[k] = B[zone];
        pool[k] = ds < SEA_COW_R ? 1 : 0;
        const lane = Math.min(Math.abs(z - ewZ[i]), Math.abs(x - roadX));
        const gateLane = h < 61 ? Math.min(Math.abs(x), Math.abs(z)) : Infinity;
        road[k] = h >= FENCE && !pool[k] && Math.min(lane, gateLane) <= 2.6 ? 1 : 0;
        walk[k] = !pool[k] && (e >= 0 || road[k]) ? 1 : 0;
        if (DENSITY[zone] && e > .03 && dn > 9 && dist(x, z, find) > 6 && ds > SEA_COW_R + 10 && Math.min(lane, gateLane) > 7 &&
            hash(seed + 211, cx * N + i, cz * N + j) < DENSITY[zone]) {
          objects.push({ zone: zone === 'meadow' ? 'woods' : zone, x, z, size: .7 + hash(seed + 223, cx * N + i, cz * N + j) * .7 });
        }
      }
    }
    const zoneAt = p => BIOMES[biome[Math.floor((p.z - top) / CELL) * N + Math.floor((p.x - left) / CELL)]];
    const b = zoneAt(node);
    sites.push({ ...node, biome: b.id, name: b.name, guide: memorial || (!district && hub(node.x, node.z) > 62 && hash(seed + 241, cx, cz) < .18) });
    if (memorial) sites.push({ ...seaCow.plaque, biome: 'coast', name: "steller's sea cow", memorial: true });
    finds.push({ ...find, biome: zoneAt(find).id });
    return { cx, cz, heights: surface(raw), ch, biome, walk, pool, road, sites, finds, objects, crossings: bridgesOf(cx, cz, ch, road) };
  }

  const cache = new Map();
  let recent;
  function chunk(cx, cz) {
    if (recent?.cx === cx && recent.cz === cz) return recent;
    const id = key(cx, cz);
    recent = cache.get(id);
    if (recent) cache.delete(id);
    else {
      recent = generate(cx, cz);
      if (cache.size >= 144) cache.delete(cache.keys().next().value);
    }
    cache.set(id, recent); return recent;
  }
  const at = (x, z) => chunk(Math.floor(x / CHUNK), Math.floor(z / CHUNK));
  const index = (c, x, z) => (Math.floor(z / CELL) - c.cz * N) * N + Math.floor(x / CELL) - c.cx * N;
  const home = new Map();
  function nearby(field) {
    if (!home.has(field)) {
      const out = [];
      for (let cz = -2; cz < 2; cz++) for (let cx = -2; cx < 2; cx++) out.push(...chunk(cx, cz)[field]);
      home.set(field, out);
    }
    return home.get(field);
  }
  const world = {
    seed, seaCow, cellOf, centre, chunk,
    get sites() { return nearby('sites'); }, get finds() { return nearby('finds'); }, get crossings() { return nearby('crossings'); },
    dryAt(x, z) { const c = at(x, z); return !!c.walk[index(c, x, z)]; },
    roadAt(x, z) { const c = at(x, z); return !!c.road[index(c, x, z)]; },
    biomeAt(x, z) { const c = at(x, z), i = index(c, x, z); return c.walk[i] ? BIOMES[c.biome[i]] : WATER; },
    groundY(x, z) {
      const c = at(x, z), i = index(c, x, z);
      if (c.road[i] && c.ch[i] < 0) return .25;
      const fx = x / CELL, fz = z / CELL, a = Math.floor(fx), b = Math.floor(fz), u = fx - a, v = fz - b;
      const vertex = (b - c.cz * N) * V + a - c.cx * N;
      const y = (dx, dz) => heightY(c.heights[vertex + dz * V + dx], (a + dx) * CELL, (b + dz) * CELL);
      return Math.max(0, mix(mix(y(0, 0), y(1, 0), u), mix(y(0, 1), y(1, 1), u), v));
    },
  };
  // Dry routes, food placement and charges still treat shorelines as walls.
  return Object.assign(world, movementFor(world), { swimmer: movementFor(world, true) });
}

const worlds = new Map();
export function worldFor(room) {
  const seed = roomSeed(room);
  let w = worlds.get(seed);
  if (w) worlds.delete(seed);
  else {
    w = makeWorld(seed);
    if (worlds.size >= 24) worlds.delete(worlds.keys().next().value);
  }
  worlds.set(seed, w); return w;
}
