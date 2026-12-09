import * as THREE from 'three';
import { HORIZON_HEIGHT, paintHorizon, paintSkyMarks } from './horizon.mjs';
import { light, sunlight, solarStrength } from './daylight.mjs';

const VERTEX_LAMBERT_GLSL = `
  uniform vec3 uHemiSky;
  uniform vec3 uHemiGround;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  vec3 evalLambert(vec3 n) {
    vec3 hemi = mix(uHemiGround, uHemiSky, n.y * 0.5 + 0.5);
    vec3 sun = uSunColor * max(0.0, dot(n, uSunDir));
    return (hemi + sun) * 0.318309886;
  }
`;

// Matches gpu-webgpu.mjs encodeSky: avoids three pow() calls per pixel (<0.5/255 error).
const FAST_SRGB_GLSL = `
  vec3 fastLinearToSRGB(vec3 c) {
    vec3 cl = max(c, vec3(0.0));
    vec3 s = sqrt(cl);
    vec3 t = sqrt(s);
    vec3 enc = 0.662002687 * s + 0.684122060 * t - 0.323583601 * sqrt(t) - 0.022541147 * cl;
    return mix(enc, cl * 12.92, step(cl, vec3(0.0031308)));
  }
`;

const LIGHT_UNIFORMS = {
  uHemiSky: { value: light.sky },
  uHemiGround: { value: light.ground },
  uSunColor: { value: light.direct },
  uSunDir: { value: light.direction },
};

export function createRenderer() {
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!context) return null;
    const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true, alpha: false, powerPreference: 'high-performance' });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.info.autoReset = false; // reset at the game's render, including hidden-tab ticks
    return { renderer, backend: 'webgl2' };
  } catch {
    return null;
  }
}

// The identical lighting function can run at a vertex or, on the compact dome,
// at a pixel. Disc coverage and artwork filtering always use the sample ray.
const SKY_LIGHT_GLSL = `
  uniform vec3 uSun, uTop, uBottom;
  uniform vec2 uStrength;
  uniform float uStars;
  void skyLight(vec3 dir, out vec3 glow, out vec3 cloud, out vec2 marksLight) {
    float corona = smoothstep(0.85, 1.0, dot(dir, uSun));
    glow = mix(uBottom, uTop, smoothstep(-0.07, 0.52, dir.y));
    cloud = mix(uBottom * 0.85, vec3(0.95, 0.93, 0.79), 0.60 * uStrength.x * (1.0 - uStars));
    marksLight = vec2(uStars * smoothstep(0.08, 0.36, dir.y), corona * uStrength.y);
  }
`;

export function skyGradient(bottomColor, seed) {
  const top = { value: new THREE.Color('#4d94e6') };
  const bottom = { value: new THREE.Color(bottomColor) };
  const farRidge = { value: new THREE.Color() }, middleRidge = { value: new THREE.Color() };
  const nearRidge = { value: new THREE.Color() }, stars = { value: 0 };
  const marks = new THREE.CanvasTexture(paintSkyMarks(seed));
  marks.wrapS = THREE.RepeatWrapping;
  marks.minFilter = THREE.LinearMipmapNearestFilter;
  const ridges = new THREE.CanvasTexture(paintHorizon(seed));
  ridges.wrapS = THREE.RepeatWrapping;
  ridges.minFilter = THREE.LinearMipmapNearestFilter;
  const haze = { value: new THREE.Color() };
  const storm = { value: 0 };
  const options = {
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
    uniforms: { uTop: top, uBottom: bottom, uFar: farRidge, uMiddle: middleRidge, uNear: nearRidge,
      uSun: { value: sunlight }, uStrength: { value: solarStrength }, uStars: stars, uMarks: { value: marks }, uRidges: { value: ridges }, uHaze: haze, uStorm: storm },
    vertexShader: `
      varying vec3 vGlow, vCloud;
      varying vec2 vMarksLight;
      ${SKY_LIGHT_GLSL}
      varying vec3 vLocalPos;
      varying float vLongitude;
      void main() {
        skyLight(normalize(position), vGlow, vCloud, vMarksLight);
        vLocalPos = position;
        vLongitude = uv.x + 0.75; // sphere seam is on -X, strip seam is due south
        mat4 rotView = modelViewMatrix;
        rotView[3] = vec4(0.0, 0.0, 0.0, 1.0);
        vec4 clip = projectionMatrix * rotView * vec4(position, 1.0);
        gl_Position = clip.xyww;
      }
    `,
    fragmentShader: `
      varying vec3 vGlow, vCloud;
      varying vec2 vMarksLight;
      ${SKY_LIGHT_GLSL}
      ${FAST_SRGB_GLSL}
      uniform vec3 uFar, uMiddle, uNear;
      uniform sampler2D uMarks;
      uniform sampler2D uRidges;
      uniform vec3 uHaze;
      uniform float uStorm;
      varying vec3 vLocalPos;
      varying float vLongitude;
      void main() {
        vec3 dir = normalize(vLocalPos);
        float h = clamp(dir.y, 0.0, 1.0);
        float facing = dot(dir, uSun);
        float sun = uStrength.x;
        vec3 marks = texture2D(uMarks, vec2(vLongitude, h)).rgb;
        vec3 glow = vGlow, cloud = vCloud;
        vec2 marksLight = vMarksLight;
        #ifdef SKY_PER_PIXEL
          skyLight(dir, glow, cloud, marksLight);
        #endif
        vec3 color = mix(glow + vec3(0.83, 0.86, 1.0) * marks.r * marksLight.x, cloud, marks.g);
        float disc = smoothstep(0.99967, 0.99976, facing) * sun;
        float moon = smoothstep(0.99980, 0.99987, -facing) * (1.0 - sun);
        color += vec3(1.0, 0.69, 0.26) * sun * smoothstep(0.988, 1.0, facing) * 0.38;
        color = mix(color, vec3(1.0, 0.93, 0.70), disc);
        color = mix(color, vec3(0.76, 0.85, 1.0), moon);
        if (dir.y < ${HORIZON_HEIGHT}) {
          vec4 ridge = texture2D(uRidges, vec2(vLongitude, clamp(dir.y / ${HORIZON_HEIGHT}, 0.0, 1.0)));
          vec3 slopes = uFar * ridge.r + uMiddle * ridge.g + uNear * ridge.b;
          color = mix(color, slopes, ridge.a);
          color += vec3(0.65, 0.35, 0.12) * marks.b * marksLight.y * (1.0 - ridge.b);
        }
        float cap = max(1.0 - smoothstep(0.008, 0.055, dir.y), uStorm);
        gl_FragColor = vec4(fastLinearToSRGB(mix(color, uHaze, cap)), 1.0);
      }
    `,
  };
  const material = new THREE.ShaderMaterial(options);
  const compactMaterial = new THREE.ShaderMaterial({ ...options, defines: { SKY_PER_PIXEL: 1 } });
  return { material, compactMaterial, top, bottom, farRidge, middleRidge, nearRidge, stars, haze, storm };
}

// One ground material per pixel. The three cover atlases hold one material per texel
// (see fillChunkSlot). A quadratic B-spline of that coverage, taken as four bilinear taps,
// is smooth across texels, and the material with the largest share fills the pixel, so
// borders are hard rounded contours. Only the one pixel on a contour is mixed, for AA.
export const TERRAIN_GLSL = `
  void splineTaps(sampler2D atlas, vec2 uv, out vec2 p0, out vec2 p1, out vec2 g0, out vec2 g1) {
    vec2 size = vec2(textureSize(atlas, 0));
    vec2 t = uv * size - 0.5, c = floor(t + 0.5), f = t - c;
    vec2 w0 = 0.5 * (0.5 - f) * (0.5 - f), w1 = 0.75 - f * f, w2 = 0.5 * (0.5 + f) * (0.5 + f);
    g0 = w0 + 0.5 * w1; g1 = w2 + 0.5 * w1;
    p0 = (c - 0.5 + 0.5 * w1 / g0) / size;
    p1 = (c + 0.5 + w2 / g1) / size;
  }
  vec4 spline(sampler2D atlas, vec2 p0, vec2 p1, vec2 g0, vec2 g1) {
    return g0.y * (g0.x * texture2D(atlas, p0) + g1.x * texture2D(atlas, vec2(p1.x, p0.y)))
      + g1.y * (g0.x * texture2D(atlas, vec2(p0.x, p1.y)) + g1.x * texture2D(atlas, p1));
  }
  vec3 groundAt(sampler2D c0, sampler2D c1, sampler2D c2, vec3 palette[10], vec2 uv, out float patchy) {
    vec2 p0, p1, g0, g1;
    splineTaps(c0, uv, p0, p1, g0, g1);
    vec4 a = spline(c0, p0, p1, g0, g1), b = spline(c1, p0, p1, g0, g1), c = spline(c2, p0, p1, g0, g1);
    float cover[10] = float[10](a.r, a.g, a.b, a.a, b.r, b.g, b.b, b.a, c.r, c.g);
    float best = -1.0, second = -1.0;
    int bestM = 0, secondM = 0;
    for (int k = 0; k < 10; k++) {
      float v = cover[k];
      if (v > best) { second = best; secondM = bestM; best = v; bestM = k; }
      else if (v > second) { second = v; secondM = k; }
    }
    float gap = best - second;
    float edge = clamp(gap / (fwidth(gap) + 1e-4), 0.0, 1.0);
    vec3 col = mix(palette[secondM], palette[bestM], 0.5 + 0.5 * edge);
    // Burn scars only char plant cover, so they stop at the woods edge.
    col = mix(col, vec3(0.133, 0.110, 0.094), bestM < 4 ? 0.78 * c.b : 0.0);
    patchy = bestM < 8 ? 1.0 : 0.0;
    return col;
  }
`;

// Integer harmonics in the island highlight repeat at the 256 m terrain rebase.
export function terrainMaterial(covers, palette) {
  return new THREE.ShaderMaterial({
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...LIGHT_UNIFORMS,
      uCover0: { value: covers[0] },
      uCover1: { value: covers[1] },
      uCover2: { value: covers[2] },
      uPalette: { value: palette.map(([r, g, b]) => new THREE.Vector3(r / 255, g / 255, b / 255)) },
      uStrength: { value: solarStrength },
    },
    vertexShader: `
      ${VERTEX_LAMBERT_GLSL}
      uniform float fogNear;
      uniform float fogFar;
      uniform vec2 uStrength;
      varying vec2 vTerrainUv;
      varying vec2 vPhase;
      varying vec3 vLight;
      varying float vFog;
      void main() {
        vTerrainUv = uv;
        vPhase = position.xz * (6.283185307 / 256.0);
        float macro = 0.96 + 0.055 * sin(position.x * 0.19634954) * cos(position.z * 0.19634954);
        vLight = mix(evalLambert(normal) * macro, vec3(0.95), 0.45 * uStrength.x);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vFog = smoothstep(fogNear, fogFar, length(mvPosition.xyz));
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      ${FAST_SRGB_GLSL}
      ${TERRAIN_GLSL}
      uniform sampler2D uCover0, uCover1, uCover2;
      uniform vec3 uPalette[10];
      uniform vec3 fogColor;
      varying vec2 vTerrainUv;
      varying vec2 vPhase;
      varying vec3 vLight;
      varying float vFog;
      void main() {
        if (vFog >= 1.0) {
          gl_FragColor = vec4(fogColor, 1.0);
          return;
        }
        float patchy;
        vec3 paint = groundAt(uCover0, uCover1, uCover2, uPalette, vTerrainUv, patchy);
        float islands = sin(6.0 * vPhase.x + 1.7 * sin(5.0 * vPhase.y))
          + 0.68 * cos(dot(vPhase, vec2(2.0, 14.0)))
          + 0.23 * cos(dot(vPhase, vec2(16.0, -4.0)));
        float highlight = patchy * smoothstep(0.18, 0.26, islands);
        vec3 col = paint * (1.0 + vec3(0.29, 0.194, 0.29) * highlight) * vLight;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        gl_FragColor.rgb = mix(fastLinearToSRGB(gl_FragColor.rgb), fogColor, vFog);
      }
    `,
  });
}

// Broad moving ripples. Whole waves fit a 64 m ocean chunk.
export function waterMaterial(timeUniform, instanced = false) {
  return new THREE.ShaderMaterial({
    fog: true,
    transparent: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uTime: timeUniform,
      uWaterLight: { value: light.up },
    },
    vertexShader: `
      ${instanced ? 'attribute vec3 iOffset;' : ''}
      varying vec2 vWaterUv;
      varying float vFogDepth;
      void main() {
        vec3 p = ${instanced ? 'position + iOffset' : 'position'};
        vWaterUv = ${instanced ? 'vec2(position.x, -position.z)' : 'position.xy'} * (6.283185307 / 64.0);
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        vFogDepth = length(mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      ${FAST_SRGB_GLSL}
      uniform vec3 uWaterLight;
      uniform float uTime;
      uniform vec3 fogColor;
      uniform float fogNear;
      uniform float fogFar;
      varying vec2 vWaterUv;
      varying float vFogDepth;
      void main() {
        float ripple = sin(8.0 * vWaterUv.y + 0.55 * uTime + 2.0 * sin(3.0 * vWaterUv.x - 0.24 * uTime));
        vec3 col = mix(vec3(0.07, 0.22, 0.29), vec3(0.11, 0.29, 0.33), smoothstep(0.80, 0.90, ripple)) * uWaterLight;
        float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
        gl_FragColor = vec4(col, 0.92);
        #include <tonemapping_fragment>
        gl_FragColor.rgb = mix(fastLinearToSRGB(gl_FragColor.rgb), fogColor, fogFactor);
      }
    `,
  });
}

// Lean vertex-lit instanced material for landmarks, bridge planks, and grass tufts.
export function instancedLambert(params) {
  const { keepFrontNormal, grassCull, map, color, vertexColors, side } = params || {};
  const baseColor = new THREE.Color(color ?? '#ffffff');
  const mat = new THREE.ShaderMaterial({
    fog: true,
    vertexColors: !!vertexColors,
    side: side ?? THREE.FrontSide,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...(keepFrontNormal ? { uUpLight: { value: light.up } } : LIGHT_UNIFORMS),
      uColor: { value: baseColor },
      ...(map ? { uMap: { value: map } } : {}),
      ...(grassCull ? { uGrassCull: grassCull } : {}),
    },
    vertexShader: `
      ${keepFrontNormal ? 'uniform vec3 uUpLight;' : VERTEX_LAMBERT_GLSL}
      attribute vec4 iTransform;
      attribute vec2 iRot;
      uniform vec3 uColor;
      uniform float fogNear;
      uniform float fogFar;
      ${grassCull ? 'uniform vec3 uGrassCull;' : ''}
      varying vec3 vLitColor;
      varying float vFog;
      ${map ? 'varying vec2 vUv;' : ''}
      void main() {
        ${grassCull ? `
        vec2 gDelta = iTransform.xz - uGrassCull.xy;
        if (dot(gDelta, gDelta) > uGrassCull.z) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          vLitColor = vec3(0.0);
          vFog = 0.0;
          ${map ? 'vUv = vec2(0.0);' : ''}
          return;
        }` : ''}
        ${keepFrontNormal ? '' : `vec3 n = vec3(
          normal.x * iRot.x + normal.z * iRot.y,
          normal.y,
          normal.z * iRot.x - normal.x * iRot.y
        );`}
        vec3 p = vec3(
          position.x * iRot.x + position.z * iRot.y,
          position.y,
          position.z * iRot.x - position.x * iRot.y
        ) * iTransform.w + iTransform.xyz;
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        vec3 vcol = uColor;
        #ifdef USE_COLOR_ALPHA
          vcol *= color.rgb;
        #elif defined(USE_COLOR)
          vcol *= color;
        #endif
        vLitColor = vcol * ${keepFrontNormal ? 'uUpLight' : 'evalLambert(n)'};
        vFog = smoothstep(fogNear, fogFar, length(mvPosition.xyz));
        ${map ? 'vUv = uv;' : ''}
      }
    `,
    fragmentShader: `
      ${FAST_SRGB_GLSL}
      uniform vec3 fogColor;
      ${map ? 'uniform sampler2D uMap; varying vec2 vUv;' : ''}
      varying vec3 vLitColor;
      varying float vFog;
      void main() {
        vec3 col = ${map ? 'texture2D(uMap, vUv).rgb * vLitColor' : 'vLitColor'};
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        gl_FragColor.rgb = mix(fastLinearToSRGB(gl_FragColor.rgb), fogColor, vFog);
      }
    `,
  });
  return mat;
}

// Lean vertex-lit material for static, dynamic, and InstancedMesh props (matches scene lights + fog).
const ONE2 = new THREE.Vector2(1, 1);
export function lambertMaterial(params) {
  const { map, color, vertexColors, side, alphaTest } = params || {};
  const baseColor = new THREE.Color(color ?? '#ffffff');
  const mat = new THREE.ShaderMaterial({
    fog: true,
    vertexColors: !!vertexColors,
    side: side ?? THREE.FrontSide,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...LIGHT_UNIFORMS,
      uColor: { value: baseColor },
      ...(map ? { uMap: { value: map }, uUvRepeat: { value: map.repeat || ONE2 } } : {}),
    },
    vertexShader: `
      ${VERTEX_LAMBERT_GLSL}
      uniform vec3 uColor;
      uniform float fogNear;
      uniform float fogFar;
      ${map ? 'uniform vec2 uUvRepeat; varying vec2 vUv;' : ''}
      varying vec3 vLitColor;
      varying float vFog;
      void main() {
        vec4 localPos = vec4(position, 1.0);
        vec3 localNorm = normal;
        #ifdef USE_INSTANCING
          localPos = instanceMatrix * localPos;
          localNorm = mat3(instanceMatrix) * localNorm;
        #endif
        vec3 n = normalize(mat3(modelMatrix) * localNorm);
        vec4 mvPosition = modelViewMatrix * localPos;
        gl_Position = projectionMatrix * mvPosition;
        vec3 vcol = uColor;
        #ifdef USE_COLOR_ALPHA
          vcol *= color.rgb;
        #elif defined(USE_COLOR)
          vcol *= color;
        #endif
        vLitColor = vcol * evalLambert(n);
        vFog = smoothstep(fogNear, fogFar, length(mvPosition.xyz));
        ${map ? 'vUv = uv * uUvRepeat;' : ''}
      }
    `,
    fragmentShader: `
      ${FAST_SRGB_GLSL}
      uniform vec3 fogColor;
      ${map ? 'uniform sampler2D uMap; varying vec2 vUv;' : ''}
      varying vec3 vLitColor;
      varying float vFog;
      void main() {
        ${map && alphaTest ? `vec4 texel = texture2D(uMap, vUv); if (texel.a < ${alphaTest}) discard; vec3 col = texel.rgb * vLitColor;` : `vec3 col = ${map ? 'texture2D(uMap, vUv).rgb * vLitColor' : 'vLitColor'};`}
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        gl_FragColor.rgb = mix(fastLinearToSRGB(gl_FragColor.rgb), fogColor, vFog);
      }
    `,
  });
  mat.color = baseColor;
  return mat;
}
