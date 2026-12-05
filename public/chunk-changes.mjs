// A complete nearby snapshot replaces the previous one, including after repair.
export function closedCells(changes) {
  return new Set((changes?.bridges ?? []).flatMap(b => b.cells));
}
export function scorched(changes, x, z) {
  return (changes?.burns ?? []).some(b => Math.hypot(x - b.x, z - b.z) <= b.radius);
}

// A cow repairs a deck from the next dry cell, never from the gap or across water.
/** @param {{x:number,z:number}[]} [extras] @param {string | null} [wanted] */
export function repairTarget(world, changes, cow, extras = [], wanted = null) {
  if (!changes?.bridges?.length && !changes?.burns?.length) return null;
  const { x, z } = cow;
  if (!world.dryAt(x, z) || !world.free(x, z, .8, closedCells(changes), extras)) return null;
  const [i, j] = world.cellOf(x, z).split(':').map(Number);
  const neighbours = new Set([`${i+1}:${j}`, `${i-1}:${j}`, `${i}:${j+1}`, `${i}:${j-1}`]);
  for (const b of changes.bridges) if ((!wanted || wanted === b.id) && b.cells.some(k => neighbours.has(k))) return b.id;
  for (const b of changes.burns) if ((!wanted || wanted === b.id) && Math.abs(Math.hypot(x - b.x, z - b.z) - b.radius) <= 3) return b.id;
  return null;
}
