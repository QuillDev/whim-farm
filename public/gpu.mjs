import * as THREE from 'three';

export async function createRenderer(makeMapRenderer) {
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance' });
    if (!context) throw new Error('no webgl2');
    const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true, powerPreference: 'high-performance' });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.info.autoReset = false; // reset at the game's render, including hidden-tab ticks
    return { renderer, backend: 'webgl2' };
  } catch {
    return { renderer: makeMapRenderer(), backend: '2d' };
  }
}

export function skyGradient(bottomColor) {
  const top = { value: new THREE.Color('#4d94e6') };
  const bottom = { value: new THREE.Color(bottomColor) };
  const horizon = { value: new THREE.Color('#fff3dc') };
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
    uniforms: { uTop: top, uBottom: bottom, uHorizon: horizon },
    vertexShader: `
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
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
      varying vec3 vLocalPos;
      void main() {
        vec3 dir = normalize(vLocalPos);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 baseSky = mix(uBottom, uTop, clamp(pow(h, 0.72) * 1.25, 0.0, 1.0));
        float horizonGlow = pow(1.0 - clamp(h * 5.5, 0.0, 1.0), 2.0) * 0.32;
        gl_FragColor = vec4(mix(baseSky, uHorizon, horizonGlow), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  return { material, top, bottom };
}

// Seamless world-aligned painterly terrain material.
// Uses chunk-local XZ divided by 8 (CHUNK=64 is an exact 8x multiple), so textures tile
// continuously across every chunk border and never drift when scene.position origin-shifts.
export function terrainMaterial(tex, colorMap, splatMap) {
  const mat = new THREE.MeshLambertMaterial();
  mat.customProgramCacheKey = () => 'whim-terrain-v1';
  mat.onBeforeCompile = shader => {
    shader.uniforms.uColorMap = { value: colorMap };
    shader.uniforms.uSplatMap = { value: splatMap };
    shader.uniforms.uGrass = { value: tex.grass };
    shader.uniforms.uForest = { value: tex.forest };
    shader.uniforms.uSand = { value: tex.sand };
    shader.uniforms.uRock = { value: tex.rock };
    shader.uniforms.uBog = { value: tex.bog };
    shader.uniforms.uRoad = { value: tex.road };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec2 vTerrainUv;
        varying vec2 vTilePos;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vTerrainUv = uv;
        vTilePos = position.xz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uColorMap;
        uniform sampler2D uSplatMap;
        uniform sampler2D uGrass;
        uniform sampler2D uForest;
        uniform sampler2D uSand;
        uniform sampler2D uRock;
        uniform sampler2D uBog;
        uniform sampler2D uRoad;
        varying vec2 vTerrainUv;
        varying vec2 vTilePos;`)
      .replace('#include <map_fragment>', `
        vec2 tileUv = vTilePos * 0.125;
        vec2 ddx = dFdx(tileUv);
        vec2 ddy = dFdy(tileUv);
        vec4 cSample = texture2D(uColorMap, vTerrainUv);
        vec4 sSample = texture2D(uSplatMap, vTerrainUv);
        float wRoad = cSample.a;
        vec3 withRoad;
        if (wRoad > 0.996) {
          withRoad = textureGrad(uRoad, tileUv, ddx, ddy).rgb;
        } else {
          float wForest = sSample.r;
          float wSand = sSample.g;
          float wRock = sSample.b;
          float wBog = sSample.a;
          float wGrass = clamp(1.0 - (wForest + wSand + wRock + wBog), 0.0, 1.0);
          vec3 ground = vec3(0.0);
          if (wGrass > 0.004) ground += textureGrad(uGrass, tileUv, ddx, ddy).rgb * wGrass;
          if (wForest > 0.004) ground += textureGrad(uForest, tileUv, ddx, ddy).rgb * wForest;
          if (wSand > 0.004) ground += textureGrad(uSand, tileUv, ddx, ddy).rgb * wSand;
          if (wRock > 0.004) ground += textureGrad(uRock, tileUv, ddx, ddy).rgb * wRock;
          if (wBog > 0.004) ground += textureGrad(uBog, tileUv, ddx, ddy).rgb * wBog;
          withRoad = wRoad > 0.004 ? mix(ground, textureGrad(uRoad, tileUv, ddx, ddy).rgb, wRoad) : ground;
        }
        float macro = 0.96 + 0.055 * sin(vTilePos.x * 0.19634954) * cos(vTilePos.y * 0.19634954);
        diffuseColor.rgb *= withRoad * cSample.rgb * macro;
      `);
  };
  return mat;
}

// Animated sunlit painterly water surface, seamless across 64m chunks.
export function waterMaterial(waterTex, timeUniform, instanced = false) {
  const mat = new THREE.MeshLambertMaterial(waterTex ? { transparent: true, opacity: 0.92 } : { color: '#4589a8' });
  mat.customProgramCacheKey = () => `whim-water-${instanced ? 1 : 0}-${waterTex ? 1 : 0}`;
  mat.onBeforeCompile = shader => {
    if (instanced) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          attribute vec3 iOffset;
          varying vec2 vWaterUv;`)
        .replace('#include <begin_vertex>', `
          vec3 transformed = position + iOffset;
          vWaterUv = vec2(position.x, -position.z) * 0.125;`);
    } else if (waterTex) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          varying vec2 vWaterUv;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vWaterUv = position.xy * 0.125;`);
    }
    if (waterTex) {
      shader.uniforms.uWaterTex = { value: waterTex };
      shader.uniforms.uTime = timeUniform;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D uWaterTex;
          uniform float uTime;
          varying vec2 vWaterUv;`)
        .replace('#include <map_fragment>', `
          vec2 uv1 = vWaterUv + vec2(uTime * 0.018, uTime * 0.012);
          vec2 uv2 = vWaterUv * 0.75 + vec2(uTime * -0.014, uTime * 0.016);
          vec3 c1 = texture2D(uWaterTex, uv1).rgb;
          vec3 c2 = texture2D(uWaterTex, uv2).rgb;
          diffuseColor.rgb *= mix(c1, c2, 0.45) * vec3(0.95, 1.0, 1.03);
        `);
    }
  };
  return mat;
}

// Vertex-attribute instanced Lambert material shared across all chunks.
export function instancedLambert(params) {
  const { keepFrontNormal, grassCull, ...matParams } = params || {};
  const mat = new THREE.MeshLambertMaterial(matParams);
  mat.customProgramCacheKey = () =>
    `whim-inst-${matParams.vertexColors ? 1 : 0}-${matParams.map ? 1 : 0}-${keepFrontNormal ? 1 : 0}-${grassCull ? 1 : 0}`;
  mat.onBeforeCompile = shader => {
    if (grassCull) shader.uniforms.uGrassCull = grassCull;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 iTransform;
        attribute vec2 iRot;
        ${grassCull ? 'uniform vec3 uGrassCull;' : ''}`)
      .replace('#include <beginnormal_vertex>', `
        vec3 objectNormal = vec3(
          normal.x * iRot.x + normal.z * iRot.y,
          normal.y,
          normal.z * iRot.x - normal.x * iRot.y
        );`)
      .replace('#include <begin_vertex>', `
        vec3 transformed = vec3(
          position.x * iRot.x + position.z * iRot.y,
          position.y,
          position.z * iRot.x - position.x * iRot.y
        ) * iTransform.w + iTransform.xyz;`);
    if (grassCull) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec2 gDelta = iTransform.xz - uGrassCull.xy;
        if (dot(gDelta, gDelta) > uGrassCull.z) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`
      );
    }
    if (keepFrontNormal) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        '#include <normal_fragment_begin>\nnormal = normalize( vNormal );'
      );
    }
  };
  return mat;
}
