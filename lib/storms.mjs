import { FENCE } from './world.mjs';

const kinds = {
  woods: ['wildfire', 'ash morels', '#ff8141'], coast: ['flood', 'washed-up sea beet', '#4daacf'],
  ridge: ['blizzard', 'frost pears', '#d4edff'], salt: ['sandstorm', 'desert figs', '#e6ae62'],
  bog: ['spore bloom', 'moon caps', '#c487df'],
};
const plans = new WeakMap();
const safe = (w, x, z) => Math.max(Math.abs(x), Math.abs(z)) <= FENCE + 3 || Math.hypot(x - w.seaCow.x, z - w.seaCow.z) <= w.seaCow.r + 10;
function places(w) {
  if (plans.has(w)) return plans.get(w);
  const sites = w.sites.filter(s => kinds[s.biome] && !s.memorial && !safe(w, s.x, s.z));
  const bridges = w.sound ? w.crossings.filter(c => c.kind === 'bridge' && c.cells.every(i => {
    const p = w.centre(i); return !safe(w, p.x, p.z);
  })) : [];
  const byBiome = Object.keys(kinds).map(id => sites.filter(s => s.biome === id).map(s => {
    let nearest = null, best = Infinity;
    if (id === 'coast') for (const c of bridges) for (const i of c.cells) {
      const p = w.centre(i), d = Math.hypot(s.x - p.x, s.z - p.z);
      if (d < best) { best = d; nearest = c; }
    }
    const [kind, food, tint] = kinds[id];
    return { x: s.x, z: s.z, biome: id, kind, food, tint, bridge: new Set(nearest?.cells) };
  })).filter(group => group.length);
  plans.set(w, byBiome); return byBiome;
}
// Each 25-minute slot starts up to five minutes late. Adjacent warnings are 20–30 minutes apart.
const jitter = (seed, slot) => ((Math.imul(slot ^ seed, 2654435761) >>> 0) % 300001);
export function stormAt(w, now, scale = 1) {
  const time = now * scale + w.seed % 1500000;
  let slot = Math.floor(time / 1500000);
  const start = n => n * 1500000 + jitter(w.seed, n);
  if (time < start(slot)) slot--;
  const elapsed = time - start(slot);
  if (elapsed >= 420000) return null;
  const groups = places(w); if (!groups.length) return null;
  const group = groups[(slot + w.seed) % groups.length], site = group[jitter(w.seed, slot) % group.length];
  return { ...site, slot, start: (start(slot) - w.seed % 1500000) / scale, stage: elapsed < 60000 ? 'warning' : elapsed < 180000 ? 'active' : 'aftermath',
    radius: site.kind === 'wildfire' && elapsed >= 60000 ? Math.min(27, 4 + (elapsed - 60000) / 5000) : 27 };
}
export function inStorm(w, e, x, z) {
  return !!e && !safe(w, x, z) && (Math.hypot(x - e.x, z - e.z) <= e.radius || e.bridge.has(w.cellOf(x, z)));
}
export function pace(w, e, x, z) {
  return e?.stage === 'active' && inStorm(w, e, x, z) ? (e.kind === 'blizzard' ? .45 : .7) : 1;
}
