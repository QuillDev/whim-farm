import { BARN, SPAWN, rng } from './world.mjs';

const width = 4096;
const height = 256;
export const HORIZON_HEIGHT = 0.46; // sine of the elevation at the top of the strip
export const RIDGE_HAZE = '#c6b69e';
const turn = 2 * Math.PI;
const barnYaw = Math.atan2(SPAWN.x - BARN.x, SPAWN.z - BARN.z);

function periodicNoise(random, count) {
  const samples = Array.from({ length: count }, () => random() * 2 - 1);
  return u => {
    const x = (u - Math.floor(u)) * count;
    const i = Math.floor(x), f = x - i;
    return samples[i] + (samples[(i + 1) % count] - samples[i]) * f * (0.38 + 0.62 * f * (3 - 2 * f));
  };
}

// Paint once per room. Heights, lighting and fir silhouettes wrap at due south.
export function paintHorizon(seed) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const random = rng(seed ^ 0x72696467);
  const py = elevation => height * (1 - elevation / HORIZON_HEIGHT);

  function ridge(level, relief, knots, crest, foot, shadow) {
    const massif = periodicNoise(random, knots);
    const spur = periodicNoise(random, knots * 3);
    const crag = periodicNoise(random, knots * 11);
    const summit = x => {
      const u = x / width;
      return level + relief * (massif(u) + 0.42 * spur(u) + 0.1 * crag(u));
    };
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, height);
    for (let x = 0; x <= width; x += 4) ctx.lineTo(x, py(summit(x)));
    ctx.lineTo(width, height);
    ctx.closePath();
    const wash = ctx.createLinearGradient(0, py(level + relief), 0, height);
    wash.addColorStop(0, crest);
    wash.addColorStop(1, foot);
    ctx.fillStyle = wash;
    ctx.fill();
    ctx.clip();

    // Broken spurs descend from local summits into the haze.
    ctx.fillStyle = shadow;
    for (let x = 0; x < width; x += 8) {
      const y = summit(x);
      if (y <= summit(x - 8) || y < summit(x + 8)) continue;
      const prominence = y - Math.min(summit(x - 32), summit(x + 32));
      if (prominence < relief * 0.14) continue;
      const run = 24 + random() * 85;
      const depth = Math.min(relief * 1.25, prominence * 2.4);
      for (const dx of [-width, 0, width]) {
        const top = x + dx;
        ctx.beginPath();
        ctx.moveTo(top, py(y));
        ctx.lineTo(top + run * 0.18, py(y - depth * 0.31));
        ctx.lineTo(top + run * 0.15, py(y - depth * 0.52));
        ctx.lineTo(top + run, py(y - depth));
        ctx.lineTo(top + run * 0.62, py(y - depth * 0.26));
        ctx.lineTo(top + run * 0.36, py(y));
        ctx.fill();
      }
    }
    ctx.restore();
    return summit;
  }

  ridge(0.235, 0.094, 13, '#829fb6', '#bacbd2', 'rgba(73,100,126,.13)');
  ridge(0.165, 0.067, 9, '#d89d9b', '#edd1bb', 'rgba(148,90,98,.18)');
  ridge(0.099, 0.045, 16, '#c38b57', '#e4bc96', 'rgba(136,83,64,.19)');
  const foothill = ridge(0.043, 0.029, 11, '#84795e', RIDGE_HAZE, 'rgba(99,90,71,.16)');

  const branches = [[0.23, 0.38], [0.14, 0.36], [0.48, 0.59], [0.28, 0.55],
    [0.78, 0.80], [0.44, 0.74], [1, 0.96], [0.1, 0.91], [0.1, 1]];
  const outline = [...branches, ...branches.map(([x, y]) => [-x, y]).reverse()];
  function grove(yaw, spread, count) {
    for (let i = 0; i < count; i++) {
      const offset = (random() + random() - 1) * spread;
      const u = 0.5 + (yaw + offset) / turn;
      const x = (u - Math.floor(u)) * width;
      const base = py(foothill(x)) + 3;
      const tall = 13 + random() * 41 * (1 - 0.45 * Math.abs(offset / spread));
      const half = tall * (0.20 + random() * 0.055);
      ctx.fillStyle = random() < 0.45 ? '#394f4c' : '#435a51';
      for (const dx of [-width, 0, width]) {
        const cx = x + dx;
        ctx.beginPath();
        ctx.moveTo(cx, base - tall);
        for (const [radius, drop] of outline) ctx.lineTo(cx + radius * half, base - tall * (1 - drop));
        ctx.closePath();
        ctx.fill();
      }
    }
  }
  grove(barnYaw - 0.32, 0.15, 18);
  grove(barnYaw + 0.35, 0.18, 23);
  for (const yaw of [-2.72, -1.84, -0.91, 1.82, 2.48]) {
    grove(yaw + (random() - 0.5) * 0.26, 0.12 + random() * 0.17, 10 + Math.floor(random() * 16));
  }
  return canvas;
}
