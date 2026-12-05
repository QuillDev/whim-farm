import {
  ACESFilmicToneMapping,
  BackSide,
  Color,
  MeshBasicNodeMaterial,
  MeshLambertNodeMaterial,
  SRGBColorSpace,
  WebGPURenderer,
} from 'three/webgpu';
import {
  add,
  attribute,
  clamp,
  cos,
  float,
  mix,
  mul,
  normalLocal,
  positionLocal,
  sin,
  sub,
  texture,
  transformNormalToView,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';

export async function createRenderer(makeMapRenderer) {
  try {
    // Let Three try WebGPU, then WebGL2. Only attach the canvas after init.
    const renderer = new WebGPURenderer({ antialias: true });
    await renderer.init();
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.info.autoReset = false; // reset at the game's render, including hidden-tab ticks
    return { renderer, backend: renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl2' };
  } catch {
    return { renderer: makeMapRenderer(), backend: '2d' };
  }
}

export function skyGradient(bottomColor) {
  const top = uniform(new Color('#4d94e6'));
  const bottom = uniform(new Color(bottomColor));
  const horizon = uniform(new Color('#fff3dc'));
  const material = new MeshBasicNodeMaterial({ side: BackSide, fog: false, depthWrite: false });
  const dir = positionLocal.normalize();
  const h = dir.y.clamp(0.0, 1.0);
  // Soft warm sunlit horizon glow blending smoothly into rich sky blue above
  const baseSky = mix(bottom, top, h.pow(0.72).mul(1.25).clamp(0.0, 1.0));
  const horizonGlow = float(1.0).sub(h.mul(5.5).clamp(0.0, 1.0)).pow(2.0).mul(0.32);
  material.colorNode = mix(baseSky, horizon, horizonGlow);
  return { material, top, bottom };
}

// Seamless world-aligned painterly terrain material.
// Uses chunk-local XZ divided by 8 (CHUNK=64 is an exact 8x multiple), so textures tile
// continuously across every chunk border and never drift when scene.position origin-shifts.
export function terrainMaterial(tex, colorMap, splatMap) {
  const mat = new MeshLambertNodeMaterial();
  const tileUv = positionLocal.xz.mul(0.125); // 8m per tile -> 8 exact repeats per 64m chunk
  const cSample = texture(colorMap, uv());
  const sSample = texture(splatMap, uv());

  const wForest = sSample.r;
  const wSand = sSample.g;
  const wRock = sSample.b;
  const wBog = sSample.a;
  const wRoad = cSample.a;
  const wGrass = clamp(sub(float(1.0), add(add(wForest, wSand), add(wRock, wBog))), 0.0, 1.0);

  const gTex = texture(tex.grass, tileUv).rgb;
  const fTex = texture(tex.forest, tileUv).rgb;
  const sTex = texture(tex.sand, tileUv).rgb;
  const rTex = texture(tex.rock, tileUv).rgb;
  const bTex = texture(tex.bog, tileUv).rgb;
  const roadTex = texture(tex.road, tileUv).rgb;

  const ground = add(
    add(mul(gTex, wGrass), mul(fTex, wForest)),
    add(add(mul(sTex, wSand), mul(rTex, wRock)), mul(bTex, wBog)),
  );
  // Road blends cleanly over biome ground
  const withRoad = mix(ground, roadTex, wRoad);

  // Subtle 32m-periodic macro sunlight variation (exact half-chunk period = seamless across borders)
  const k = float(Math.PI * 2 / 32);
  const macro = add(float(0.96), mul(float(0.055), mul(sin(mul(positionLocal.x, k)), cos(mul(positionLocal.z, k)))));

  // colorMap.rgb carries gentle biome hue modulation (e.g. meadow vs pasture, scorched ash, shallow riverbed)
  mat.colorNode = mul(mul(withRoad, cSample.rgb), macro);
  return mat;
}

// Animated sunlit painterly water surface, seamless across 64m chunks.
export function waterMaterial(waterTex, timeUniform) {
  const mat = new MeshLambertNodeMaterial({ transparent: true, opacity: 0.92 });
  // PlaneGeometry is rotated -PI/2 around X, so local XY maps to world X and -Z (64m -> 8 tiles).
  const baseUv = positionLocal.xy.mul(0.125);
  const uv1 = add(baseUv, vec2(mul(timeUniform, 0.018), mul(timeUniform, 0.012)));
  const uv2 = add(mul(baseUv, 0.75), vec2(mul(timeUniform, -0.014), mul(timeUniform, 0.016)));
  const c1 = texture(waterTex, uv1).rgb;
  const c2 = texture(waterTex, uv2).rgb;
  mat.colorNode = mul(mix(c1, c2, 0.45), vec3(0.95, 1.0, 1.03));
  return mat;
}

// Vertex-attribute instanced Lambert material shared across all chunks.
// Avoids Three.js r184's InstancedMesh UBO path, which generates a unique
// NodeBuffer_<id> uniform block per mesh and forces shader compile+link per chunk.
export function instancedLambert(params) {
  const mat = new MeshLambertNodeMaterial(params);
  const tr = attribute('iTransform', 'vec4');
  const cs = attribute('iRot', 'vec2');
  const rotY = v => vec3(
    add(mul(v.x, cs.x), mul(v.z, cs.y)),
    v.y,
    sub(mul(v.z, cs.x), mul(v.x, cs.y)),
  );
  mat.positionNode = add(mul(rotY(positionLocal), tr.w), tr.xyz);
  mat.normalNode = transformNormalToView(rotY(normalLocal));
  return mat;
}
