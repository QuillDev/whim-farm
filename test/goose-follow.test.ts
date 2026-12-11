import assert from 'node:assert/strict';
import test from 'node:test';
import { BARN, SPAWN, worldFor } from '../public/world.mjs';
import { createGooseFollow } from '../public/sim/goose-follow.mjs';
import { createBisonCamera } from '../public/sim/bison-camera.mjs';

const world = worldFor('pasture');
const player = (animal = 'cow') => ({ animal, pos: { ...SPAWN, y: 0 }, yaw: 0 });

test('goose stays left of aim and inside both camera views, standing and trotting', () => {
  for (const aspect of [0.46, 1, 16 / 9]) for (const third of [false, true]) {
    const p = { ...player(third ? 'bison' : 'cow'), thirdPerson: third };
    const follow = createGooseFollow(world);
    const chase = createBisonCamera(world);
    const camera = {
      aspect, y: 1.55, z: 0, pitch: -0.1,
      position: { set(_: number, y: number, z: number) { Object.assign(camera, { y, z }); } },
      rotation: { set(pitch: number) { camera.pitch = pitch; } },
    };
    for (let frame = 0; frame <= 60; frame++) {
      if (frame) p.pos.z -= 7 / 60;
      camera.z = p.pos.z;
      if (third) chase(camera, { position: p.pos }, 0, -0.1, 1 / 60);
      const g = follow(p, aspect, frame / 60);
      const dz = camera.z - g.z, dy = camera.y - g.y;
      const c = Math.cos(camera.pitch), s = Math.sin(camera.pitch);
      const halfHeight = (dz * c - dy * s) * Math.tan(36 * Math.PI / 180);
      assert.ok(g.x < -0.4 && Math.abs(g.x) + 0.45 < aspect * halfHeight);
      assert.ok(dy * c + dz * s < halfHeight);
      assert.ok((dy - 1.5) * c + dz * s > -halfHeight);
    }
  }
});

test('camera toggle and U-turn keep the goose clear of the player', () => {
  for (const animal of ['cow', 'bison']) {
    const p = player(animal), follow = createGooseFollow(world);
    assert.ok(follow(p, 1, 0).z < p.pos.z);
    for (let i = 1; i <= 120; i++) {
      if (i === 61) p.yaw = Math.PI;
      const g = follow(p, 1, i / 60, true);
      assert.ok(Math.hypot(g.x - p.pos.x, g.z - p.pos.z) > 1.55);
      if (i === 60) assert.ok(g.z > p.pos.z && g.x < p.pos.x);
      if (i === 120) assert.ok(g.z < p.pos.z && g.x > p.pos.x);
    }
  }
});

test('goose gait follows distance, settles and resets on teleport and reacquisition', () => {
  function walk(fps: number) {
    const p = player(), follow = createGooseFollow(world);
    for (let i = 0; i <= fps; i++) {
      p.pos.z = SPAWN.z - 4 * i / fps;
      follow(p, 1.7, i / fps);
    }
    const g = follow(p, 1.7, 1);
    assert.ok(g.speed > 0.7 && g.speed <= 1);
    for (let i = 1; i <= fps; i++) follow(p, 1.7, 1 + i / fps);
    assert.ok(g.speed < 0.001);
    const distance = g.distance;
    p.pos.z = 58;
    follow(p, 1.7, 2.01);
    assert.ok(Math.abs(g.z - p.pos.z) < 4 && g.y > 0);
    assert.equal(g.y, world.groundY(g.x, g.z));
    assert.equal(g.distance, 0);
    follow.reset();
    p.yaw = Math.PI;
    assert.ok(follow(p, 1.7, 2.02).z > p.pos.z);
    assert.equal(g.speed, 0);
    return distance;
  }
  const distance = walk(30);
  assert.ok(Math.abs(distance - 4) < 0.01 && Math.abs(distance - walk(120)) < 0.01);
});

test('a goose summoned facing a barn wall has a clear spot beside the player', () => {
  const p = player(), follow = createGooseFollow(world);
  p.pos.x = BARN.x;
  p.pos.z = BARN.z + BARN.d / 2 + 0.9;
  const g = follow(p, 0.46, 0);
  assert.ok(world.free(g.x, g.z, 0.5));
  assert.ok(Math.abs(g.x - p.pos.x) > 1.4);
  follow(p, 0.46, 0.1);
  assert.equal(g.distance, 0);
});
