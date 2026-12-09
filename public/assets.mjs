import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

function loadTex(loader, path, anisotropy = 1, fastMip = false) {
  return new Promise(resolve => {
    const url = new URL(path, import.meta.url).href;
    loader.load(url, t => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = anisotropy;
      if (fastMip) t.minFilter = THREE.LinearMipmapNearestFilter;
      resolve(t);
    }, undefined, () => resolve(null));
  });
}

function loadGlb(loader, path) {
  return new Promise(resolve => {
    const url = new URL(path, import.meta.url).href;
    loader.load(url, gltf => resolve(gltf.scene), undefined, () => resolve(null));
  });
}

// Preload all stylized painterly textures and Blender-sculpted GLB models in parallel.
export async function loadArtAssets() {
  const tl = new THREE.TextureLoader();
  const gl = new GLTFLoader();
  const [
    grass, road, forest, sand, rock, bog, water,
    woodBarn, roofShingles, woodFence, hay, cowFur, bisonFur,
    cow, bison, barn, hayBale, hayStack, landmarks, forage, snout, brush,
    cuteCow, cuteCowFar, oldCowFar, cuteSnout,
  ] = await Promise.all([
    loadTex(tl, './textures/grass.webp', 1, true),
    loadTex(tl, './textures/dirt-road.webp', 1, true),
    loadTex(tl, './textures/forest-floor.webp', 1, true),
    loadTex(tl, './textures/sand.webp', 1, true),
    loadTex(tl, './textures/rock-snow.webp', 1, true),
    loadTex(tl, './textures/bog-moss.webp', 1, true),
    loadTex(tl, './textures/water.webp', 1, true),
    loadTex(tl, './textures/wood-barn.webp'),
    loadTex(tl, './textures/roof-shingles.webp'),
    loadTex(tl, './textures/wood-fence.webp'),
    loadTex(tl, './textures/hay.webp'),
    loadTex(tl, './textures/cow-fur.webp'),
    loadTex(tl, './textures/bison-fur.webp'),
    loadGlb(gl, './models/cow.glb'),
    loadGlb(gl, './models/bison.glb'),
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
    tex: { grass, road, forest, sand, rock, bog, water, woodBarn, roofShingles, woodFence, hay, cowFur, bisonFur },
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
