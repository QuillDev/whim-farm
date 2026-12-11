// Opaque, flat facets share the pasture's vertex lighting and instance transforms.
import * as THREE from 'three';

function facets() {
  const positions = [], colors = [];
  const paint = new THREE.Color();
  return {
    triangle(a, b, c, color) {
      positions.push(...a, ...b, ...c);
      paint.set(color);
      for (let i = 0; i < 3; i++) colors.push(paint.r, paint.g, paint.b);
    },
    geometry() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      g.computeVertexNormals();
      g.computeBoundingSphere();
      return g;
    },
  };
}

const radial = (radius, angle, y, lean = 0) =>
  [lean + radius * Math.cos(angle), y, radius * Math.sin(angle)];

export function conifer(snag, distant) {
  const shape = facets(), sides = distant ? 4 : 6;
  // Charred bark stays a warm charcoal so a snag reads as burned wood, not an ink stroke.
  const bark = snag ? ['#5a4f48', '#6f6157', '#4b433e'] : ['#584a41', '#6e5948', '#51463e'];
  const ring = (r, y, lean, snapped) => Array.from({length: sides}, (_, i) =>
    radial(r, i * 2 * Math.PI / sides, y + (snapped ? [0, .82, -.29, .1, .42, -.2][i] : 0), lean));
  const foot = ring(snag ? .58 : .43, 0, 0, false);
  const waist = ring(snag ? .32 : .22, 2.4, .05, false);
  const top = ring(snag ? .2 : .035, snag ? 5.6 : 9.3, snag ? .22 : .12, snag);
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides, ink = bark[i % bark.length];
    for (const [lower, upper] of [[foot, waist], [waist, top]]) {
      shape.triangle(lower[i], upper[i], upper[j], ink);
      shape.triangle(lower[i], upper[j], lower[j], ink);
    }
    if (snag) shape.triangle(top[j], top[i], [.22, 5.45, 0], '#8a6f55');
  }
  // Broken limbs: a snag keeps two or three short upturned stubs, not a row of thorns.
  const stubs = snag ? (distant ? 2 : 3) : (distant ? 0 : 2);
  for (let i = 0; i < stubs; i++) {
    const a = 1.8 + i * 2.41, y = (snag ? 2.3 : 1.65) + i * (snag ? 1.05 : .89);
    const reach = snag ? (i === 0 ? .78 : .52) : (i % 3 === 0 ? 1.18 : .76);
    const left = radial(.21, a - .64, y, .10), right = radial(.21, a + .64, y, .10);
    const ridge = radial(.22, a, y + .18, .10), tip = radial(reach, a, y + (snag ? .55 : .28));
    shape.triangle(left, ridge, tip, bark[1]);
    shape.triangle(ridge, right, tip, bark[0]);
    shape.triangle(right, left, tip, bark[2]);
  }
  if (!snag) {
    // Separate swept fans leave daylight between branch tips. Successive whorls
    // turn around the leader so the same tree has several different profiles.
    const tiers = distant ? 4 : 6, fans = distant ? 3 : 4;
    for (let tier = 0; tier < tiers; tier++) {
      const t = tier / (tiers - 1), y = 2.75 + 5.38 * t, spread = 1.70 - 1.21 * t;
      for (let branch = 0; branch < fans; branch++) {
        if (!distant && tier < 3 && branch === tier) continue;
        const a = tier * 2.39 + branch * 2 * Math.PI / fans;
        const length = spread * (1 + .21 * Math.sin(a * 1.7));
        const base = y + .23 * Math.cos(a), high = [.12, base + 1.10, 0];
        const right = radial(length * .90, a + .69, base - .11, .12);
        const left = radial(length * .83, a - .62, base - .17, .12);
        const tip = radial(length, a, base - .38, .12), under = [.12, base + .09, 0];
        if (distant) {
          shape.triangle(high, right, tip, '#38634e');
        } else {
          const fork = radial(length * .66, a + .32, base + .18, .12);
          shape.triangle(high, right, fork, '#47745a');
          shape.triangle(high, fork, tip, tier % 2 ? '#38634e' : '#2a5849');
        }
        shape.triangle(high, tip, left, branch % 2 ? '#43755a' : '#355f51');
        shape.triangle(under, left, tip, '#234736');
        shape.triangle(under, tip, right, '#2a503e');
      }
    }
  }
  return shape.geometry();
}

export function fireweed() {
  const shape = facets();
  // Broken fans of straw frame two branching pink racemes in each patch.
  for (let i = 0; i < 14; i++) {
    const a = i * 2.40, r = .18 + (i % 4) * .14;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    shape.triangle([x - .065, 0, z], [x + .065, 0, z + .055],
      [x * 1.6, .29 + (i % 5) * .1, z * 1.6], ['#8a803d', '#ac9348', '#647146'][i % 3]);
  }
  for (const [x, z, h] of [[-.23, .15, .89], [.25, -.18, .65]]) {
    shape.triangle([x - .036, 0, z], [x + .04, 0, z + .03], [x + .11, h, z], '#687340');
    for (let i = 0; i < 6; i++) {
      const y = h * (.55 + .075 * i), a = 2.40 * i;
      const r = .16 - .014 * i, dx = Math.cos(a) * r, dz = Math.sin(a) * r;
      const bud = [x + .085 + dx, y + .055, z + dz];
      const base = [x + .07, y - .035, z], lip = [bud[0] - dz * .5, y + .14, bud[2] + dx * .5];
      shape.triangle(base, bud, lip, i % 2 ? '#ff509d' : '#d52c85');
      shape.triangle(base, lip, [bud[0] + dz * .5, y + .10, bud[2] - dx * .5], '#ed458f');
    }
  }
  return shape.geometry();
}

// Small five-petal daisies, well below the taller forage items.
export function daisies() {
  const shape = facets();
  for (const [x, z, h, color] of [[0, 0, .32, '#fff9e3'], [.29, .18, .24, '#ffad27'], [-.24, .28, .21, '#fffcee']]) {
    const tilt = z ? -0.32 : 0.48;
    const point = (r, a, lift) => [x + r * Math.cos(a), h + r * Math.sin(a) * tilt + lift, z + r * Math.sin(a)];
    shape.triangle([x - .02, 0, z], [x + .02, 0, z + .015], [x, h, z], '#447738');
    for (let i = 0; i < 5; i++) {
      const a = i * Math.PI * .4;
      const left = point(.103, a - .48, .02), right = point(.103, a + .48, .02);
      shape.triangle(point(0, 0, 0), left, right, color);
      shape.triangle(left, point(.124, a, .03), right, color);
      shape.triangle(point(0, 0, .036), point(.05, a, .01), point(.05, a + .4 * Math.PI, .01), '#ff9221');
    }
  }
  return shape.geometry();
}
