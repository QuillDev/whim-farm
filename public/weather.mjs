import * as THREE from 'three';
import { inStorm } from './storms.mjs';
import { FENCE } from './world.mjs';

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

  let lastSlot = -1;
  let lastX = NaN;
  let lastZ = NaN;
  let lastStage = '';
  let lastLocal = null;
  let lastRange = -1;

  return (event, x, z, t, range) => {
    const local = inStorm(world, event, x, z);
    const blowing = local && event?.stage === 'active';
    const sand = blowing && event.kind === 'sandstorm';
    const slot = event ? event.slot : -1;
    const ex = event ? event.x : 0;
    const ez = event ? event.z : 0;
    const stage = event ? event.stage : '';

    if (
      slot !== lastSlot ||
      ex !== lastX ||
      ez !== lastZ ||
      stage !== lastStage ||
      local !== lastLocal ||
      range !== lastRange
    ) {
      lastSlot = slot;
      lastX = ex;
      lastZ = ez;
      lastStage = stage;
      lastLocal = local;
      lastRange = range;

      const haze = event?.stage === 'warning' || blowing;
      gradient.top.value.set(haze ? event.tint : '#5fa8f0');
      gradient.bottom.value.set(blowing ? event.tint : '#bfe3ff');
      scene.fog.color.set(blowing ? event.tint : '#bfe3ff');
      scene.fog.far = Math.min(range * 1.05, sand ? 20 : blowing ? 58 : Infinity);
      scene.fog.near = blowing ? 3 : scene.fog.far * 0.58;
      if (event) motes.material.color.set(event.tint);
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
