import * as THREE from 'three';
import { inStorm } from './storms.mjs';
import { FENCE } from './world.mjs';
import { RIDGE_HAZE } from './horizon.mjs';

export function paintWeather(g, X, Y, k, world, event) {
  if (!event) return;
  g.save();
  g.beginPath();
  g.rect(0, 0, g.canvas.width, g.canvas.height);
  g.rect(X(-FENCE - 3), Y(-FENCE - 3), (FENCE + 3) * 2 * k, (FENCE + 3) * 2 * k);
  g.moveTo(X(world.seaCow.x) + (world.seaCow.r + 10) * k, Y(world.seaCow.z));
  g.arc(X(world.seaCow.x), Y(world.seaCow.z), (world.seaCow.r + 10) * k, 0, Math.PI * 2);
  g.clip('evenodd');

  g.beginPath();
  g.arc(X(event.x), Y(event.z), event.radius * k, 0, Math.PI * 2);
  g.fillStyle = g.strokeStyle = event.stage === 'aftermath' ? '#ffe887' : event.tint;
  if (event.stage !== 'warning') {
    g.globalAlpha = 0.32;
    g.fill();
  }
  g.globalAlpha = 0.95;
  g.lineWidth = Math.max(1.5, k * 0.35);
  if (event.stage === 'warning') g.setLineDash([4, 4]);
  g.stroke();
  g.restore();
}

// One instanced batch for active weather particles; no per-flake lights or shadows.
export function weatherScene(scene, gradient, world) {
  const count = 160;
  const dummy = new THREE.Object3D();
  const motes = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshBasicMaterial(),
    count,
  );
  motes.visible = false;
  scene.add(motes);

  // The strip foot and the fully fogged terrain must meet at the same display color.
  gradient.haze.value = scene.fog.color;
  const top = new THREE.Color(), bottom = new THREE.Color(), haze = new THREE.Color();
  let lastStage, lastTint, lastBlowing, lastRange;
  let remaining = 0, near = 0, far = 0;

  return (event, x, z, t, range, dt) => {
    const local = inStorm(world, event, x, z);
    const blowing = local && event?.stage === 'active';
    const sand = blowing && event.kind === 'sandstorm';
    const stage = event?.stage;
    const tint = event?.tint;
    const cap = range * 0.91;
    if (stage !== lastStage || tint !== lastTint || blowing !== lastBlowing || range !== lastRange) {
      const first = lastRange === undefined;
      lastStage = stage;
      lastTint = tint;
      lastBlowing = blowing;
      lastRange = range;
      top.set(stage === 'warning' || blowing ? tint : '#5fa8f0');
      bottom.set(blowing ? tint : '#bfe3ff');
      haze.set(blowing ? tint : RIDGE_HAZE);
      far = Math.min(cap, sand ? 20 : blowing ? 58 : Infinity);
      near = blowing ? 3 : Math.min(55, cap * 0.67);
      if (event) motes.material.color.set(tint);
      remaining = first ? 0 : 0.85;
      if (first) {
        gradient.top.value.copy(top);
        gradient.bottom.value.copy(bottom);
        scene.fog.color.copy(haze);
        gradient.storm.value = Number(blowing);
        scene.fog.near = near;
        scene.fog.far = far;
      }
    }

    if (remaining > 0) {
      const step = Math.min(1, dt / remaining);
      gradient.top.value.lerp(top, step);
      gradient.bottom.value.lerp(bottom, step);
      scene.fog.color.lerp(haze, step);
      gradient.storm.value += (Number(blowing) - gradient.storm.value) * step;
      scene.fog.far = Math.min(cap, scene.fog.far + (far - scene.fog.far) * step);
      scene.fog.near = Math.min(scene.fog.far - 1, scene.fog.near + (near - scene.fog.near) * step);
      remaining = Math.max(0, remaining - dt);
    }

    motes.visible =
      event?.stage === 'active' && Math.hypot(x - event.x, z - event.z) < range + event.radius;

    if (motes.visible) {
      const fire = event.kind === 'wildfire';
      const snow = event.kind === 'blizzard';
      const flood = event.kind === 'flood';
      const dust = event.kind === 'sandstorm';
      let visibleCount = 0;

      for (let i = 0; i < count; i++) {
        const angle = i * 2.4;
        const radius = event.radius * Math.sqrt((i + 0.5) / count);
        const wave = (t * 0.65 + i * 0.618) % 1;
        const px = event.x + Math.cos(angle) * radius + (dust || snow ? wave * 3 : 0);
        const pz = event.z + Math.sin(angle) * radius;
        if (!inStorm(world, event, px, pz)) continue;

        const h = world.groundY(px, pz);
        dummy.position.set(
          px,
          h + (snow ? (1 - wave) * 7 : flood ? 0.35 : fire ? 0.55 + wave * 1.6 : wave * 4),
          pz,
        );
        dummy.scale.set(
          flood ? 2 : dust ? 1.1 : fire ? 0.52 : 0.21,
          flood ? 0.15 : fire ? 1.2 * (1 - wave) + 0.3 : 0.22,
          flood ? 1 : fire ? 0.52 : 0.21,
        );
        dummy.updateMatrix();
        motes.setMatrixAt(visibleCount++, dummy.matrix);
      }
      motes.count = visibleCount;
      motes.instanceMatrix.needsUpdate = true;
      motes.computeBoundingSphere();
    }

    return sand;
  };
}
