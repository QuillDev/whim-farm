import * as THREE from 'three';
import { HORIZON_HEIGHT, paintHorizon, paintSkyMarks } from './horizon.mjs';
import { fieldPaint } from './field-paint.mjs';
import { breeze, light, sunlight, solarStrength } from './daylight.mjs';

const VERTEX_LAMBERT_GLSL = `
  uniform vec3 uHemiSky;
  uniform vec3 uHemiGround;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  vec3 evalLambert(vec3 n) {
    vec3 hemi = mix(uHemiGround, uHemiSky, n.y * 0.5 + 0.5);
    float facing = dot(n, uSunDir);
    float band = 0.55 * smoothstep(0.04, 0.11, facing) + 0.45 * smoothstep(0.63, 0.72, facing);
    vec3 sun = uSunColor * band;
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
    cloud = mix(uBottom * (0.88 - 0.52 * uStars), vec3(1.0, 0.99, 0.92), 0.90 * uStrength.x * (1.0 - uStars));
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
  const skyColor = `
    uniform vec3 uFar, uMiddle, uNear;
    uniform sampler2D uMarks;
    uniform vec2 uBreeze;
    uniform sampler2D uRidges;
    uniform vec3 uHaze;
    uniform float uStorm;
    vec3 skyColor(vec3 dir, float longitude, vec3 glow, vec3 cloud, vec2 marksLight) {
      float h = clamp(dir.y, 0.0, 1.0);
      float facing = dot(dir, uSun);
      float sun = uStrength.x;
      vec3 marks = texture2D(uMarks, vec2(longitude, h)).rgb;
      float bank = texture2D(uMarks, vec2(longitude - uBreeze.y, h)).g;
      vec3 color = mix(glow + vec3(0.83, 0.86, 1.0) * marks.r * marksLight.x, cloud, bank);
      float disc = smoothstep(0.99967, 0.99976, facing) * sun;
      float moon = smoothstep(0.99980, 0.99987, -facing) * (1.0 - sun);
      color += vec3(1.0, 0.69, 0.26) * sun * smoothstep(0.988, 1.0, facing) * 0.38;
      color = mix(color, vec3(1.0, 0.93, 0.70), disc);
      color = mix(color, vec3(0.76, 0.85, 1.0), moon);
      vec4 ridge = texture2D(uRidges, vec2(longitude, clamp(dir.y / ${HORIZON_HEIGHT}, 0.0, 1.0)));
      if (dir.y < ${HORIZON_HEIGHT}) {
        vec3 slopes = uFar * ridge.r + uMiddle * ridge.g + uNear * ridge.b;
        color = mix(color, slopes, ridge.a);
        color += vec3(0.65, 0.35, 0.12) * marks.b * marksLight.y * (1.0 - ridge.b);
      }
      float cap = max(1.0 - smoothstep(0.008, 0.055, dir.y), uStorm);
      return mix(color, uHaze, cap);
    }
  `;
  const options = {
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
    uniforms: { uTop: top, uBottom: bottom, uFar: farRidge, uMiddle: middleRidge, uNear: nearRidge,
      uSun: { value: sunlight }, uStrength: { value: solarStrength }, uStars: stars, uMarks: { value: marks }, uBreeze: { value: breeze }, uRidges: { value: ridges }, uHaze: haze, uStorm: storm },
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
      ${skyColor}
      varying vec3 vLocalPos;
      varying float vLongitude;
      void main() {
        vec3 dir = normalize(vLocalPos);
        vec3 glow = vGlow, cloud = vCloud;
        vec2 marksLight = vMarksLight;
        #ifdef SKY_PER_PIXEL
          skyLight(dir, glow, cloud, marksLight);
        #endif
        gl_FragColor = vec4(fastLinearToSRGB(skyColor(dir, vLongitude, glow, cloud, marksLight)), 1.0);
      }
    `,
  };
  const material = new THREE.ShaderMaterial(options);
  const compactMaterial = new THREE.ShaderMaterial({ ...options, defines: { SKY_PER_PIXEL: 1 } });

  // Sample the same sky in the reflected direction, without a second scene pass.
  function glassMaterial() {
    return new THREE.ShaderMaterial({
      vertexColors: true,
      fog: true,
      uniforms: { ...options.uniforms, ...LIGHT_UNIFORMS, ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog) },
      vertexShader: `
        ${VERTEX_LAMBERT_GLSL}
        varying vec3 vRay, vNormal, vTint;
        varying float vPane;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vRay = world.xyz - cameraPosition;
          vNormal = mat3(modelMatrix) * normal;
          vPane = clamp(color.b * 1.35, 0.2, 1.0);
          vTint = color.rgb * vec3(1.35, 1.38, 2.10) * evalLambert(vNormal);
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragmentShader: `
        ${SKY_LIGHT_GLSL}
        ${skyColor}
        ${FAST_SRGB_GLSL}
        varying vec3 vRay, vNormal, vTint;
        varying float vPane;
        uniform vec3 fogColor;
        uniform float fogNear, fogFar;
        void main() {
          vec3 ray = normalize(vRay), n = normalize(vNormal);
          vec3 dir = reflect(ray, n);
          float longitude = atan(dir.x, dir.z) / 6.283185307;
          vec3 glow, cloud;
          vec2 marksLight;
          skyLight(dir, glow, cloud, marksLight);
          vec3 sky = skyColor(dir, longitude, glow, cloud, marksLight);
          float grazing = 1.0 - clamp(dot(-ray, n), 0.0, 1.0);
          float shine = (0.39 + 0.48 * grazing * grazing) * (1.0 - abs(n.y));
          vec3 silver = sky * vec3(0.44, 0.67, 0.94) * vPane;
          gl_FragColor = vec4(mix(vTint, silver, shine), 1.0);
          #include <tonemapping_fragment>
          gl_FragColor.rgb = mix(fastLinearToSRGB(gl_FragColor.rgb), fogColor, smoothstep(fogNear, fogFar, length(vRay)));
        }
      `,
    });
  }
  return { material, compactMaterial, glassMaterial, top, bottom, farRidge, middleRidge, nearRidge, stars, haze, storm };
}

// Biome borders are baked per chunk (see fillChunkSlot in biomes.mjs): the nearest texel
// names the two materials that meet there, and the filtered alpha is their coverage
// difference, so the border is where it crosses one half. Only the pixel on it is mixed.
// Integer harmonics in the island highlight repeat at the 256 m terrain rebase.
export function terrainMaterial(colorMap, palette) {
  return new THREE.ShaderMaterial({
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...LIGHT_UNIFORMS,
      uColorMap: { value: colorMap },
      uPaint: { value: fieldPaint() },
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
      uniform sampler2D uColorMap, uPaint;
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
        vec4 soft = texture2D(uColorMap, vTerrainUv);
        vec3 flecks = texture2D(uPaint, vPhase * (16.0 / 6.283185307)).rgb;
        ivec2 size = textureSize(uColorMap, 0);
        vec2 t = vTerrainUv * vec2(size) - 0.5, f = fract(t);
        // Derivatives stay outside the branches so they are defined for every pixel.
        float side = soft.a - 0.5, slope = fwidth(side) + 1e-4;
        float px = max(fwidth(t.x), fwidth(t.y));
        ivec2 top = size - 1;
        vec4 hard = texelFetch(uColorMap, clamp(ivec2(vTerrainUv * vec2(size)), ivec2(0), top), 0);
        int r = int(hard.r * 255.0 + 0.5);
        int a = r & 127, b = int(hard.g * 255.0 + 0.5);
        float edge;
        if (r < 128) {
          edge = clamp(side / slope + 0.5, 0.0, 1.0);
        } else {
          ivec2 o = ivec2(floor(t));
          vec4 h0 = texelFetch(uColorMap, clamp(o, ivec2(0), top), 0);
          vec4 h1 = texelFetch(uColorMap, clamp(o + ivec2(1, 0), ivec2(0), top), 0);
          vec4 h2 = texelFetch(uColorMap, clamp(o + ivec2(0, 1), ivec2(0), top), 0);
          vec4 h3 = texelFetch(uColorMap, clamp(o + ivec2(1, 1), ivec2(0), top), 0);
          // Junction: the texels name different pairs, so each votes for its own owner.
          vec4 w = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
          vec4 hs[4] = vec4[4](h0, h1, h2, h3);
          int own[4];
          float margin[4];
          for (int k = 0; k < 4; k++) {
            own[k] = int((hs[k].a >= 0.5 ? hs[k].r : hs[k].g) * 255.0 + 0.5) & 127;
            margin[k] = abs(hs[k].a - 0.5);
          }
          float best = -2.0, second = -2.0;
          int bestM = own[0], secondM = own[0];
          for (int k = 0; k < 4; k++) {
            float score = 0.0;
            for (int l = 0; l < 4; l++) score += w[l] * (own[l] == own[k] ? margin[l] : -margin[l]);
            if (own[k] == bestM && best > -2.0) continue;
            if (score > best) { if (own[k] != bestM) { second = best; secondM = bestM; } best = score; bestM = own[k]; }
            else if (own[k] != bestM && score > second) { second = score; secondM = own[k]; }
          }
          a = bestM; b = second > -2.0 ? secondM : bestM;
          // Margins climb about 0.375 per texel; spread the mix over one pixel.
          edge = clamp(0.5 + (best - second) / (0.75 * px + 1e-4), 0.5, 1.0);
        }
        int owner = edge >= 0.5 ? a : b;
        vec3 paint = mix(uPalette[b], uPalette[a], edge);
        // Burn scars only char plant cover, so they stop at the woods edge.
        paint = mix(paint, vec3(0.133, 0.110, 0.094), owner < 4 ? 0.78 * soft.b : 0.0);
        float islands = sin(6.0 * vPhase.x + 1.7 * sin(5.0 * vPhase.y))
          + 0.68 * cos(dot(vPhase, vec2(2.0, 14.0)))
          + 0.23 * cos(dot(vPhase, vec2(16.0, -4.0)));
        float highlight = (owner < 8 ? 1.0 : 0.0) * smoothstep(0.18, 0.26, islands);
        float detail = owner < 3 ? 1.0 - soft.b : 0.25;
        paint *= 1.0 + detail * (vec3(0.20, 0.11, -0.04) * flecks.r + 0.54 * flecks.g - 0.32 * flecks.b);
        vec3 col = paint * (1.0 + vec3(0.36, 0.22, 0.12) * highlight) * vLight;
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
        float glint = sin(19.0 * vWaterUv.x - 0.8 * uTime + 3.0 * ripple);
        vec3 pool = mix(vec3(0.018, 0.28, 0.43), vec3(0.05, 0.47, 0.55), smoothstep(0.68, 0.76, ripple));
        vec3 col = mix(pool, vec3(0.76, 1.0, 0.96), smoothstep(1.86, 1.93, ripple + glint)) * uWaterLight;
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
      ...(grassCull ? { uGrassCull: grassCull, uBreeze: { value: breeze } } : {}),
    },
    vertexShader: `
      ${keepFrontNormal ? 'uniform vec3 uUpLight;' : VERTEX_LAMBERT_GLSL}
      attribute vec4 iTransform;
      attribute vec2 iRot;
      uniform vec3 uColor;
      uniform float fogNear;
      uniform float fogFar;
      ${grassCull ? 'uniform vec3 uGrassCull; uniform vec2 uBreeze;' : ''}
      varying vec3 vLitColor;
      varying float vFog;
      ${map ? 'varying vec2 vUv;' : ''}
      void main() {
        ${grassCull ? `
        // Tufts shrink into the ground over the last 18 m instead of popping.
        float gScale = 1.0 - smoothstep(uGrassCull.z - 18.0, uGrassCull.z, length(iTransform.xz - uGrassCull.xy));
        if (gScale <= 0.0) {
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
        ) * iTransform.w${grassCull ? ' * gScale' : ''} + iTransform.xyz;
        ${grassCull ? `
        float gust = sin(dot(iTransform.xz, vec2(0.64, 0.31)) - uBreeze.x);
        p.xz += vec2(0.17, 0.06) * (gust + 0.35) * position.y * gScale;` : ''}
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
