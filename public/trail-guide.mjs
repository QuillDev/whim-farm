import { cloneModel } from './assets.mjs';
import { lambertMaterial } from './gpu.mjs';
import { CHUNK, COW_RADIUS } from './world.mjs';

const GUIDE_NAMES = ['Hazel', 'Buttercup', 'Mabel', 'Fern', 'Clover', 'Juniper'];
const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];

export function guideName(site) {
  const tile = Math.imul(Math.floor(site.x / CHUNK), 31) + Math.floor(site.z / CHUNK);
  return GUIDE_NAMES[((tile % GUIDE_NAMES.length) + GUIDE_NAMES.length) % GUIDE_NAMES.length];
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const bearing = (a, b) =>
  COMPASS[(8 + Math.round((Math.atan2(b.x - a.x, a.z - b.z) * 4) / Math.PI)) % 8];

function destination(world, site, finds, avoid, extras) {
  const plaque = world.seaCow.plaque;
  const memorial = dist(site, plaque) <= 65;
  const spot = memorial
    ? plaque
    : finds.reduce((a, b) => (!a || dist(site, b) < dist(site, a) ? b : a), null);
  if (!spot || dist(site, spot) > 65) return null;

  // Stand beside the marker, not inside its post or the sea cow's pool.
  let best = null;
  let cost = Infinity;
  for (const r of [2, 4]) {
    for (let i = 0; i < 8; i++) {
      const x = spot.x + r * Math.sin((i * Math.PI) / 4);
      const z = spot.z + r * Math.cos((i * Math.PI) / 4);
      if (!world.free(x, z, COW_RADIUS, avoid, extras)) continue;
      const d = dist(site, { x, z }) + (world.roadAt(x, z) ? 0 : 8);
      if (d < cost) {
        cost = d;
        best = { x, z, label: memorial ? 'sea cow memorial' : 'truffle trail' };
      }
    }
  }
  return best;
}

export function trailWalk(world) {
  let site = null;
  let target = null;
  let arrived = null;

  return {
    get target() {
      return target;
    },
    update(pos, avoid, extras) {
      if (arrived && dist(pos, arrived) <= 12) {
        return `walk complete: ${guideName(site)}’s ${arrived.label}`;
      }
      arrived = null;
      if (target && dist(pos, target) > 120) target = null;

      if (!target) {
        // Only look across a chunk edge when the cow is within earshot of it.
        const minCz = Math.floor((pos.z - 5) / CHUNK);
        const maxCz = Math.floor((pos.z + 5) / CHUNK);
        const minCx = Math.floor((pos.x - 5) / CHUNK);
        const maxCx = Math.floor((pos.x + 5) / CHUNK);
        for (let cz = minCz; cz <= maxCz && !target; cz++) {
          for (let cx = minCx; cx <= maxCx && !target; cx++) {
            const c = world.chunk(cx, cz);
            const s = c.sites.find(candidate => candidate.guide && dist(candidate, pos) <= 5);
            if (!s) continue;
            target = destination(world, s, c.finds, avoid, extras);
            if (target) site = s;
          }
        }
      }

      if (!target) return '';
      const d = dist(pos, target);
      if (d <= 2 && world.free(pos.x, pos.z, COW_RADIUS, avoid, extras)) {
        arrived = target;
        target = null;
        return `walk complete: ${guideName(site)}’s ${arrived.label}`;
      }
      return `${guideName(site)}: ${target.label}, ${Math.ceil(d)} m ${bearing(pos, target)}.`;
    },
  };
}

// Sculpted Jersey trail guide cow with bandana (or fallback geometry if GLB hasn't loaded).
let fallbackGeometry;
let fallbackMaterial;
let guideMaterial;

export function guideMesh(THREE, art) {
  if (art?.models?.guide) {
    guideMaterial ||= lambertMaterial({ vertexColors: true, map: art.tex?.cowFur || null });
    const g = cloneModel(art.models.guide, () => guideMaterial);
    g.rotation.y = Math.PI;
    return g;
  }

  if (!fallbackGeometry) {
    const cube = new THREE.BoxGeometry(1, 1, 1);
    const vertices = [];
    const colors = [];
    const indices = [];
    const p = cube.attributes.position;
    const n = cube.attributes.normal;

    const addBlock = (x, y, z, w, h, d, ink) => {
      const base = vertices.length / 3;
      const c = new THREE.Color(ink);
      for (let i = 0; i < p.count; i++) {
        vertices.push(x + w * p.getX(i), y + h * p.getY(i), z + d * p.getZ(i));
        const light = 0.78 + 0.15 * n.getY(i) + 0.05 * n.getZ(i);
        colors.push(c.r * light, c.g * light, c.b * light);
      }
      for (const idx of cube.index.array) indices.push(base + idx);
    };

    const coat = '#fff6df';
    const spot = '#473b32';
    const nose = '#e8a69f';
    addBlock(0, 0.83, 0.16, 0.86, 0.75, 1.57, coat);
    addBlock(0, 0.96, 0.38, 0.87, 0.47, 0.45, spot);
    for (const x of [-0.28, 0.28]) {
      for (const z of [-0.35, 0.73]) addBlock(x, 0.25, z, 0.22, 0.5, 0.23, spot);
    }
    addBlock(0, 1.24, -0.68, 0.59, 0.65, 0.51, coat);
    addBlock(0, 1.09, -0.9, 0.53, 0.22, 0.2, nose);
    for (const side of [-1, 1]) {
      addBlock(side * 0.4, 1.41, -0.66, 0.3, 0.15, 0.2, spot);
      addBlock(side * 0.24, 1.34, -0.938, 0.09, 0.085, 0.025, spot);
    }
    cube.dispose();

    fallbackGeometry = new THREE.BufferGeometry();
    fallbackGeometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    fallbackGeometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    fallbackGeometry.setIndex(indices);
    fallbackGeometry.computeBoundingSphere();
    fallbackMaterial = new THREE.MeshBasicMaterial({ vertexColors: true });
  }
  return new THREE.Mesh(fallbackGeometry, fallbackMaterial);
}
