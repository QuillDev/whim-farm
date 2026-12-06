import * as THREE from 'three';
import { combineParts } from '../biomes.mjs';
import { lambertMaterial } from '../gpu.mjs';
import { FENCE } from '../world.mjs';
import { createLabelTexture } from './labels.mjs';

export const BISON_R = 1.6;

const flatMat = color => lambertMaterial({ color });

function makeBox(w, h, d, material) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function createAnimalSystem(art, world, pastureGroup, scene) {
  const white = flatMat('#fbfbf7');
  const black = flatMat('#2b2a28');
  const pink = flatMat('#f4a9b8');
  const horn = flatMat('#e8d8b0');
  const tagM = flatMat('#f2c94c');

  const cowPaint = lambertMaterial({ vertexColors: true, map: art?.tex?.cowFur || null });
  const bisonPaint = lambertMaterial({ vertexColors: true, map: art?.tex?.bisonFur || null });

  function bakeBody(root, animated, material, ownedGeometries) {
    const parts = root.children.filter(o => o.isMesh && o !== animated);
    const geo = combineParts(parts);
    const body = new THREE.Mesh(geo, material);
    for (const part of parts) {
      root.remove(part);
      part.geometry.dispose();
    }
    root.add(body);
    ownedGeometries.push(geo);
  }

  function makeCow(name) {
    const cow = new THREE.Group();
    const ownedGeometries = [];
    let head;
    let tail;

    if (art?.models?.cow) {
      const parts = {};
      art.models.cow.traverse(o => {
        if (!o.isMesh) return;
        const m = new THREE.Mesh(o.geometry, cowPaint);
        m.position.copy(o.position);
        m.rotation.copy(o.rotation);
        m.scale.copy(o.scale);
        m.name = o.name;
        parts[o.name] = m;
        cow.add(m);
      });
      head = parts.head || new THREE.Group();
      tail = parts.tail || new THREE.Group();
    } else {
      const body = makeBox(1.1, 1.0, 2.2, white);
      body.position.y = 1.15;
      cow.add(body);
      for (let i = 0; i < 4; i++) {
        const spot = makeBox(1.14, 0.35 + Math.random() * 0.3, 0.4 + Math.random() * 0.4, black);
        spot.position.set(0, 1.1 + (Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 1.6);
        cow.add(spot);
      }
      for (const [x, z] of [
        [-0.38, 0.8],
        [0.38, 0.8],
        [-0.38, -0.8],
        [0.38, -0.8],
      ]) {
        const leg = makeBox(0.25, 0.75, 0.25, white);
        leg.position.set(x, 0.38, z);
        cow.add(leg);
        const hoof = makeBox(0.27, 0.15, 0.27, black);
        hoof.position.set(x, 0.07, z);
        cow.add(hoof);
      }
      const udder = makeBox(0.45, 0.2, 0.4, pink);
      udder.position.set(0, 0.6, -0.5);
      cow.add(udder);

      head = new THREE.Group();
      head.position.set(0, 1.55, 1.25);
      cow.add(head);
      head.add(makeBox(0.7, 0.65, 0.7, white));
      const snout = makeBox(0.6, 0.35, 0.25, pink);
      snout.position.set(0, -0.15, 0.42);
      head.add(snout);
      for (const s of [-1, 1]) {
        const eye = makeBox(0.08, 0.1, 0.02, black);
        eye.position.set(s * 0.2, 0.1, 0.36);
        head.add(eye);
        const ear = makeBox(0.3, 0.12, 0.15, white);
        ear.position.set(s * 0.48, 0.15, 0);
        head.add(ear);
        const hr = makeBox(0.1, 0.25, 0.1, horn);
        hr.position.set(s * 0.22, 0.42, -0.05);
        head.add(hr);
      }
      const tag = makeBox(0.04, 0.16, 0.14, tagM);
      tag.position.set(0.64, 0.08, 0);
      head.add(tag);

      tail = makeBox(0.08, 0.8, 0.08, white);
      tail.position.set(0, 1.0, -1.12);
      tail.rotation.x = 0.2;
      ownedGeometries.push(tail.geometry);
      cow.add(tail);

      const tuft = makeBox(0.14, 0.2, 0.14, black);
      tuft.position.set(0, 0.55, -1.2);
      cow.add(tuft);

      bakeBody(head, null, cowPaint, ownedGeometries);
      bakeBody(cow, tail, cowPaint, ownedGeometries);
    }

    const nameTex = createLabelTexture(name);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: nameTex, depthWrite: false }));
    sprite.scale.set(1.4, 0.5, 1);
    sprite.position.y = 2.55;
    cow.add(sprite);

    cow.userData = { head, tail, sprite, name, nameTex, ownedGeometries };
    return cow;
  }

  // Batched instanced NPC pasture herd (cow2 .. cow6)
  const herd = [];
  const herdInsts = [];
  const herdMatrix = new THREE.Matrix4();

  if (art?.models?.cow) {
    const partMeta = [];
    art.models.cow.traverse(o => {
      if (!o.isMesh) return;
      const inst = new THREE.InstancedMesh(o.geometry, cowPaint, 5);
      inst.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2, 0), FENCE * 1.5);
      inst.matrixAutoUpdate = false;
      inst.updateMatrix();
      pastureGroup.add(inst);
      herdInsts.push(inst);
      partMeta.push({
        name: o.name,
        position: o.position.clone(),
        rotation: o.rotation.clone(),
        scale: o.scale.clone(),
      });
    });

    for (let i = 2; i <= 6; i++) {
      const c = new THREE.Group();
      const parts = {};
      const partNodes = [];
      for (const pm of partMeta) {
        const node = new THREE.Object3D();
        node.position.copy(pm.position);
        node.rotation.copy(pm.rotation);
        node.scale.copy(pm.scale);
        node.name = pm.name;
        parts[pm.name] = node;
        partNodes.push(node);
        c.add(node);
      }
      const name = 'cow' + i;
      const nameTex = createLabelTexture(name);
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: nameTex, depthWrite: false }),
      );
      sprite.scale.set(1.4, 0.5, 1);
      sprite.position.y = 2.55;
      c.add(sprite);
      c.userData = {
        head: parts.head || new THREE.Object3D(),
        tail: parts.tail || new THREE.Object3D(),
        sprite,
        name,
        nameTex,
        partNodes,
        target: null,
        wait: Math.random() * 3,
        speed: 1 + Math.random() * 0.6,
        mooTex: null,
        mooT: 0,
        phase: Math.random() * 6,
      };
      do {
        c.position.set((Math.random() * 2 - 1) * 30, 0, (Math.random() * 2 - 1) * 20 + 8);
      } while (!world.free(c.position.x, c.position.z, 1.2));
      c.rotation.y = Math.random() * Math.PI * 2;
      herd.push(c);
      pastureGroup.add(c);
    }
  } else {
    for (let i = 2; i <= 6; i++) {
      const c = makeCow('cow' + i);
      do {
        c.position.set((Math.random() * 2 - 1) * 30, 0, (Math.random() * 2 - 1) * 20 + 8);
      } while (!world.free(c.position.x, c.position.z, 1.2));
      c.rotation.y = Math.random() * Math.PI * 2;
      Object.assign(c.userData, {
        target: null,
        wait: Math.random() * 3,
        speed: 1 + Math.random() * 0.6,
        mooTex: null,
        mooT: 0,
        phase: Math.random() * 6,
      });
      herd.push(c);
      pastureGroup.add(c);
    }
  }

  function syncHerdInstances() {
    if (!herdInsts.length) return;
    for (let i = 0; i < herd.length; i++) {
      const c = herd[i];
      c.updateMatrix();
      const nodes = c.userData.partNodes;
      for (let p = 0; p < herdInsts.length; p++) {
        nodes[p].updateMatrix();
        herdMatrix.multiplyMatrices(c.matrix, nodes[p].matrix);
        herdInsts[p].setMatrixAt(i, herdMatrix);
      }
    }
    for (let p = 0; p < herdInsts.length; p++) {
      herdInsts[p].instanceMatrix.needsUpdate = true;
    }
  }

  // BISON1 model & charge lane
  function makeBison() {
    const b = new THREE.Group();
    const ownedGeometries = [];
    let head;
    let tail;

    if (art?.models?.bison) {
      const parts = {};
      art.models.bison.traverse(o => {
        if (!o.isMesh) return;
        const m = new THREE.Mesh(o.geometry, bisonPaint);
        m.position.copy(o.position);
        m.rotation.copy(o.rotation);
        m.scale.copy(o.scale);
        parts[o.name] = m;
        b.add(m);
      });
      head = parts.head || new THREE.Group();
      tail = parts.tail || new THREE.Group();
    } else {
      const dark = flatMat('#4a2f1d');
      const shag = flatMat('#6b4428');
      const shag2 = flatMat('#3a2416');
      const hornM = flatMat('#d9ccb0');
      const nose = flatMat('#1f1611');

      const body = makeBox(1.6, 1.3, 2.8, dark);
      body.position.set(0, 1.35, -0.2);
      b.add(body);
      const hump = makeBox(1.9, 1.3, 1.6, shag);
      hump.position.set(0, 2.05, 0.55);
      hump.rotation.x = -0.15;
      b.add(hump);
      const mane = makeBox(2.0, 1.5, 1.2, shag2);
      mane.position.set(0, 1.45, 0.85);
      b.add(mane);
      for (let i = 0; i < 6; i++) {
        const tuft = makeBox(0.5, 0.4, 0.5, i % 2 ? shag : shag2);
        tuft.position.set(
          (Math.random() - 0.5) * 1.6,
          2.4 + Math.random() * 0.4,
          0.1 + Math.random() * 1.1,
        );
        tuft.rotation.y = Math.random();
        b.add(tuft);
      }
      for (const [x, z] of [
        [-0.5, 1.0],
        [0.5, 1.0],
        [-0.5, -1.2],
        [0.5, -1.2],
      ]) {
        const leg = makeBox(0.34, 0.8, 0.34, dark);
        leg.position.set(x, 0.4, z);
        b.add(leg);
        if (z > 0) {
          const fur = makeBox(0.46, 0.45, 0.46, shag);
          fur.position.set(x, 0.7, z);
          b.add(fur);
        }
      }
      head = new THREE.Group();
      head.position.set(0, 1.15, 1.75);
      b.add(head);
      head.add(makeBox(0.95, 0.95, 0.85, shag2));
      const muzzle = makeBox(0.75, 0.5, 0.35, nose);
      muzzle.position.set(0, -0.25, 0.5);
      head.add(muzzle);
      const beard = makeBox(0.6, 0.55, 0.4, shag);
      beard.position.set(0, -0.65, 0.15);
      head.add(beard);
      for (const sg of [-1, 1]) {
        const eye = makeBox(0.08, 0.1, 0.02, flatMat('#0d0a08'));
        eye.position.set(sg * 0.3, 0.1, 0.43);
        head.add(eye);
        const h1 = makeBox(0.32, 0.14, 0.14, hornM);
        h1.position.set(sg * 0.58, 0.36, 0);
        head.add(h1);
        const h2 = makeBox(0.12, 0.26, 0.12, hornM);
        h2.position.set(sg * 0.72, 0.52, 0);
        h2.rotation.z = -sg * 0.3;
        head.add(h2);
      }
      tail = makeBox(0.1, 0.7, 0.1, dark);
      tail.position.set(0, 1.4, -1.65);
      tail.rotation.x = 0.25;
      b.add(tail);
      bakeBody(head, null, cowPaint, ownedGeometries);
      bakeBody(b, tail, cowPaint, ownedGeometries);
    }

    const nameTex = createLabelTexture('BISON1', '#e8c79c');
    const snortTex = createLabelTexture('snort!', '#ff9676');
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: nameTex, depthWrite: false }));
    sprite.scale.set(1.8, 0.64, 1);
    sprite.position.y = 3.3;
    b.add(sprite);
    b.userData = { head, tail, sprite, nameTex, snortTex };
    b.traverse(o => {
      if (o.isMesh) o.castShadow = true;
    });
    return b;
  }

  const laneGeo = new THREE.PlaneGeometry(1, 1, 1, 24);
  laneGeo.rotateX(-Math.PI / 2);
  laneGeo.translate(0, 0, 0.5);
  const laneVerts = laneGeo.attributes.position;
  const laneBase = laneVerts.array.slice();
  let laneTime = null;
  const lane = new THREE.Mesh(
    laneGeo,
    new THREE.MeshBasicMaterial({
      color: '#ff3b1f',
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
    }),
  );
  lane.visible = false;
  scene.add(lane);

  const bison = {
    seg: null,
    offset: 0,
    model: makeBison(),
    x: 28,
    z: -22,
    snorted: 0,
    hitCharge: 0,
    seen: false,
  };
  bison.model.visible = false;
  scene.add(bison.model);

  const serverNow = () => Date.now() + bison.offset;

  function segAt(seg, t) {
    const k = (seg.speed * (Math.min(Math.max(t, seg.t0), seg.t1) - seg.t0)) / 1000;
    return { x: seg.x0 + seg.dx * k, z: seg.z0 + seg.dz * k };
  }

  function syncBison(seg, now) {
    if (!seg || !Number.isFinite(now)) return;
    const off = now - Date.now();
    bison.offset = bison.seen ? bison.offset * 0.7 + off * 0.3 : off;
    bison.seg = seg;
    bison.seen = true;
  }

  function bisonSeg(t) {
    let s = bison.seg;
    if (s && t >= s.t1 && s.mode === 'snort' && s.charge) s = s.charge;
    return s;
  }

  function updateChargeLane(charge, elapsedTime) {
    if (laneTime !== charge.t0) {
      laneTime = charge.t0;
      const length = (charge.speed * (charge.t1 - charge.t0)) / 1000;
      lane.position.set(charge.x0, 0, charge.z0);
      for (let i = 0; i < laneVerts.count; i++) {
        const forward = laneBase[3 * i + 2] * length;
        const side = laneBase[3 * i] * (BISON_R + 0.8) * 2;
        const x = charge.dx * forward + charge.dz * side;
        const z = charge.dz * forward - charge.dx * side;
        laneVerts.setXYZ(i, x, world.groundY(charge.x0 + x, charge.z0 + z) + 0.06, z);
      }
      laneVerts.needsUpdate = true;
      laneGeo.computeBoundingSphere();
    }
    lane.material.opacity = 0.65 + 0.2 * Math.sin(elapsedTime * 14);
  }

  return {
    makeCow,
    herd,
    syncHerdInstances,
    bison,
    lane,
    serverNow,
    segAt,
    syncBison,
    bisonSeg,
    updateChargeLane,
  };
}
