import * as THREE from 'three';
import { combineParts } from '../biomes.mjs';
import { lambertMaterial } from '../gpu.mjs';
import { FENCE } from '../world.mjs';
import { buildRig, cowLayout, cuteCowBodyMaterial, cuteCowMaterial, firstGeometry, newAnim, prepareLegs, rigOf, tickCow } from './cow-skins.mjs';
import { brushedMaterial } from './cow-material.mjs';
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

  const cowPaint = lambertMaterial({ vertexColors: true, color: '#f3e6ce' });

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

  const layout = cowLayout(art?.models?.cuteCow);
  const farGeo = firstGeometry(art?.models?.cuteCowFar);
  const LABEL_Y = 3.05;

  // Last-resort geometry for a failed model download.
  function fallbackRig(ownedGeometries) {
    const cow = new THREE.Group();
    let head;
    let tail;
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
    return rigOf(cow, { head, tail });
  }

  function makeCow(name, { calf = false } = {}) {
    const cow = new THREE.Group();
    const ownedGeometries = [];
    const skin = layout
      ? buildRig(layout, l => new THREE.Mesh(l.geometry, cuteCowBodyMaterial(l.map)), { calf })
      : fallbackRig(ownedGeometries);
    cow.add(skin.rig);
    if (farGeo) {
      skin.far = new THREE.Mesh(farGeo, cuteCowMaterial());
      skin.far.visible = false;
      cow.add(skin.far);
    }
    const coat = skin.parts.filter(part => part.isMesh);
    if (skin.far) coat.push(skin.far);
    for (const part of coat) part.userData.baseMaterial = part.material;
    const head = new THREE.Object3D();
    head.position.y = 1.55;
    const tail = new THREE.Object3D();

    const nameTex = createLabelTexture(name);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: nameTex, depthWrite: false }));
    sprite.scale.set(1.4, 0.5, 1);
    sprite.position.y = LABEL_Y;
    cow.add(sprite);

    cow.userData = { head, tail, sprite, name, nameTex, ownedGeometries, anim: newAnim(), skin, coat };
    return cow;
  }

  function setCowCoat(cow, brushed) {
    const { coat } = cow.userData;
    if (!coat) return;
    for (const part of coat) {
      const base = part.userData.baseMaterial;
      part.material = brushed ? brushedMaterial(base) : base;
    }
  }

  // Give each near torso its own morph weights. Heads, ears, eyes, tails
  // and the distant silhouettes stay batched, even on single-instance LODs.
  const herd = [];
  const herdNear = [];
  let herdFar = null;
  const herdMatrix = new THREE.Matrix4();
  const herdMat = cuteCowMaterial();

  function herdBatch(geometry, material = herdMat) {
    const inst = new THREE.InstancedMesh(geometry, material, 5);
    inst.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2, 0), FENCE * 1.5);
    inst.matrixAutoUpdate = false;
    inst.updateMatrix();
    inst.count = 0;
    pastureGroup.add(inst);
    return inst;
  }

  function placeHerdCow(c) {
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

  if (layout) {
    for (const l of layout) herdNear.push(l.name === 'body' ? null : herdBatch(l.geometry));
    if (farGeo) herdFar = herdBatch(farGeo);
    for (let i = 2; i <= 6; i++) {
      const c = new THREE.Group();
      const skin = buildRig(layout, l => l.name === 'body'
        ? new THREE.Mesh(l.geometry, cuteCowBodyMaterial(l.map))
        : new THREE.Object3D());
      c.add(skin.rig);
      const name = 'cow' + i;
      const nameTex = createLabelTexture(name);
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: nameTex, depthWrite: false }));
      sprite.scale.set(1.4, 0.5, 1);
      sprite.position.y = LABEL_Y;
      c.add(sprite);
      const head = new THREE.Object3D();
      head.position.y = 1.55;
      c.userData = {
        head,
        tail: new THREE.Object3D(),
        sprite,
        name,
        nameTex,
        skin,
        anim: newAnim(),
        instanced: !!herdFar,
      };
      placeHerdCow(c);
    }
  } else {
    for (let i = 2; i <= 6; i++) placeHerdCow(makeCow('cow' + i));
  }

  const partMatrix = new THREE.Matrix4();
  function syncHerdInstances() {
    if (!herdNear.length) {
      for (const c of herd) tickCow(c);
      return;
    }
    let near = 0;
    let far = 0;
    for (let i = 0; i < herd.length; i++) {
      const c = herd[i];
      c.updateMatrix();
      const { rig, parts, nodes } = c.userData.skin;
      rig.visible = tickCow(c);
      if (!rig.visible && herdFar) {
        herdFar.setMatrixAt(far++, c.matrix);
        continue;
      }
      rig.updateMatrix();
      herdMatrix.multiplyMatrices(c.matrix, rig.matrix);
      nodes.head?.updateMatrix();
      for (let p = 0; p < parts.length; p++) {
        if (!herdNear[p]) continue;
        const n = parts[p];
        n.updateMatrix();
        if (n.userData.onHead) partMatrix.multiplyMatrices(herdMatrix, nodes.head.matrix).multiply(n.matrix);
        else partMatrix.multiplyMatrices(herdMatrix, n.matrix);
        herdNear[p].setMatrixAt(near, partMatrix);
      }
      near++;
    }
    for (const inst of herdNear) {
      if (!inst) continue;
      inst.count = near;
      inst.visible = near > 0;
      if (near > 0) {
        inst.instanceMatrix.clearUpdateRanges();
        inst.instanceMatrix.addUpdateRange(0, near * 16);
        inst.instanceMatrix.needsUpdate = true;
      }
    }
    if (herdFar) {
      herdFar.count = far;
      herdFar.visible = far > 0;
      if (far > 0) {
        herdFar.instanceMatrix.clearUpdateRanges();
        herdFar.instanceMatrix.addUpdateRange(0, far * 16);
        herdFar.instanceMatrix.needsUpdate = true;
      }
    }
  }

  // BISON1 model & charge lane
  function makeBison(name = 'BISON1') {
    const b = new THREE.Group();
    const ownedGeometries = [];
    let head;
    let tail;

    let torso;
    if (art?.models?.bison) {
      const parts = {};
      art.models.bison.traverse(o => {
        if (!o.isMesh) return;
        if (o.name === 'body') prepareLegs(o.geometry);
        const mat = cuteCowBodyMaterial(o.name === 'body' ? o.material?.map || null : null);
        const m = new THREE.Mesh(o.geometry, mat);
        m.position.copy(o.position);
        m.rotation.copy(o.rotation);
        m.scale.copy(o.scale);
        parts[o.name] = m;
        b.add(m);
      });
      torso = parts.body;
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

    const nameTex = createLabelTexture(name, '#e8c79c');
    const snortTex = createLabelTexture('snort!', '#ff9676');
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: nameTex, depthWrite: false }));
    sprite.scale.set(1.8, 0.64, 1);
    sprite.position.y = 3.3;
    b.add(sprite);
    b.userData = { head, tail, body: torso, gait: newAnim(), sprite, nameTex, snortTex, ownedGeometries };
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

  // One optional draw for nearby hooves, including the ground below a hopping cow.
  const footprint = new THREE.CircleGeometry(1, 24);
  footprint.rotateX(-Math.PI / 2);
  const contacts = new THREE.InstancedMesh(footprint, new THREE.MeshBasicMaterial({
    color: '#24323e', opacity: 0.39, transparent: true, depthWrite: false, toneMapped: false,
  }), 53); // herd, calves, peers, bison, local avatar, goose and twelve bales
  contacts.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  contacts.count = 0;
  contacts.visible = false;
  contacts.userData.rank = 4;
  scene.add(contacts);
  const contactMatrix = new THREE.Matrix4();

  // Leave expanding ripples at the last few paddle strokes, not attached to the animal.
  const ring = new THREE.RingGeometry(.955, 1, 40);
  ring.rotateX(-Math.PI / 2);
  const wake = new THREE.InstancedMesh(ring, new THREE.MeshBasicMaterial({
    color: '#d3ffff', transparent: true, opacity: .72, depthWrite: false, toneMapped: false,
  }), 96);
  wake.visible = false;
  wake.renderOrder = 1;
  scene.add(wake);
  const strokes = new WeakMap();
  const ripples = [];
  function syncContacts(playerPos, calves, peers, avatar, bales, goose, players, t) {
    contacts.count = 0;
    function add(cow, scale, round = false) {
      const { x, z } = cow.position;
      if (!cow.visible || (x - playerPos.x) ** 2 + (z - playerPos.z) ** 2 > 40 ** 2
          || contacts.count >= contacts.instanceMatrix.count) return;
      const cos = Math.cos(cow.rotation.y), sin = Math.sin(cow.rotation.y);
      const w = 0.99 * scale, d = (round ? 1.02 : 1.68) * scale;
      const flat = Math.max(Math.abs(x), Math.abs(z)) < FENCE - 2;
      if (!flat && !world.dryAt(x, z)) {
        const last = strokes.get(cow);
        if (!last || Math.hypot(x - last.x, z - last.z) > .95 || t - last.t > 1.1) {
          const stroke = { x, z, t, scale };
          strokes.set(cow, stroke);
          ripples.push(stroke);
        }
        return;
      }
      const y = flat ? 0 : world.groundY(x, z);
      const riseX = flat ? 0 : (world.groundY(x + w * cos, z - w * sin) - world.groundY(x - w * cos, z + w * sin)) / 2;
      const riseZ = flat ? 0 : (world.groundY(x + d * sin, z + d * cos) - world.groundY(x - d * sin, z - d * cos)) / 2;
      contactMatrix.set(
        w * cos, 0, d * sin, x,
        riseX, 1, riseZ, y + 0.028,
        -w * sin, 0, d * cos, z,
        0, 0, 0, 1,
      );
      contacts.setMatrixAt(contacts.count++, contactMatrix);
    }
    if (pastureGroup.visible) for (const cow of herd) add(cow, 1);
    for (const cow of calves.values()) add(cow, cow.scale.x);
    for (const peer of peers.values()) add(peer.cow, peer.animal === 'bison' ? 1.25 : 1);
    for (const p of players.values()) if (p.cow.position.y < 0) add(p.cow, p.animal === 'bison' ? 1.25 : 1);
    add(bison.model, 1.25);
    add(goose, 0.4);
    if (avatar) add(avatar, avatar.userData.gait ? 1.25 : 1);
    if (pastureGroup.visible) for (const bale of bales) add(bale, bale.scale.x, true);
    while (ripples.length && (t - ripples[0].t > 1.4 || ripples.length > wake.instanceMatrix.count)) ripples.shift();
    wake.count = 0;
    for (const r of ripples) {
      const size = (.8 + (t - r.t) * .78) * r.scale;
      contactMatrix.makeScale(size, 1, size).setPosition(r.x, -.025, r.z);
      wake.setMatrixAt(wake.count++, contactMatrix);
    }
    wake.visible = wake.count > 0;
    if (wake.visible) {
      wake.instanceMatrix.needsUpdate = true;
      wake.computeBoundingSphere();
    }
    contacts.visible = contacts.count > 0;
    if (contacts.visible) {
      contacts.instanceMatrix.clearUpdateRanges();
      contacts.instanceMatrix.addUpdateRange(0, contacts.count * 16);
      contacts.instanceMatrix.needsUpdate = true;
      contacts.computeBoundingSphere();
    }
  }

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
    makeBison,
    setCowCoat,
    herd,
    syncHerdInstances,
    syncContacts,
    bison,
    lane,
    serverNow,
    segAt,
    syncBison,
    bisonSeg,
    updateChargeLane,
  };
}
