import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cuteCowMaterial } from './cow-material.mjs';

const { sin, cos, PI } = Math;
const cream = '#fff9e9', snow = '#ffffff', gold = '#ffbf25', sun = '#ffe475';
const orange = '#ff8721', amber = '#e96817', raisin = '#291a2d';
const sides = [-1, 1];

// Horizontal sections [height, half width, half depth, centre Z]. The shifting
// centreline carries the breast into the S of the neck without a visible seam.
function loft(rows, n = 24) {
  const vertices = [], faces = [];
  for (const [y, width, depth, z] of rows) {
    for (let i = 0; i < n; i++) {
      const angle = i * 2 * PI / n;
      const a = vertices.length / 3, b = i === n - 1 ? a + 1 - n : a + 1;
      vertices.push(width * sin(angle), y, z + depth * cos(angle));
      if (a >= n) faces.push(a - n, b - n, a, b - n, b, a);
    }
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  shape.setIndex(faces);
  shape.computeVertexNormals();
  return shape;
}

// Bake one vertex-coloured mesh per articulated part, sharing the herd's matcap.
function part(parent, name, x, y, z, draw) {
  const pieces = [];
  function paint(geo, color) {
    const tint = new THREE.Color(color);
    const rgb = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < rgb.length; i += 3) tint.toArray(rgb, i);
    geo.deleteAttribute('uv');
    geo.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    pieces.push(geo);
  }
  function oval(color, x, y, z, w, h, d, pitch = 0, yaw = 0, roll = 0) {
    const n = Math.max(w, h, d) >= 0.2 ? 24 : 12;
    paint(new THREE.SphereGeometry(1, n, n * 2 / 3)
      .scale(w, h, d).rotateX(pitch).rotateY(yaw).rotateZ(roll).translate(x, y, z), color);
  }
  draw(oval, paint);
  const mesh = new THREE.Mesh(mergeGeometries(pieces), cuteCowMaterial());
  mesh.name = name;
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

export function createGoose() {
  const goose = new THREE.Group();
  goose.name = 'Golden goose';
  const body = part(goose, 'Breast', 0, 0, 0, (oval, paint) => {
    paint(loft([
      [0.15, 0, 0, 0], [0.173, 0.14, 0.225, 0.035], [0.22, 0.22, 0.34, 0.045],
      [0.31, 0.284, 0.43, 0.049], [0.42, 0.305, 0.452, 0.043], [0.51, 0.286, 0.417, 0.012],
      [0.58, 0.245, 0.35, -0.061], [0.63, 0.206, 0.26, -0.15], [0.657, 0.179, 0.205, -0.208], [0.686, 0.153, 0.167, -0.251],
      [0.715, 0.141, 0.146, -0.278], [0.79, 0.124, 0.125, -0.31],
      [0.885, 0.113, 0.116, -0.319], [1.02, 0.122, 0.123, -0.346], [1.105, 0.145, 0.15, -0.36], [1.14, 0, 0, -0.36],
    ]), cream);
    for (const s of [-1, 0, 1]) {
      oval(s ? cream : snow, 0.077 * s, 0.508, 0.44, 0.079, 0.075, 0.204, s ? -0.48 : -0.67, s * 0.26);
    }
    // Vermilion ribbon and a little golden egg pendant.
    paint(loft([[0.701, 0.148, 0.161, -0.267], [0.72, 0.157, 0.163, -0.281],
      [0.768, 0.145, 0.145, -0.306], [0.778, 0.127, 0.126, -0.309]]), '#ee4333');
    oval(gold, 0, 0.694, -0.43, 0.052, 0.067, 0.028, 0.32);
    oval(sun, 0.014, 0.712, -0.462, 0.013, 0.019, 0.006);
  });

  const head = part(body, 'Head', 0, 1.117, -0.379, (oval, paint) => {
    oval(cream, 0, 0, 0, 0.253, 0.23, 0.243);
    for (const s of sides) {
      oval('#ff9d94', 0.184 * s, -0.059, -0.149, 0.044, 0.02, 0.012, -0.26, -0.88 * s);
    }
    // Soft hooked upper bill, flatter at the tip.
    paint(loft([[0, 0, 0, 0], [0.07, 0.119, 0.052, 0.003],
      [0.138, 0.118, 0.043, -0.007], [0.21, 0.093, 0.033, -0.016],
      [0.237, 0.068, 0.022, -0.022], [0.253, 0, 0, -0.028]])
      .rotateX(-PI / 2).translate(0, -0.04, -0.16), orange);
    for (const s of sides) oval('#9e4321', 0.052 * s, -0.009, -0.272, 0.011, 0.008, 0.018, -0.22);
    // Two walls and a rolled rim keep the tilted crown readable from above.
    const crown = loft([[0, 0.08, 0.08, 0], [1, 0.106, 0.106, 0], [2, 0.095, 0.095, 0],
      [3, 0.069, 0.069, 0], [4, 0, 0, 0]], 40);
    const p = crown.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const rim = p.getY(i) === 1 || p.getY(i) === 2;
      p.setY(i, rim ? 0.04 + 0.029 * cos(PI * i / 4) : -0.041);
    }
    crown.computeVertexNormals();
    paint(crown.rotateZ(-0.23).translate(0.057, 0.24, 0), gold);
    paint(new THREE.TorusGeometry(0.081, 0.012, 6, 24).rotateX(PI / 2)
      .rotateZ(-0.23).translate(0.051, 0.215, 0), sun);
    for (let i = 0; i < 5; i++) {
      const a = 2 * PI * i / 5;
      oval(sun, 0.073 + 0.1 * sin(a), 0.307 - 0.024 * sin(a), 0.103 * cos(a), 0.016, 0.016, 0.016);
    }
  });
  const eyes = part(head, 'Eyes', 0, 0.019, 0, oval => {
    for (const s of sides) {
      oval(raisin, 0.143 * s, 0, -0.196, 0.049, 0.066, 0.026, 0, -0.607 * s);
      oval(snow, 0.156 * s + 0.012, 0.023, -0.216 + 0.008 * s, 0.016, 0.018, 0.012, 0, -0.607 * s);
      oval('#fff7cc', 0.153 * s - 0.011, -0.022, -0.216 - 0.008 * s, 0.008, 0.008, 0.008);
    }
  });
  const jaw = part(head, 'Lower bill', 0, -0.065, -0.19, oval => {
    oval(amber, 0, -0.04, -0.093, 0.108, 0.028, 0.116, -0.042);
    oval('#792637', 0, -0.023, -0.093, 0.112, 0.014, 0.118, -0.042);
    oval('#ff8185', 0, -0.013, -0.11, 0.074, 0.012, 0.08, -0.042);
  });
  const wings = sides.map(s => part(body, 'Wing', s * 0.235, 0.514, -0.107, oval => {
    for (let i = 0; i < 3; i++) {
      oval(i ? cream : '#ffdb84', 0.039 * s, -0.115 + i * 0.064, 0.217 + i * 0.047,
        0.068, 0.075, 0.234, -0.11 - i * 0.041, -0.128 * s);
    }
    oval(snow, 0.057 * s, -0.036, 0.133, 0.085, 0.15, 0.224, -0.12);
  }));

  for (const wing of wings) wing.rotation.order = 'YXZ';
  const feet = sides.map(s => part(goose, 'Foot', s * 0.131, 0, 0, (oval, paint) => {
    oval(amber, 0, 0.144, 0, 0.041, 0.136, 0.041);
    // Flare out a paddle and scallop its leading edge into three webbed toes.
    const foot = loft([[-0.18, 0, 0, 0], [-0.16, 0.084, 0.02, 0],
      [-0.125, 0.103, 0.026, 0], [-0.063, 0.071, 0.03, 0],
      [0, 0.053, 0.036, -0.006], [0.054, 0, 0, -0.009]], 28);
    const p = foot.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getY(i);
      if (z < -0.1) p.setY(i, z - (z < -0.15 ? 1 : 0.5) * (0.016 * cos(2 * PI * x / 0.084) + 3.2 * x * x));
    }
    foot.computeVertexNormals();
    paint(foot.rotateX(PI / 2).translate(0, 0.03, 0), orange);
  }));

  goose.userData.pose = (distance = 0, speed = 0, t = 0, honk = 0) => {
    const phase = distance * 2 * PI / 0.72;
    const sway = sin(phase) * speed;
    const lift = Math.abs(sway);
    body.position.set(0.035 * sway, 0.035 * lift + 0.009 * sin(t * 3), 0);
    body.rotation.z = -0.082 * sway;
    head.rotation.set(0.04 * sin(t * 3) + 0.06 * lift + honk * 0.36, 0.13 * sin(t * 1.7), 0.08 * sway + 0.05 * sin(t * 2));
    eyes.scale.y = Math.max(0.06, Math.min(1, Math.abs(t % 4.2 - 3.9) * 11));
    jaw.rotation.x = -0.66 * honk;
    for (let i = 0; i < 2; i++) {
      const s = sides[i], up = Math.max(0, s * sway);
      feet[i].position.set(0.131 * s, 0.105 * up, 0.115 * s * cos(phase) * speed);
      feet[i].rotation.set(0.34 * up, -0.15 * s, 0);
      wings[i].rotation.y = s * (0.04 + 0.1 * speed + 0.055 * sway + honk * (0.73 + 0.16 * sin(t * 24)));
      wings[i].rotation.x = -0.03 * cos(t * 3) - lift * 0.15 - honk * (0.71 + 0.49 * sin(t * 24));
    }
  };
  goose.userData.pose();
  return goose;
}
