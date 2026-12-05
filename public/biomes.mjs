import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { scorched } from './chunk-changes.mjs';
import { drawGuide, guideMesh, guideName } from './trail-guide.mjs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BIOMES, CELL, CHUNK, N, WATER, heightY } from './world.mjs';

const styles = {
  meadow: { food: '#c2477a' },
  woods: { food: '#573157' },
  salt:  { food: '#de895e' },
  ridge: { food: '#3477aa' },
  bog:   { food: '#e8a04a' },
  coast: { food: '#7a9a3a' },
  find:  { food: '#5a3b26' },
};
export const foodColor = zone => zone.startsWith('storm-') ? '#ffe270' : styles[zone].food;

// Steller's sea cow (described 1741, gone by 1768) swims a slow ring in her kelp pool
export function seaCowAt(t, world) {
  const a = t / 40, s = world.seaCow;
  return { x: s.x + Math.cos(a) * 6, z: s.z + Math.sin(a) * 6, yaw: -a };
}
// her body is a capsule along her length (head at +z in her frame), so cows bump off her instead of through her
export function pushOffSeaCow(p, r, t, world) {
  const s = seaCowAt(t, world), ax = Math.sin(s.yaw), az = Math.cos(s.yaw);
  const along = Math.max(-2.6, Math.min(3.1, (p.x - s.x) * ax + (p.z - s.z) * az));
  const dx = p.x - s.x - ax * along, dz = p.z - s.z - az * along, d = Math.hypot(dx, dz), min = r + 1.6;
  if (d < min && d > 0.0001) { p.x += dx / d * (min - d); p.z += dz / d * (min - d); }
}
const kelpOf = world => Array.from({ length: 22 }, (_, i) => {
  // a fringe near the shore, clear of her swim ring (6 m out, she is 3 m wide)
  const a = i * 2.4, d = 9.6 + (i % 3) * 1.3, s = world.seaCow;
  return { x: s.x + Math.cos(a) * d, z: s.z + Math.sin(a) * d, h: .7 + (i % 5) * .2, phase: i * 1.7 };
});

const hash = (x, z) => { let h = Math.imul(x, 73856093) ^ Math.imul(z, 19349663); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
function mesh(geometry, color, x, y, z) {
  const obj = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color, flatShading: true }));
  obj.position.set(x, y, z);
  return obj;
}
function landmark(id) {
  const group = new THREE.Group();
  const cone = (radius, height, sides, color, x, y, z) =>
    mesh(new THREE.ConeGeometry(radius, height, sides), color, x, y, z);
  if (id === 'woods') {
    group.add(mesh(new THREE.CylinderGeometry(.3, .45, 2.5, 7), '#695040', 0, 1.25, 0),
      cone(2.4, 4.3, 8, '#285b49', 0, 3.4, 0), cone(1.65, 3.6, 8, '#40775b', 0, 5.2, 0));
  } else if (id === 'salt') {
    for (const [x, size, angle] of [[0, 1.3, .18], [1, .85, -.45], [-.8, .65, .5]]) {
      const crystal = mesh(new THREE.OctahedronGeometry(size), '#faeada', x, size, 0);
      crystal.scale.y = 1.6; crystal.rotation.z = angle; group.add(crystal);
    }
  } else if (id === 'ridge') {
    group.add(cone(2.8, 4.4, 5, '#7896a9', 0, 2.2, 0), cone(1.54, 2.42, 5, '#f0f9fc', 0, 3.23, 0),
      cone(1.6, 2.4, 5, '#9fbac5', 2, 1.2, .5));
  } else {
    for (const [x, h] of [[0, 2.4], [1.4, 1.1]]) {
      const cap = mesh(new THREE.SphereGeometry(h * .66, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2), '#985875', x, h, 0);
      cap.scale.y = .65;
      group.add(mesh(new THREE.CylinderGeometry(.22, .36, h, 7), '#e6cfb4', x, h / 2, 0), cap);
    }
  }
  return group;
}

const ROAD = '#b08a5a';
// one colour per cell, for the ground mesh and the maps
function cellColour(world, i) {
  if (world.pool[i]) return WATER.ground;
  if (world.road[i]) return world.ch[i] < 0 ? '#7a5434' : ROAD;
  if (!world.walk[i]) return WATER.ground;
  return BIOMES[world.biome[i]].ground;
}

// Bake static parts into a single vertex-coloured mesh. Keep animated children separate.
export function combineParts(parts) {
  const tmp = parts.map(p => {
    const g = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry.clone();
    p.updateMatrix(); g.applyMatrix4(p.matrix); g.deleteAttribute('uv');
    const color = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < color.length; i += 3) p.material.color.toArray(color, i);
    g.setAttribute('color', new THREE.BufferAttribute(color, 3)); return g;
  });
  const geo = mergeGeometries(tmp); tmp.forEach(g => g.dispose()); return geo;
}

function groundMesh(ch, stride, changes, closed, world) {
  const n = N / stride, x0 = ch.cx * CHUNK, z0 = ch.cz * CHUNK;
  const xyz = [], uv = [], indices = [];
  function vertex(i, j, drop = 0) {
    const a = i * stride, b = j * stride;
    xyz.push(a * CELL, heightY(ch.heights[b * (N+1) + a], x0 + a * CELL, z0 + b * CELL) - drop, b * CELL);
    uv.push(i/n, 1-j/n); return xyz.length / 3 - 1;
  }
  for (let j=0; j<=n; j++) for (let i=0; i<=n; i++) {
    const v = vertex(i,j); if (i<n && j<n) indices.push(v,v+n+1,v+1, v+1,v+n+1,v+n+2);
  }
  // Skirts close the T-junctions against a neighbour using a coarser mesh.
  for (const edge of [i=>[n-i,0],i=>[0,i],i=>[i,n],i=>[n,n-i]]) {
    let last, bottom;
    for (let i=0; i<=n; i++) { const [a,b]=edge(i), v=b*(n+1)+a, down=vertex(a,b,4);
      if(i) indices.push(last,down,bottom,last,v,down); last=v; bottom=down;
    }
  }
  const geo=new THREE.BufferGeometry(); geo.setIndex(indices);
  geo.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3)); geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2)); geo.computeVertexNormals();
  const texture = new THREE.CanvasTexture(localMap(ch,changes,closed,world)); texture.colorSpace = THREE.SRGBColorSpace; texture.magFilter = THREE.NearestFilter;
  const obj = new THREE.Mesh(geo,new THREE.MeshLambertMaterial({map:texture})); obj.position.set(x0,0,z0); obj.userData.rank = 0; return obj;
}

// Chunk geometries and label textures are owned by their chunk. The instanced prototypes
// live for the session; eviction releases only each batch's instance buffers.
export function addBiomes(scene, label, world) {
  const live = new Map(), prototypes = {}, shade = new THREE.MeshLambertMaterial({vertexColors:true});
  for (const id of ['woods','salt','ridge','bog']) {
    const parts = landmark(id).children; prototypes[id] = combineParts(parts);
    parts.forEach(p => { p.geometry.dispose(); p.material.dispose(); });
  }
  const plank = new THREE.BoxGeometry(CELL+.02,.18,CELL+.02), wood = new THREE.MeshLambertMaterial({color:'#8a5a35'});
  const tuft = new THREE.ConeGeometry(.11,.45,3,1,true), green = new THREE.MeshLambertMaterial({color:'#559848'});
  const ocean = new THREE.PlaneGeometry(CHUNK,CHUNK), blue = new THREE.MeshLambertMaterial({color:WATER.ground});
  const dummy = new THREE.Object3D();
  function build(ch, lod, changes, closed, version) {
    const group = new THREE.Group(), ground = groundMesh(ch,1<<lod,changes,closed,world), dispose = [];
    group.add(ground); dispose.push(()=>{ ground.geometry.dispose(); ground.material.map.dispose(); ground.material.dispose(); });
    function batch(geo, mat, spots, rank) {
      if (!spots.length) return;
      const m = new THREE.InstancedMesh(geo, mat, spots.length);
      spots.forEach(([x,y,z,size,angle],i)=>{ dummy.position.set(x,y,z); dummy.scale.setScalar(size); dummy.rotation.y=angle; dummy.updateMatrix(); m.setMatrixAt(i,dummy.matrix); });
      m.computeBoundingSphere(); m.userData.rank=rank; m.userData.grass=geo===tuft; group.add(m); dispose.push(()=>m.dispose());
    }
    const deck=[], grass=new Map(), x0=ch.cx*CHUNK, z0=ch.cz*CHUNK;
    for (let i=0;i<N*N;i++) {
      const x=x0+(i%N+.5)*CELL, z=z0+(Math.floor(i/N)+.5)*CELL;
      if(ch.road[i] && ch.ch[i]<0 && !closed.has(world.cellOf(x,z))) deck.push([x,.15,z,1,0]);
      if(lod===0 && ch.walk[i] && !ch.road[i] && hash(x,z)<.14 && !scorched(changes,x,z)) {
        const tile=`${Math.floor(x/16)}:${Math.floor(z/16)}`; if(!grass.has(tile))grass.set(tile,[]);
        grass.get(tile).push([x,world.groundY(x,z)+.2,z,.65+hash(z,x)*.65,x]);
      }
    }
    batch(plank,wood,deck,1); for(const tile of grass.values())batch(tuft,green,tile,5);
    if(ch.ch.some(h=>h<0) || ch.pool.some(Boolean)) {
      const sea = new THREE.Mesh(ocean,blue); sea.rotation.x=-Math.PI/2; sea.position.set(x0+CHUNK/2,-.12,z0+CHUNK/2); sea.userData.rank=0; group.add(sea);
    }
    if(lod<=1) for (const id of Object.keys(prototypes)) batch(prototypes[id],shade,ch.objects.filter(s=>s.zone===id).map(p=>[p.x,world.groundY(p.x,p.z),p.z,p.size,p.x]),2);
    for(const s of ch.sites) {
      if(s.memorial || lod>1 || (s.guide && lod!==0)) continue;
      const y=world.groundY(s.x,s.z), post=s.guide ? guideMesh(THREE) : mesh(new THREE.BoxGeometry(.6,1.8,.4),'#8c8478',0,0,0);
      post.position.set(s.x,y+(s.guide?0:.9),s.z); group.add(post);
      if(!s.guide) dispose.push(()=>{post.geometry.dispose();post.material.dispose();});
      const sign=new THREE.Sprite(new THREE.SpriteMaterial({map:label(s.guide?guideName(s):s.name,BIOMES.find(b=>b.id===s.biome).ground)}));
      sign.position.set(s.x,y+3.2,s.z);sign.scale.set(5,1.9,1);group.add(sign);dispose.push(()=>{sign.material.map.dispose();sign.material.dispose();});
    }
    scene.add(group); return {lod,version, remove(){ scene.remove(group); dispose.forEach(fn=>fn()); }};
  }
  const sc = world.seaCow;
  const plaque = new THREE.Group();
  plaque.add(mesh(new THREE.BoxGeometry(.5, 2.2, .5), '#8c8478', 0, 1.1, 0));
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 384;
  const g = cv.getContext('2d'); g.fillStyle = '#e9e4da'; g.fillRect(0, 0, 1024, 384);
  g.strokeStyle = '#6b665f'; g.lineWidth = 14; g.strokeRect(7, 7, 1010, 370);
  g.fillStyle = '#2b2a28'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = "800 112px system-ui, sans-serif"; g.fillText("steller's sea cow", 512, 140);
  g.font = "700 88px system-ui, sans-serif"; g.fillText('1741 to 1768', 512, 270);
  const face = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv) }));
  face.scale.set(6.4, 2.4, 1); face.position.y = 3.4; plaque.add(face);
  plaque.position.set(sc.plaque.x, world.groundY(sc.plaque.x, sc.plaque.z), sc.plaque.z); scene.add(plaque);
  let previous = '';
  return (x,z,range,detail,changes,closed,version) => {
    const key=`${Math.floor(x/8)}:${Math.floor(z/8)}:${range}:${detail}:${version}`;
    if(key===previous) return live.size;
    previous='';
    const want=new Map(), queue=[];
    for(let cz=Math.floor((z-range)/CHUNK);cz<=Math.floor((z+range)/CHUNK);cz++) for(let cx=Math.floor((x-range)/CHUNK);cx<=Math.floor((x+range)/CHUNK);cx++) {
      const d=Math.hypot(Math.max(0,Math.abs(x-(cx+.5)*CHUNK)-CHUNK/2),Math.max(0,Math.abs(z-(cz+.5)*CHUNK)-CHUNK/2));
      if(d>range)continue;
      const lod=d<18 ? 0 : d<42 ? 1 : d<80 ? 2 : 3;
      const level=lod===0?0:Math.min(3,lod+(detail===0?1:0)), id=`${cx}:${cz}`;
      want.set(id,level); if(live.get(id)?.lod!==level || live.get(id)?.version!==version) queue.push({cx,cz,id,d,level});
    }
    for(const [id,c] of live) if(!want.has(id)){ c.remove(); live.delete(id); }
    queue.sort((a,b)=>a.d-b.d); for(const {cx,cz,id,level} of queue.slice(0,3)) {
      live.get(id)?.remove(); live.set(id,build(world.chunk(cx,cz),level,changes,closed,version));
    }
    if(queue.length<=3) previous=key; return live.size;
  };

}

// Steller's sea cow, about 9 m long (public/sea-cow.glb, built by art/sea-cow.py), in a kelp pool.
// She rides high, her bark-dark back breaking the surface, beating a slow fluke.
export function makeSeaCow(load, world) {
  const pool = new THREE.Group(), cow = new THREE.Group(), fronds = [], ripples = [], sc = world.seaCow;
  const water = mesh(new THREE.CircleGeometry(sc.r, 48), '#3f7f9c', sc.x, -.05, sc.z);
  water.rotation.x = -Math.PI / 2; water.receiveShadow = true; pool.add(water);
  const stalk = new THREE.MeshLambertMaterial({ color: '#5b6b2e', flatShading: true }), blade = new THREE.MeshLambertMaterial({ color: '#7d8a35', flatShading: true, side: THREE.DoubleSide });
  for (const k of kelpOf(world)) {
    const f = new THREE.Group(); f.position.set(k.x, -1.2, k.z); f.userData.phase = k.phase;
    const s = new THREE.Mesh(new THREE.CylinderGeometry(.06, .1, k.h + 1.2, 5), stalk); s.position.y = (k.h + 1.2) / 2; f.add(s);
    for (let i = 0; i < 3; i++) {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(.35, 1.1), blade);
      b.position.set(0, k.h + .6 - i * .5, 0); b.rotation.set(.5, i * 2.1, .4); f.add(b);
    }
    fronds.push(f); pool.add(f);
  }
  const ringMat = () => new THREE.MeshBasicMaterial({ color: '#e8f4f8', transparent: true, opacity: 0, depthWrite: false });
  for (let i = 0; i < 4; i++) {
    const r = new THREE.Mesh(new THREE.RingGeometry(.9, 1.05, 40), ringMat());
    r.rotation.x = -Math.PI / 2; r.renderOrder = 2; r.userData.offset = i / 4; ripples.push(r); pool.add(r);
  }
  pool.add(cow);
  let fluke = null;
  if (load) new GLTFLoader().load(new URL('./sea-cow.glb', import.meta.url).href, gltf => {
    gltf.scene.traverse(o => {
      if (!o.isMesh) return;
      o.material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
      o.castShadow = true;
    });
    fluke = gltf.scene.getObjectByName('fluke');
    cow.add(gltf.scene);
  });
  pool.userData.update = (now, t) => {
    const s = seaCowAt(now, world);
    cow.position.set(s.x, .4 + Math.sin(t * .45) * .15, s.z);
    cow.rotation.set(-.06 + Math.sin(t * .9 + 1) * .03, s.yaw, Math.sin(t * .3) * .08);
    if (fluke) fluke.rotation.x = .35 + Math.sin(t * .9) * .35;
    for (const f of fronds) { f.rotation.x = Math.sin(t * .7 + f.userData.phase) * .12; f.rotation.z = Math.cos(t * .5 + f.userData.phase) * .1; }
    // rings spread from her back as it breaks the surface
    for (const r of ripples) {
      const age = (t / 3 + r.userData.offset) % 1;
      if (age < r.userData.age || !r.userData.age) r.position.set(s.x, -.03, s.z);
      r.userData.age = age;
      r.scale.setScalar(1.5 + age * 6); r.material.opacity = .45 * (1 - age);
    }
  };
  return pool;
}

export function createForage(spot, label) {
  const group = new THREE.Group(), tint = foodColor(spot.zone);
  if (spot.zone === 'salt') {
    const chunk = mesh(new THREE.DodecahedronGeometry(.85), tint, 0, .65, 0);
    chunk.scale.set(1.35, .85, 1); group.add(chunk);
  } else if (spot.zone === 'bog' || spot.zone === 'find') {
    for (const [x, z, h] of [[0, 0, .9], [.55, .35, .55], [-.4, .4, .65]]) {
      group.add(mesh(new THREE.CylinderGeometry(.12, .18, h, 6), '#fff1cf', x, h / 2, z),
        mesh(new THREE.ConeGeometry(h * .7, h * .5, 9), tint, x, h, z));
    }
  } else {
    group.add(mesh(new THREE.IcosahedronGeometry(.88), '#466f4c', 0, .6, 0));
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4;
      group.add(mesh(new THREE.SphereGeometry(.2, 8, 5), tint, Math.sin(a) * .66, .85 + (i % 3) * .13, Math.cos(a) * .66));
    }
  }
  const marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: label(spot.name + ' +' + spot.pts, '#fff1cb') }));
  marker.scale.set(3.2, 1.2, 1); marker.position.y = 2.4; group.add(marker);
  group.userData.zone = spot.zone; group.userData.name = spot.name;
  return group;
}

// One image per generated chunk, shared by terrain, the flat view and the minimap.
const atlases = new WeakMap();
function atlasOf(world) {
  let cv = atlases.get(world);
  if (cv) return cv;
  cv = document.createElement('canvas'); cv.width = cv.height = N;
  const g = cv.getContext('2d'), img = g.createImageData(N, N), c = { r: 0, g: 0, b: 0 };
  for (let i = 0; i < N * N; i++) {
    const hex = cellColour(world, i), e = world.ch[i];
    let s = 1;
    if (world.walk[i] && !world.road[i]) s = 1.04 - Math.max(0, e) * .22;
    c.r = parseInt(hex.slice(1, 3), 16) * s; c.g = parseInt(hex.slice(3, 5), 16) * s; c.b = parseInt(hex.slice(5, 7), 16) * s;
    img.data.set([c.r, c.g, c.b, 255], i * 4);
  }
  g.putImageData(img, 0, 0);
  atlases.set(world, cv);
  return cv;
}

// Composite sparse saved damage over the immutable atlas (the generator stays seed-only).
const damagedMaps=new WeakMap();
function localMap(ch,changes,closed,world) {
  const base=atlasOf(ch);
  if(!changes.burns.length && !closed.size)return base;
  const cached=damagedMaps.get(ch); if(cached?.closed===closed)return cached.image;
  const x0=ch.cx*CHUNK,z0=ch.cz*CHUNK, burns=changes.burns.filter(b=>Math.abs(b.x-x0-CHUNK/2)<=CHUNK/2+b.radius && Math.abs(b.z-z0-CHUNK/2)<=CHUNK/2+b.radius);
  const holes=[]; for(const key of closed){const p=world.centre(key); if(p.x>=x0&&p.x<x0+CHUNK&&p.z>=z0&&p.z<z0+CHUNK)holes.push(p);}
  if(!burns.length&&!holes.length){damagedMaps.set(ch,{closed,image:base});return base;}
  const cv=document.createElement('canvas');cv.width=cv.height=N;const g=cv.getContext('2d');g.drawImage(base,0,0);
  for(const b of burns){g.fillStyle='#554747';g.beginPath();g.arc((b.x-x0)/CELL,(b.z-z0)/CELL,b.radius/CELL,0,Math.PI*2);g.fill();}
  for(const p of holes){g.fillStyle=WATER.ground;g.fillRect(Math.floor((p.x-x0)/CELL),Math.floor((p.z-z0)/CELL),1,1);}
  damagedMaps.set(ch,{closed,image:cv}); return cv;
}
export function drawTerrain(g, X, Y, k, fences, detail, world,changes,closed) {
  g.imageSmoothingEnabled = !detail;
  const chunks=[];
  const minX=Math.floor(-X(0)/(k*CHUNK)), maxX=Math.floor((g.canvas.width-X(0))/(k*CHUNK));
  const minZ=Math.floor(-Y(0)/(k*CHUNK)), maxZ=Math.floor((g.canvas.height-Y(0))/(k*CHUNK));
  for(let cz=minZ;cz<=maxZ;cz++) for(let cx=minX;cx<=maxX;cx++) {
    const ch=world.chunk(cx,cz); chunks.push(ch); g.drawImage(localMap(ch,changes,closed,world),X(cx*CHUNK),Y(cz*CHUNK),CHUNK*k+.5,CHUNK*k+.5);
    if(detail) for(const p of ch.objects){g.fillStyle={woods:'#285b49',ridge:'#7896a9',bog:'#985875',salt:'#faeada'}[p.zone];g.beginPath();g.arc(X(p.x),Y(p.z),Math.max(1,p.size*k*.82),0,Math.PI*2);g.fill();}
  }
  const sc = world.seaCow;
  if (detail) {
    g.fillStyle = '#5b6b2e';
    for (const p of kelpOf(world)) { g.beginPath(); g.arc(X(p.x), Y(p.z), Math.max(1.5, .25 * k), 0, Math.PI * 2); g.fill(); }
    g.fillStyle='#8c8478';g.fillRect(X(sc.plaque.x-.25),Y(sc.plaque.z-.25),.5*k,.5*k);
    const s = seaCowAt(performance.now() / 1000, world);
    g.save(); g.translate(X(s.x), Y(s.z)); g.rotate(-s.yaw); g.scale(k, k);
    g.fillStyle = '#3e3833';
    for (const side of [-1, 1]) { g.beginPath(); g.ellipse(side * 1.6, 2.4, .35, .7, side * .6, 0, Math.PI * 2); g.fill(); }
    g.beginPath(); g.moveTo(0, -3.9); g.lineTo(2.2, -5.5); g.lineTo(1.3, -5.4); g.lineTo(0, -4.8);
    g.lineTo(-1.3, -5.4); g.lineTo(-2.2, -5.5); g.closePath(); g.fill();
    g.fillStyle = '#4d463f'; g.beginPath(); g.moveTo(0, -4.2);
    g.bezierCurveTo(1.2, -3.6, 1.8, -1, 1.6, 0); g.bezierCurveTo(1.5, 2, 1, 3, .8, 3.6);
    g.bezierCurveTo(.6, 4.4, .4, 4.7, 0, 4.7); g.bezierCurveTo(-.4, 4.7, -.6, 4.4, -.8, 3.6);
    g.bezierCurveTo(-1, 3, -1.5, 2, -1.6, 0); g.bezierCurveTo(-1.8, -1, -1.2, -3.6, 0, -4.2); g.fill();
    g.restore();
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 3; g.strokeStyle = '#fffdf7'; g.fillStyle = '#2b2a28';
    g.font = 'bold 15px system-ui, sans-serif';
    const lx = X(sc.x), ly = Y(sc.z - sc.r) - 10;
    g.strokeText("steller's sea cow, 1741 to 1768", lx, ly); g.fillText("steller's sea cow, 1741 to 1768", lx, ly);
    g.font = 'bold 12px system-ui, sans-serif';
    for (const ch of chunks) for (const s of ch.sites) if (s.guide) drawGuide(g,X,Y,k,s); else if (!s.memorial) { g.strokeText(s.name, X(s.x), Y(s.z) - 8); g.fillText(s.name, X(s.x), Y(s.z) - 8); }
  }
  g.lineWidth = detail ? 3 : 1.5; g.strokeStyle = '#825736'; g.beginPath();
  for (const f of fences) { g.moveTo(X(f.x1), Y(f.z1)); g.lineTo(X(f.x2), Y(f.z2)); }
  g.stroke();
}
