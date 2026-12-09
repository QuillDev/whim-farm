import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cloneModel } from '../assets.mjs';
import { combineParts, waterTime } from '../biomes.mjs';
import { cloudMaterial, lambertMaterial } from '../gpu.mjs';
import { cuteCowMaterial } from './cow-material.mjs';
import { BARN, BRUSH_SPOT, fences } from '../world.mjs';

const flatMat = color => lambertMaterial({ color });

function makeBox(w, h, d, material) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function buildFence(art, pastureGroup) {
  const fenceTex = art?.tex?.woodFence ? art.tex.woodFence.clone() : null;
  if (fenceTex) {
    fenceTex.needsUpdate = true;
    fenceTex.repeat.set(3, 1);
  }
  const postTex = art?.tex?.woodFence ? art.tex.woodFence.clone() : null;
  if (postTex) {
    postTex.needsUpdate = true;
    postTex.repeat.set(1, 2);
  }
  const wood = fenceTex ? lambertMaterial({ map: fenceTex, color: '#eddcc8' }) : flatMat('#8a5a35');
  const postWood = postTex ? lambertMaterial({ map: postTex, color: '#dfcab2' }) : flatMat('#8a5a35');

  const postGeo = new THREE.BoxGeometry(0.26, 1.65, 0.26);
  postGeo.translate(0, 0.82, 0);
  const capGeo = new THREE.BoxGeometry(0.32, 0.09, 0.32);
  capGeo.translate(0, 1.67, 0);
  const postWithCapGeo = mergeGeometries([postGeo, capGeo]);
  postGeo.dispose();
  capGeo.dispose();

  const posts = [];
  const railGeos = [];
  for (const f of fences) {
    const w = f.x2 - f.x1;
    const d = f.z2 - f.z1;
    for (let t = 0; t <= w + d; t += 3) {
      posts.push([f.x1 + (w ? t : 0), f.z1 + (d ? t : 0)]);
    }
    for (const y of [0.58, 1.24]) {
      const rg = new THREE.BoxGeometry(w || 0.1, 0.15, d || 0.1);
      rg.translate((f.x1 + f.x2) / 2, y, (f.z1 + f.z2) / 2);
      railGeos.push(rg);
    }
  }

  const rails = new THREE.Mesh(mergeGeometries(railGeos), wood);
  railGeos.forEach(g => g.dispose());
  rails.matrixAutoUpdate = false;
  rails.updateMatrix();
  pastureGroup.add(rails);

  const inst = new THREE.InstancedMesh(postWithCapGeo, postWood, posts.length);
  const m = new THREE.Matrix4();
  posts.forEach(([x, z], i) => inst.setMatrixAt(i, m.makeTranslation(x, 0, z)));
  inst.computeBoundingSphere();
  inst.matrixAutoUpdate = false;
  inst.updateMatrix();
  pastureGroup.add(inst);
}

export function buildBarn(art, pastureGroup) {
  const group = new THREE.Group();
  group.position.set(BARN.x, 0, BARN.z);

  if (art?.models?.barn) {
    const texMats = {
      barn_wood: lambertMaterial({ map: art.tex.woodBarn || null, color: '#ffffff' }),
      barn_roof: lambertMaterial({ map: art.tex.roofShingles || null, color: '#ffffff' }),
      barn_hay: lambertMaterial({ map: art.tex.hay || null, color: '#ffffff' }),
    };
    const flatMats = {
      barn_trim: flatMat('#fbf4e6'),
      barn_stone: flatMat('#8e877c'),
      barn_iron: flatMat('#2d3136'),
      barn_dark: flatMat('#251d18'),
    };
    const flatParts = [];
    art.models.barn.traverse(o => {
      if (!o.isMesh) return;
      if (flatMats[o.name]) {
        const tmp = new THREE.Mesh(o.geometry, flatMats[o.name]);
        tmp.position.copy(o.position);
        tmp.rotation.copy(o.rotation);
        tmp.scale.copy(o.scale);
        flatParts.push(tmp);
      } else {
        const mesh = new THREE.Mesh(o.geometry, texMats[o.name] || texMats.barn_wood);
        mesh.position.copy(o.position);
        mesh.rotation.copy(o.rotation);
        mesh.scale.copy(o.scale);
        group.add(mesh);
      }
    });
    if (flatParts.length) {
      group.add(new THREE.Mesh(combineParts(flatParts), lambertMaterial({ vertexColors: true })));
    }
    for (const fm of Object.values(flatMats)) fm.dispose();
  } else {
    const red = flatMat('#b8432f');
    const white = flatMat('#fbf6ea');
    const roofM = flatMat('#5a2a22');

    const walls = makeBox(BARN.w, BARN.h, BARN.d, red);
    walls.position.y = BARN.h / 2;
    group.add(walls);

    const tri = new THREE.Shape();
    tri.moveTo(-BARN.w / 2, 0);
    tri.lineTo(BARN.w / 2, 0);
    tri.lineTo(0, 4.2);
    tri.closePath();
    const gable = new THREE.Mesh(
      new THREE.ExtrudeGeometry(tri, { depth: BARN.d, bevelEnabled: false }),
      red,
    );
    gable.position.set(0, BARN.h, -BARN.d / 2);
    gable.castShadow = true;
    group.add(gable);

    const slope = Math.hypot(BARN.w / 2, 4.2) + 0.6;
    const ang = Math.atan2(4.2, BARN.w / 2);
    for (const sgn of [-1, 1]) {
      const roof = makeBox(slope, 0.3, BARN.d + 1, roofM);
      roof.position.set((sgn * BARN.w) / 4, BARN.h + 2.1 + 0.15, 0);
      roof.rotation.z = -sgn * ang;
      group.add(roof);
    }

    const door = makeBox(5, 5, 0.2, white);
    door.position.set(0, 2.5, BARN.d / 2 + 0.05);
    group.add(door);

    const doorIn = makeBox(4.2, 4.4, 0.25, red);
    doorIn.position.set(0, 2.4, BARN.d / 2 + 0.08);
    group.add(doorIn);

    for (const s of [-1, 1]) {
      const brace = makeBox(0.25, 6, 0.3, white);
      brace.position.set(0, 2.4, BARN.d / 2 + 0.12);
      brace.rotation.z = s * 0.76;
      group.add(brace);
    }

    const loft = makeBox(2.4, 1.8, 0.2, white);
    loft.position.set(0, BARN.h + 1.2, BARN.d / 2 + 0.05);
    group.add(loft);
  }

  // Painted wooden sign plaque above the sliding barn doors
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 128;
  const cx = cv.getContext('2d');
  cx.fillStyle = '#faf2e1';
  cx.fillRect(0, 0, 512, 128);
  cx.strokeStyle = '#6c4932';
  cx.lineWidth = 10;
  cx.strokeRect(5, 5, 502, 118);
  cx.fillStyle = '#33251d';
  cx.font = '800 72px Georgia, serif';
  cx.textAlign = 'center';
  cx.textBaseline = 'middle';
  cx.fillText('whim.farm', 256, 66);

  const signTex = new THREE.CanvasTexture(cv);
  signTex.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(5.6, 1.4),
    lambertMaterial({ map: signTex }),
  );
  sign.position.set(0, 6.25, BARN.d / 2 + 0.16);
  group.add(sign);

  group.traverse(o => {
    o.matrixAutoUpdate = false;
    o.updateMatrix();
  });
  pastureGroup.add(group);
}

export function buildHayProps(art, pastureGroup) {
  const hayMat = art?.tex?.hay
    ? lambertMaterial({ map: art.tex.hay, color: '#fff8e2' })
    : lambertMaterial({ color: '#e1b84d' });
  const twineMat = lambertMaterial({ color: '#6b4d2b' });

  const baleInsts = [];
  if (art?.models?.hayBale) {
    art.models.hayBale.traverse(o => {
      if (!o.isMesh) return;
      const g = o.geometry.clone();
      o.updateMatrix();
      g.applyMatrix4(o.matrix);
      const inst = new THREE.InstancedMesh(g, o.name === 'twine' ? twineMat : hayMat, 12);
      inst.count = 0;
      inst.visible = false;
      inst.matrixAutoUpdate = false;
      inst.updateMatrix();
      baleInsts.push(inst);
      pastureGroup.add(inst);
    });
  } else {
    const g = new THREE.CylinderGeometry(0.75, 0.75, 1.3, 20);
    g.rotateZ(Math.PI / 2);
    const inst = new THREE.InstancedMesh(g, hayMat, 12);
    inst.count = 0;
    inst.visible = false;
    inst.matrixAutoUpdate = false;
    inst.updateMatrix();
    baleInsts.push(inst);
    pastureGroup.add(inst);
  }

  const bales = [];
  for (let i = 0; i < 12; i++) {
    const bale = new THREE.Object3D();
    bale.rotation.order = 'YXZ';
    bale.visible = false;
    bales.push(bale);
  }

  // Decorative stack of tied bales by the barn
  if (art?.models?.hayStack) {
    const stack = cloneModel(art.models.hayStack, o => (o.name === 'hay_twine' ? twineMat : hayMat));
    stack.position.set(BARN.x + BARN.w / 2 + 1.5, 0, BARN.z + 3);
    stack.traverse(o => {
      o.matrixAutoUpdate = false;
      o.updateMatrix();
    });
    pastureGroup.add(stack);
  } else {
    for (let i = 0; i < 3; i++) {
      const b = makeBox(1.8, 0.9, 1, hayMat);
      b.position.set(
        BARN.x + BARN.w / 2 + 1.5,
        0.45 + (i === 2 ? 0.9 : 0),
        BARN.z + 3 + (i === 1 ? 1.1 : i === 2 ? 0.55 : 0),
      );
      b.matrixAutoUpdate = false;
      b.updateMatrix();
      pastureGroup.add(b);
    }
  }

  let dirty = false;

  function placeBale(bale, spot) {
    bale.position.set(spot.x, 0.75, spot.z);
    bale.rotation.y = Math.random() * Math.PI * 2;
    bale.scale.setScalar(1);
    bale.visible = true;
    bale.userData.eaten = 0;
    bale.userData.respawn = 0;
    dirty = true;
  }

  function syncInstances() {
    if (!dirty || !baleInsts.length) return;
    dirty = false;
    let count = 0;
    for (const bale of bales) {
      if (!bale.visible) continue;
      bale.updateMatrix();
      for (const inst of baleInsts) inst.setMatrixAt(count, bale.matrix);
      count++;
    }
    for (const inst of baleInsts) {
      inst.count = count;
      inst.visible = count > 0;
      if (count > 0) {
        inst.instanceMatrix.needsUpdate = true;
        inst.computeBoundingSphere();
      }
    }
  }

  return {
    bales,
    placeBale,
    markDirty() {
      dirty = true;
    },
    syncInstances,
  };
}

export function buildCowBrush(art, pastureGroup) {
  const state = {
    ...BRUSH_SPOT,
    r: 0.55,
    postX: BRUSH_SPOT.x - 1.5,
    postR: 0.15,
    spin: 0,
    angle: 0,
    touching: false,
    lastTouch: -99,
  };

  const armY = 3.2;
  const armLen = state.x - state.postX + 0.5;

  if (art?.models?.brush) {
    const rigMat = lambertMaterial({ vertexColors: true });
    const rig = cloneModel(art.models.brush, () => rigMat);
    rig.position.set(state.x, 0, state.z);
    rig.traverse(o => {
      o.matrixAutoUpdate = false;
      o.updateMatrix();
    });
    pastureGroup.add(rig);
  } else {
    const steel = flatMat('#3d4146');
    const grey = flatMat('#7c838b');
    const post = makeBox(state.postR * 2, armY + 0.2, state.postR * 2, steel);
    post.position.set(state.postX, (armY + 0.2) / 2, state.z);
    const foot = makeBox(0.8, 0.08, 0.8, steel);
    foot.position.set(state.postX, 0.04, state.z);
    const arm = makeBox(armLen, 0.22, 0.2, steel);
    arm.position.set(state.postX + armLen / 2, armY, state.z);
    const brace = makeBox(0.06, Math.hypot(0.9, 1.5), 0.06, steel);
    brace.position.set(state.postX + 0.45, armY - 0.75, state.z);
    brace.rotation.z = -Math.atan2(0.9, 1.5);
    const gear = makeBox(0.4, 0.34, 0.45, grey);
    gear.position.set(state.x, armY + 0.28, state.z);
    const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.7, 16), grey);
    motor.rotation.z = Math.PI / 2;
    motor.position.set(state.x - 0.5, armY + 0.3, state.z);
    for (const part of [post, foot, arm, brace, gear, motor]) {
      part.matrixAutoUpdate = false;
      part.updateMatrix();
      pastureGroup.add(part);
    }
  }

  // Double-sided sign on the brush arm
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 64;
  const cx = cv.getContext('2d');
  cx.fillStyle = '#3d444b';
  cx.fillRect(0, 0, 512, 64);
  cx.fillStyle = '#faf6ee';
  cx.font = 'italic 800 34px system-ui, sans-serif';
  cx.textAlign = 'center';
  cx.textBaseline = 'middle';
  cx.fillText('Smart Cow Brush', 256, 34);
  const labTex = new THREE.CanvasTexture(cv);
  labTex.colorSpace = THREE.SRGBColorSpace;
  const labGeos = [-1, 1].map(sgn => {
    const lg = new THREE.PlaneGeometry(1.85, 0.2);
    lg.scale(Math.min(1, (armLen - 0.4) / 1.9), 1, 1);
    if (sgn < 0) lg.rotateY(Math.PI);
    lg.translate(state.postX + armLen / 2 - 0.15, armY + 0.02, state.z + sgn * 0.115);
    return lg;
  });
  const labMesh = new THREE.Mesh(
    mergeGeometries(labGeos),
    new THREE.MeshBasicMaterial({ map: labTex }),
  );
  labGeos.forEach(g => g.dispose());
  labMesh.matrixAutoUpdate = false;
  labMesh.updateMatrix();
  pastureGroup.add(labMesh);

  // Spinning assembly: shaft + caps (merged), hourglass bristle roll, and merged fuzz shells
  const group = new THREE.Group();
  group.position.set(state.x, 0, state.z);

  const shaftMat = flatMat('#b9bec4');
  const capMat = flatMat('#1d6e30');
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, armY - 2.0, 10), shaftMat);
  shaft.position.y = (armY + 2.0) / 2;
  const capTop = new THREE.Mesh(new THREE.CylinderGeometry(state.r, state.r, 0.04, 28), capMat);
  capTop.position.y = 2.0;
  const capBot = new THREE.Mesh(new THREE.CylinderGeometry(state.r, state.r, 0.04, 28), capMat);
  capBot.position.y = 0.45;
  const brushFrame = new THREE.Mesh(
    combineParts([shaft, capTop, capBot]),
    lambertMaterial({ vertexColors: true }),
  );
  shaft.geometry.dispose();
  capTop.geometry.dispose();
  capBot.geometry.dispose();
  shaftMat.dispose();
  capMat.dispose();
  group.add(brushFrame);

  const profile = [];
  for (let i = 0; i <= 16; i++) {
    const y = i / 16;
    profile.push(new THREE.Vector2(state.r - 0.14 * Math.sin(y * Math.PI), 0.45 + y * 1.55));
  }

  const bristleCv = document.createElement('canvas');
  bristleCv.width = 256;
  bristleCv.height = 256;
  const bg = bristleCv.getContext('2d');
  bg.fillStyle = '#2d9644';
  bg.fillRect(0, 0, 256, 256);
  const bristleColors = ['#1f7632', '#45b75a', '#2a8c3e', '#63c96f'];
  for (let i = 0; i < 2600; i++) {
    bg.fillStyle = bristleColors[i % 4];
    bg.fillRect(Math.random() * 256, Math.random() * 256, 2, 2 + Math.random() * 3);
  }
  bg.fillStyle = 'rgba(18,65,28,.55)';
  for (let k = 0; k < 8; k++) bg.fillRect(k * 32, 0, 4, 256);
  const bristleTex = new THREE.CanvasTexture(bristleCv);
  bristleTex.colorSpace = THREE.SRGBColorSpace;
  bristleTex.wrapS = bristleTex.wrapT = THREE.RepeatWrapping;
  bristleTex.repeat.set(2, 2);

  const roll = new THREE.Mesh(
    new THREE.LatheGeometry(profile, 28),
    lambertMaterial({ map: bristleTex }),
  );
  roll.castShadow = true;
  group.add(roll);

  const tipsCv = document.createElement('canvas');
  tipsCv.width = 256;
  tipsCv.height = 256;
  const tg = tipsCv.getContext('2d');
  const tipColors = ['#2a8c3e', '#45b75a', '#63c96f'];
  for (let i = 0; i < 1800; i++) {
    tg.fillStyle = tipColors[i % 3];
    tg.fillRect(Math.random() * 256, Math.random() * 256, 2, 3);
  }
  const tipTex = new THREE.CanvasTexture(tipsCv);
  tipTex.colorSpace = THREE.SRGBColorSpace;
  tipTex.wrapS = tipTex.wrapT = THREE.RepeatWrapping;
  tipTex.repeat.set(3, 3);

  const fuzzMat = new THREE.MeshLambertMaterial({
    map: tipTex,
    alphaTest: 0.5,
    transparent: false,
    side: THREE.DoubleSide,
  });
  const fuzzGeos = [0.05, 0.1].map(offset => {
    const fg = new THREE.LatheGeometry(
      profile.map(v => new THREE.Vector2(v.x + offset, v.y)),
      28,
    );
    fg.rotateY(offset * 20);
    return fg;
  });
  const fuzzMesh = new THREE.Mesh(mergeGeometries(fuzzGeos), fuzzMat);
  fuzzGeos.forEach(g => g.dispose());
  group.add(fuzzMesh);

  pastureGroup.add(group);
  return { group, roll, state };
}

export function buildClouds(scene, skyBottom) {
  const puffGeo = new THREE.IcosahedronGeometry(1, 1);
  const pos = puffGeo.attributes.position;
  const cols = new Float32Array(pos.count * 3);
  const topC = new THREE.Color('#fffdf8');
  const botC = new THREE.Color('#cfe4f6');
  const tmpC = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = Math.max(0, Math.min(1, pos.getY(i) * 0.6 + 0.52));
    tmpC.lerpColors(botC, topC, t).toArray(cols, i * 3);
  }
  puffGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));

  const puffs = [
    [-6, 0, 0, 4.4, 2.5, 3.6],
    [-2, 1.3, 0.8, 5.2, 3.3, 4.2],
    [2.8, 0.9, -0.6, 4.8, 2.9, 3.9],
    [6.6, -0.2, 0.4, 3.6, 2.1, 3.1],
    [0, -0.4, 2.2, 4.0, 2.2, 3.0],
  ];
  const puffGeos = puffs.map(([px, py, pz, sx, sy, sz]) => {
    const g = puffGeo.clone();
    g.scale(sx, sy, sz);
    g.translate(px, py, pz);
    return g;
  });
  const baseCloudGeo = mergeGeometries(puffGeos);
  puffGeos.forEach(g => g.dispose());
  puffGeo.dispose();

  const cloudGeo = new THREE.InstancedBufferGeometry();
  cloudGeo.index = baseCloudGeo.index;
  for (const [k, a] of Object.entries(baseCloudGeo.attributes)) cloudGeo.setAttribute(k, a);

  const count = 14;
  const data = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    data[i * 4] = (Math.random() * 2 - 1) * 180;
    data[i * 4 + 1] = 48 + Math.random() * 24;
    data[i * 4 + 2] = (Math.random() * 2 - 1) * 180;
    data[i * 4 + 3] = 0.8 + Math.random() * 0.65;
  }
  cloudGeo.setAttribute('iCloud', new THREE.InstancedBufferAttribute(data, 4));
  cloudGeo.instanceCount = count;
  cloudGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 60, 0), 300);

  const cloudMesh = new THREE.Mesh(cloudGeo, cloudMaterial(waterTime, skyBottom));
  cloudMesh.frustumCulled = false;
  cloudMesh.matrixAutoUpdate = false;
  cloudMesh.updateMatrix();
  scene.add(cloudMesh);
}

export function buildSnout(art, camera) {
  const snout = new THREE.Group();
  let old;
  if (art?.models?.snout) {
    const snoutMat = lambertMaterial({ vertexColors: true });
    old = cloneModel(art.models.snout, () => snoutMat);
  } else {
    old = new THREE.Group();
    const pink = flatMat('#f4a9b8');
    const black = flatMat('#2b2a28');
    const s = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), pink);
    s.scale.set(0.34, 0.12, 0.2);
    old.add(s);
    for (const x of [-0.12, 0.12]) {
      const nostril = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 6), black);
      nostril.scale.set(1, 0.5, 1.5);
      nostril.position.set(x, 0.1, -0.12);
      old.add(nostril);
    }
  }
  // Meshes sit directly under the camera-held root; setSnoutCoat picks which coat shows.
  for (const m of [...old.children]) {
    m.userData.brushedCoat = false;
    snout.add(m);
  }
  if (art?.models?.cuteSnout) {
    // The muzzle is an open shell seen from behind, so it draws both sides.
    const material = cuteCowMaterial().clone();
    material.side = THREE.DoubleSide;
    for (const m of [...cloneModel(art.models.cuteSnout, () => material).children]) {
      m.userData.brushedCoat = true;
      snout.add(m);
    }
  }
  setSnoutCoat(snout, false);
  snout.position.set(0, -0.5, -0.6);
  camera.add(snout);
  return snout;
}

// Show the brushed (cute) or plain muzzle; falls back to whichever one loaded.
export function setSnoutCoat(snout, brushed) {
  const children = snout.children;
  let has = false;
  for (let i = 0; i < children.length; i++) if (children[i].userData.brushedCoat === brushed) has = true;
  for (let i = 0; i < children.length; i++) {
    children[i].visible = !has || children[i].userData.brushedCoat === brushed;
  }
}
