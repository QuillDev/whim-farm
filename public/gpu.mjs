import * as THREE from 'three';
import { HORIZON_HEIGHT, RIDGE_HAZE, paintHorizon } from './horizon.mjs';

// Matches the scene's HemisphereLight('#eef7ff', '#9c9b7a', 1.15) + DirectionalLight('#fff4da', 2.05) at (40,60,25).
const HEMI_SKY = new THREE.Color('#eef7ff').multiplyScalar(1.15);
const HEMI_GROUND = new THREE.Color('#9c9b7a').multiplyScalar(1.15);
const SUN_COLOR = new THREE.Color('#fff4da').multiplyScalar(2.05);
const SUN_DIR = new THREE.Vector3(40, 60, 25).normalize();
const UP_LIGHT = new THREE.Vector3(
  (HEMI_SKY.r + SUN_COLOR.r * SUN_DIR.y) * (1 / Math.PI),
  (HEMI_SKY.g + SUN_COLOR.g * SUN_DIR.y) * (1 / Math.PI),
  (HEMI_SKY.b + SUN_COLOR.b * SUN_DIR.y) * (1 / Math.PI),
);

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

const LIGHT_UNIFORMS = {
  uHemiSky: { value: HEMI_SKY },
  uHemiGround: { value: HEMI_GROUND },
  uSunColor: { value: SUN_COLOR },
  uSunDir: { value: SUN_DIR },
};

export function createRenderer() {
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance' });
    if (!context) return null;
    const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true, powerPreference: 'high-performance' });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.info.autoReset = false; // reset at the game's render, including hidden-tab ticks
    return { renderer, backend: 'webgl2' };
  } catch {
    return null;
  }
}

export function skyGradient(bottomColor, seed) {
  const top = { value: new THREE.Color('#4d94e6') };
  const bottom = { value: new THREE.Color(bottomColor) };
  const horizon = { value: new THREE.Color('#fff3dc') };
  const ridges = new THREE.CanvasTexture(paintHorizon(seed));
  ridges.wrapS = THREE.RepeatWrapping;
  ridges.colorSpace = THREE.SRGBColorSpace;
  const haze = { value: new THREE.Color(RIDGE_HAZE) };
  const storm = { value: 0 };
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
    uniforms: { uTop: top, uBottom: bottom, uHorizon: horizon, uRidges: { value: ridges }, uHaze: haze, uStorm: storm },
    vertexShader: `
      varying vec3 vLocalPos;
      varying float vLongitude;
      void main() {
        vLocalPos = position;
        vLongitude = uv.x + 0.75; // sphere seam is on -X, strip seam is due south
        mat4 rotView = modelViewMatrix;
        rotView[3] = vec4(0.0, 0.0, 0.0, 1.0);
        vec4 clip = projectionMatrix * rotView * vec4(position, 1.0);
        gl_Position = clip.xyww;
      }
    `,
    fragmentShader: `
      uniform vec3 uTop;
      uniform vec3 uBottom;
      uniform vec3 uHorizon;
      uniform sampler2D uRidges;
      uniform vec3 uHaze;
      uniform float uStorm;
      varying vec3 vLocalPos;
      varying float vLongitude;
      void main() {
        vec3 dir = normalize(vLocalPos);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 baseSky = mix(uBottom, uTop, clamp(pow(h, 0.72) * 1.25, 0.0, 1.0));
        float horizonGlow = pow(1.0 - clamp(h * 5.5, 0.0, 1.0), 2.0) * 0.32;
        vec3 color = mix(baseSky, uHorizon, horizonGlow);
        float cap = max(1.0 - smoothstep(0.008, 0.052, dir.y),
                        uStorm * (1.0 - smoothstep(0.42, 0.85, dir.y)));
        if (dir.y < ${HORIZON_HEIGHT}) {
          vec4 ridge = texture2D(uRidges, vec2(vLongitude, clamp(dir.y / ${HORIZON_HEIGHT}, 0.0, 1.0)));
          color = mix(color, ridge.rgb, ridge.a);
        }
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb = mix(gl_FragColor.rgb, linearToOutputTexel(vec4(uHaze, 1.0)).rgb, cap);
      }
    `,
  });
  return { material, top, bottom, haze, storm };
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
      varying vec2 vTerrainUv;
      varying vec2 vTileUv;
      varying vec3 vLight;
      varying float vFogDepth;
      void main() {
        vTerrainUv = uv;
        vTileUv = position.xz * 0.125;
        float macro = 0.96 + 0.055 * sin(position.x * 0.19634954) * cos(position.z * 0.19634954);
        vLight = evalLambert(normal) * macro;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vFogDepth = length(mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform sampler2D uColorMap;
      uniform sampler2D uSplatMap;
      uniform sampler2D uGrass;
      uniform sampler2D uForest;
      uniform sampler2D uSand;
      uniform sampler2D uRock;
      uniform sampler2D uBog;
      uniform sampler2D uRoad;
      uniform vec3 fogColor;
      uniform float fogNear;
      uniform float fogFar;
      varying vec2 vTerrainUv;
      varying vec2 vTileUv;
      varying vec3 vLight;
      varying float vFogDepth;
      void main() {
        if (vFogDepth >= fogFar) {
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
        float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
      }
    `,
  });
}

// Lean animated painterly water surface (constant upward normal lighting).
export function waterMaterial(waterTex, timeUniform, instanced = false) {
  const tint = new THREE.Vector3(UP_LIGHT.x * 0.95, UP_LIGHT.y * 1.0, UP_LIGHT.z * 1.03);
  const flatColor = new THREE.Color('#4589a8');
  return new THREE.ShaderMaterial({
    fog: true,
    transparent: !!waterTex,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uWaterTex: { value: waterTex },
      uTime: timeUniform,
      uWaterLight: { value: tint },
      uFlatColor: { value: new THREE.Vector3(flatColor.r * UP_LIGHT.x, flatColor.g * UP_LIGHT.y, flatColor.b * UP_LIGHT.z) },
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
      ${waterTex ? 'uniform sampler2D uWaterTex; uniform float uTime; uniform vec3 uWaterLight;' : 'uniform vec3 uFlatColor;'}
      uniform vec3 fogColor;
      uniform float fogNear;
      uniform float fogFar;
      varying vec2 vWaterUv;
      varying float vFogDepth;
      void main() {
        ${waterTex ? `
          vec2 uv1 = vWaterUv + vec2(uTime * 0.018, uTime * 0.012);
          vec2 uv2 = vWaterUv * 0.75 + vec2(uTime * -0.014, uTime * 0.016);
          vec3 col = mix(texture2D(uWaterTex, uv1).rgb, texture2D(uWaterTex, uv2).rgb, 0.45) * uWaterLight;
          float alpha = 0.92;
        ` : `
          vec3 col = uFlatColor;
          float alpha = 1.0;
        `}
        float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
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
      ...LIGHT_UNIFORMS,
      uColor: { value: baseColor },
      ...(map ? { uMap: { value: map } } : {}),
      ...(grassCull ? { uGrassCull: grassCull } : {}),
    },
    vertexShader: `
      ${VERTEX_LAMBERT_GLSL}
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
        vec3 n = ${keepFrontNormal ? 'vec3(0.0, 1.0, 0.0)' : `vec3(
          normal.x * iRot.x + normal.z * iRot.y,
          normal.y,
          normal.z * iRot.x - normal.x * iRot.y
        )`};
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
        vLitColor = vcol * evalLambert(n);
        vFog = smoothstep(fogNear, fogFar, length(mvPosition.xyz));
        ${map ? 'vUv = uv;' : ''}
      }
    `,
    fragmentShader: `
      uniform vec3 fogColor;
      ${map ? 'uniform sampler2D uMap; varying vec2 vUv;' : ''}
      varying vec3 vLitColor;
      varying float vFog;
      void main() {
        vec3 col = ${map ? 'texture2D(uMap, vUv).rgb * vLitColor' : 'vLitColor'};
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, vFog);
      }
    `,
  });
  return mat;
}

// Lean vertex-lit material for static, dynamic, and InstancedMesh props (matches scene lights + fog).
const ONE2 = new THREE.Vector2(1, 1);
export function lambertMaterial(params) {
  const { map, color, vertexColors, side } = params || {};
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
      uniform vec3 fogColor;
      ${map ? 'uniform sampler2D uMap; varying vec2 vUv;' : ''}
      varying vec3 vLitColor;
      varying float vFog;
      void main() {
        vec3 col = ${map ? 'texture2D(uMap, vUv).rgb * vLitColor' : 'vLitColor'};
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, vFog);
      }
    `,
  });
  mat.color = baseColor;
  return mat;
}

// GPU-drifting instanced cloud material (zero per-frame CPU or buffer uploads).
export function cloudMaterial(timeUniform, skyBottom) {
  return new THREE.ShaderMaterial({
    fog: true,
    vertexColors: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uTime: timeUniform,
      uSkyBottom: skyBottom,
    },
    vertexShader: `
      attribute vec4 iCloud;
      uniform float uTime;
      uniform float fogNear;
      uniform float fogFar;
      varying vec3 vColor;
      varying float vFog;
      void main() {
        float cx = mod(iCloud.x + uTime * 1.2 + 200.0, 400.0) - 200.0;
        vec3 p = position * iCloud.w + vec3(cx, iCloud.y, iCloud.z);
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        vColor = color;
        vFog = smoothstep(fogNear, fogFar, length(mvPosition.xyz));
      }
    `,
    fragmentShader: `
      uniform vec3 uSkyBottom;
      varying vec3 vColor;
      varying float vFog;
      void main() {
        gl_FragColor = vec4(mix(vColor, uSkyBottom, vFog * 0.45), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}
