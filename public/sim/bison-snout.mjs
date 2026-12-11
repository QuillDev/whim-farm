import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cuteCowMaterial } from './cow-material.mjs';

// Camera-space counterpart of the broad biscuit muzzle in art/bison.py.
// The pad faces -Z, with the dark cape colour coming up the near bridge.
export function createBisonSnout() {
  const snout = new THREE.Group();
  const cape = new THREE.Color('#613e2a'), muzzle = new THREE.Color('#dcaea0');
  const nose = new THREE.Color('#4b2c20'), color = new THREE.Color();

  function paint(geometry, bridge = false) {
    const p = geometry.attributes.position;
    const rgb = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      if (bridge) color.copy(muzzle).lerp(cape, THREE.MathUtils.smoothstep(p.getZ(i), -0.066, 0.056));
      else color.copy(nose);
      color.toArray(rgb, i * 3);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    return geometry;
  }

  const parts = [paint(new THREE.SphereGeometry(1, 32, 16)
    .scale(0.365, 0.14, 0.223).translate(0, -0.008, -0.031), true)];
  for (const side of [-1, 1]) {
    parts.push(paint(new THREE.SphereGeometry(1, 14, 8)
      .scale(0.04, 0.017, 0.052).rotateX(-0.24).rotateZ(-side * 0.16)
      .translate(side * 0.124, 0.113, -0.115)));
  }
  const pad = new THREE.Mesh(mergeGeometries(parts), cuteCowMaterial());
  pad.userData.rank = -1;
  snout.add(pad);
  return snout;
}
