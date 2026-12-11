import * as THREE from 'three';
import { rng } from './world.mjs';

// A seamless 16 m tile. Red holds flat patches of clover; green and blue
// hold the bright and dark flecks. Mipmaps soften the marks at a distance.
export function fieldPaint() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const random = rng(2371);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 512, 512);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 230; i++) {
    const x = random() * 512, y = random() * 512;
    const patch = i < 26;
    const radius = patch ? 14 + random() * 37 : 2 + random() * 4;
    const slant = (random() - 0.5) * 1.2;
    ctx.fillStyle = patch ? '#ac0000' : random() < 0.55 ? '#00de00' : '#0000e4';
    for (const dx of [-512, 0, 512]) for (const dy of [-512, 0, 512]) {
      ctx.save();
      ctx.translate(x + dx, y + dy);
      ctx.rotate(slant);
      ctx.beginPath();
      for (let j = 0; j < 3; j++) {
        const r = radius * (1 - j * 0.24);
        const u = j * radius * (patch ? 0.7 : 1.25);
        const v = Math.sin(i + j * 5) * radius * (patch ? 0.4 : 1.1);
        ctx.moveTo(u + r, v);
        ctx.ellipse(u, v, r, r * (patch ? 0.64 : 0.43), 0, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.restore();
    }
  }
  const tile = new THREE.CanvasTexture(canvas);
  tile.wrapS = tile.wrapT = THREE.RepeatWrapping;
  return tile;
}
