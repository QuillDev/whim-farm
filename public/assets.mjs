import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

function loadGlb(loader, path) {
  return new Promise(resolve => {
    const url = new URL(path, import.meta.url).href;
    loader.load(url, gltf => resolve(gltf.scene), undefined, () => resolve(null));
  });
}

// Load the sculpted models and their authored markings in parallel.
export async function loadArtAssets() {
  const gl = new GLTFLoader();
  const [
    cow, bison, barn, hayBale, hayStack, landmarks, forage, snout, brush,
    cuteCow, cuteCowFar, oldCowFar, cuteSnout,
  ] = await Promise.all([
    loadGlb(gl, './models/cow.glb'),
    loadGlb(gl, './models/bison.glb?v=2'),
    loadGlb(gl, './models/barn.glb'),
    loadGlb(gl, './models/hay-bale.glb'),
    loadGlb(gl, './models/hay-stack.glb'),
    loadGlb(gl, './models/landmarks.glb'),
    loadGlb(gl, './models/forage.glb'),
    loadGlb(gl, './models/snout.glb'),
    loadGlb(gl, './models/brush.glb'),
    loadGlb(gl, './models/cute-cow.glb'),
    loadGlb(gl, './models/cute-cow-far.glb'),
    loadGlb(gl, './models/old-cow-far.glb'),
    loadGlb(gl, './models/cute-snout.glb?v=2'),
  ]);
  const guide = cuteCowFar ? null : await loadGlb(gl, './models/guide.glb');
  return {
    models: {
      cow, guide, bison, barn, hayBale, hayStack, landmarks, forage, snout, brush,
      cuteCow, cuteCowFar, oldCowFar, cuteSnout,
    },
  };
}

// Clone a GLB template with shared geometries and a lightweight material factory so instancing/cloning stays cheap.
export function cloneModel(template, materialFor) {
  const root = new THREE.Group();
  if (!template) return root;
  template.traverse(o => {
    if (!o.isMesh) return;
    const m = new THREE.Mesh(o.geometry, materialFor(o));
    m.name = o.name;
    m.position.copy(o.position);
    m.rotation.copy(o.rotation);
    m.scale.copy(o.scale);
    root.add(m);
  });
  return root;
}
