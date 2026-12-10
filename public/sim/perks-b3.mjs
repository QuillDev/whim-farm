import * as THREE from 'three';
import { lambertMaterial } from '../gpu.mjs';
import { playBell, playHonk, playSneeze } from './audio.mjs';

// Page-side cues for batch 3 buffs: the goose and her eggs, the picnic blanket, burrs on the coat,
// the sneeze and the chew. The server prices all of it; the page only claims an egg it walks over.
const EGG_PICKUP = 2;
const GOOSE_BEHIND = 2.2;
const STILL_MS = 400;
const SNOUT_Z = -0.6; // where buildSnout holds it

function buildGoose() {
  const goose = new THREE.Group();
  const white = lambertMaterial({ color: '#f6f3ea' });
  const orange = lambertMaterial({ color: '#e8902c' });
  const dark = lambertMaterial({ color: '#2b2a28' });
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 8), white);
  body.scale.set(0.9, 0.8, 1.3);
  body.position.y = 0.4;
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.45, 8), white);
  neck.position.set(0, 0.75, -0.3);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), white);
  head.position.set(0, 0.98, -0.34);
  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.16, 8), orange);
  beak.rotation.x = -Math.PI / 2;
  beak.position.set(0, 0.96, -0.5);
  goose.add(body, neck, head, beak);
  for (const x of [-0.06, 0.06]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 4), dark);
    eye.position.set(x, 1.01, -0.44);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.2, 6), orange);
    leg.position.set(x * 2, 0.1, 0);
    goose.add(eye, leg);
  }
  return goose;
}

function buildEgg() {
  const egg = new THREE.Mesh(new THREE.SphereGeometry(0.28, 14, 10),
    lambertMaterial({ color: '#f2c230', emissive: '#7a5a00' }));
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

export function createB3Cues({ scene, snout, toast: show }) {
  // A bite's own "nom. +2" toast lands right after the snapshot, so cue text waits until it has faded.
  const toast = (text, ms) => setTimeout(() => show(text, ms), 1700);
  let run = null;
  let seen = null;
  let graze = null;
  let groundY = () => 0;
  const goose = buildGoose();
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
      eggs.set(e.id, mesh);
      scene.add(mesh);
    }
  }

  return {
    // For tests: what the page draws.
    get state() {
      return {
        goose: goose.visible ? { x: goose.position.x, z: goose.position.z } : null,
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
      if (!run) {
        seen = null;
        goose.visible = blanket.visible = false;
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
        if (run.eggsLaid > was.eggsLaid) { playHonk(); toast('honk! the goose laid a golden egg. walk over it', 2200); }
        if (run.eggsFound > was.eggsFound) { playBell(0.15); toast('golden egg! +15 cargo', 1800); }
        if (run.blanket >= 4 && was.blanket < 4) toast('blanket charged. stand still for three seconds', 2000);
        if (run.picnics > was.picnics) picnicUntil = performance.now() + 2500;
        if (run.picnics > was.picnics) toast(run.healed ? `picnic! +1 heart for you and ${run.healed} friend${run.healed > 1 ? 's' : ''}` : 'picnic! +1 heart', 2200);
        if (run.burrs > was.burrs) toast('a burr stuck to your coat. moo to shake it off', 1600);
        if (run.shaken > was.shaken) toast(`shook off the burrs +${2 * was.burrs} cargo`, 1800);
      }
      goose.visible = !!run.buffs.goose;
      burrs.forEach((b, i) => { b.visible = i < (run.burrs || 0); });
      syncEggs(run.eggs ?? []);
    },
    tick({ player, now, t }) {
      lastTickNow = now;
      const moved = Math.hypot(player.pos.x - lastX, player.pos.z - lastZ) > 0.02;
      lastX = player.pos.x;
      lastZ = player.pos.z;
      if (moved || player.eating) stillSince = now;
      const ground = groundY(player.pos.x, player.pos.z);

      // Golden goose: waddles a couple of metres behind her.
      if (goose.visible) {
        const bx = player.pos.x + Math.sin(player.yaw) * GOOSE_BEHIND;
        const bz = player.pos.z + Math.cos(player.yaw) * GOOSE_BEHIND;
        goose.position.x += (bx - goose.position.x) * 0.06;
        goose.position.z += (bz - goose.position.z) * 0.06;
        goose.position.y = groundY(goose.position.x, goose.position.z) + Math.abs(Math.sin(t * 8)) * 0.05;
        goose.rotation.y = Math.atan2(-(player.pos.x - goose.position.x), -(player.pos.z - goose.position.z));
        goose.updateMatrixWorld(); // the render loop only refreshes the props it knows about
      }

      // Eggs bob; walking over one claims it, and the server checks the range and that nobody took it first.
      for (const [id, mesh] of eggs) {
        mesh.rotation.y = t * 1.5;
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
