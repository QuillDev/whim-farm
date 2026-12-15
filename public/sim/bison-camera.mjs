import { orchard } from './orchard.mjs';
import { BARN, LOBBY, PIERS, BRUSH_SPOT, CHUNK } from '../world.mjs';

const buildings = [BARN, LOBBY, ...PIERS];

// Limit the camera boom against tall scenery only. The player collision
// sweep would also zoom the view in at every shoreline and low fence.
function clearance(world, x, z, dx, dz, length) {
  const rx = 1 / (dx || 1e-9), rz = 1 / (dz || 1e-9);
  for (const building of buildings) {
    const w = building.w / 2 + 0.42, d = building.d / 2 + 0.42;
    const ax = building.x - x, az = building.z - z;
    const enter = Math.max(ax * rx - w * Math.abs(rx), az * rz - d * Math.abs(rz));
    const exit = Math.min(ax * rx + w * Math.abs(rx), az * rz + d * Math.abs(rz));
    if (enter < exit && exit > 0) length = Math.min(length, Math.max(0, enter));
  }

  function obstacle(cx, cz, radius) {
    const u = cx - x, v = cz - z;
    const along = u * dx + v * dz, cross = u * dz - v * dx;
    if (along <= 0 || Math.abs(cross) >= radius) return;
    length = Math.min(length, Math.max(0, along - Math.sqrt(radius * radius - cross * cross)));
  }
  for (const [tx, tz] of orchard) obstacle(tx, tz, 0.72);
  obstacle(BRUSH_SPOT.x, BRUSH_SPOT.z, 0.83);
  obstacle(BRUSH_SPOT.x - 1.5, BRUSH_SPOT.z, 0.44);
  const radius = length + 5;
  for (let i = Math.floor((x - radius) / CHUNK); i <= Math.floor((x + radius) / CHUNK); i++) {
    for (let j = Math.floor((z - radius) / CHUNK); j <= Math.floor((z + radius) / CHUNK); j++) {
      for (const o of world.chunk(i, j).objects) {
        const width = o.zone === 'ridge' ? 3 : o.zone === 'salt' ? 1.45 : 0.8;
        obstacle(o.x, o.z, width * o.size + 0.25);
      }
    }
  }
  return length;
}

export function createBisonCamera(world) {
  let arm, elevation, hidden = false;
  return (camera, avatar, yaw, pitch, dt) => {
    const { x, y, z } = avatar.position;
    const dx = Math.sin(yaw), dz = Math.cos(yaw);
    const angle = Math.max(0.04, Math.min(1.26, 0.26 - pitch * 0.82));
    elevation = angle + ((elevation ?? angle) - angle) * Math.exp(-18 * dt);
    const radius = 6.25 + Math.min(2.5, Math.max(0, 1 / camera.aspect - 1) * 1.8);
    const reach = clearance(world, x, z, dx, dz, radius * Math.cos(elevation));
    // Retract immediately against a wall, ease back out when it clears.
    arm = Math.min(reach, reach + ((arm ?? reach) - reach) * Math.exp(-6 * dt));
    const px = x + dx * arm, pz = z + dz * arm;
    const floor = world.groundY(px, pz) + 0.8;
    // Smooth the orbit angle, not the world height. Retracting the
    // boom then leaves the horizon steady even on a single-frame cut.
    const height = Math.max(floor, y + 2.15 + arm * Math.tan(elevation));
    camera.position.set(px, height, pz);
    // Frame the hump below the aim point. In tight quarters let the
    // camera pass through the avatar without showing its interior.
    hidden = arm < (hidden ? 3.05 : 2.65) && height < y + 3.8;
    avatar.visible = !hidden;
    const look = Math.max(elevation, Math.atan2(floor - y - 2.15, Math.max(0.6, arm)));
    camera.rotation.set(0.105 - look, yaw, 0);
  };
}
