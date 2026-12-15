import * as THREE from 'three';
import { LOBBY, MISSION } from '../world.mjs';

export function buildMission(art, pasture) {
  const { x, z, h } = MISSION;
  const group = new THREE.Group();
  group.name = '535 Mission';
  group.position.set(x, 0, z);
  const model = art.models.mission;
  if (model) {
    for (const part of model.children) {
      const material = new THREE.MeshLambertMaterial({ vertexColors: true });
      if (part.name === 'Glass') material.color.setRGB(1.4, 1.45, 2.18);
      if (part.name === 'Lights') material.emissive.set('#a07841');
      group.add(new THREE.Mesh(part.geometry, material));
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
}
