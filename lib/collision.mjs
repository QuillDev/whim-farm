// The page and the score server sweep the same disk against the same footprints.
import { BARN, LOBBY, PIERS, BRUSH_SPOT, fences, CHUNK, CELL, N } from './world.mjs';

const BIN = 8, SKIN = .00001;
export const BALE_RADIUS = .75;
const box = (x1, z1, x2, z2) => ({ x1, z1, x2, z2 });
const disk = (x, z, r) => ({ x, z, r, x1: x - r, z1: z - r, x2: x + r, z2: z + r });
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ok = (v) => Number.isFinite(v) && Math.abs(v) < 2 ** 40;
const key = (i, j) => `${i}:${j}`;

function footprint(o) {
  // Matches landmark geometry (including the yaw used for instanced scenery).
  const c = Math.cos(o.x), s = Math.sin(o.x);
  const part = (x, z, r) => disk(o.x + (x * c + z * s) * o.size, o.z + (z * c - x * s) * o.size, r * o.size);
  switch (o.zone) {
    case 'woods': return [part(0, 0, .45)];
    case 'bog': return [part(0, 0, .36), part(1.4, 0, .73)];
    case 'ridge': return [part(0, 0, 2.8), part(2, .5, 1.6)];
    case 'salt': return [part(0, 0, 1.3), part(1, 0, .85), part(-.8, 0, .65)];
    default: return [];
  }
}

function index(shapes) {
  const bins = new Map();
  for (const s of shapes) {
    for (let j = Math.floor(s.z1 / BIN); j <= Math.floor(s.z2 / BIN); j++)
      for (let i = Math.floor(s.x1 / BIN); i <= Math.floor(s.x2 / BIN); i++) {
        const k = key(i, j);
        if (!bins.has(k)) bins.set(k, []);
        bins.get(k).push(s);
      }
  }
  return bins;
}

function overlaps(s, x, z, r) {
  const px = s.r === undefined ? clamp(x, s.x1, s.x2) : s.x;
  const pz = s.r === undefined ? clamp(z, s.z1, s.z2) : s.z;
  return (x - px) ** 2 + (z - pz) ** 2 < (r + (s.r ?? 0)) ** 2;
}

// Earliest entering contact with the expanded footprint. Boxes have rounded
// corners so touching a post at an angle doesn't stop a cow a radius too soon.
function contact(shapes, x, z, dx, dz, r, ignore) {
  let first = null;
  const hit = (t, nx, nz) => {
    if (t >= -1e-10 && t <= 1 && (!first || t < first.t) && dx * nx + dz * nz < -1e-10)
      first = { t: Math.max(0, t), nx, nz };
  };
  const len2 = dx * dx + dz * dz;
  if (!len2) return null;
  const circle = (cx, cz, cr) => {
    const px = x - cx, pz = z - cz, dot = px * dx + pz * dz;
    if (dot >= 0) return;
    const disc = dot * dot - len2 * (px * px + pz * pz - cr * cr);
    if (disc <= 0) return;
    const t = (-dot - Math.sqrt(disc)) / len2;
    if (t >= -1e-10 && t <= 1) hit(t, (px + t * dx) / cr, (pz + t * dz) / cr);
  };
  for (const s of shapes) {
    if (ignore?.has(s)) continue;
    if (s.r !== undefined) { circle(s.x, s.z, r + s.r); continue; }
    if (dx) {
      const nx = dx > 0 ? -1 : 1, t = ((dx > 0 ? s.x1 : s.x2) + nx * r - x) / dx, p = z + t * dz;
      if (p >= s.z1 && p <= s.z2) hit(t, nx, 0);
    }
    if (dz) {
      const nz = dz > 0 ? -1 : 1, t = ((dz > 0 ? s.z1 : s.z2) + nz * r - z) / dz, p = x + t * dx;
      if (p >= s.x1 && p <= s.x2) hit(t, 0, nz);
    }
    for (const cx of [s.x1, s.x2]) for (const cz of [s.z1, s.z2]) circle(cx, cz, r);
  }
  return first;
}

export function movementFor(world, swims = false) {
  const { x: bx, z: bz, w, d } = BARN, { x: ux, z: uz } = BRUSH_SPOT;
  const stackX = bx + w / 2 + 1.5, stackZ = bz + 3, plaque = world.seaCow.plaque;
  const footprintBox = ({ x, z, w, d }) => box(x - w / 2, z - d / 2, x + w / 2, z + d / 2);
  const tower = footprintBox(LOBBY);
  const home = index([
    tower, ...PIERS.map(footprintBox),
    ...fences.map(f => box(f.x1 - .125, f.z1 - .125, f.x2 + .125, f.z2 + .125)),
    box(bx - w / 2, bz - d / 2, bx + w / 2, bz + d / 2), disk(ux, uz, .55), disk(ux - 1.5, uz, .15),
    box(stackX - .9, stackZ - .5, stackX + .9, stackZ + 1.6),
    box(plaque.x - .25, plaque.z - .25, plaque.x + .25, plaque.z + .25),
  ]);
  // Keep only nearby chunk indices. Wet runs form shores and the exposed edges
  // of bridge decks; adjacent planks on an open deck have no internal walls.
  const chunks = new Map();
  function chunkIndex(cx, cz) {
    const k = key(cx, cz), cached = chunks.get(k);
    if (cached) { chunks.delete(k); chunks.set(k, cached); return cached; }
    const chunk = world.chunk(cx, cz), shapes = chunk.objects.flatMap(footprint);
    for (const s of chunk.sites) if (!s.memorial) {
      const w = s.guide ? .55 : .3, d = s.guide ? 1 : .2;
      shapes.push(box(s.x - w, s.z - d, s.x + w, s.z + d));
    }
    if (!swims) for (let j = 0; j < N; j++) for (let i = 0; i < N;) {
      if (chunk.walk[j * N + i]) { i++; continue; }
      const start = i++, z = cz * CHUNK + j * CELL;
      while (i < N && !chunk.walk[j * N + i]) i++;
      shapes.push(box(cx * CHUNK + start * CELL, z, cx * CHUNK + i * CELL, z + CELL));
    }
    const bins = index(shapes);
    if (chunks.size >= 144) chunks.delete(chunks.keys().next().value);
    chunks.set(k, bins); return bins;
  }
  function nearby(x, z, xx, zz, r, avoid, extras) {
    const x1 = Math.min(x, xx) - r, z1 = Math.min(z, zz) - r, x2 = Math.max(x, xx) + r, z2 = Math.max(z, zz) + r;
    const found = new Set();
    const intersects = s => s.x1 <= x2 && s.x2 >= x1 && s.z1 <= z2 && s.z2 >= z1;
    const collect = bins => {
      for (let j = Math.floor(z1 / BIN); j <= Math.floor(z2 / BIN); j++)
        for (let i = Math.floor(x1 / BIN); i <= Math.floor(x2 / BIN); i++) {
          const bucket = bins.get(key(i, j));
          if (bucket) for (const s of bucket) if (intersects(s)) found.add(s);
        }
    };
    collect(home);
    // Largest scenery (a ridge with an offset boulder) spills < 8m into a neighbour.
    for (let j = Math.floor((z1 - BIN) / CHUNK); j <= Math.floor((z2 + BIN) / CHUNK); j++)
      for (let i = Math.floor((x1 - BIN) / CHUNK); i <= Math.floor((x2 + BIN) / CHUNK); i++) collect(chunkIndex(i, j));
    if (avoid?.size) for (let j = Math.floor(z1 / CELL); j <= Math.floor(z2 / CELL); j++)
      for (let i = Math.floor(x1 / CELL); i <= Math.floor(x2 / CELL); i++)
        if (avoid.has(key(i, j))) found.add(box(i * CELL, j * CELL, (i + 1) * CELL, (j + 1) * CELL));
    if (extras) for (const b of extras) {
      const s = disk(b.x, b.z, BALE_RADIUS); if (intersects(s)) found.add(s);
    }
    return found;
  }
  /** @param {Set<string>} [avoid] @param {{x:number,z:number}[]} [extras] */
  function free(x, z, r = .8, avoid = undefined, extras = undefined) {
    if (!ok(x) || !ok(z) || !(r > 0 && r <= 8)) return false;
    for (const s of nearby(x, z, x, z, r, avoid, extras)) if (overlaps(s, x, z, r)) return false;
    return true;
  }
  // Old saves, regrown bales and a newly closed bridge can surround the cow.
  // Pick the nearest free exit in a small disk. Never cross a new obstacle.
  function rescue(x, z, dx, dz, r, avoid, extras) {
    // A save from before 535 Mission may be more than eight metres inside it.
    const limit = overlaps(tower, x, z, r) ? LOBBY.d / 2 + r + 3 : 8;
    const shapes = nearby(x - limit, z - limit, x + limit, z + limit, r, avoid, extras);
    const initial = new Set([...shapes].filter(s => overlaps(s, x, z, r)));
    const yaw = Math.atan2(dz, dx);
    for (let d = .25; d <= limit; d += .25) for (let i = 0; i < 16; i++) {
      const a = yaw + i * Math.PI / 8, vx = d * Math.cos(a), vz = d * Math.sin(a);
      if (![...shapes].some(s => overlaps(s, x + vx, z + vz, r)) && !contact(shapes, x, z, vx, vz, r, initial))
        return { x: x + vx, z: z + vz, distance: d };
    }
    return { x, z, distance: 0 };
  }
  /** @param {Set<string>} [avoid] @param {{x:number,z:number}[]} [extras] */
  function travel(x, z, xx, zz, r = .8, budget = 0, avoid = undefined, extras = undefined) {
    let dx = xx - x, dz = zz - z, distance = 0;
    if (![x, z, xx, zz].every(ok) || !(r > 0 && r <= 8)) return { x, z, distance };
    // One validation covers at most a chunk (more than a full saved trot).
    // Credit never authorizes a path round something the reported motion hit.
    const len = Math.hypot(dx, dz), cap = budget > 0 ? Math.min(CHUNK, budget) : CHUNK;
    if (len > cap) { dx *= cap / len; dz *= cap / len; }
    if (!free(x, z, r, avoid, extras)) return rescue(x, z, dx, dz, r, avoid, extras);
    for (let pass = 0; pass < 4 && Math.hypot(dx, dz) > 1e-10; pass++) {
      const shapes = nearby(x, z, x + dx, z + dz, r, avoid, extras), h = contact(shapes, x, z, dx, dz, r);
      const length = Math.hypot(dx, dz), t = h ? Math.max(0, h.t - SKIN / length) : 1;
      x += dx * t; z += dz * t; distance += length * t;
      if (!h) break;
      const dot = dx * h.nx + dz * h.nz;
      dx = (dx - dot * h.nx) * (1 - h.t); dz = (dz - dot * h.nz) * (1 - h.t);
    }
    return { x, z, distance };
  }
  // Routes are for navigation only. Start/end links use the same sweep as grid
  // links. For a solid interaction target, lead to a standable spot beside it.
  /** @param {Set<string>} [avoid] @param {{x:number,z:number}[]} [extras] */
  function routeAvoiding(x, z, xx, zz, avoid = undefined, extras = undefined) {
    if (![x, z, xx, zz].every(ok) || Math.hypot(xx - x, zz - z) > CHUNK * 16 || !free(x, z, .8, avoid, extras)) return null;
    const from = { x, z }, to = { x: xx, z: zz };
    const clear = (a, b) => !contact(nearby(a.x, a.z, b.x, b.z, .8, avoid, extras), a.x, a.z, b.x - a.x, b.z - a.z, .8);
    const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
    if (avoid?.has(world.cellOf(xx, zz)) || (!swims && !world.dryAt(xx, zz))) return null;
    const exact = free(xx, zz, .8, avoid, extras);
    if (exact && dist(from, to) <= CHUNK && clear(from, to)) return [from, to];
    const around = p => {
      const pts = [];
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const k = world.cellOf(p.x + i * CELL, p.z + j * CELL), q = world.centre(k);
        if (dist(q, p) <= 3.2 && free(q.x, q.z, .8, avoid, extras)) pts.push({ k, ...q });
      }
      return pts.sort((a, b) => dist(a, p) - dist(b, p));
    };
    const goals = new Set(around(to).filter(q => !exact || clear(q, to)).map(q => q.k));
    if (!goals.size) return null;
    const queue = [], best = new Map(), prev = new Map();
    function offer(p, g, parent) {
      if ((best.get(p.k) ?? Infinity) <= g) return;
      best.set(p.k, g); prev.set(p.k, parent);
      const q = { ...p, g, rank: g + dist(p, to) }, n = queue.push(q);
      let i = n - 1;
      while (i > 0) {
        const j = (i - 1) >> 1; if (queue[j].rank <= q.rank) break;
        queue[i] = queue[j]; i = j;
      }
      queue[i] = q;
    }
    function pop() {
      const first = queue[0], last = queue.pop();
      if (!queue.length) return first;
      let i = 0;
      while (i * 2 + 1 < queue.length) {
        let j = i * 2 + 1;
        if (j + 1 < queue.length && queue[j + 1].rank < queue[j].rank) j++;
        if (queue[j].rank >= last.rank) break;
        queue[i] = queue[j]; i = j;
      }
      queue[i] = last; return first;
    }
    for (const p of around(from)) if (clear(from, p)) offer(p, dist(from, p), null);
    for (let n = 0; queue.length && n < 16000; n++) {
      const p = pop(); if (p.g !== best.get(p.k)) continue;
      if (goals.has(p.k)) {
        const path = exact ? [to] : [];
        for (let k = p.k; k != null; k = prev.get(k)) path.push(world.centre(k));
        path.push(from); return path.reverse();
      }
      for (const [dx, dz] of [[CELL, 0], [-CELL, 0], [0, CELL], [0, -CELL]]) {
        const q = { x: p.x + dx, z: p.z + dz }; q.k = world.cellOf(q.x, q.z);
        if (p.g + CELL < (best.get(q.k) ?? Infinity) && clear(p, q)) offer(q, p.g + CELL, p.k);
      }
    }
    return null;
  }
  /** @param {{x:number,z:number}[]} [extras] */
  const route = (x, z, xx, zz, extras = undefined) => routeAvoiding(x, z, xx, zz, undefined, extras);
  return { travel, free, route, routeAvoiding };
}
