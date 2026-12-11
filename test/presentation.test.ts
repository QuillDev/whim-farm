import assert from 'node:assert/strict';
import test from 'node:test';
import { BARN, worldFor } from '../lib/world.mjs';
import { advanceGait, poseFeet } from '../public/sim/gait.mjs';
import { createBisonCamera } from '../public/sim/bison-camera.mjs';

test('stride follows distance at different frame rates and settles after a warp', () => {
  function walk(fps: number) {
    const gait = { speed: 0, stride: 0 };
    for (let i = 0; i <= fps; i++) advanceGait(gait, 1.2 * i / fps, 0, i / fps);
    return gait;
  }
  const gait = walk(30);
  assert.ok(Math.abs(gait.stride - walk(120).stride) < 1e-8);
  const phase = gait.stride;
  for (let i = 1; i <= 60; i++) advanceGait(gait, 60, 0, 1 + i / 60);
  assert.equal(gait.stride, phase);
  const feet = new Float32Array(8);
  poseFeet(gait, feet);
  assert.ok(feet.every(v => Math.abs(v) < 1e-4));
});

test('trotting lifts diagonal pairs and never pushes a hoof underground', () => {
  const feet = new Float32Array(8);
  for (let i = 0; i < 64; i++) {
    poseFeet({ weight: 1, stride: i / 64, trot: 1 }, feet);
    assert.equal(feet[1], feet[7]);
    assert.equal(feet[3], feet[5]);
    assert.ok(feet[1] >= 0 && feet[3] >= 0 && feet[1] * feet[3] === 0);
    if (i === 16) assert.ok(feet[3] > 0.1);
  }
});

function setup(aspect = 1.7) {
  const world = worldFor('pasture');
  const follow = createBisonCamera(world);
  const avatar = { position: { x: 0, y: 0, z: 14 }, visible: true };
  const camera = {
    aspect, x: 0, y: 0, z: 0, pitch: 0, yaw: 0,
    position: { set(x: number, y: number, z: number) { Object.assign(camera, { x, y, z }); } },
    rotation: { set(pitch: number, yaw: number) { Object.assign(camera, { pitch, yaw }); } },
  };
  const frame = (yaw = 0, pitch = -0.1) => follow(camera, avatar, yaw, pitch, 1 / 60);
  frame();
  return { camera, avatar, frame };
}

test('bison stays centered through turns, with extra distance in portrait', () => {
  const { camera, frame } = setup();
  assert.equal(camera.x, 0);
  assert.ok(setup(0.46).camera.z > camera.z);
  frame(Math.PI / 2);
  assert.ok(camera.x > 5);
  assert.equal(camera.z, 14);
  assert.equal(camera.yaw, Math.PI / 2);
  for (let i = 0; i < 60; i++) frame(0, -1.3);
  assert.ok(camera.y > 7 && camera.pitch < -1);
});

test('barn retracts the camera without pitching it into the ground, then releases smoothly', () => {
  const { camera, avatar, frame } = setup();
  const initialPitch = camera.pitch;
  const wall = BARN.z + BARN.d / 2;
  Object.assign(avatar.position, { x: BARN.x, z: wall + 1 });
  frame(Math.PI);
  assert.ok(camera.z > wall && camera.z < wall + 1);
  assert.equal(camera.pitch, initialPitch);
  assert.equal(avatar.visible, false);
  frame();
  assert.ok(camera.z < wall + 3);
  for (let i = 0; i < 60; i++) frame();
  assert.ok(camera.z > wall + 6);
  assert.equal(avatar.visible, true);
});
