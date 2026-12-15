import * as THREE from 'three';
import { HORIZON_HEIGHT, paintHorizon, paintSkyMarks } from './horizon.mjs';
import { fieldPaint } from './field-paint.mjs';
import { breeze, light, sunlight, solarStrength } from './daylight.mjs';

const {
  Fn, If, attribute, frameGroup, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, context,
  mat3, mix, modelViewMatrix, modelWorldMatrix, normalGeometry, normalLocal,
  positionGeometry, positionView, positionWorld, reference, renderOutput, smoothstep, texture,
  uniform, uv, varying, vec2, vec3, vec4,
  float, fwidth, int, ivec2, select, textureLoad, textureSize, uniformArray,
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
const wind = frameUniform(breeze);
function lambert(n) {
  const facing = n.dot(sunDir);
  const band = smoothstep(0.04, 0.11, facing).mul(0.55).add(smoothstep(0.63, 0.72, facing).mul(0.45));
  return mix(hemiGround, hemiSky, n.y.mul(0.5).add(0.5))
    .add(sun.mul(band)).mul(1 / Math.PI);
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
      cloud: mix(bottom.mul(float(0.88).sub(stars.mul(0.52))), vec3(1, 0.99, 0.92), strength.x.mul(stars.oneMinus()).mul(0.90)),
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
  function sampleSky(dir, longitude, lighting, compact) {
    const y = dir.y, h = y.saturate();
    const facing = dir.dot(body), day = strength.x;
    const interpolate = node => compact ? node : varying(node);
    const glow = interpolate(lighting.glow), cloud = interpolate(lighting.cloud);
    const marksLight = interpolate(lighting.marks);
    const marks = texture(marksTexture, vec2(longitude, h));
    const ridge = texture(ridges, vec2(longitude, y.div(HORIZON_HEIGHT).saturate()));
    const starry = glow.add(vec3(0.83, 0.86, 1).mul(marks.r).mul(marksLight.x));
    const bank = texture(marksTexture, vec2(longitude.sub(wind.y), h)).g;
    const veil = mix(starry, cloud, bank).add(vec3(1, 0.69, 0.26).mul(day).mul(smoothstep(0.988, 1, facing)).mul(0.38));
    const disc = mix(veil, vec3(1, 0.93, 0.70), smoothstep(0.99967, 0.99976, facing).mul(day));
    const skyColor = mix(disc, vec3(0.76, 0.85, 1), smoothstep(0.99980, 0.99987, facing.negate()).mul(day.oneMinus()));
    const slopes = farRidge.mul(ridge.r).add(middleRidge.mul(ridge.g)).add(nearRidge.mul(ridge.b));
    const shafts = vec3(0.65, 0.35, 0.12).mul(marks.b).mul(marksLight.y).mul(ridge.b.oneMinus());
    // Mask the strip after sampling so the solar disc and artwork are shaded once.
    const inStrip = THREE.TSL.step(HORIZON_HEIGHT, y).oneMinus();
    const painted = mix(skyColor, slopes, ridge.a.mul(inStrip)).add(shafts.mul(inStrip));
    const cap = smoothstep(0.008, 0.055, y).oneMinus().max(storm);
    return mix(painted, haze, cap);
  }
  function createSkyMaterial(compact) {
    const sky = material({ side: THREE.BackSide, depthWrite: false, depthFunc: THREE.LessEqualDepth });
    // Rotation-only projection, with Z=W at the far depth in WebGPU clip space.
    const clip = cameraProjectionMatrix.mul(vec4(mat3(cameraViewMatrix).mul(positionGeometry), 1));
    sky.vertexNode = vec4(clip.xy, clip.w, clip.w);
    const dir = varying(positionGeometry).normalize();
    const longitude = uv().x.add(0.75);
    const lighting = skyLight(compact ? dir : positionGeometry.normalize());
    sky.fragmentNode = vec4(encode(sampleSky(dir, longitude, lighting, compact)), 1);
    return sky;
  }
  function glassMaterial() {
    const glass = material();
    const ray = positionWorld.sub(cameraPosition).normalize();
    const n = varying(mat3(modelWorldMatrix).mul(normalGeometry)).normalize();
    const dir = ray.reflect(n);
    const longitude = THREE.TSL.atan(dir.x, dir.z).div(2 * Math.PI);
    const reflection = sampleSky(dir, longitude, skyLight(dir), true);
    const grazing = ray.negate().dot(n).saturate().oneMinus();
    const shine = grazing.mul(grazing).mul(0.48).add(0.39).mul(n.y.abs().oneMinus());
    const color = attribute('color', 'vec3');
    const pane = varying(color.b.mul(1.35).clamp(0.2, 1));
    const tint = varying(color.mul(vec3(1.35, 1.38, 2.10)).mul(lambert(normalGeometry)));
    const silver = reflection.mul(vec3(0.44, 0.67, 0.94)).mul(pane);
    glass.fragmentNode = fogged(mix(tint, silver, shine), smoothstep(near, far, positionView.length()));
    return glass;
  }
  return { glassMaterial, material: createSkyMaterial(false), compactMaterial: createSkyMaterial(true),
    top, bottom, farRidge, middleRidge, nearRidge, stars, haze, storm };
}

// Same baked border lookup as the GL terrain shader (gpu.mjs terrainMaterial).
export function terrainMaterial(colorMap, palette) {
  const ground = material();
  const phase = varying(positionGeometry.xz.mul(2 * Math.PI / 256));
  const macroPhase = positionGeometry.xz.mul(Math.PI / 16);
  const macro = macroPhase.x.sin().mul(macroPhase.y.cos()).mul(0.055).add(0.96);
  const day = frameUniform(solarStrength);
  const lit = varying(mix(lambert(normalGeometry).mul(macro), vec3(0.95), day.x.mul(0.45)));
  const colors = uniformArray(palette.map(([r, g, b]) => new THREE.Color(r / 255, g / 255, b / 255)), 'color');
  ground.fragmentNode = Fn(() => {
    const result = displayHaze.toVar();
    const soft = texture(colorMap, uv()).toVar();
    const flecks = texture(fieldPaint(), phase.mul(16 / (2 * Math.PI))).rgb.toVar();
    const size = ivec2(textureSize(textureLoad(colorMap), 0));
    const t = uv().mul(vec2(size)).sub(0.5), f = t.fract();
    // Derivatives stay outside the branches so they are defined for every pixel.
    const side = soft.a.sub(0.5), slope = fwidth(side).add(1e-4);
    const px = fwidth(t.x).max(fwidth(t.y));
    If(depth.lessThan(far), () => {
      const top = size.sub(1), zero = ivec2(0, 0);
      const id = v => int(v.mul(255).add(0.5));
      // R bit 7 flags a junction (see fillChunkSlot); clear it to get the material id.
      const clean = v => { const n = id(v); return select(n.greaterThanEqual(128), n.sub(128), n); };
      const hard = textureLoad(colorMap, ivec2(uv().mul(vec2(size))).clamp(zero, top)).toVar();
      const a = clean(hard.r).toVar(), b = id(hard.g).toVar();
      const edge = float(0).toVar();
      If(id(hard.r).lessThan(128), () => {
        edge.assign(side.div(slope).add(0.5).saturate());
      }).Else(() => {
        const o = ivec2(t.floor());
        const h = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) =>
          textureLoad(colorMap, o.add(ivec2(x, y)).clamp(zero, top)).toVar());
        // Junction: the texels name different pairs, so each votes for its own owner.
        const w = [f.x.oneMinus().mul(f.y.oneMinus()), f.x.mul(f.y.oneMinus()), f.x.oneMinus().mul(f.y), f.x.mul(f.y)];
        const own = h.map(v => clean(select(v.a.greaterThanEqual(0.5), v.r, v.g)).toVar());
        const margin = h.map(v => v.a.sub(0.5).abs());
        const score = own.map(m => own.reduce((sum, other, l) =>
          sum.add(w[l].mul(select(other.equal(m), margin[l], margin[l].negate()))), float(0)).toVar());
        const best = score[0].toVar(), bestM = own[0].toVar();
        for (let k = 1; k < 4; k++) If(score[k].greaterThan(best), () => { best.assign(score[k]); bestM.assign(own[k]); });
        const second = float(-2).toVar(), secondM = bestM.toVar();
        for (let k = 0; k < 4; k++) If(own[k].notEqual(bestM).and(score[k].greaterThan(second)), () => {
          second.assign(score[k]); secondM.assign(own[k]);
        });
        a.assign(bestM);
        b.assign(select(second.greaterThan(-2), secondM, bestM));
        // Margins climb about 0.375 per texel; spread the mix over one pixel.
        edge.assign(best.sub(second).div(px.mul(0.75).add(1e-4)).add(0.5).clamp(0.5, 1));
      });
      const owner = select(edge.greaterThanEqual(0.5), a, b);
      const paint = mix(colors.element(b), colors.element(a), edge).toVar();
      // Burn scars only char plant cover, so they stop at the woods edge.
      paint.assign(mix(paint, vec3(0.133, 0.110, 0.094), select(owner.lessThan(int(4)), soft.b.mul(0.78), float(0))));
      const islands = phase.x.mul(6).add(phase.y.mul(5).sin().mul(1.7)).sin()
        .add(phase.dot(vec2(2, 14)).cos().mul(0.68))
        .add(phase.dot(vec2(16, -4)).cos().mul(0.23));
      const patch = smoothstep(0.18, 0.26, islands).mul(select(owner.lessThan(int(8)), float(1), float(0)));
      const detail = select(owner.lessThan(int(3)), soft.b.oneMinus(), float(0.25));
      const strokes = vec3(0.20, 0.11, -0.04).mul(flecks.r).add(flecks.g.mul(0.54)).sub(flecks.b.mul(0.32));
      paint.mulAssign(strokes.mul(detail).add(1));
      const rgb = paint.mul(vec3(0.36, 0.22, 0.12).mul(patch).add(1)).mul(lit);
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
  const glint = phase.x.mul(19).sub(t.mul(0.8)).add(ripple.mul(3)).sin();
  const pool = mix(vec3(0.018, 0.28, 0.43), vec3(0.05, 0.47, 0.55), smoothstep(0.68, 0.76, ripple));
  const rgb = mix(pool, vec3(0.76, 1, 0.96), smoothstep(1.86, 1.93, ripple.add(glint)));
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
    // Tufts shrink into the ground over the last 18 m instead of popping.
    const scale = smoothstep(cull.z.sub(18), cull.z, tr.xz.sub(cull.xy).length()).oneMinus();
    const gust = tr.xz.dot(vec2(0.64, 0.31)).sub(wind.x).sin();
    const bend = vec3(0.17, 0, 0.06).mul(gust.add(0.35)).mul(positionGeometry.y).mul(scale);
    mat.positionNode = rotate(positionGeometry).mul(tr.w.mul(scale)).add(tr.xyz).add(bend);
    const clip = cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(mat.positionNode, 1)));
    mat.vertexNode = scale.lessThanEqual(0).select(vec4(2, 2, 2, 1), clip);
  }
  return shadeProps(mat, params, params.keepFrontNormal ? upLight : lambert(rotate(normalGeometry)));
}
