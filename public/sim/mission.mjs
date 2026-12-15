import * as THREE from 'three';
import { LOBBY, MISSION } from '../world.mjs';

// One continuous image across a wall, including the glass in its doors.
function lobbyMirror(mesh, origin, phone, coordinateSystem) {
  const geometry = mesh.geometry;
  const { position, normal } = geometry.attributes;
  const out = new THREE.Vector3().fromBufferAttribute(normal, 0);
  const eye = new THREE.PerspectiveCamera();
  eye.coordinateSystem = coordinateSystem;
  eye.lookAt(out);
  const right = new THREE.Vector3().crossVectors(out, eye.up);
  const bounds = geometry.boundingBox.clone().translate(origin);
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const width = Math.abs(size.dot(right));
  const offset = new THREE.Vector3();
  const uv = new THREE.BufferAttribute(new Float32Array(position.count * 2), 2);
  for (let i = 0; i < position.count; i++) {
    offset.fromBufferAttribute(position, i).add(origin).sub(center);
    const v = 0.5 + offset.y / size.y;
    uv.setXY(i, 0.5 + offset.dot(right) / width, coordinateSystem === THREE.WebGPUCoordinateSystem ? 1 - v : v);
  }
  geometry.setAttribute('uv', uv);

  const height = phone ? 192 : 448;
  const target = new THREE.RenderTarget(Math.round(height * width / size.y), height);
  const glass = mesh.material;
  glass.emissive.set(0xb9d1ea);
  glass.emissiveMap = target.texture;
  let next = 0;
  function update(camera, frustum, now) {
    offset.subVectors(camera.position, center);
    const distance = offset.dot(out);
    const range = bounds.distanceToPoint(camera.position);
    const amount = 1 - THREE.MathUtils.smoothstep(range, 30, 45);
    glass.color.setScalar(1 - 0.56 * amount);
    glass.emissiveIntensity = amount;
    if (!amount || distance <= 0 || now < next || !frustum.intersectsBox(bounds)) return false;
    next = now + (phone ? 66 : 33) + range * 2;

    // Reflect the eye through the wall. Its edges form the off-axis near
    // plane, clipping everything on the building side of the windows.
    eye.position.copy(camera.position).addScaledVector(out, -2 * distance);
    eye.near = distance;
    eye.far = distance + 80;
    const left = -offset.dot(right) - width / 2;
    const bottom = -offset.y - size.y / 2;
    eye.projectionMatrix.makePerspective(left, left + width, bottom + size.y, bottom,
      eye.near, eye.far, eye.coordinateSystem);
    eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
    return true;
  }
  return { mesh, eye, target, update };
}

export function buildMission(art, pasture, sky, phone, camera) {
  const walls = [];
  const { x, z, h } = MISSION;
  const group = new THREE.Group();
  group.name = '535 Mission';
  group.position.set(x, 0, z);
  const model = art.models.mission;
  if (model) {
    for (const part of model.children) {
      const material = part.name === 'Glass' ? sky.glassMaterial() : new THREE.MeshLambertMaterial({ vertexColors: true });
      if (part.name === 'Lights') material.emissive.set('#a07841');
      const mesh = new THREE.Mesh(part.geometry, material);
      group.add(mesh);
      if (part.name.startsWith('Windows')) walls.push(lobbyMirror(mesh, group.position, phone, camera.coordinateSystem));
    }
  } else {
    // Keep the solid footprint visible even if the model fails to load.
    const body = new THREE.Mesh(new THREE.BoxGeometry(LOBBY.w, h, LOBBY.d),
      new THREE.MeshLambertMaterial({ color: '#709ac6' }));
    body.position.set(LOBBY.x - x, h / 2, LOBBY.z - z);
    group.add(body);
  }
  group.traverse(o => {
    o.userData.rank = 0;
    o.matrixAutoUpdate = false;
    o.updateMatrix();
  });
  pasture.add(group);

  function nearby() {
    return walls.length > 0 && camera.position.distanceToSquared(group.position) < 70 ** 2;
  }

  const captures = [];
  const hidden = [];
  function reflect(renderer, scene, frustum, avatar, now) {
    captures.length = 0;
    for (const wall of walls) {
      if (wall.update(camera, frustum, now)) captures.push(wall);
    }
    if (!captures.length) return;

    const previous = renderer.getRenderTarget();
    const visible = avatar?.visible;
    try {
      // Draw the whole animal, not the first-person muzzle or floating labels.
      if (avatar) avatar.visible = true;
      camera.visible = false;
      for (const wall of walls) wall.mesh.visible = false;
      scene.traverseVisible(o => {
        if (o.isSprite) {
          hidden.push(o);
          o.visible = false;
        }
      });
      for (const wall of captures) {
        renderer.setRenderTarget(wall.target);
        renderer.render(scene, wall.eye);
      }
    } finally {
      renderer.setRenderTarget(previous);
      for (const sprite of hidden) sprite.visible = true;
      hidden.length = 0;
      for (const wall of walls) wall.mesh.visible = true;
      camera.visible = true;
      if (avatar) avatar.visible = visible;
    }
  }
  return { nearby, reflect };
}
