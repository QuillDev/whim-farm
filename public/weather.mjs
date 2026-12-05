import * as THREE from 'three';
import { CELL, FENCE } from './world.mjs';
import { inStorm } from './storms.mjs';

export function paintWeather(g, X, Y, k, w, e) {
  if (!e) return;
  g.save();
  g.beginPath(); g.rect(0, 0, g.canvas.width, g.canvas.height);
  g.rect(X(-FENCE-3), Y(-FENCE-3), (FENCE+3)*2*k, (FENCE+3)*2*k);
  g.moveTo(X(w.seaCow.x) + (w.seaCow.r+10)*k, Y(w.seaCow.z));
  g.arc(X(w.seaCow.x), Y(w.seaCow.z), (w.seaCow.r+10)*k, 0, Math.PI*2); g.clip('evenodd');
  g.beginPath(); g.arc(X(e.x), Y(e.z), e.radius*k, 0, Math.PI*2);
  g.fillStyle = g.strokeStyle = e.stage === 'aftermath' ? '#ffe887' : e.tint;
  if (e.stage !== 'warning') { g.globalAlpha = .32; g.fill(); }
  g.globalAlpha = .95; g.lineWidth = Math.max(1.5,k*.35);
  if (e.stage === 'warning') g.setLineDash([4,4]); g.stroke();
  if (e.stage === 'active') for (const i of e.bridge) {
    const p = w.centre(i); g.fillRect(X(p.x-CELL/2),Y(p.z-CELL/2),CELL*k,CELL*k);
  }
  g.restore();
}

// One batch for the weather, one for submerged decking. No lights or shadows per flake.
export function weatherScene(scene, sky, w, flat) {
  const n = 160, dummy = new THREE.Object3D();
  const motes = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1,0), new THREE.MeshBasicMaterial(), n);
  const deck = new THREE.InstancedMesh(new THREE.BoxGeometry(CELL,.35,CELL), new THREE.MeshBasicMaterial({color:'#459fc2'}), Math.max(1,...w.crossings.map(c=>c.cells.length)));
  motes.frustumCulled = deck.frustumCulled = false;
  motes.visible = deck.visible = false; if (!flat) scene.add(motes,deck);
  let last = '';
  return (e, x, z, t) => {
    const local = inStorm(w,e,x,z), blowing = local && e?.stage === 'active';
    const sand = blowing && e.kind === 'sandstorm';
    const key = e ? `${e.slot}:${e.stage}:${local}` : '';
    if (key !== last) {
      last = key;
      const haze = e?.stage === 'warning' || blowing;
      sky.material.uniforms.top.value.set(haze ? e.tint : '#5fa8f0');
      sky.material.uniforms.bottom.value.set(blowing ? e.tint : '#bfe3ff');
      scene.fog.color.set(blowing ? e.tint : '#bfe3ff'); scene.fog.near = blowing ? 3 : 60; scene.fog.far = sand ? 20 : blowing ? 58 : 190;
      deck.visible = !flat && e?.stage === 'active' && !!e.bridge.size;
      if (deck.visible) { let j=0; for (const i of e.bridge) { const p=w.centre(i); dummy.position.set(p.x,.48,p.z); dummy.scale.set(1,1,1); dummy.updateMatrix(); deck.setMatrixAt(j++,dummy.matrix); } deck.count=j; deck.instanceMatrix.needsUpdate=true; }
      if(e) motes.material.color.set(e.tint);
    }
    motes.visible = !flat && e?.stage === 'active' && Math.hypot(x-e.x,z-e.z)<100;
    if (motes.visible) {
      const fire=e.kind==='wildfire', snow=e.kind==='blizzard', flood=e.kind==='flood', dust=e.kind==='sandstorm';
      let j=0;
      for(let i=0;i<n;i++) {
        const a=i*2.4, r=e.radius*Math.sqrt((i+.5)/n), wave=(t*.65+i*.618)%1;
        const px=e.x+Math.cos(a)*r+(dust||snow?wave*3:0), pz=e.z+Math.sin(a)*r;
        if(!inStorm(w,e,px,pz)) continue;
        const h=w.groundY(px,pz);
        dummy.position.set(px,h+(snow? (1-wave)*7 : flood ? .35 : fire ? .55+wave*1.6 : wave*4),pz);
        dummy.scale.set(flood?2:dust?1.1:fire ? .52 : .21,flood ? .15 : fire ? 1.2*(1-wave)+.3:.22,flood?1:fire ? .52 : .21);
        dummy.updateMatrix(); motes.setMatrixAt(j++,dummy.matrix);
      }
      motes.count=j; motes.instanceMatrix.needsUpdate=true;
    }
    return sand;
  };
}
