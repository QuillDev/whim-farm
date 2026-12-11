import * as THREE from 'three';
import { lambertMaterial } from '../gpu.mjs';
import { playBell, playSniff } from './audio.mjs';
import { createB2Cues } from './perks-b2.mjs';
import { createB4Cues } from './perks-b4.mjs';
import { createB3Cues } from './perks-b3.mjs';

// Page-side cues for buffs the server already priced: the sniffing snout, the barn owl,
// the cowbell and recipe toasts. Nothing here changes points.
const SNIFF_STILL_MS = 900;
const OWL_LAND = 4;

function buildOwl() {
  const owl = new THREE.Group();
  const brown = lambertMaterial({ color: '#9a6b3f' });
  const cream = lambertMaterial({ color: '#f3e3c3' });
  const dark = lambertMaterial({ color: '#2b2a28' });
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 8), brown);
  body.scale.set(1, 1.2, 0.9);
  const face = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8), cream);
  face.position.set(0, 0.1, 0.13);
  face.scale.set(1, 0.8, 0.5);
  owl.add(body, face);
  for (const x of [-0.07, 0.07]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), dark);
    eye.position.set(x, 0.13, 0.21);
    owl.add(eye);
  }
  const wings = [];
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.04, 0.18), brown);
    wing.position.set(side * 0.26, 0.02, 0);
    wing.userData.side = side;
    wings.push(wing);
    owl.add(wing);
  }
  owl.userData.wings = wings;
  return owl;
}

export function createPerkCues({ scene, camera, snout, toast, world, travel }) {
  let run = null;
  let gates = null;
  let mixes = null;
  let owlKey = '';
  let stillSince = 0;
  let lastX = NaN;
  let lastZ = NaN;
  let sniffedFor = '';
  let sniffTurn = 0;

  const owl = buildOwl();
  owl.visible = false;
  scene.add(owl);
  const riding = new THREE.Vector3(0.42, -0.36, -0.95);
  const scratch = new THREE.Vector3();
  let flying = false;
  const b2 = createB2Cues({ scene, camera, toast });
  const b4 = createB4Cues({ scene, toast, world });
  const b3 = createB3Cues({ scene, camera, world, travel, snout, toast });

  return {
    b2,
    goose: b3.goose,
    b4,
    // Where the snout points, for tests; null when the nose has nothing to say.
    sniff: null,
    get owl() {
      return { visible: owl.visible, flying, x: owl.position.x, z: owl.position.z };
    },
    get b3() {
      return b3.state;
    },
    // What batch 3 needs from the page: the graze channel (egg pickups) and the ground height.
    connect(ctx) {
      b3.connect(ctx);
    },
    update(grazing) {
      b3.update(grazing);
      run = grazing ?? null;
      b2.update(run);
      b4.update(run);
      if (!run) {
        gates = mixes = null;
        owlKey = '';
        flying = false;
        owl.visible = false;
        return;
      }
      if (gates !== null && run.gates > gates) {
        playBell();
        toast('ding! close shave · next bite pays double', 2200);
      }
      gates = run.gates;
      if (mixes !== null && run.mixes > mixes) {
        const text = `trail mix! +${10 * run.buffs.mix} cargo`;
        setTimeout(() => toast(text, 2000), 1700);
      }
      mixes = run.mixes;
      owl.visible = !!run.buffs.owl;
      const key = run.owl ? `${run.owl.x},${run.owl.z}` : '';
      if (key !== owlKey) {
        owlKey = key;
        flying = !!run.owl;
        if (flying) toast('your owl flies ahead to a ripe patch', 1800);
      }
    },
    tick({ player, forage, now, t, playing, reduced }) {
      b2.tick({ player, now });
      b4.tick({ player, now, t });
      b3.tick({ player, now, t, playing, reduced });
      // Barn owl: ride on her back until a fresh call, circle the patch, land when she arrives.
      if (owl.visible) {
        const wings = owl.userData.wings;
        if (flying && run?.owl) {
          if (Math.hypot(player.pos.x - run.owl.x, player.pos.z - run.owl.z) < OWL_LAND) flying = false;
          const a = t * 1.6;
          const ground = forage.get(run.owl.zone)?.position.y ?? 0;
          owl.position.set(run.owl.x + Math.cos(a) * 2.2, ground + 3.2 + Math.sin(t * 3) * 0.2, run.owl.z + Math.sin(a) * 2.2);
          owl.rotation.set(0, -a, 0.35);
          for (const w of wings) w.rotation.z = w.userData.side * Math.sin(t * 14) * 0.7;
        } else {
          scratch.copy(riding).applyMatrix4(camera.matrixWorld);
          owl.position.copy(scratch);
          owl.rotation.set(0, player.yaw + Math.PI, 0);
          for (const w of wings) w.rotation.z = w.userData.side * 0.15;
        }
      }

      // Nose for trouble: stand still and the snout swings toward the nearest ripe kind not yet eaten.
      const moved = Math.hypot(player.pos.x - lastX, player.pos.z - lastZ) > 0.02;
      lastX = player.pos.x;
      lastZ = player.pos.z;
      if (moved || player.eating) stillSince = now;
      let target = null;
      if (run?.buffs.nose && now - stillSince > SNIFF_STILL_MS) {
        let best = Infinity;
        for (const [zone, patch] of forage) {
          if (!patch.visible || patch.userData.eaten || zone.startsWith('wagon:') || run.ate.includes(zone)) continue;
          const d = Math.hypot(patch.position.x - player.pos.x, patch.position.z - player.pos.z);
          if (d < best) {
            best = d;
            target = { zone, x: patch.position.x, z: patch.position.z };
          }
        }
      }
      this.sniff = target;
      let turn = 0;
      if (target) {
        const bearing = Math.atan2(-(target.x - player.pos.x), -(target.z - player.pos.z));
        turn = Math.atan2(Math.sin(bearing - player.yaw), Math.cos(bearing - player.yaw));
        turn = Math.max(-0.9, Math.min(0.9, turn));
        if (sniffedFor !== target.zone) {
          sniffedFor = target.zone;
          playSniff();
          toast('sniff sniff… follow your snout', 1400);
        }
      } else if (moved) sniffedFor = '';
      sniffTurn += (turn - sniffTurn) * 0.15;
      snout.rotation.y = sniffTurn;
      snout.position.x = Math.sin(sniffTurn) * 0.25;
    },
  };
}
