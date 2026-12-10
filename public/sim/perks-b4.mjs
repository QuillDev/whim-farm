import * as THREE from 'three';
import { lambertMaterial } from '../gpu.mjs';
import { BARN } from '../world.mjs';
import { playBell, playChime } from './audio.mjs';

// Page-side cues for batch 4: the salt toast, the storm cellar box, the bridge bell, the last-straw
// trail home and clover leaves. The server prices every one; nothing here changes points.
const DOOR = { x: BARN.x, z: BARN.z + BARN.d / 2 + 2 };
const TRAIL_DOTS = 40;

function buildCrate() {
  const crate = new THREE.Group();
  const wood = lambertMaterial({ color: '#9b6a3a' });
  const band = lambertMaterial({ color: '#5b3d22' });
  crate.add(new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.8, 1.1), wood));
  for (const y of [-0.25, 0.25]) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.1, 1.14), band);
    b.position.y = y;
    crate.add(b);
  }
  crate.children.forEach(m => (m.position.y += 0.4));
  return crate;
}

function buildBell() {
  const bell = new THREE.Group();
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.8, 6), lambertMaterial({ color: '#6b4a2b' }));
  post.position.y = 0.9;
  const cup = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.34, 10, 1, true), lambertMaterial({ color: '#e2b23a', side: THREE.DoubleSide }));
  cup.position.set(0, 1.5, 0.16);
  bell.add(post, cup);
  bell.userData.cup = cup;
  return bell;
}

export function createB4Cues({ scene, toast, world }) {
  let run = null;
  let seen = null;

  const crate = buildCrate();
  crate.visible = false;
  scene.add(crate);
  const bell = buildBell();
  bell.visible = false;
  scene.add(bell);

  const dotGeo = new THREE.SphereGeometry(0.16, 6, 4);
  const dotMat = new THREE.MeshBasicMaterial({ color: '#ffe07a' });
  const dots = new THREE.InstancedMesh(dotGeo, dotMat, TRAIL_DOTS);
  dots.count = 0;
  dots.frustumCulled = false;
  scene.add(dots);
  const m4 = new THREE.Matrix4();
  let trailAt = 0;

  return {
    get trail() { return dots.count; },
    get crate() { return crate.visible ? { x: crate.position.x, z: crate.position.z } : null; },
    get bell() { return bell.visible ? { x: bell.position.x, z: bell.position.z } : null; },
    update(grazing) {
      run = grazing ?? null;
      if (!run) {
        seen = null;
        crate.visible = bell.visible = false;
        dots.count = 0;
        return;
      }
      const was = seen;
      seen = { salted: run.salted, cellar: !!run.cellar, tolls: run.tolls, straw: run.straw, leaves: run.leaves, wagons: run.wagons, toll: !!run.toll };
      if (was) {
        // After the bite's own toast, which the same reply shows next.
        if (run.salted && !was.salted) setTimeout(() => toast('salted · your next berry bite pays double', 2000), 1700);
        if (run.cellar && !was.cellar) { playChime(520); toast('a drop box opens here · use it to send half your cargo home', 2600); }
        if (run.tolls > was.tolls) { playBell(); toast('the bridge bell banks 10 cargo', 2200); }
        if (run.toll && !was.toll) toast('your cowbell hangs on the bridge', 2000);
        if (run.straw && !was.straw) toast('last straw · a trail home lights up. no healing!', 2400);
        if (!run.straw && was.straw) toast('healed · the trail home goes out', 1800);
        if (run.leaves > was.leaves) toast(`a clover leaf grows · ${run.leaves}/3`, 1800);
        if (run.wagons > was.wagons) toast('the chuck wagon drops a bale behind you', 2000);
      }
      if (run.cellar) {
        crate.position.set(run.cellar.x, world.groundY(run.cellar.x, run.cellar.z), run.cellar.z);
        crate.visible = true;
      } else crate.visible = false;
      if (run.toll) {
        bell.position.set(run.toll.x, world.groundY(run.toll.x, run.toll.z), run.toll.z);
        bell.visible = true;
      } else bell.visible = false;
      if (!run.straw) dots.count = 0;
    },
    tick({ player, now, t }) {
      if (bell.visible) bell.userData.cup.rotation.z = Math.sin(t * 3) * 0.25;
      if (crate.visible) crate.rotation.y = Math.sin(t * 0.8) * 0.1;
      // Last straw: dots along the walkable route to the barn door, refreshed once a second.
      if (!run?.straw || now - trailAt < 1000) return;
      trailAt = now;
      const path = world.route(player.pos.x, player.pos.z, DOOR.x, DOOR.z) ?? [{ x: player.pos.x, z: player.pos.z }, DOOR];
      const pts = [];
      for (let i = 1; i < path.length && pts.length < TRAIL_DOTS; i++) {
        const a = path[i - 1], b = path[i], len = Math.hypot(b.x - a.x, b.z - a.z);
        for (let s = 2; s < len && pts.length < TRAIL_DOTS; s += 3) pts.push({ x: a.x + (b.x - a.x) * s / len, z: a.z + (b.z - a.z) * s / len });
      }
      pts.forEach((p, i) => { m4.makeTranslation(p.x, world.groundY(p.x, p.z) + 0.25, p.z); dots.setMatrixAt(i, m4); });
      dots.count = pts.length;
      dots.instanceMatrix.needsUpdate = true;
    },
  };
}
