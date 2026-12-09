import * as THREE from 'three';
import { HORIZON_HEIGHT, paintHorizon, paintSkyMarks } from './horizon.mjs';
import { light, sunlight, solarStrength } from './daylight.mjs';

const {
  Fn, If, attribute, frameGroup, cameraProjectionMatrix, cameraViewMatrix, context,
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

// All landscape draws in a frame see the same irradiance.
const frameUniform = value => uniform(value).setGroup(frameGroup);
const sun = frameUniform(light.direct), sunDir = frameUniform(light.direction);
const hemiSky = frameUniform(light.sky), hemiGround = frameUniform(light.ground);
const upLight = frameUniform(light.up);
function lambert(n) {
  return mix(hemiGround, hemiSky, n.y.mul(0.5).add(0.5))
    .add(sun.mul(n.dot(sunDir).max(0))).mul(1 / Math.PI);
}

const near = frameUniform(60).onRenderUpdate(({ scene }) => scene.fog?.near ?? 60);
const far = frameUniform(190).onRenderUpdate(({ scene }) => scene.fog?.far ?? 190);
const displayHaze = frameUniform(new THREE.Color()).onRenderUpdate(({ scene }, node) =>
  scene.fog ? node.value.copy(scene.fog.color).convertLinearToSRGB() : node.value);
const depth = varying(positionView.length());
const fogAtVertex = varying(smoothstep(near, far, positionView.length()));
function fogged(rgb, fog, alpha = 1) {
  return vec4(mix(display(vec4(rgb, 1)).rgb, displayHaze, fog), alpha);
}
const material = options => new THREE.MeshBasicNodeMaterial({ fog: false, ...options });

export function skyGradient(bottomColor, seed) {
  const top = frameUniform(new THREE.Color('#4d94e6'));
  const bottom = frameUniform(new THREE.Color(bottomColor));
  const haze = frameUniform(new THREE.Color());
  const storm = frameUniform(0);
  const ridges = new THREE.CanvasTexture(paintHorizon(seed));
  ridges.wrapS = THREE.RepeatWrapping;
  ridges.minFilter = THREE.LinearMipmapNearestFilter;
  const marksTexture = new THREE.CanvasTexture(paintSkyMarks(seed));
  marksTexture.wrapS = THREE.RepeatWrapping;
  marksTexture.minFilter = THREE.LinearMipmapNearestFilter;
  const farRidge = frameUniform(new THREE.Color()), middleRidge = frameUniform(new THREE.Color());
  const nearRidge = frameUniform(new THREE.Color()), stars = frameUniform(0);
  const body = frameUniform(sunlight), strength = frameUniform(solarStrength);
  function skyLight(ray) {
    const corona = smoothstep(0.85, 1, ray.dot(body));
    return {
      glow: mix(bottom, top, smoothstep(-0.07, 0.52, ray.y)),
      cloud: mix(bottom.mul(0.85), vec3(0.95, 0.93, 0.79), strength.x.mul(stars.oneMinus()).mul(0.60)),
      marks: vec2(stars.mul(smoothstep(0.08, 0.36, ray.y)), corona.mul(strength.y)),
    };
  }

  const encode = THREE.TSL.wgslFn(`
    fn encodeSky(c: vec3<f32>) -> vec3<f32> {
      let s = sqrt(c);
      let t = sqrt(s);
      let encoded = 0.662002687 * s + 0.684122060 * t - 0.323583601 * sqrt(t) - 0.022541147 * c;
      return select(encoded, c * 12.92, c <= vec3<f32>(0.0031308));
    }`);
  function createSkyMaterial(compact) {
    const sky = material({ side: THREE.BackSide, depthWrite: false, depthFunc: THREE.LessEqualDepth });
    // Rotation-only projection, with Z=W at the far depth in WebGPU clip space.
    const clip = cameraProjectionMatrix.mul(vec4(mat3(cameraViewMatrix).mul(positionGeometry), 1));
    sky.vertexNode = vec4(clip.xy, clip.w, clip.w);
    const dir = varying(positionGeometry).normalize();
    const y = dir.y, h = y.saturate(), longitude = uv().x.add(0.75);
    const facing = dir.dot(body), day = strength.x;
    const lighting = skyLight(compact ? dir : positionGeometry.normalize());
    const interpolate = node => compact ? node : varying(node);
    const glow = interpolate(lighting.glow), cloud = interpolate(lighting.cloud);
    const marksLight = interpolate(lighting.marks);
    const marks = texture(marksTexture, vec2(longitude, h));
    const ridge = texture(ridges, vec2(longitude, y.div(HORIZON_HEIGHT).saturate()));
    const starry = glow.add(vec3(0.83, 0.86, 1).mul(marks.r).mul(marksLight.x));
    const veil = mix(starry, cloud, marks.g).add(vec3(1, 0.69, 0.26).mul(day).mul(smoothstep(0.988, 1, facing)).mul(0.38));
    const disc = mix(veil, vec3(1, 0.93, 0.70), smoothstep(0.99967, 0.99976, facing).mul(day));
    const skyColor = mix(disc, vec3(0.76, 0.85, 1), smoothstep(0.99980, 0.99987, facing.negate()).mul(day.oneMinus()));
    const slopes = farRidge.mul(ridge.r).add(middleRidge.mul(ridge.g)).add(nearRidge.mul(ridge.b));
    const shafts = vec3(0.65, 0.35, 0.12).mul(marks.b).mul(marksLight.y).mul(ridge.b.oneMinus());
    // Mask the strip after sampling so the solar disc and artwork are shaded once.
    const inStrip = THREE.TSL.step(HORIZON_HEIGHT, y).oneMinus();
    const painted = mix(skyColor, slopes, ridge.a.mul(inStrip)).add(shafts.mul(inStrip));
    const cap = smoothstep(0.008, 0.055, y).oneMinus().max(storm);
    sky.fragmentNode = vec4(encode(mix(painted, haze, cap)), 1);
    return sky;
  }
  return { material: createSkyMaterial(false), compactMaterial: createSkyMaterial(true),
    top, bottom, farRidge, middleRidge, nearRidge, stars, haze, storm };
}

export function terrainMaterial(colorMap) {
  const ground = material();
  const phase = varying(positionGeometry.xz.mul(2 * Math.PI / 256));
  const macroPhase = positionGeometry.xz.mul(Math.PI / 16);
  const macro = macroPhase.x.sin().mul(macroPhase.y.cos()).mul(0.055).add(0.96);
  const day = frameUniform(solarStrength);
  const lit = varying(mix(lambert(normalGeometry).mul(macro), vec3(0.95), day.x.mul(0.45)));
  ground.fragmentNode = Fn(() => {
    const result = displayHaze.toVar();
    If(depth.lessThan(far), () => {
      const paint = texture(colorMap, uv()).toVar();
      const islands = phase.x.mul(6).add(phase.y.mul(5).sin().mul(1.7)).sin()
        .add(phase.dot(vec2(2, 14)).cos().mul(0.68))
        .add(phase.dot(vec2(16, -4)).cos().mul(0.23));
      const patch = smoothstep(0.18, 0.26, islands).mul(paint.a);
      const rgb = paint.rgb.mul(vec3(0.29, 0.194, 0.29).mul(patch).add(1)).mul(lit);
      result.assign(fogged(rgb, smoothstep(near, far, depth)).rgb);
    });
    return vec4(result, 1);
  })();
  return ground;
}

export function waterMaterial(clock, instanced = false) {
  const water = material({ transparent: true });
  if (instanced) water.positionNode = positionGeometry.add(attribute('iOffset', 'vec3'));
  const plane = instanced ? vec2(positionGeometry.x, positionGeometry.z.negate()) : positionGeometry.xy;
  const phase = varying(plane.mul(2 * Math.PI / 64));
  const t = reference('value', 'float', clock);
  const ripple = phase.y.mul(8).add(t.mul(0.55)).add(phase.x.mul(3).sub(t.mul(0.24)).sin().mul(2)).sin();
  const rgb = mix(vec3(0.07, 0.22, 0.29), vec3(0.11, 0.29, 0.33), smoothstep(0.80, 0.90, ripple));
  water.fragmentNode = fogged(rgb.mul(upLight), smoothstep(near, far, depth), 0.92);
  return water;
}

function shadeProps(mat, params, irradiance) {
  const tint = uniform(mat.color);
  const lit = varying(irradiance.mul(tint).mul(params.vertexColors ? attribute('color', 'vec3') : 1));
  if (params.map && params.alphaTest) {
    mat.fragmentNode = Fn(() => {
      const texel = texture(params.map, uv().mul(uniform(params.map.repeat)));
      If(texel.a.lessThan(params.alphaTest), () => { THREE.TSL.Discard(); });
      return fogged(texel.rgb.mul(lit), fogAtVertex);
    })();
    return mat;
  }
  const rgb = params.map ? texture(params.map, uv().mul(uniform(params.map.repeat))).rgb.mul(lit) : lit;
  mat.fragmentNode = fogged(rgb, fogAtVertex);
  return mat;
}
export function lambertMaterial(params = {}) {
  const mat = material({ color: params.color ?? 0xffffff, side: params.side ?? THREE.FrontSide });
  return shadeProps(mat, params, lambert(mat3(modelWorldMatrix).mul(normalLocal).normalize()));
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
  return shadeProps(mat, params, params.keepFrontNormal ? upLight : lambert(rotate(normalGeometry)));
}
