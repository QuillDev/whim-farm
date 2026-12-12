import * as THREE from 'three';
import { CHARGE } from '../charge.mjs';

// The cows a lunge from (x, z) facing yaw would take points from, nearest the line first, as the server picks them.
export function chargeTargets(x, z, yaw, cows, isSafe) {
  const dx = -Math.sin(yaw), dz = -Math.cos(yaw);
  for (let k = 0; k <= CHARGE.length; k += 0.5) if (isSafe(x + dx * k, z + dz * k)) return [];
  const hits = [];
  for (const c of cows) {
    const k = Math.min(CHARGE.length, Math.max(0, (c.x - x) * dx + (c.z - z) * dz));
    const gap = Math.hypot(c.x - x - dx * k, c.z - z - dz * k);
    if (gap <= CHARGE.reach && !isSafe(c.x, c.z)) hits.push({ cow: c, gap });
  }
  return hits.sort((a, b) => a.gap - b.gap).slice(0, CHARGE.hits).map(h => h.cow);
}

// Everything within reach of the lunge line: a strip with round ends, draped on the ground ahead of her.
export function createChargeAim(scene, world) {
  const r = CHARGE.reach, length = CHARGE.length;
  const shape = new THREE.Shape();
  shape.moveTo(r, 0);
  shape.lineTo(r, length);
  shape.absarc(0, length, r, 0, Math.PI, false);
  shape.lineTo(-r, 0);
  shape.absarc(0, 0, r, Math.PI, Math.PI * 2, false);
  const geo = new THREE.ShapeGeometry(shape, 16);
  geo.rotateX(-Math.PI / 2);
  const verts = geo.attributes.position;
  const base = verts.array.slice();
  const mark = new THREE.MeshBasicMaterial({ color: '#ff3b1f', transparent: true, opacity: 0.32, depthWrite: false });
  const strip = new THREE.Mesh(geo, mark);
  strip.frustumCulled = false;
  strip.visible = false;
  scene.add(strip);

  const ringGeo = new THREE.RingGeometry(1.0, 1.35, 32);
  ringGeo.rotateX(-Math.PI / 2);
  const rings = new THREE.InstancedMesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#ff3b1f', depthWrite: false }), CHARGE.hits);
  rings.frustumCulled = false;
  rings.count = 0;
  rings.visible = false;
  scene.add(rings);
  const m = new THREE.Matrix4();

  return function update(aim, targets = []) {
    strip.visible = !!aim;
    rings.visible = !!aim && targets.length > 0;
    if (!aim) return;
    const y0 = world.groundY(aim.x, aim.z);
    const cos = Math.cos(aim.yaw), sin = Math.sin(aim.yaw);
    for (let i = 0; i < verts.count; i++) {
      const lx = base[3 * i], lz = base[3 * i + 2];
      verts.setY(i, world.groundY(aim.x + lx * cos + lz * sin, aim.z - lx * sin + lz * cos) - y0 + 0.07);
    }
    verts.needsUpdate = true;
    strip.position.set(aim.x, y0, aim.z);
    strip.rotation.y = aim.yaw;
    strip.updateMatrixWorld();
    rings.count = targets.length;
    targets.forEach((c, i) => rings.setMatrixAt(i, m.makeTranslation(c.x, world.groundY(c.x, c.z) + 0.08, c.z)));
    rings.instanceMatrix.needsUpdate = true;
  };
}
