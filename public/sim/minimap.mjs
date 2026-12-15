import { foodColor } from '../biomes.mjs';
import { paintWeather } from '../weather.mjs';
import { BARN, MISSION, BIOMES, CELL, CHUNK, N, WATER, fences } from '../world.mjs';
import { CHARGE } from '../charge.mjs';

const parseRgb = hex => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const WATER_RGB = parseRgb(WATER.ground);
const ROAD_RGB = parseRgb('#b08a5a');
const BRIDGE_RGB = parseRgb('#7a5434');
const BIOME_RGB = BIOMES.map(b => parseRgb(b.ground));

function cellRgb(chunk, i) {
  if (chunk.pool[i]) return WATER_RGB;
  if (chunk.road[i]) return chunk.ch[i] < 0 ? BRIDGE_RGB : ROAD_RGB;
  if (!chunk.walk[i]) return WATER_RGB;
  return BIOME_RGB[chunk.biome[i]];
}

// One immutable N×N canvas per generated chunk, cached weakly for the minimap.
const baseChunkCanvases = new WeakMap();
function baseChunkCanvas(chunk) {
  let cv = baseChunkCanvases.get(chunk);
  if (cv) return cv;
  cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const g = cv.getContext('2d');
  const img = g.createImageData(N, N);
  const data = img.data;
  for (let i = 0; i < N * N; i++) {
    const rgb = cellRgb(chunk, i);
    const e = chunk.ch[i];
    const shade = chunk.walk[i] && !chunk.road[i] ? 1.04 - Math.max(0, e) * 0.22 : 1;
    const p = i * 4;
    data[p] = rgb[0] * shade;
    data[p + 1] = rgb[1] * shade;
    data[p + 2] = rgb[2] * shade;
    data[p + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  baseChunkCanvases.set(chunk, cv);
  return cv;
}

// Composite sparse saved damage over the immutable chunk canvas.
const damagedChunkCanvases = new WeakMap();
function chunkCanvasWithDamage(chunk, changes, closed, overlayVersion, world) {
  const base = baseChunkCanvas(chunk);
  if (!changes.burns.length && !closed.size) return base;

  const cached = damagedChunkCanvases.get(chunk);
  if (cached?.version === overlayVersion) return cached.image;

  const x0 = chunk.cx * CHUNK;
  const z0 = chunk.cz * CHUNK;
  const burns = changes.burns.filter(
    b =>
      Math.abs(b.x - x0 - CHUNK / 2) <= CHUNK / 2 + b.radius &&
      Math.abs(b.z - z0 - CHUNK / 2) <= CHUNK / 2 + b.radius,
  );
  const holes = [];
  for (const key of closed) {
    const p = world.centre(key);
    if (p.x >= x0 && p.x < x0 + CHUNK && p.z >= z0 && p.z < z0 + CHUNK) holes.push(p);
  }
  if (!burns.length && !holes.length) {
    damagedChunkCanvases.set(chunk, { version: overlayVersion, image: base });
    return base;
  }

  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const g = cv.getContext('2d');
  g.drawImage(base, 0, 0);
  for (const b of burns) {
    g.fillStyle = '#554747';
    g.beginPath();
    g.arc((b.x - x0) / CELL, (b.z - z0) / CELL, b.radius / CELL, 0, Math.PI * 2);
    g.fill();
  }
  for (const p of holes) {
    g.fillStyle = WATER.ground;
    g.fillRect(Math.floor((p.x - x0) / CELL), Math.floor((p.z - z0) / CELL), 1, 1);
  }
  damagedChunkCanvases.set(chunk, { version: overlayVersion, image: cv });
  return cv;
}

function drawMinimapTerrain(g, X, Y, k, world, changes, closed, overlayVersion) {
  g.imageSmoothingEnabled = true;
  const minX = Math.floor(-X(0) / (k * CHUNK));
  const maxX = Math.floor((g.canvas.width - X(0)) / (k * CHUNK));
  const minZ = Math.floor(-Y(0) / (k * CHUNK));
  const maxZ = Math.floor((g.canvas.height - Y(0)) / (k * CHUNK));

  for (let cz = minZ; cz <= maxZ; cz++) {
    for (let cx = minX; cx <= maxX; cx++) {
      const ch = world.chunk(cx, cz);
      const tile = chunkCanvasWithDamage(ch, changes, closed, overlayVersion, world);
      g.drawImage(tile, X(cx * CHUNK), Y(cz * CHUNK), CHUNK * k + 0.5, CHUNK * k + 0.5);
    }
  }

  g.lineWidth = 1.5;
  g.strokeStyle = '#825736';
  g.beginPath();
  for (const f of fences) {
    g.moveTo(X(f.x1), Y(f.z1));
    g.lineTo(X(f.x2), Y(f.z2));
  }
  g.stroke();
}

export function createMinimap({ canvas, world, phone, trail, onZoneChange }) {
  const ink = canvas.getContext('2d');
  const bg = document.createElement('canvas');
  bg.width = canvas.width;
  bg.height = canvas.height;
  const bgInk = bg.getContext('2d');

  let bgX = Infinity;
  let bgZ = Infinity;
  let bgOverlay = -1;
  let lastX = Infinity;
  let lastZ = Infinity;
  let lastYaw = Infinity;
  let lastStorm = '';
  let lastOverlay = -1;
  let lastFull = -Infinity;
  let currentZone = null;
  let lastAim = '';

  return function draw({ player, forage, calves, storm, sand, changes, closed, overlayVersion, now, chargeAim }) {
    const px = player.pos.x;
    const pz = player.pos.z;
    const pyaw = player.yaw;
    const sKey = storm ? `${storm.slot}:${storm.stage}:${sand ? 1 : 0}` : '';
    const moved = Math.hypot(px - lastX, pz - lastZ) > 0.25;
    const turned = Math.abs(pyaw - lastYaw) > 0.02;
    const aimKey = chargeAim ? chargeAim.targets.map(c => `${c.x.toFixed(1)},${c.z.toFixed(1)}`).join() || '-' : '';

    if (
      !moved &&
      !turned &&
      sKey === lastStorm &&
      overlayVersion === lastOverlay &&
      aimKey === lastAim &&
      now - lastFull < 1000
    ) {
      return;
    }

    lastX = px;
    lastZ = pz;
    lastYaw = pyaw;
    lastStorm = sKey;
    lastOverlay = overlayVersion;
    lastAim = aimKey;
    lastFull = now;

    const zone = world.biomeAt(px, pz);
    if (zone.id !== currentZone) {
      if (currentZone !== null) onZoneChange(zone.name);
      currentZone = zone.id;
    }

    const size = canvas.width;
    const k = size / (phone ? 144 : 208);
    const X = x => size / 2 + (x - px) * k;
    const Y = z => size / 2 + (z - pz) * k;

    if (Math.hypot(px - bgX, pz - bgZ) > 2.0 || bgOverlay !== overlayVersion) {
      bgX = px;
      bgZ = pz;
      bgOverlay = overlayVersion;
      const toBgX = x => size / 2 + (x - bgX) * k;
      const toBgY = z => size / 2 + (z - bgZ) * k;
      bgInk.fillStyle = '#3f86a8';
      bgInk.fillRect(0, 0, size, size);
      drawMinimapTerrain(bgInk, toBgX, toBgY, k, world, changes, closed, overlayVersion);
      bgInk.fillStyle = '#784237';
      bgInk.fillRect(
        toBgX(BARN.x - BARN.w / 2),
        toBgY(BARN.z - BARN.d / 2),
        BARN.w * k,
        BARN.d * k,
      );
      bgInk.fillStyle = '#244861';
      bgInk.fillRect(toBgX(MISSION.x - MISSION.w / 2), toBgY(MISSION.z - MISSION.d / 2), MISSION.w * k, MISSION.d * k);
      bgInk.fillStyle = '#fff';
      bgInk.font = 'bold 12px sans-serif';
      bgInk.textAlign = 'center';
      bgInk.fillText('535', toBgX(MISSION.x), toBgY(MISSION.z) + 4);
    }

    ink.fillStyle = '#3f86a8';
    ink.fillRect(0, 0, size, size);
    ink.drawImage(bg, (bgX - px) * k, (bgZ - pz) * k);

    for (const item of forage.values()) {
      if (!item.visible) continue;
      ink.beginPath();
      ink.arc(X(item.position.x), Y(item.position.z), 5, 0, Math.PI * 2);
      ink.fillStyle = foodColor(item.userData.zone);
      ink.fill();
      ink.strokeStyle = '#fffdf7';
      ink.lineWidth = 2;
      ink.stroke();
    }

    for (const c of calves.values()) {
      if (!c.visible) continue;
      ink.beginPath();
      ink.arc(X(c.position.x), Y(c.position.z), 2.5, 0, Math.PI * 2);
      ink.fillStyle = '#fbfbf7';
      ink.fill();
      ink.strokeStyle = '#2b2a28';
      ink.lineWidth = 1;
      ink.stroke();
    }

    paintWeather(ink, X, Y, k, world, storm);

    const target = trail.target;
    if (target) {
      ink.beginPath();
      ink.arc(X(target.x), Y(target.z), Math.max(4, k * 1.6), 0, Math.PI * 2);
      ink.strokeStyle = '#f9bf39';
      ink.lineWidth = 3;
      ink.stroke();
    }

    if (sand) {
      ink.fillStyle = '#d7bb8ee8';
      ink.fillRect(0, 0, size, size);
    }

    // Home pasture pointer on the rim once the pasture is off the map
    const rim = size / 2 - 12;
    if (Math.hypot(px, pz) * k > rim) {
      const toHome = Math.atan2(-pz, -px);
      ink.save();
      ink.translate(size / 2 + Math.cos(toHome) * rim, size / 2 + Math.sin(toHome) * rim);
      ink.rotate(toHome + Math.PI / 2);
      ink.beginPath();
      ink.moveTo(0, -8);
      ink.lineTo(7, 6);
      ink.lineTo(-7, 6);
      ink.closePath();
      ink.fillStyle = '#784237';
      ink.fill();
      ink.strokeStyle = '#fffdf7';
      ink.lineWidth = 2;
      ink.stroke();
      ink.restore();
    }

    // Charge aim: everything within reach of the lunge line, and a ring on each cow it would hit
    if (chargeAim) {
      ink.save();
      ink.translate(size / 2, size / 2);
      ink.rotate(-pyaw);
      ink.beginPath();
      ink.moveTo(CHARGE.reach * k, 0);
      ink.arc(0, -CHARGE.length * k, CHARGE.reach * k, 0, Math.PI, true);
      ink.arc(0, 0, CHARGE.reach * k, Math.PI, 0, true);
      ink.fillStyle = '#ff3b1f55';
      ink.fill();
      ink.restore();
      for (const c of chargeAim.targets) {
        ink.beginPath();
        ink.arc(X(c.x), Y(c.z), Math.max(5, k * 1.2), 0, Math.PI * 2);
        ink.strokeStyle = '#ff3b1f';
        ink.lineWidth = 2.5;
        ink.stroke();
      }
    }

    // Player heading arrow
    ink.save();
    ink.translate(size / 2, size / 2);
    ink.rotate(-pyaw);
    ink.beginPath();
    ink.moveTo(0, -9);
    ink.lineTo(6, 6);
    ink.lineTo(0, 3);
    ink.lineTo(-6, 6);
    ink.closePath();
    ink.fillStyle = '#ffd6de';
    ink.fill();
    ink.strokeStyle = '#2b2a28';
    ink.stroke();
    ink.restore();
  };
}
