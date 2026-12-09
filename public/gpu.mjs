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
    vec3 base = mix(uBottom, uTop, smoothstep(0.045, 0.59, dir.y));
    glow = mix(base, vec3(1.0, 0.47, 0.055), corona * corona * uStrength.y * 0.92);
    cloud = mix(uTop * 0.58, uBottom * 1.28, 0.45 + 0.45 * corona * uStrength.x);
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

// Lean vertex-lit painterly terrain shader with conditional textureGrad biome splatting.
export function terrainMaterial(tex, colorMap, splatMap) {
  return new THREE.ShaderMaterial({
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...LIGHT_UNIFORMS,
      uColorMap: { value: colorMap },
      uSplatMap: { value: splatMap },
      uGrass: { value: tex.grass },
      uForest: { value: tex.forest },
      uSand: { value: tex.sand },
      uRock: { value: tex.rock },
      uBog: { value: tex.bog },
      uRoad: { value: tex.road },
    },
    vertexShader: `
      ${VERTEX_LAMBERT_GLSL}
      uniform float fogNear;
      uniform float fogFar;
      varying vec2 vTerrainUv;
      varying vec2 vTileUv;
      varying vec3 vLight;
      varying float vFog;
      void main() {
        vTerrainUv = uv;
        vTileUv = position.xz * 0.125;
        float macro = 0.96 + 0.055 * sin(position.x * 0.19634954) * cos(position.z * 0.19634954);
        vLight = evalLambert(normal) * macro;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vFog = smoothstep(fogNear, fogFar, length(mvPosition.xyz));
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      ${FAST_SRGB_GLSL}
      uniform sampler2D uColorMap;
      uniform sampler2D uSplatMap;
      uniform sampler2D uGrass;
      uniform sampler2D uForest;
      uniform sampler2D uSand;
      uniform sampler2D uRock;
      uniform sampler2D uBog;
      uniform sampler2D uRoad;
      uniform vec3 fogColor;
      varying vec2 vTerrainUv;
      varying vec2 vTileUv;
      varying vec3 vLight;
      varying float vFog;
      void main() {
        if (vFog >= 1.0) {
          gl_FragColor = vec4(fogColor, 1.0);
          return;
        }
        vec2 ddx = dFdx(vTileUv);
        vec2 ddy = dFdy(vTileUv);
        vec4 cSample = texture2D(uColorMap, vTerrainUv);
        float wRoad = cSample.a;
        vec3 withRoad;
        if (wRoad > 0.996) {
          withRoad = textureGrad(uRoad, vTileUv, ddx, ddy).rgb;
        } else {
          vec4 sSample = texture2D(uSplatMap, vTerrainUv);
          vec3 ground;
          float sSum = sSample.r + sSample.g + sSample.b + sSample.a;
          if (sSum < 0.004) {
            ground = textureGrad(uGrass, vTileUv, ddx, ddy).rgb;
          } else if (sSample.r > 0.996) {
            ground = textureGrad(uForest, vTileUv, ddx, ddy).rgb;
          } else if (sSample.g > 0.996) {
            ground = textureGrad(uSand, vTileUv, ddx, ddy).rgb;
          } else if (sSample.b > 0.996) {
            ground = textureGrad(uRock, vTileUv, ddx, ddy).rgb;
          } else if (sSample.a > 0.996) {
            ground = textureGrad(uBog, vTileUv, ddx, ddy).rgb;
          } else {
            float wGrass = clamp(1.0 - sSum, 0.0, 1.0);
            ground = vec3(0.0);
            if (wGrass > 0.004) ground += textureGrad(uGrass, vTileUv, ddx, ddy).rgb * wGrass;
            if (sSample.r > 0.004) ground += textureGrad(uForest, vTileUv, ddx, ddy).rgb * sSample.r;
            if (sSample.g > 0.004) ground += textureGrad(uSand, vTileUv, ddx, ddy).rgb * sSample.g;
            if (sSample.b > 0.004) ground += textureGrad(uRock, vTileUv, ddx, ddy).rgb * sSample.b;
            if (sSample.a > 0.004) ground += textureGrad(uBog, vTileUv, ddx, ddy).rgb * sSample.a;
          }
          withRoad = wRoad > 0.004 ? mix(ground, textureGrad(uRoad, vTileUv, ddx, ddy).rgb, wRoad) : ground;
        }
        vec3 col = withRoad * cSample.rgb * vLight;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        gl_FragColor.rgb = mix(fastLinearToSRGB(gl_FragColor.rgb), fogColor, vFog);
      }
    `,
  });
}

// Lean animated painterly water surface (constant upward normal lighting).
export function waterMaterial(waterTex, timeUniform, instanced = false) {
  const flatColor = new THREE.Color('#4589a8');
  return new THREE.ShaderMaterial({
    fog: true,
    transparent: !!waterTex,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uWaterTex: { value: waterTex },
      uTime: timeUniform,
      uWaterLight: { value: light.up },
      uFlatColor: { value: flatColor },
    },
    vertexShader: `
      ${instanced ? 'attribute vec3 iOffset;' : ''}
      varying vec2 vWaterUv;
      varying float vFogDepth;
      void main() {
        vec3 p = ${instanced ? 'position + iOffset' : 'position'};
        vWaterUv = ${instanced ? 'vec2(position.x, -position.z)' : 'position.xy'} * 0.125;
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        vFogDepth = length(mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      ${FAST_SRGB_GLSL}
      uniform vec3 uWaterLight;
      ${waterTex ? 'uniform sampler2D uWaterTex; uniform float uTime;' : 'uniform vec3 uFlatColor;'}
      uniform vec3 fogColor;
      uniform float fogNear;
      uniform float fogFar;
      varying vec2 vWaterUv;
      varying float vFogDepth;
      void main() {
        ${waterTex ? `
          vec2 uv1 = vWaterUv + vec2(uTime * 0.018, uTime * 0.012);
          vec2 uv2 = vWaterUv * 0.75 + vec2(uTime * -0.014, uTime * 0.016);
          vec3 col = mix(texture2D(uWaterTex, uv1).rgb, texture2D(uWaterTex, uv2).rgb, 0.45) * uWaterLight * vec3(0.95, 1.0, 1.03);
          float alpha = 0.92;
        ` : `
          vec3 col = uFlatColor * uWaterLight;
          float alpha = 1.0;
        `}
        float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
        gl_FragColor = vec4(col, alpha);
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
