import * as THREE from 'three';

// Get the brushed-coat shaders and textures onto the GPU before the first brush, so the first coat shows without a
// hitch. Works on WebGLRenderer and WebGPURenderer: only compileAsync and initTexture, nothing drawn, no target touched.
// `sources` are the real objects (hidden or not); each mesh or sprite under them is warmed with its own geometry and
// material, compiled against `scene` so fog and lights match the game's draw.
export async function warmCoats(renderer, camera, scene, sources) {
  const t0 = performance.now();
  const stand = new THREE.Group();
  const textures = new Set();
  const seen = new Set();
  for (const source of sources) {
    source?.traverse(o => {
      if (!(o.isMesh || o.isSprite) || o.isInstancedMesh) return;
      for (const m of [o.material].flat()) {
        for (const key of ['map', 'matcap']) if (m?.[key]?.isTexture) textures.add(m[key]);
      }
      const key = `${o.isSprite ? 'S' : 'M'}:${o.material?.uuid ?? ''}:${o.geometry?.attributes?.color ? 1 : 0}`;
      if (seen.has(key)) return;
      seen.add(key);
      const proxy = o.isSprite ? new THREE.Sprite(o.material) : new THREE.Mesh(o.geometry, o.material);
      proxy.frustumCulled = false;
      stand.add(proxy);
    });
  }
  await renderer.compileAsync(stand, camera, scene);
  for (const tex of textures) renderer.initTexture(tex);
  return { objects: stand.children.length, textures: textures.size, ms: Math.round(performance.now() - t0) };
}
