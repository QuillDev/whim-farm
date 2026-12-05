import { CHUNK, COW_RADIUS } from './world.mjs';

const names = ['Hazel', 'Buttercup', 'Mabel', 'Fern', 'Clover', 'Juniper'];
export function guideName(site) {
  const tile = Math.imul(Math.floor(site.x / CHUNK), 31) + Math.floor(site.z / CHUNK);
  return names[(tile % names.length + names.length) % names.length];
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const compass = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const bearing = (a, b) => compass[(8 + Math.round(Math.atan2(b.x - a.x, a.z - b.z) * 4 / Math.PI)) % 8];

function destination(world, site, finds, avoid, extras) {
  const plaque = world.seaCow.plaque;
  const memorial = dist(site, plaque) <= 65;
  const spot = memorial ? plaque : finds.reduce((a, b) => !a || dist(site, b) < dist(site, a) ? b : a, null);
  if (!spot || dist(site, spot) > 65) return null;

  // Stand beside the marker, not inside its post or the sea cow's pool.
  let best = null, cost = Infinity;
  for (const r of [2, 4]) for (let i = 0; i < 8; i++) {
    const x = spot.x + r * Math.sin(i * Math.PI / 4), z = spot.z + r * Math.cos(i * Math.PI / 4);
    if (!world.free(x, z, COW_RADIUS, avoid, extras)) continue;
    const d = dist(site, { x, z }) + (world.roadAt(x, z) ? 0 : 8);
    if (d < cost) { cost = d; best = { x, z, label: memorial ? 'sea cow memorial' : 'truffle trail' }; }
  }
  return best;
}

export function trailWalk(world) {
  let site, target = null, arrived;
  return {
    get target() { return target; },
    update(pos, avoid, extras) {
      if (arrived && dist(pos, arrived) <= 12) return `walk complete: ${guideName(site)}’s ${arrived.label}`;
      arrived = null;
      if (target && dist(pos, target) > 120) target = null;
      if (!target) {
        // Only look across a chunk edge when the cow is within earshot of it.
        for (let cz = Math.floor((pos.z - 5) / CHUNK); cz <= Math.floor((pos.z + 5) / CHUNK); cz++) {
          for (let cx = Math.floor((pos.x - 5) / CHUNK); cx <= Math.floor((pos.x + 5) / CHUNK); cx++) {
            const c = world.chunk(cx, cz), s = c.sites.find(s => s.guide && dist(s, pos) <= 5);
            if (!s) continue;
            target = destination(world, s, c.finds, avoid, extras);
            if (target) { site = s; break; }
          }
          if (target) break;
        }
      }
      if (!target) return '';
      const d = dist(pos, target);
      if (d <= 2 && world.free(pos.x, pos.z, COW_RADIUS, avoid, extras)) {
        arrived = target; target = null;
        return `walk complete: ${guideName(site)}’s ${arrived.label}`;
      }
      return `${guideName(site)}: ${target.label}, ${Math.ceil(d)} m ${bearing(pos, target)}.`;
    },
  };
}

// Sculpted Jersey trail guide cow with bandana (or fallback geometry if GLB hasn't loaded).
let geometry, material, guideMat;
export function guideMesh(THREE, art) {
  if (art?.models?.guide) {
    guideMat ||= new THREE.MeshLambertMaterial({ vertexColors: true, map: art.tex?.cowFur || null });
    const g = new THREE.Group();
    art.models.guide.traverse(o => {
      if (!o.isMesh) return;
      const m = new THREE.Mesh(o.geometry, guideMat);
      m.position.copy(o.position); m.rotation.copy(o.rotation); m.scale.copy(o.scale);
      g.add(m);
    });
    g.rotation.y = Math.PI; // face along road nicely
    return g;
  }
  if (!geometry) {
    const cube = new THREE.BoxGeometry(1, 1, 1), vertices = [], colors = [], indices = [];
    const p = cube.attributes.position, n = cube.attributes.normal;
    const block = (x, y, z, w, h, d, ink) => {
      const base = vertices.length / 3, c = new THREE.Color(ink);
      for (let i = 0; i < p.count; i++) {
        vertices.push(x + w*p.getX(i), y + h*p.getY(i), z + d*p.getZ(i));
        const light = .78 + .15*n.getY(i) + .05*n.getZ(i);
        colors.push(c.r*light, c.g*light, c.b*light);
      }
      for (const i of cube.index.array) indices.push(base + i);
    };
    const coat = '#fff6df', spot = '#473b32', nose = '#e8a69f';
    block(0, .83, .16, .86, .75, 1.57, coat);
    block(0, .96, .38, .87, .47, .45, spot);
    for (const x of [-.28, .28]) for (const z of [-.35, .73]) block(x, .25, z, .22, .5, .23, spot);
    block(0, 1.24, -.68, .59, .65, .51, coat);
    block(0, 1.09, -.9, .53, .22, .2, nose);
    for (const side of [-1, 1]) {
      block(side*.40, 1.41, -.66, .30, .15, .20, spot);
      block(side*.24, 1.34, -.938, .09, .085, .025, spot);
    }
    cube.dispose();
    geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices); geometry.computeBoundingSphere();
    material = new THREE.MeshBasicMaterial({ vertexColors: true });
  }
  return new THREE.Mesh(geometry, material);
}

export function drawGuide(g, X, Y, k, site) {
  g.save(); g.translate(X(site.x), Y(site.z)); g.scale(k, k);
  g.fillStyle = '#473b32'; g.fillRect(-.52, -.82, 1.04, .26); g.fillRect(-.48, -.48, .96, 1.48);
  g.fillStyle = '#fff6df'; g.fillRect(-.39, -.44, .78, 1.36); g.fillRect(-.29, -.93, .58, .53);
  g.fillStyle = '#473b32'; g.fillRect(-.39, .24, .52, .48);
  g.fillStyle = '#e8a69f'; g.fillRect(-.23, -1, .46, .18); g.restore();
  g.save(); g.textAlign = 'center'; g.font = 'bold 12px system-ui, sans-serif'; g.lineWidth = 3;
  g.strokeStyle = '#fffdf7'; g.fillStyle = '#2b2a28';
  const name = guideName(site), x = X(site.x), y = Y(site.z - 1) - 4;
  g.strokeText(name, x, y); g.fillText(name, x, y); g.restore();
}
