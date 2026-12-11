import * as THREE from 'three';

// Linear irradiance shared by the scene lights and the vertex-lit landscape.
export const light = {
  sky: new THREE.Color(), ground: new THREE.Color(), direct: new THREE.Color(),
  direction: new THREE.Vector3(), up: new THREE.Color(),
};
// Small, looping phase values retain precision even with server epoch time.
export const breeze = new THREE.Vector2();
export const sunlight = new THREE.Vector3();
export const solarStrength = new THREE.Vector2();
const cycleSeconds = 20 * 60;

// Sky from zenith to horizon, three ridge depths, valley haze, skylight, bounced
// light, direct light, then its intensity and the visibility of the star field.
const stops = [
  // Phase   Zenith     Horizon    Far        Middle     Near       Haze       Sky light  Bounce     Key light  Power  Stars
  [0,     '#485779', '#ffc494', '#b494ac', '#857687', '#545d69', '#73716e', '#ffdcc0', '#a29a91', '#ffd095', 0.60, 0.18],
  [0.07,  '#55b7df', '#ffe7bc', '#b0badb', '#839fc1', '#517f8e', '#9fa994', '#fff0db', '#a4a28a', '#ffdfad', 1.55, 0],
  [0.22,  '#399fe5', '#ffefc7', '#91b5df', '#739dc1', '#447f92', '#9aced0', '#f2f7ee', '#a7a286', '#fff3d8', 2.05, 0],
  [0.34,  '#56b7e5', '#ffedc4', '#acb5b2', '#8d9992', '#636f64', '#b1ae92', '#fff0df', '#b3a087', '#ffe2b5', 1.91, 0],
  [0.407, '#956ea5', '#ffbf63', '#dc997c', '#b67868', '#795853', '#b19377', '#ffeacb', '#b99c89', '#ffc080', 1.67, 0],
  [0.452, '#5a387c', '#d75243', '#c64e43', '#913742', '#54293f', '#653746', '#ffd7ba', '#b79995', '#ffab66', 1.35, 0.40],
  [0.51,  '#302342', '#dc5945', '#994450', '#723447', '#45283d', '#62404c', '#e5c9cd', '#9b8798', '#ff9670', 0.75, 0.60],
  [0.563, '#342165', '#9a7487', '#555478', '#403f64', '#2c304b', '#484c66', '#b3bfde', '#8d899f', '#a8bcee', 0.65, 0.9],
  [0.72,  '#151e51', '#526cac', '#58629a', '#333f63', '#242e49', '#425c83', '#aacdff', '#9b9eda', '#cbddff', 0.78, 1],
  [0.89,  '#242863', '#8877b3', '#4b5877', '#3b4968', '#2b374d', '#455169', '#afc3e1', '#8a8ca2', '#c5d9fb', 0.76, 0.95],
  [0.96,  '#353953', '#d29591', '#947d93', '#72677d', '#484a60', '#645e6b', '#d3c8d5', '#928b99', '#d0ccdf', 0.60, 0.52],
].map(([phase, ...values]) => ({
  phase, colors: values.slice(0, 9).map(hex => new THREE.Color(hex)),
  power: values[9], stars: values[10],
}));

export function updateDaylight(seconds, sky, hemi, key) {
  const phase = THREE.MathUtils.euclideanModulo(seconds, cycleSeconds) / cycleSeconds;
  breeze.set(phase * 2 * Math.PI * 270, phase);
  let i = 1;
  while (i < stops.length && stops[i].phase < phase) i++;
  const a = stops[i - 1], b = stops[i % stops.length];
  const f = (phase - a.phase) / ((b.phase || 1) - a.phase);
  const t = f * f * (3 - 2 * f);
  const paint = (target, n) => target.lerpColors(a.colors[n], b.colors[n], t);
  paint(sky.top.value, 0);
  paint(sky.bottom.value, 1);
  paint(sky.farRidge.value, 2);
  paint(sky.middleRidge.value, 3);
  paint(sky.nearRidge.value, 4);
  paint(sky.haze.value, 5);
  paint(hemi.color, 6);
  paint(hemi.groundColor, 7);
  paint(key.color, 8);
  sky.stars.value = THREE.MathUtils.lerp(a.stars, b.stars, t);

  // Tilt the orbit toward the barn-facing western ridgeline. The moon is opposite.
  const angle = phase * Math.PI * 2;
  const along = Math.cos(angle), arc = Math.sin(angle);
  sunlight.set(0.65 * along - 0.38 * arc, 0.866 * arc, 0.76 * along + 0.325 * arc).normalize();
  const day = THREE.MathUtils.smoothstep(sunlight.y, -0.12, 0.04);
  solarStrength.set(day, day * (1 - THREE.MathUtils.smoothstep(Math.abs(sunlight.y), 0.13, 0.55)));
  light.direction.copy(sunlight).multiplyScalar(arc >= 0 ? 1 : -1);
  // Fade the directional contribution to zero when the rising body takes over.
  key.intensity = THREE.MathUtils.lerp(a.power, b.power, t) * THREE.MathUtils.smoothstep(Math.abs(arc), 0, 0.12);
  key.position.copy(light.direction);
  key.updateMatrix();
  key.updateMatrixWorld(true);
  light.sky.copy(hemi.color).multiplyScalar(hemi.intensity);
  light.ground.copy(hemi.groundColor).multiplyScalar(hemi.intensity);
  light.direct.copy(key.color).multiplyScalar(key.intensity);
  light.up.copy(light.direct).multiplyScalar(light.direction.y).add(light.sky).multiplyScalar(1 / Math.PI);
}
