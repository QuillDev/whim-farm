// Also served as /calves.mjs for the static simulator.
// A calf's spot is worked out from the farm's clock, so every page puts her in the same place.
// While her dam is online she keeps close to her (the farm sends where it last saw the dam);
// otherwise she grazes around where she was born. She walks a bit, grazes a bit, keeps out of the
// water, the barn, the brush and the fences, and shies away from BISON1.
import { BRUSH_SPOT } from './world.mjs';

export const CALF_RADIUS = 0.5;
const SHY = 7; // she keeps this far from BISON1
const BRUSH = { x: BRUSH_SPOT.x - 0.75, z: BRUSH_SPOT.z, r: 1.4 }; // the brush and its post
const PACE_S = 9; // half of each stretch she walks, half she grazes

// four fixed numbers per calf, from her number and birth time
function seedOf(calf) {
  let h = Math.imul(Number(calf.name.slice(4)) | 0, 0x9e3779b1) ^ (calf.born % 0x7fffffff);
  return [0, 1, 2, 3].map(() => {
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    return ((h ^= h >>> 15) >>> 0) / 2 ** 32;
  });
}

// seconds that only move on while she walks
function paced(s) {
  const n = Math.floor(s / PACE_S), f = s / PACE_S - n;
  const e = f < 0.5 ? 0 : (f - 0.5) * 2;
  return (n + e * e * (3 - 2 * e)) * PACE_S;
}

function pushOut(x, z, c, r) {
  const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz);
  if (d >= r) return { x, z };
  return d > 1e-9 ? { x: c.x + (dx / d) * r, z: c.z + (dz / d) * r } : { x: c.x + r, z: c.z };
}

// calf: { name, x, z (where she was born), born, mom: { x, z } | null }; bison: where BISON1 is at t, if known;
// world: the room's map (worldFor), whose water and walls she keeps out of
export function calfAt(calf, t, bison, world) {
  const [s0, s1, s2, s3] = seedOf(calf);
  const anchor = calf.mom ?? { x: calf.x, z: calf.z };
  const [near, far] = calf.mom ? [1.8, 3.4] : [1.5, 7];
  const k = paced((t - calf.born) / 1000 + s0 * PACE_S * 2);
  const a = s2 * Math.PI * 2 + k * 0.09 + Math.sin(k * 0.05 + s3 * 6.283) * 1.4;
  const r = near + (far - near) * (0.5 + 0.5 * Math.sin(k * 0.07 + s1 * 6.283));
  let p = { x: anchor.x + Math.cos(a) * r, z: anchor.z + Math.sin(a) * r };
  if (bison) p = pushOut(p.x, p.z, bison, SHY);
  // walk there from the dam (or her birth spot), so water, the barn and fences stop her on the near side
  p = world.travel(anchor.x, anchor.z, p.x, p.z, CALF_RADIUS);
  p = pushOut(p.x, p.z, BRUSH, BRUSH.r + CALF_RADIUS);
  return { x: p.x, z: p.z };
}
