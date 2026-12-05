// Also served as /world.mjs for the static simulator.
export const FENCE = 45;
export const EDGE = 90;
export const COW_RADIUS = 0.8;
export const SPAWN = { x: 0, z: 14 };
export const BARN = { x: -18, z: -30, w: 14, d: 11, h: 7 };
export const BRUSH_SPOT = { x: BARN.x - 3, z: BARN.z + BARN.d / 2 + 7 };
// a kelp pool in the far corner of the salt flats, for Steller's sea cow (described 1741, gone by 1768)
export const SEA_COW = { x: 72, z: 29, r: 14 };

const rect = (x1, z1, x2, z2) => ({ x1, z1, x2, z2 });
export const zones = [
  { id: 'pasture', name: 'Home Pasture', ground: '#8bc96b', ...rect(-FENCE, -FENCE, FENCE, FENCE) },
  { id: 'woods', name: 'Whispering Woods', ground: '#528768', ...rect(-EDGE, -FENCE, -FENCE, FENCE) },
  { id: 'salt', name: 'Salt Flats', ground: '#e1c7a3', ...rect(FENCE, -FENCE, EDGE, FENCE) },
  { id: 'ridge', name: 'Frozen Ridge', ground: '#b6dce6', ...rect(-EDGE, -EDGE, EDGE, -FENCE) },
  { id: 'bog', name: 'Mushroom Bog', ground: '#9788a0', ...rect(-EDGE, FENCE, EDGE, EDGE) },
];
export const zoneAt = (x, z) => zones.find(r => x >= r.x1 && x <= r.x2 && z >= r.z1 && z <= r.z2);

export const gates = [
  { x: -FENCE, z: 0, zone: 'woods' }, { x: FENCE, z: 0, zone: 'salt' },
  { x: 0, z: -FENCE, zone: 'ridge' }, { x: 0, z: FENCE, zone: 'bog' },
];
export const fences = gates.flatMap(({ x, z }) => {
  const gap = 6;
  if (Math.abs(x) === FENCE) return [rect(x, -FENCE, x, z - gap), rect(x, z + gap, x, FENCE)];
  return [rect(-FENCE, z, x - gap, z), rect(x + gap, z, FENCE, z)];
});
const solids = [...fences, rect(BARN.x - BARN.w / 2, BARN.z - BARN.d / 2, BARN.x + BARN.w / 2, BARN.z + BARN.d / 2)];

// Sweep the cow's centre against walls expanded by her radius. After the first
// contact only the tangent component remains, so at most one more sweep is needed.
export function travel(fromX, fromZ, toX, toZ, radius = COW_RADIUS) {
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
    distance += Math.hypot(dx, dz) * time;
    x = faceX ?? (x + dx * time);
    z = faceZ ?? (z + dz * time);
    dx = faceX === null ? dx * (1 - time) : 0;
    dz = faceZ === null ? dz * (1 - time) : 0;
  }
  return { x, z, distance };
}
