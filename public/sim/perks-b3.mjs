import * as THREE from 'three';
import { SPAWN } from '../world.mjs';
import { cuteCowMaterial } from './cow-material.mjs';
import { createGoose } from './goose-model.mjs';
import { createGooseFollow } from './goose-follow.mjs';
import { lambertMaterial } from '../gpu.mjs';
import { playBell, playHonk, playSneeze } from './audio.mjs';

// Page-side cues for batch 3 buffs: the goose and her eggs, the picnic blanket, burrs on the coat,
// the sneeze and the chew. The server prices all of it; the page only claims an egg it walks over.
const EGG_PICKUP = 2;
const STILL_MS = 400;
const SNOUT_Z = -0.6; // where buildSnout holds it

function buildEgg() {
  const egg = new THREE.Mesh(new THREE.SphereGeometry(0.28, 14, 10),
    new THREE.MeshMatcapMaterial({ matcap: cuteCowMaterial().matcap, color: '#ffca31' }));
  egg.scale.set(1, 1.3, 1);
  return egg;
}

function buildBlanket() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    g.fillStyle = (x + y) % 2 ? '#d8423a' : '#fbf3e4';
    g.fillRect(x * 8, y * 8, 8, 8);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 3.2), lambertMaterial({ map: tex }));
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

// Burrs ride on the snout, so she sees them on her own coat.
function buildBurrs(snout) {
  const mat = lambertMaterial({ color: '#6b4a24' });
  const spots = [[-0.22, 0.12, -0.05], [0.2, 0.14, 0.02], [0.02, 0.16, 0.1]];
  return spots.map(([x, y, z]) => {
    const burr = new THREE.Mesh(new THREE.IcosahedronGeometry(0.06, 0), mat);
    burr.position.set(x, y, z);
    burr.visible = false;
    snout.add(burr);
    return burr;
  });
}

export function createB3Cues({ scene, camera, world, travel, snout, toast: show }) {
  // A bite's own "nom. +2" toast lands right after the snapshot, so cue text waits until it has faded.
  const toast = (text, ms) => setTimeout(() => show(text, ms), 1700);
  let run = null;
  let seen = null;
  let graze = null;
  let groundY = () => 0;
  // Leave room for the bison silhouette without putting the bird offscreen on phones.
  const homeX = SPAWN.x - Math.min(2.7, camera.aspect * 1.85);
  const homeZ = SPAWN.z - 4.2;
  const follow = createGooseFollow(world, travel);
  const goose = createGoose();
  // Keep every articulated part together even on the phone's near draw budget.
  goose.traverse(o => { if (o.isMesh) o.userData.rank = -1; });
  let honkAt = -Infinity;
  goose.visible = false;
  scene.add(goose);
  const blanket = buildBlanket();
  blanket.visible = false;
  scene.add(blanket);
  const burrs = buildBurrs(snout);
  const eggs = new Map();
  const claiming = new Set();
  let stillSince = 0;
  let lastX = NaN;
  let lastZ = NaN;
  let sneezeUntil = 0;
  let picnicUntil = 0;
  let lastTickNow = 0;

  function syncEggs(list) {
    const ids = new Set(list.map(e => e.id));
    for (const [id, mesh] of eggs) {
      if (ids.has(id)) continue;
      scene.remove(mesh);
      eggs.delete(id);
      claiming.delete(id);
    }
    for (const e of list) {
      if (eggs.has(e.id)) continue;
      const mesh = buildEgg();
      mesh.userData.armed = false; // she has to step off the egg and walk back over it
      mesh.position.set(e.x, groundY(e.x, e.z) + 0.35, e.z);
      mesh.userData.egg = e;
      mesh.userData.baseY = mesh.position.y;
      eggs.set(e.id, mesh);
      scene.add(mesh);
    }
  }

  return {
    goose,
    // Only report a companion when the player has the buff.
    get state() {
      return {
        goose: run?.buffs.goose && goose.visible ? { x: goose.position.x, z: goose.position.z } : null,
        eggs: [...eggs.values()].map(m => ({ ...m.userData.egg })),
        blanket: blanket.visible,
        burrs: burrs.filter(b => b.visible).length,
        sneezing: performance.now() < sneezeUntil,
        still: lastTickNow - stillSince,
        charge: run?.blanket ?? 0,
      };
    },
    connect(ctx) {
      graze = ctx.graze;
      groundY = ctx.groundY;
    },
    update(grazing) {
      run = grazing ?? null;
      if (!run?.buffs.goose) {
        follow.reset();
        honkAt = -Infinity;
      }
      if (!run) {
        seen = null;
        blanket.visible = false;
        for (const b of burrs) b.visible = false;
        syncEggs([]);
        return;
      }
      const was = seen;
      seen = { chews: run.chews, sneezes: run.sneezes, eggsLaid: run.eggsLaid, eggsFound: run.eggsFound,
        picnics: run.picnics, shaken: run.shaken, burrs: run.burrs, blanket: run.blanket };
      if (was) {
        if (run.chews > was.chews) toast(`chew it twice! +${run.chewed} cargo again`, 1800);
        if (run.sneezes > was.sneezes) {
          playSneeze();
          sneezeUntil = performance.now() + 700;
          toast(run.sneezed ? `ACHOO! sneezed up ${run.sneezed.zone === 'find' ? 'truffles' : run.sneezed.zone} +${run.sneezed.pts} cargo` : 'ACHOO! nothing ripe in front of you', 2200);
        }
        if (run.eggsLaid > was.eggsLaid) {
          honkAt = performance.now();
          playHonk();
          toast('honk! the goose laid a golden egg. walk over it', 2200);
        }
        if (run.eggsFound > was.eggsFound) { playBell(0.15); toast('golden egg! +15 cargo', 1800); }
        if (run.blanket >= 4 && was.blanket < 4) toast('blanket charged. stand still for three seconds', 2000);
        if (run.picnics > was.picnics) picnicUntil = performance.now() + 2500;
        if (run.picnics > was.picnics) toast(run.healed ? `picnic! +1 heart for you and ${run.healed} friend${run.healed > 1 ? 's' : ''}` : 'picnic! +1 heart', 2200);
        if (run.burrs > was.burrs) toast('a burr stuck to your coat. moo to shake it off', 1600);
        if (run.shaken > was.shaken) toast(`shook off the burrs +${2 * was.burrs} cargo`, 1800);
      }
      burrs.forEach((b, i) => { b.visible = i < (run.burrs || 0); });
      syncEggs(run.eggs ?? []);
    },
    tick({ player, now, t, playing, reduced }) {
      lastTickNow = now;
      const moved = Math.hypot(player.pos.x - lastX, player.pos.z - lastZ) > 0.02;
      lastX = player.pos.x;
      lastZ = player.pos.z;
      if (moved || player.eating) stillSince = now;
      const ground = groundY(player.pos.x, player.pos.z);

      // The same bird greets arrivals in the pasture and follows the buff owner.
      const active = !!run?.buffs.goose;
      goose.visible = playing && (active || Math.hypot(player.pos.x - homeX, player.pos.z - homeZ) < 38);
      if (goose.visible) {
        if (active) {
          const pose = follow(player, camera.aspect, t);
          goose.position.set(pose.x, pose.y, pose.z);
          goose.rotation.y = pose.yaw;
          const honk = Math.sin(Math.PI * Math.min(1, (now - honkAt) / 480));
          goose.userData.pose(pose.distance, pose.speed, t, reduced ? 0 : honk);
        } else {
          goose.position.set(homeX, 0, homeZ);
          goose.rotation.y = -2.45;
          goose.userData.pose(0, 0, t);
        }
        goose.updateMatrixWorld();
      }

      // Eggs bob; walking over one claims it, and the server checks the range and that nobody took it first.
      for (const [id, mesh] of eggs) {
        mesh.position.y = mesh.userData.baseY + (reduced ? 0 : 0.055 * (1 + Math.sin(t * 3)));
        mesh.rotation.z = reduced ? 0 : 0.12 * Math.sin(t * 2);
        mesh.updateMatrixWorld();
        const d = Math.hypot(mesh.position.x - player.pos.x, mesh.position.z - player.pos.z);
        if (d > EGG_PICKUP + 0.5) mesh.userData.armed = true;
        if (graze && mesh.userData.armed && !claiming.has(id) && d < EGG_PICKUP) {
          claiming.add(id);
          graze({ action: 'egg', id }).catch(() => toast('someone beat you to that egg', 1600));
        }
      }

      // Picnic blanket: spread under her while she stands still on a charged blanket.
      const waiting = !!run?.buffs.picnic && run.blanket >= 4 && now - stillSince > STILL_MS;
      const spread = blanket.visible;
      blanket.visible = waiting || performance.now() < picnicUntil;
      if (blanket.visible && !spread) {
        blanket.position.set(player.pos.x - Math.sin(player.yaw) * 2.4, ground + 0.03, player.pos.z - Math.cos(player.yaw) * 2.4);
        blanket.updateMatrixWorld();
      }

      // Hay fever: the snout jerks with the sneeze.
      snout.position.z = SNOUT_Z - (performance.now() < sneezeUntil ? 0.08 * Math.sin((sneezeUntil - performance.now()) / 700 * Math.PI) : 0);
    },
  };
}
