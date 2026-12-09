import * as THREE from 'three';
import { HORIZON_HEIGHT, RIDGE_HAZE, paintHorizon } from './horizon.mjs';

const {
  Fn, If, attribute, cameraProjectionMatrix, cameraViewMatrix, color, context, dFdx, dFdy,
  mat3, mix, modelViewMatrix, modelWorldMatrix, normalGeometry, normalLocal,
  positionGeometry, positionView, reference, renderOutput, smoothstep, texture,
  uniform, uv, varying, vec2, vec3, vec4,
} = THREE.TSL;

// Encode in each draw so radial fog and the sky foot blend in display space, as on GL.
const display = rgba => renderOutput(rgba, THREE.ACESFilmicToneMapping, THREE.SRGBColorSpace);
export async function createRenderer() {
  if (!navigator.gpu) return null;
  try {
    const canvas = document.createElement('canvas');
    const gpuContext = canvas.getContext('webgpu');
    if (!gpuContext) return null;
    // A single-sampled opaque swapchain keeps the pasture affordable on software and mobile GPUs.
    const renderer = new THREE.WebGPURenderer({
      canvas, context: gpuContext, alpha: false, powerPreference: 'high-performance',
    });
    await renderer.init();
    if (!renderer.backend.isWebGPUBackend) return null;
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.contextNode = context({ getOutput: display });
    renderer.toneMappingExposure = 1.02;
    renderer.info.autoReset = false;
    return { renderer, backend: 'webgpu' };
  } catch (error) {
    console.warn('WebGPU initialization failed', error);
    return null;
  }
}

const lightColor = (hex, intensity) => color(new THREE.Color(hex).multiplyScalar(intensity));
const sun = lightColor('#fff4da', 2.05);
const sunDir = vec3(new THREE.Vector3(40, 60, 25).normalize());
const hemiSky = lightColor('#eef7ff', 1.15);
const hemiGround = lightColor('#9c9b7a', 1.15);
function lambert(n) {
  return mix(hemiGround, hemiSky, n.y.mul(0.5).add(0.5))
    .add(sun.mul(n.dot(sunDir).max(0))).mul(1 / Math.PI);
}

const near = uniform(60).onRenderUpdate(({ scene }) => scene.fog?.near ?? 60);
const far = uniform(190).onRenderUpdate(({ scene }) => scene.fog?.far ?? 190);
const hazeColor = uniform(new THREE.Color()).onRenderUpdate(({ scene }) => scene.fog?.color);
const displayHaze = vec4(hazeColor, 1).workingToColorSpace(THREE.SRGBColorSpace).rgb;
const depth = varying(positionView.length());
const fogAtVertex = varying(smoothstep(near, far, positionView.length()));
function fogged(rgb, fog, alpha = 1) {
  return vec4(mix(display(vec4(rgb, 1)).rgb, displayHaze, fog), alpha);
}
const material = options => new THREE.MeshBasicNodeMaterial({ fog: false, ...options });

export function skyGradient(bottomColor, seed) {
  const top = uniform(new THREE.Color('#4d94e6'));
  const bottom = uniform(new THREE.Color(bottomColor));
  const haze = uniform(new THREE.Color(RIDGE_HAZE));
  const storm = uniform(0);
  const ridges = new THREE.CanvasTexture(paintHorizon(seed));
  ridges.wrapS = THREE.RepeatWrapping;
  ridges.colorSpace = THREE.SRGBColorSpace;
  const sky = material({ side: THREE.BackSide, depthWrite: false, depthFunc: THREE.LessEqualDepth });
  // Rotation-only projection, with Z=W at the far depth in WebGPU clip space.
  const clip = cameraProjectionMatrix.mul(vec4(mat3(cameraViewMatrix).mul(positionGeometry), 1));
  sky.vertexNode = vec4(clip.xy, clip.w, clip.w);
  const y = varying(positionGeometry).normalize().y;
  const h = y.saturate();
  const base = mix(bottom, top, h.pow(0.72).mul(1.25).saturate());
  const glow = h.mul(5.5).saturate().oneMinus().pow(2).mul(0.32);
  const skyColor = mix(base, color('#fff3dc'), glow);
  const ridge = texture(ridges, vec2(uv().x.add(0.75), y.div(HORIZON_HEIGHT).saturate()));
  const painted = mix(skyColor, ridge.rgb, y.lessThan(HORIZON_HEIGHT).select(ridge.a, 0));
  const cap = smoothstep(0.008, 0.052, y).oneMinus().max(storm.mul(smoothstep(0.42, 0.85, y).oneMinus()));
  const hazeRGB = vec4(haze, 1).workingToColorSpace(THREE.SRGBColorSpace).rgb;
  sky.fragmentNode = vec4(mix(display(vec4(painted, 1)).rgb, hazeRGB, cap), 1);
  // Weather and lighting write these same four uniform values on either backend.
  return { material: sky, top, bottom, haze, storm };
}

export function terrainMaterial(tex, colorMap, splatMap) {
  const ground = material();
  const tile = varying(positionGeometry.xz.mul(0.125));
  const phase = positionGeometry.xz.mul(Math.PI / 16);
  const light = varying(lambert(normalGeometry).mul(phase.x.sin().mul(phase.y.cos()).mul(0.055).add(0.96)));
  ground.fragmentNode = Fn(() => {
    const dx = dFdx(tile).toVar(), dy = dFdy(tile).toVar();
    const tileColor = map => texture(map, tile).grad(dx, dy).rgb;
    const result = displayHaze.toVar();
    If(depth.lessThan(far), () => {
      const color = texture(colorMap, uv()).toVar();
      const weights = texture(splatMap, uv()).toVar();
      const grass = weights.dot(vec4(1)).oneMinus().saturate();
      const rgb = vec3(0).toVar();
      If(color.a.lessThanEqual(0.996), () => {
        for (const [map, w] of [
          [tex.grass, grass], [tex.forest, weights.r], [tex.sand, weights.g],
          [tex.rock, weights.b], [tex.bog, weights.a],
        ]) {
          If(w.greaterThan(0.004), () => { rgb.addAssign(tileColor(map).mul(w)); });
        }
      });
      If(color.a.greaterThan(0.004), () => { rgb.assign(mix(rgb, tileColor(tex.road), color.a)); });
      result.assign(fogged(rgb.mul(color.rgb).mul(light), smoothstep(near, far, depth)).rgb);
    });
    return vec4(result, 1);
  })();
  return ground;
}

export function waterMaterial(map, clock, instanced = false) {
  const water = material({ transparent: !!map });
  if (instanced) water.positionNode = positionGeometry.add(attribute('iOffset', 'vec3'));
  const base = varying((instanced ? vec2(positionGeometry.x, positionGeometry.z.negate()) : positionGeometry.xy).mul(0.125));
  const t = reference('value', 'float', clock);
  const rgb = map ? mix(texture(map, base.add(vec2(0.018, 0.012).mul(t))).rgb,
    texture(map, base.mul(0.75).add(vec2(-0.014, 0.016).mul(t))).rgb, 0.45).mul(vec3(0.95, 1, 1.03))
    : color('#4589a8');
  water.fragmentNode = fogged(rgb.mul(lambert(vec3(0, 1, 0))), smoothstep(near, far, depth), map ? 0.92 : 1);
  return water;
}

function shadeProps(mat, params, n) {
  const tint = uniform(mat.color);
  const lit = varying(lambert(n).mul(tint).mul(params.vertexColors ? attribute('color', 'vec3') : 1));
  const rgb = params.map ? texture(params.map, uv().mul(uniform(params.map.repeat))).rgb.mul(lit) : lit;
  mat.fragmentNode = fogged(rgb, fogAtVertex);
  return mat;
}
export function lambertMaterial(params = {}) {
  const mat = material({ color: params.color ?? 0xffffff, side: params.side ?? THREE.FrontSide });
  return shadeProps(mat, params, mat3(modelWorldMatrix).mul(normalLocal).normalize());
}

export function instancedLambert(params = {}) {
  const mat = material({ color: params.color ?? 0xffffff, side: params.side ?? THREE.FrontSide });
  const tr = attribute('iTransform', 'vec4'), rot = attribute('iRot', 'vec2');
  const rotate = v => vec3(v.x.mul(rot.x).add(v.z.mul(rot.y)), v.y, v.z.mul(rot.x).sub(v.x.mul(rot.y)));
  mat.positionNode = rotate(positionGeometry).mul(tr.w).add(tr.xyz);
  if (params.grassCull) {
    const cull = uniform(params.grassCull.value);
    const offset = tr.xz.sub(cull.xy);
    const clip = cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(mat.positionNode, 1)));
    mat.vertexNode = offset.dot(offset).greaterThan(cull.z).select(vec4(2, 2, 2, 1), clip);
  }
  return shadeProps(mat, params, params.keepFrontNormal ? vec3(0, 1, 0) : rotate(normalGeometry));
}

export function cloudMaterial(clock, skyBottom) {
  const clouds = material();
  const data = attribute('iCloud', 'vec4');
  const x = data.x.add(reference('value', 'float', clock).mul(1.2)).add(200).mod(400).sub(200);
  clouds.positionNode = positionGeometry.mul(data.w).add(vec3(x, data.yz));
  clouds.fragmentNode = display(vec4(mix(attribute('color', 'vec3'), skyBottom, fogAtVertex.mul(0.45)), 1));
  return clouds;
}
