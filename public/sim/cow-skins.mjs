import * as THREE from 'three';
import { advanceGait, poseFeet } from './gait.mjs';

// The GLBs have continuous, welded legs. Bake two relative morphs per
// hoof on the shared mesh, tapering to zero at the shoulder and belly.
export function prepareLegs(geometry) {
  if (geometry.morphAttributes.position) return;
  const p = geometry.attributes.position;
  const targets = Array.from({ length: 8 }, () => new THREE.BufferAttribute(new Float32Array(p.count * 3), 3));
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const flex = (1 - THREE.MathUtils.smoothstep(y, 0.12, 0.67))
      * THREE.MathUtils.smoothstep(Math.abs(x), 0.05, 0.24)
      * THREE.MathUtils.smoothstep(Math.abs(z), 0.15, 0.36);
    const index = (z < 0 ? 4 : 0) + (x < 0 ? 2 : 0);
    targets[index].setZ(i, flex);
    targets[index + 1].setY(i, flex);
  }
  geometry.morphTargetsRelative = true;
  geometry.morphAttributes.position = targets;
  geometry.boundingSphere = null;
}

export function tickBison(bison, height, turn = 0, pitch = 0) {
  const { gait, body, head, tail } = bison.userData;
  const now = clock();
  const dt = advanceGait(gait, bison.position.x, bison.position.z, now, 1.2);
  poseFeet(gait, body?.morphTargetInfluences);
  const step = Math.sin(gait.stride * 4 * Math.PI) * gait.weight;
  const ease = -Math.expm1(-15 * dt);
  head.position.y += (height + 0.045 * step - head.position.y) * ease;
  head.rotation.y += (turn - head.rotation.y) * ease;
  head.rotation.x += (pitch - 0.04 * step - head.rotation.x) * ease;
  tail.rotation.z = Math.sin(now * 2.6 + gait.phase) * 0.28 + 0.09 * step;
  if (body) body.scale.y = 1 + 0.018 * step + 0.007 * Math.sin(now * 2 + gait.phase);
}

// The rounded cow rig and small motions every pasture cow shares: blink, ear flick, tail swish,
// a squash on each step, a happy bounce, and leaning into the brush. Works on real meshes (peers, calves)
// and on bare Object3D rigs whose transforms feed the herd's instanced batches.

const clock = () => performance.now() / 1000;
const ON_HEAD = new Set(['eyes', 'earL', 'earR']);
const VISIT_S = 2.2;
const BOUNCE_S = 0.55;

export { cuteCowBodyMaterial, cuteCowMaterial } from './cow-material.mjs';

// Part list of a flat cow GLB. Eyes and ears are authored at cow-local pivots, so they are moved under the head.
export function cowLayout(template) {
  if (!template) return null;
  const parts = [];
  template.traverse(o => {
    if (o.isMesh) parts.push(o);
  });
  const head = parts.find(o => o.name === 'head');
  return parts.map(o => {
    if (o.name === 'body') prepareLegs(o.geometry);
    const onHead = !!head && ON_HEAD.has(o.name);
    return {
      name: o.name,
      geometry: o.geometry,
      map: o.name === 'body' ? o.material?.map || null : null,
      position: onHead ? o.position.clone().sub(head.position) : o.position.clone(),
      rotation: o.rotation.clone(),
      scale: o.scale.clone(),
      onHead,
    };
  });
}

export function firstGeometry(template) {
  let geometry = null;
  template?.traverse(o => {
    if (!geometry && o.isMesh) geometry = o.geometry;
  });
  return geometry;
}

function keepBase(nodes) {
  for (const n of Object.values(nodes)) {
    n.userData.p0 = n.position.clone();
    n.userData.r0 = n.rotation.clone();
    n.userData.s0 = n.scale.clone();
  }
}

// A calf: shorter, plumper barrel and a bigger head (eyes and ears grow with it).
function calfShape(nodes) {
  nodes.body?.scale.multiply(new THREE.Vector3(1.08, 0.92, 0.88));
  if (nodes.head) {
    nodes.head.scale.multiplyScalar(1.22);
    nodes.head.position.y *= 0.92;
    nodes.head.position.z *= 0.88;
  }
  if (nodes.tail) {
    nodes.tail.position.y *= 0.92;
    nodes.tail.position.z *= 0.88;
  }
}

// make(part) returns a Mesh for drawn cows or an Object3D for instanced ones.
// Map the 1.55 standing-height control onto the sculpted head pivot.
export function buildRig(layout, make, { calf = false } = {}) {
  const rig = new THREE.Group();
  const nodes = {};
  const parts = [];
  for (const l of layout) {
    const n = make(l);
    n.name = l.name;
    n.position.copy(l.position);
    n.rotation.copy(l.rotation);
    n.scale.copy(l.scale);
    n.userData.onHead = l.onHead;
    nodes[l.name] = n;
    parts.push(n);
  }
  for (const n of parts) (n.userData.onHead ? nodes.head : rig).add(n);
  if (calf) calfShape(nodes);
  keepBase(nodes);
  return { rig, nodes, parts, far: null, headShift: nodes.head ? nodes.head.position.y - 1.55 : 0 };
}

// The procedural fallback uses the control height directly.
export function rigOf(rig, nodes) {
  keepBase(nodes);
  return { rig, nodes, parts: Object.values(nodes), far: null, headShift: 0 };
}

export function newAnim() {
  const now = clock();
  return { blink: now + Math.random() * 4, flick: now + 2 + Math.random() * 6, side: 1, bounce: -9, visit: -9, vx: 0, vz: 0, far: false, speed: 0, stride: 0, phase: Math.random() * 6 };
}

// Where the camera is and from how far cows switch to their one-mesh look.
// range is the render distance, so cows go one-mesh sooner when the detail level drops.
const view = { x: 0, z: 0, far: 30 };
export function setCowView(x, z, range) {
  view.x = x;
  view.z = z;
  view.far = Math.min(50, Math.max(24, range * 0.21));
}

export function cowBounce(cow) {
  cow.userData.anim.bounce = clock();
}

export function isVisiting(cow) {
  return clock() - cow.userData.anim.visit < VISIT_S;
}

// Lean into the brush at (x, z) with eyes shut, and flick one ear once.
export function cowBrushVisit(cow, x, z) {
  const a = cow.userData.anim;
  a.visit = clock();
  a.flick = a.visit + 0.3;
  a.side = Math.random() < 0.5 ? -1 : 1;
  a.vx = x;
  a.vz = z;
}

// Pose only the inner rig, leaving the simulated position untouched.
// Returns true when the near rig is showing.
export function tickCow(cow) {
  const u = cow.userData;
  const a = u.anim;
  const s = u.skin;
  if (!a || !s) return false;
  const now = clock();
  const dt = advanceGait(a, cow.position.x, cow.position.z, now, cow.scale.x);
  const beat = a.stride * 2 * Math.PI;
  const step = Math.sin(beat * 2) * a.weight;
  const breath = Math.sin(now * 2.4 + a.phase);
  const ease = -Math.expm1(-10 * dt);
  a.nod = THREE.MathUtils.lerp(a.nod ?? 1.55, u.head.position.y, ease);

  const d = Math.hypot(cow.position.x - view.x, cow.position.z - view.z);
  const at = view.far;
  const far = !!(s.far || u.instanced) && (a.far ? d > at * 0.95 : d > at * 1.05);
  a.far = far;
  if (s.far) {
    if (s.far.visible !== far) s.far.visible = far;
    if (s.rig.visible === far) s.rig.visible = !far;
  }
  if (far) return false;

  const { head, eyes, earL, earR, tail, body } = s.nodes;
  poseFeet(a, body?.morphTargetInfluences);
  const visitK = (now - a.visit) / VISIT_S;
  const visiting = visitK >= 0 && visitK < 1;
  const env = visiting ? THREE.MathUtils.smoothstep(Math.min(visitK * 5, (1 - visitK) * 4), 0, 1) : 0;

  if (now >= a.blink + 0.15) a.blink = now + 2 + Math.random() * 4;
  const blink = THREE.MathUtils.smoothstep(0.075 - Math.abs(now - a.blink - 0.075), 0, 0.055);
  if (eyes) eyes.scale.y = eyes.userData.s0.y * (1 - 0.91 * Math.max(env, blink));

  let flickK = (now - a.flick) / 0.32;
  if (flickK >= 1) {
    a.flick = Math.max(now, visiting ? a.visit + VISIT_S : now) + 3 + Math.random() * 6;
    a.side = Math.random() < 0.5 ? -1 : 1;
    flickK = -1;
  }
  const flick = flickK >= 0 ? Math.sin(flickK * 2 * Math.PI) * (1 - flickK) * 0.68 : 0;
  if (earL) earL.rotation.z = earL.userData.r0.z + (a.side > 0 ? flick : 0) - env * 0.25;
  if (earR) earR.rotation.z = earR.userData.r0.z - (a.side < 0 ? flick : 0) + env * 0.25;

  if (head) {
    head.position.y = a.nod + s.headShift - env * 0.08 + 0.018 * breath + 0.026 * step;
    head.rotation.x = head.userData.r0.x + (1.55 - a.nod) * 1.24 - 0.035 * step;
    head.rotation.y = head.userData.r0.y + 0.065 * Math.sin(now * 1.8 + a.phase) * (1 - a.weight);
    head.rotation.z = head.userData.r0.z + Math.sin(now * 9) * 0.06 * env;
  }
  if (tail) tail.rotation.z = tail.userData.r0.z + (u.tail?.rotation.z ?? 0) + Math.sin(now * 14) * 0.25 * env;

  let sy = 1 + 0.009 * breath + 0.022 * step;
  let lift = 0;
  const bounceK = (now - a.bounce) / BOUNCE_S;
  if (bounceK >= 0 && bounceK < 1) {
    const flight = THREE.MathUtils.clamp((bounceK - 0.16) / 0.64, 0, 1);
    lift = 1.28 * flight * (1 - flight);
    sy += 0.20 * lift - 0.10 * Math.sin(Math.PI * Math.min(1, bounceK / 0.16))
      - 0.075 * Math.sin(Math.PI * Math.max(0, (bounceK - 0.80) / 0.20));
  }
  const sxz = 1 / Math.sqrt(sy);
  s.rig.scale.set(sxz, sy, sxz);
  s.rig.position.y = lift;

  if (env > 0) {
    const dx = a.vx - cow.position.x;
    const dz = a.vz - cow.position.z;
    const dl = Math.hypot(dx, dz) || 1;
    const yaw = cow.rotation.y;
    const lx = (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / dl;
    const lz = (dx * Math.sin(yaw) + dz * Math.cos(yaw)) / dl;
    s.rig.rotation.set(lz * 0.22 * env, 0, -lx * 0.22 * env);
  } else if (s.rig.rotation.x || s.rig.rotation.z) {
    s.rig.rotation.set(0, 0, 0);
  }
  return true;
}

// A little sparkle puff over a cow whose brushed look was just earned, or in front of your own eyes.
function sparkleTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  const puff = g.createRadialGradient(64, 64, 4, 64, 64, 58);
  puff.addColorStop(0, 'rgba(255,255,255,0.75)');
  puff.addColorStop(0.5, 'rgba(255,246,220,0.3)');
  puff.addColorStop(1, 'rgba(255,246,220,0)');
  g.fillStyle = puff;
  g.fillRect(0, 0, 128, 128);
  const star = (x, y, r, color) => {
    g.fillStyle = color;
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const rr = i % 2 ? r * 0.28 : r;
      g.lineTo(x + Math.sin(a) * rr, y - Math.cos(a) * rr);
    }
    g.closePath();
    g.fill();
  };
  star(64, 60, 30, '#fff7c2');
  star(30, 36, 14, '#ffd9ec');
  star(98, 40, 12, '#fff1a8');
  star(92, 94, 16, '#ffffff');
  star(34, 92, 10, '#ffe08a');
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSparkles(scene, camera) {
  const tex = sparkleTexture();
  const make = () => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false }));
    s.visible = false;
    s.userData.t0 = -9;
    return s;
  };
  const pool = [];
  for (let i = 0; i < 6; i++) {
    const s = make();
    pool.push(s);
    scene.add(s);
  }
  const mine = make();
  mine.position.set(0, 0.08, -1);
  camera.add(mine);

  return {
    at(cow) {
      const s = pool.reduce((a, b) => (b.userData.t0 < a.userData.t0 ? b : a));
      s.userData.t0 = clock();
      s.userData.cow = cow;
    },
    self() {
      mine.userData.t0 = clock();
    },
    tick() {
      const now = clock();
      for (const s of pool) {
        const k = (now - s.userData.t0) / 0.9;
        const cow = s.userData.cow;
        if (k >= 1 || !cow?.visible) {
          if (s.visible) s.visible = false;
          continue;
        }
        const size = 1.6 * cow.scale.y;
        s.visible = true;
        s.scale.setScalar(size * (0.5 + k));
        s.material.opacity = 1 - k * k;
        s.material.rotation = k * 1.4;
        s.position.set(cow.position.x, cow.position.y + 1.9 * cow.scale.y + k * 0.6, cow.position.z);
        s.updateMatrixWorld();
      }
      const k = (now - mine.userData.t0) / 0.9;
      mine.visible = k < 1;
      if (mine.visible) {
        mine.scale.setScalar(0.35 + k * 0.5);
        mine.material.opacity = 1 - k * k;
        mine.material.rotation = k * 1.4;
      }
    },
  };
}
