// Advance the cycle by distance so resting feet stay still. Ignore network
// warps and cap cadence during charges and knockback.
export function advanceGait(state, x, z, now, scale = 1) {
  const dt = Math.max(0, Math.min(0.25, now - (state.t ?? now)));
  const distance = Math.hypot(x - (state.px ?? x), z - (state.pz ?? z));
  state.px = x;
  state.pz = z;
  state.t = now;
  const travel = distance < 2 ? distance / scale : 0;
  const speed = dt ? Math.min(9, travel / dt) : 0;
  state.speed += (speed - state.speed) * -Math.expm1(-12 * dt);
  const frequency = 1 / (1.04 + Math.min(5, speed) * 0.22);
  state.stride = (state.stride + Math.min(3.3 * dt, travel * frequency)) % 1;
  state.weight = Math.min(1, state.speed * 1.65);
  state.trot = Math.max(0, Math.min(1, (state.speed - 1.5) / 2));
  return dt;
}

// Four-beat walk blends into opposing diagonal pairs at a trot. On the
// planted half the hoof travels back linearly. On the return it lifts.
export function poseFeet(state, weights) {
  if (!weights) return;
  const { stride, weight, trot } = state;
  for (let i = 0; i < 4; i++) {
    const phase = (stride + (i % 2) * 0.5 + (i < 2 ? 0 : 0.25 + 0.25 * trot)) % 1;
    const swing = Math.max(0, 2 * phase - 1);
    weights[2 * i] = weight * (0.22 + 0.11 * trot) *
      (phase < 0.5 ? 1 - 4 * phase : -Math.cos(Math.PI * swing));
    weights[2 * i + 1] = weight * (0.115 + 0.065 * trot) * Math.sin(Math.PI * swing) ** 2;
  }
}
