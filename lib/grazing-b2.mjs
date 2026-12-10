import { fences } from './world.mjs';

// Fence runner, muddy boots, dinner bell and picky eater read only the server's own
// positions and food. Butter hooves and the fence burst never outrun the 9.1 m/s walk cap.
export const TROT = 7;
export const FENCE_NEAR = 3;
export const FENCE_RUN_MS = 3000;
export const FENCE_PACE = 5; // a walk is 3.6 m/s, a trot 7
export const BURST = { speed: 8.4, ms: 1500 };
export const CLODS = 3;
export const CLOD = 3;
export const CRAVE = 12;
export const DINNER_RANGE = 30;
export const SLIDE = { start: 0.06, level: 0.02, turn: 1.2 };

const beside = (f, p) =>
  Math.hypot(p.x - Math.min(Math.max(p.x, f.x1), f.x2), p.z - Math.min(Math.max(p.z, f.z1), f.z2)) <= FENCE_NEAR;
export const byFence = p => fences.some(f => beside(f, p));
// How far a step from a to b ran alongside one fence.
const alongFence = (a, b) => Math.max(0, ...fences.filter(f => beside(f, a) && beside(f, b))
  .map(f => Math.abs(f.x1 === f.x2 ? b.z - a.z : b.x - a.x)));

// One trusted step from a to b over ms: charge the fence, spend it, wade the bog.
export function stride(run, biomeAt, a, b, now) {
  const ms = now - (run.strideAt ?? now);
  run.strideAt = now;
  if (run.buffs.fence && ms > 0) {
    if (run.charged) {
      if (!byFence(b)) {
        run.charged = false;
        run.bursts = (run.bursts || 0) + 1;
      }
    } else {
      run.fenceMs = alongFence(a, b) * 1000 / ms >= FENCE_PACE ? (run.fenceMs || 0) + ms : 0;
      if (run.fenceMs >= FENCE_RUN_MS) {
        run.charged = true;
        run.fenceMs = 0;
      }
    }
  }
  if (run.buffs.mud) {
    const n = Math.min(64, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z)));
    let wet = false;
    for (let k = 0; k <= n && !wet; k++) wet = biomeAt(a.x + (b.x - a.x) * k / (n || 1), a.z + (b.z - a.z) * k / (n || 1)).id === 'bog';
    run.boggy = biomeAt(b.x, b.z).id === 'bog';
    if (wet) run.mud = CLODS;
  }
}

// Dinner bell: every ripe patch within range of where the server has her rings once.
export function ringDinner(run, now, cow, food) {
  run.dinner = { at: now, rings: food.filter(f => !f.in && Math.hypot(f.x - cow.x, f.z - cow.z) <= DINNER_RANGE)
    .map(f => ({ zone: f.zone, x: f.x, z: f.z, pts: f.pts })) };
}

// Picky eater: crave a kind growing near her, never the one she just ate.
export function craveFrom(run, food, random) {
  if (run.crave) return;
  const kinds = food.filter((f, i) => f.zone !== run.craveLast && !f.zone.startsWith('storm-') && !f.zone.startsWith('wagon:') && food.findIndex(g => g.zone === f.zone) === i);
  const f = kinds[Math.floor(random() * kinds.length)];
  run.crave = f ? { zone: f.zone, name: f.name } : null;
}

export function batch2(run) {
  return { fenceMs: run.fenceMs ?? 0, charged: !!run.charged, bursts: run.bursts ?? 0, mud: run.mud ?? 0, clods: run.clods ?? 0,
    dinner: run.dinner ?? null, crave: run.crave ?? null, craved: run.craved ?? 0 };
}

// Butter hooves: a slide keeps the speed she let go of trot at, never above a trot, and
// turns at most SLIDE.turn rad/s toward where she steers. Level ground ends it (null).
export function glide(slide, wantX, wantZ, drop, dt) {
  if (drop < SLIDE.level) return null;
  let a = Math.atan2(slide.dx, slide.dz);
  if (wantX || wantZ) {
    const d = Math.atan2(wantX, wantZ) - a;
    a += Math.max(-SLIDE.turn * dt, Math.min(SLIDE.turn * dt, Math.atan2(Math.sin(d), Math.cos(d))));
  }
  return { dx: Math.sin(a), dz: Math.cos(a), speed: Math.min(slide.speed, TROT) };
}
