import { CHUNK, FENCE, SPAWN } from './world.mjs';

const kinds = {
  woods: ['wildfire', 'ash morels', '#ff8141'], coast: ['flood', 'washed-up sea beet', '#4daacf'],
  ridge: ['blizzard', 'frost pears', '#d4edff'], salt: ['sandstorm', 'desert figs', '#e6ae62'],
  bog: ['spore bloom', 'moon caps', '#c487df'],
};
const safe = (w, x, z, pad = 0) => Math.max(Math.abs(x), Math.abs(z)) <= FENCE + 3 + pad || Math.hypot(x - w.seaCow.x, z - w.seaCow.z) <= w.seaCow.r + 10 + pad;
// Each 25-minute slot starts up to five minutes late. Adjacent warnings are 20–30 minutes apart.
const jitter = (seed, slot) => ((Math.imul(slot ^ seed, 2654435761) >>> 0) % 300001);
export function stormClock(w, now, scale = 1) {
  const time = now * scale + w.seed % 1500000;
  let slot = Math.floor(time / 1500000);
  const start = n => n * 1500000 + jitter(w.seed, n);
  if (time < start(slot)) slot--;
  const elapsed = time - start(slot);
  return elapsed >= 420000 ? null : { slot, elapsed, start: (start(slot) - w.seed % 1500000) / scale };
}
const plans = new WeakMap(); // Only the current event for this world is needed.
function place(w, slot, anchor) {
  const { x, z } = anchor ?? SPAWN;
  const last = plans.get(w);
  if (last?.slot === slot && last.x === x && last.z === z) return last.site;
  const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
  const sites = [], bridges = [];
  for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
    const chunk = w.chunk(cx + dx, cz + dz);
    for (const s of chunk.sites) if (kinds[s.biome] && !s.memorial) {
      for (const [dx,dz] of [[2,0],[-2,0],[0,2],[0,-2]]) {
        const xx = s.x + dx, zz = s.z + dz;
        if (Math.hypot(x - xx,z - zz) <= CHUNK * 2 && !safe(w, xx, zz, s.biome === 'woods' ? 27 : 0) && w.free(xx,zz) && w.biomeAt(xx,zz).id === s.biome) {
          sites.push({ ...s, x:xx, z:zz }); break;
        }
      }
    }
    for (const c of chunk.crossings) if (c.kind === 'bridge' && c.cells.every(i => {
      const p = w.centre(i); return !safe(w, p.x, p.z);
    })) bridges.push(c);
  }
  const groups = Object.keys(kinds).map(id => sites.filter(s => s.biome === id)).filter(g => g.length);
  let site = null;
  if (groups.length) {
    const group = groups[((slot + w.seed) >>> 0) % groups.length], s = group[jitter(w.seed, slot) % group.length];
    let nearest, best = 27; // never close a distant bridge
    if (s.biome === 'coast') for (const c of bridges) for (const i of c.cells) {
      const p = w.centre(i), d = Math.hypot(s.x - p.x, s.z - p.z);
      if (d < best) { best = d; nearest = c; }
    }
    const [kind, food, tint] = kinds[s.biome];
    site = { x: s.x, z: s.z, biome: s.biome, kind, food, tint, bridge: new Set(nearest?.cells) };
  }
  plans.set(w, { slot, x, z, site }); return site;
}
/** @param {{x:number,z:number} | null} [anchor] */
export function stormAt(w, now, scale = 1, anchor = null) {
  const clock = stormClock(w, now, scale);
  if (!clock) return null;
  const site = place(w, clock.slot, anchor);
  if (!site) return null;
  const { slot, elapsed, start } = clock;
  return { ...site, slot, start, stage: elapsed < 60000 ? 'warning' : elapsed < 180000 ? 'active' : 'aftermath',
    radius: site.kind === 'wildfire' && elapsed >= 60000 ? Math.min(27, 4 + (elapsed - 60000) / 5000) : 27 };
}
export function inStorm(w, e, x, z) {
  return !!e && !safe(w, x, z) && (Math.hypot(x - e.x, z - e.z) <= e.radius || e.bridge.has(w.cellOf(x, z)));
}
export function pace(w, e, x, z) {
  return e?.stage === 'active' && inStorm(w, e, x, z) ? (e.kind === 'blizzard' ? .45 : .7) : 1;
}
