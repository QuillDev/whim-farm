import * as THREE from 'three';

export function createLabelTexture(text, bg = '#fffbf0') {
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 92;
  const ctx = cv.getContext('2d');

  ctx.shadowColor = 'rgba(43, 35, 28, 0.22)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = bg;
  ctx.strokeStyle = 'rgba(54, 43, 34, 0.72)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(12, 12, 232, 66, 33);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.stroke();

  ctx.fillStyle = '#2d251e';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let fontSize = 42;
  do {
    ctx.font = `700 ${fontSize}px ui-rounded, "SF Pro Rounded", system-ui, sans-serif`;
  } while (ctx.measureText(text).width > 204 && (fontSize -= 2) > 16);
  ctx.fillText(text, 128, 46);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function disposeCow(cow) {
  if (!cow) return;
  const u = cow.userData || {};
  const disposedTextures = new Set();
  const disposeTex = tex => {
    if (tex && !disposedTextures.has(tex)) {
      disposedTextures.add(tex);
      tex.dispose();
    }
  };

  disposeTex(u.nameTex);
  disposeTex(u.mooTex);
  disposeTex(u.snortTex);
  if (u.fx) {
    for (const tex of Object.values(u.fx)) disposeTex(tex);
  }
  if (u.sprite?.material) {
    disposeTex(u.sprite.material.map);
    u.sprite.material.dispose();
  }
  if (u.ownedGeometries) {
    for (const geo of u.ownedGeometries) geo.dispose();
  }
}
