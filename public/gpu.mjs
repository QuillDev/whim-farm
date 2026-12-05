import { BackSide, Color, MeshBasicNodeMaterial, WebGPURenderer } from 'three/webgpu';
import { mix, positionLocal, uniform } from 'three/tsl';

export async function createRenderer(makeMapRenderer) {
  try {
    // Let Three try WebGPU, then WebGL2. Only attach the canvas after init.
    const renderer = new WebGPURenderer({ antialias: true });
    await renderer.init();
    renderer.info.autoReset = false; // reset at the game's render, including hidden-tab ticks
    return { renderer, backend: renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl2' };
  } catch {
    return { renderer: makeMapRenderer(), backend: '2d' };
  }
}

export function skyGradient(bottomColor) {
  const top = uniform(new Color('#5fa8f0')), bottom = uniform(bottomColor);
  const material = new MeshBasicNodeMaterial({ side: BackSide, fog: false, depthWrite: false });
  material.colorNode = mix(bottom, top, positionLocal.normalize().y.mul(1.6).clamp());
  return { material, top, bottom };
}
