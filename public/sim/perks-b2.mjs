import * as THREE from 'three';
import { lambertMaterial } from '../gpu.mjs';
import { BURST, SLIDE, TROT, byFence, glide } from '../grazing-b2.mjs';
import { playChime, playClod, playWhoosh } from './audio.mjs';

// Page-side cues for batch 2: the butter slide, the fence burst, the dinner bell, mud clods
// and the craving bubble. The server prices every bonus; a slide and a burst stay under its trot cap.
const RING_MS = 1600;

export function createB2Cues({ scene, camera, toast }) {
  let run = null;
  let seen = null;
  let slide = null;
  let wasTrotting = false;
  let burstUntil = 0;
  let burstFor = -1;
  let lastX = NaN;
  let lastZ = NaN;
  const rings = [];
  const clods = [];

  const bubble = document.createElement('div');
  bubble.id = 'crave';
  bubble.style.cssText = 'position:fixed;top:112px;left:50%;transform:translateX(-50%);display:none;padding:8px 14px;'
    + 'border-radius:999px;background:#fffdf6;color:#3b2f22;font:600 16px var(--display, sans-serif);'
    + 'box-shadow:0 2px 6px #0004;pointer-events:none;white-space:nowrap;z-index:5;transition:transform .25s';
  document.body.append(bubble);

  const ringGeo = new THREE.TorusGeometry(1, 0.08, 6, 32);
  const clodGeo = new THREE.SphereGeometry(0.07, 6, 4);
  const mud = lambertMaterial({ color: '#5b4330' });

  function ringFood(list, me) {
    // Rarer food rings higher; each chime pans toward its patch so it can be found by ear.
    list.forEach((f, i) => {
      const bearing = Math.atan2(f.x - me.x, f.z - me.z);
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
      const pan = Math.max(-1, Math.min(1, right.x * Math.sin(bearing) + right.z * Math.cos(bearing)));
      playChime(330 * 2 ** ((f.pts - 3) / 5 * 2), pan, i * 0.22);
      const mat = new THREE.MeshBasicMaterial({ color: f.pts >= 8 ? '#ffd65a' : '#fff3c4', transparent: true });
      const ring = new THREE.Mesh(ringGeo, mat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(f.x, 0.4 + (f.pts - 3) * 0.5, f.z);
      ring.userData.born = performance.now() + i * 220;
      scene.add(ring);
      rings.push(ring);
    });
  }

  return {
    get state() {
      return { sliding: !!slide, speed: slide?.speed ?? 0, burst: burstUntil > performance.now(), crave: bubble.style.display === 'none' ? '' : bubble.textContent, rings: rings.length };
    },
    // Speed for this frame's step while a fence burst lasts, else null.
    burst(now) {
      return now < burstUntil ? BURST.speed : null;
    },
    // Butter hooves: a step to take this frame instead of normal walking, or null.
    glide({ player, world, trotting, wantX, wantZ, dt, pace, free }) {
      const vx = (player.pos.x - lastX) / dt;
      const vz = (player.pos.z - lastZ) / dt;
      lastX = player.pos.x;
      lastZ = player.pos.z;
      const released = wasTrotting && !trotting;
      wasTrotting = trotting;
      if (!run?.buffs.butter || !free || !(dt > 0)) return (slide = null);
      const drop = (dx, dz) => world.groundY(player.pos.x, player.pos.z) - world.groundY(player.pos.x + dx, player.pos.z + dz);
      if (!slide) {
        const v = Math.hypot(vx, vz);
        if (!released || !(v > 2) || drop(vx / v, vz / v) < SLIDE.start) return null;
        slide = { dx: vx / v, dz: vz / v, speed: Math.min(v, TROT) };
        toast('wheee! butter hooves', 1200);
      }
      const next = glide(slide, wantX, wantZ, drop(slide.dx, slide.dz), dt);
      if (!next || trotting) return (slide = null);
      slide = next;
      const s = Math.min(next.speed, TROT * pace) * dt;
      return { x: next.dx * s, z: next.dz * s, speed: s / dt };
    },
    // A wall stops the slide.
    blocked() {
      slide = null;
    },
    update(grazing) {
      const prev = seen;
      run = grazing;
      seen = grazing && { charged: grazing.charged, bursts: grazing.bursts, mud: grazing.mud, clods: grazing.clods,
        dinner: grazing.dinner?.at ?? 0, crave: grazing.crave?.zone ?? '', craved: grazing.craved };
      if (!grazing?.buffs.picky || !grazing.crave) bubble.style.display = 'none';
      else {
        bubble.textContent = `💭 ${grazing.crave.name}`;
        bubble.style.display = '';
      }
      if (!prev || !seen) return;
      if (seen.charged && !prev.charged) {
        playChime(660, 0, 0);
        toast('fence charged! turn away for a burst', 1800);
      }
      if (seen.bursts > prev.bursts && burstFor < seen.bursts) {
        burstFor = seen.bursts;
        if (performance.now() >= burstUntil) burstUntil = performance.now() + BURST.ms;
      }
      if (seen.mud > prev.mud) toast('muddy hooves! the next 3 bites shake off clods', 1800);
      if (seen.clods > prev.clods) {
        playClod();
        setTimeout(() => toast(`a clod shakes off! +3 cargo`, 1600), 1700);
        for (let i = 0; i < 6; i++) {
          const c = new THREE.Mesh(clodGeo, mud);
          c.position.copy(camera.position).add(new THREE.Vector3((Math.random() - 0.5) * 0.8, -1.1, -0.9).applyQuaternion(camera.quaternion));
          c.userData.v = new THREE.Vector3((Math.random() - 0.5) * 2, 2 + Math.random(), (Math.random() - 0.5) * 2);
          c.userData.born = performance.now();
          scene.add(c);
          clods.push(c);
        }
      }
      if (seen.dinner && seen.dinner !== prev.dinner) {
        if (grazing.dinner.rings.length) ringFood(grazing.dinner.rings, camera.position);
        else toast('no ripe food near enough to ring', 1400);
        if (grazing.dinner.echo && grazing.dinner.rings.length) {
          const again = grazing.dinner.rings;
          setTimeout(() => { ringFood(again, camera.position); toast('the burrs ring the dinner bell again', 1600); }, 900);
        }
      }
      if (seen.craved > prev.craved) {
        setTimeout(() => toast('craving met! +12 cargo', 1800), 1700);
        bubble.style.transform = 'translateX(-50%) scale(1.25)';
        setTimeout(() => (bubble.style.transform = 'translateX(-50%)'), 300);
      }
    },
    tick({ player, now }) {
      // Turning away from a charged fence spends it straight away; the server books the burst on her next report.
      if (run?.charged && burstFor < (run.bursts ?? 0) + 1 && !byFence(player.pos)) {
        burstFor = (run.bursts ?? 0) + 1;
        burstUntil = now + BURST.ms;
        playWhoosh();
        toast('burst!', 1000);
      }
      for (let i = rings.length - 1; i >= 0; i--) {
        const r = rings[i], k = (now - r.userData.born) / RING_MS;
        r.visible = k >= 0;
        r.scale.setScalar(1 + Math.max(0, k) * 3);
        r.material.opacity = Math.max(0, 1 - k);
        if (k >= 1) {
          scene.remove(r);
          r.material.dispose();
          rings.splice(i, 1);
        }
      }
      for (let i = clods.length - 1; i >= 0; i--) {
        const c = clods[i], age = (now - c.userData.born) / 1000;
        c.userData.v.y -= 9.8 * 0.016;
        c.position.addScaledVector(c.userData.v, 0.016);
        if (age > 1) {
          scene.remove(c);
          clods.splice(i, 1);
        }
      }
    },
  };
}
