import { FENCE } from '../world.mjs';

// Trunks replace fence posts, leaving the pasture and gates walkable.
export const orchard = [];
for (const side of [-1, 1]) {
  for (const p of [-39, -30, -12, 12, 18, 36]) {
    orchard.push([p, side * FENCE], [side * FENCE, p]);
  }
}
