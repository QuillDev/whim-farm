const RADIUS = 0.52;
const turn = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

// Keep the goose on the left, clear of the crosshair, owl and leaderboard.
export function createGooseFollow(world, travel = world.travel) {
  const goose = { x: 0, y: 0, z: 0, yaw: 0, distance: 0, speed: 0 };
  let time, lastX, lastZ, aimX, aimZ;

  function follow(player, aspect, t, thirdPerson = player.thirdPerson ?? false) {
    const { x, z } = player.pos;
    const dt = t - time;
    const snap = time == null || dt > 0.5 || Math.hypot(x - lastX, z - lastZ) > 5;
    if (!snap && dt <= 0) return goose;

    // Walk in front of a first-person camera, or trail the visible avatar.
    // Narrow screens need more depth and less lateral offset.
    const ahead = thirdPerson ? -Math.min(0.75, aspect) : Math.max(3.05, 0.7 + 1.8 / aspect);
    const left = thirdPerson ? Math.min(2.55, 1.08 + aspect * 1.45) : Math.min(2.35, ahead * aspect * 0.37);
    const clearance = thirdPerson ? 1.55 : 1.4;
    let bearing = player.yaw + Math.atan2(left, ahead);
    let range = Math.hypot(ahead, left);
    if (!snap) {
      // Inherit some player motion so even a sprint keeps her in frame.
      // Ease around the player rather than cutting through on a U-turn.
      const dx = (x + lastX) / 2 - aimX, dz = (z + lastZ) / 2 - aimZ;
      const lag = Math.exp(-11 * dt);
      bearing += turn(Math.atan2(dx, dz) - bearing) * lag;
      range = Math.max(clearance, range + (Math.hypot(dx, dz) - range) * lag);
    }
    time = t;
    lastX = x;
    lastZ = z;

    // Sweep from the player so she can't get stranded beyond a gate.
    // At a wall or corner, try the open sides before backing away.
    aimX = x - Math.sin(bearing) * range;
    aimZ = z - Math.cos(bearing) * range;
    let p = travel(x, z, aimX, aimZ, RADIUS);
    if (Math.hypot(p.x - x, p.z - z) < clearance - 0.01) {
      for (const angle of [Math.PI / 2, -Math.PI / 2, Math.PI]) {
        const side = travel(x, z, x - Math.sin(player.yaw + angle) * 2, z - Math.cos(player.yaw + angle) * 2, RADIUS);
        if (Math.hypot(side.x - x, side.z - z) > Math.hypot(p.x - x, p.z - z)) p = side;
        if (Math.hypot(p.x - x, p.z - z) >= clearance) break;
      }
    }

    const dx = p.x - goose.x, dz = p.z - goose.z;
    const step = Math.hypot(dx, dz);
    if (snap || step > 3) {
      goose.distance = goose.speed = 0;
    } else {
      goose.distance += step;
      goose.speed += (Math.min(1, step / (dt * 5)) - goose.speed) * -Math.expm1(-14 * dt);
    }
    // Look back at the player in three-quarter profile when settled.
    const gaze = Math.atan2(p.x - x, p.z - z) + (thirdPerson ? 0 : 0.45);
    const yaw = goose.speed > 0.09 && step > 0.1 * dt ? Math.atan2(-dx, -dz) : gaze;
    goose.yaw = snap ? yaw : goose.yaw + turn(yaw - goose.yaw) * -Math.expm1(-12 * dt);
    goose.x = p.x;
    goose.z = p.z;
    goose.y = world.groundY(p.x, p.z);
    return goose;
  }
  follow.reset = () => { time = undefined; };
  return follow;
}
