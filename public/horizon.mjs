import { BARN, SPAWN, rng } from './world.mjs';

const width = 4096;
const height = 256;
export const HORIZON_HEIGHT = 0.46; // sine of the elevation at the top of the strip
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

  // RGB stores coverage of each distance band; darker inks model facets and trees.
  ridge(0.235, 0.094, 13, '#ff0000', '#dd0000', 'rgba(0,0,0,.09)');
  ridge(0.165, 0.067, 9, '#00ff00', '#00d800', 'rgba(0,0,0,.13)');
  ridge(0.099, 0.045, 16, '#0000ff', '#0000db', 'rgba(0,0,0,.14)');
  const foothill = ridge(0.043, 0.029, 11, '#0000bb', '#000099', 'rgba(0,0,0,.13)');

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
      ctx.fillStyle = random() < 0.45 ? '#000069' : '#00007b';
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

// One immutable panorama of painted marks. The sky pass controls their light.
export function paintSkyMarks(seed) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = 768;
  const ctx = canvas.getContext('2d');
  const random = rng(seed ^ 0x73746172);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, canvas.height);
  const buckets = Array.from({ length: 8 }, () => []);
  for (let i = 0; i < 2400; i++) {
    const x = random() * width, y = random() * canvas.height;
    const r = 0.45 + random() ** 3 * 1.5;
    const b = Math.min(7, Math.floor(random() * 8));
    buckets[b].push(x, y, r / Math.max(0.32, Math.sqrt(y / canvas.height)), r);
  }
  for (let b = 0; b < 8; b++) {
    const list = buckets[b];
    ctx.fillStyle = 'rgb(' + Math.round(80 + ((b + 0.5) / 8) * 170) + ' 0 0)';
    ctx.beginPath();
    for (let i = 0; i < list.length; i += 4) {
      const x = list[i], y = list[i + 1], rx = list[i + 2], ry = list[i + 3];
      ctx.moveTo(x + rx, y);
      ctx.ellipse(x, y, rx, ry, 0, 0, turn);
    }
    ctx.fill();
  }

  // Stack scalloped banks on a level base. Coverage in green gives
  // each cloud a cool shelf, a sunlit cap and a few detached wisps.
  for (let i = 0; i < 32; i++) {
    const x = (i % 16 + random() * 0.6) * width / 16;
    const y = (i < 16 ? 0.27 + random() * 0.29 : 0.55 + random() * 0.19) * canvas.height;
    const r = 23 + random() * 44;
    const lean = random() - 0.5;
    for (const shift of [-width, 0, width]) {
      ctx.save();
      ctx.translate(x + shift, y);
      ctx.scale(r, r);
      const puff = (x, y, w, h) => {
        ctx.beginPath();
        ctx.ellipse(x, y, w, h, 0, 0, turn);
        ctx.fill();
      };
      ctx.fillStyle = '#009400';
      puff(0, 0, 2.38, 0.18);
      puff(-0.9, -0.15, 0.78, 0.40);
      puff(lean, -0.31, 0.89, 0.71);
      puff(1, -0.15, 0.73, 0.46);
      ctx.fillStyle = '#00ff00';
      puff(lean - 0.06, -0.52, 0.82, 0.6);
      puff(-0.88, -0.31, 0.66, 0.37);
      puff(0.93, -0.29, 0.68, 0.40);
      puff(-0.14, -0.11, 1.96, 0.12);
      puff(2 + lean, 0.35, 0.67, 0.05);
      puff(-1.5, 0.28, 0.48, 0.04);
      ctx.restore();
    }
  }
  // Broken shafts in the air between the two fir groves framing the barn.
  for (let i = 0; i < 6; i++) {
    const x = width * (0.5 + (barnYaw + 0.18 + random() * 0.36) / turn);
    const base = canvas.height * (0.90 + random() * 0.07);
    const rise = 75 + random() * 115, run = rise * (0.28 + random() * 0.14);
    const wash = ctx.createLinearGradient(0, base - rise, 0, base);
    wash.addColorStop(0, 'rgba(0,0,255,0)');
    wash.addColorStop(0.62, 'rgba(0,0,255,.18)');
    wash.addColorStop(1, 'rgba(0,0,255,0)');
    ctx.fillStyle = wash;
    ctx.beginPath();
    ctx.moveTo(x + run, base - rise);
    ctx.lineTo(x, base);
    ctx.lineTo(x + 5 + random() * 10, base);
    ctx.fill();
  }
  return canvas;
}
