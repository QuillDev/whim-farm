import * as THREE from 'three';
import { loadArtAssets } from '../assets.mjs';
import { addBiomes, createForage, makeSeaCow, pushOffSeaCow, tickWater } from '../biomes.mjs';
import { CALF_RADIUS, calfAt } from '../calves.mjs';
import { closedCells, repairTarget, scorched } from '../chunk-changes.mjs';
import { subdivideSky } from '../sky-mesh.mjs';
import { createRenderer, skyGradient } from '../gpu.mjs';
import { grazingUI } from '../grazing-ui.mjs';
import { pace, stormAt } from '../storms.mjs';
import { trailWalk } from '../trail-guide.mjs';
import { weatherScene } from '../weather.mjs';
import { BARN, COW_RADIUS, FENCE, SPAWN, SWIM_PACE, worldFor } from '../world.mjs';
import { createPortrait } from './portrait.mjs';
import { dressPasture } from './scenery.mjs';
import { BISON_R, createAnimalSystem } from './animals.mjs';
import { createBisonSnout } from './bison-snout.mjs';
import { createBisonCamera } from './bison-camera.mjs';
import { chargeTargets, createChargeAim } from './charge-aim.mjs';
import { CHARGE } from '../charge.mjs';
import { createFarmClient } from './api.mjs';
import { warmCoats } from './coat-warmup.mjs';
import { cowBounce, createSparkles, setCowView, tickBison, tickCow } from './cow-skins.mjs';
import { playBonk, playBrush, playCrunch, playMoo, playSnort, resumeAudio } from './audio.mjs';
import { cleanName, escapeHtml } from './format.mjs';
import { createInput } from './input.mjs';
import { createLabelTexture, disposeCow } from './labels.mjs';
import { createMinimap } from './minimap.mjs';
import { createMultiplayer } from './multiplayer.mjs';
import { createPerkCues } from './perks.mjs';
import {
  buildBarn,
  buildCowBrush,
  buildFence,
  buildHayProps,
  buildSnout,
  setSnoutCoat,
} from './pasture.mjs';
import { VIEW_PRESETS, createFrameLoop, createRenderPipeline } from './render-pipeline.mjs';

const HAY_KEY = 'cow1-hay';
const BRUSH_KEY = 'cow1-brushed';
const NAME_KEY = 'whimfarm-name';
const EYE_HEIGHT = 1.55;

function showGraphicsNeeded() {
  const api = new URLSearchParams(location.search).get('renderer') === 'webgpu' ? 'WebGPU' : 'WebGL 2';
  document.body.innerHTML =
    '<main class="webgl-error" role="alert">' +
    '<h1>3D graphics needed</h1>' +
    `<p>whim.farm needs ${api} to run the 3D pasture. enable hardware acceleration or try a browser with ${api} support.</p>` +
    '<a class="slab dark" href="./">back to the farm</a>' +
    '</main>';
}

async function boot() {
  const gpu = await createRenderer();
  if (!gpu) {
    showGraphicsNeeded();
    return;
  }

  const { renderer, backend } = gpu;
  const artPromise = loadArtAssets();
  const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  if (isTouch) document.body.classList.add('is-touch');
  const phone = isTouch || innerWidth < 640;

  const roomName = new URLSearchParams(location.search).get('room') || 'pasture';
  const world = worldFor(roomName);
  const trail = trailWalk(world);

  // DOM references
  const hudEl = document.getElementById('hud');
  const boardListEl = document.getElementById('board-list');
  const netStatusEl = document.getElementById('net-status');
  const toastEl = document.getElementById('toast');
  const promptEl = document.getElementById('prompt');
  const overlayEl = document.getElementById('overlay');
  const zoneNameEl = document.getElementById('zone-name');
  const minimapEl = document.getElementById('minimap');
  const nameInputEl = document.getElementById('cow-name');
  const viewSelectEl = document.getElementById('view');

  // Toast notifications
  let toastTimer = null;
  function toast(text, ms = 1200) {
    toastEl.innerHTML = escapeHtml(text).replace(/\+\d+/g, '<em>$&</em>');
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
  }

  // Local counters & state
  let myName = cleanName(localStorage.getItem(NAME_KEY));
  let hayCount = Number(localStorage.getItem(HAY_KEY) || 0);
  let brushedCount = Number(localStorage.getItem(BRUSH_KEY) || 0);
  let freshUntil = 0;
  let lastBrushPts = -1e9;
  let playing = false;
  let trailText = '';

  let storm = null;
  let stormScale = 1;
  let stormAnchor = null;
  let sand = false;
  let activeBales = [];
  let changes = { bridges: [], burns: [], harvests: [] };
  let closed = new Set();
  let activeBurn = null;
  let overlayKey = '';
  let overlayVersion = 0;

  const calves = new Map();
  let calfList = [];
  const forage = new Map();
  const knock = { vx: 0, vz: 0, until: 0, stunUntil: 0 };
  const player = {
    animal: 'cow',
    thirdPerson: false,
    pos: new THREE.Vector3(SPAWN.x, 0, SPAWN.z),
    yaw: 0,
    pitch: -0.1,
    bob: 0,
    eating: null,
    eatT: 0,
  };

  const travel = (x, z, nx, nz, r = COW_RADIUS) =>
    world.swimmer.travel(x, z, nx, nz, r, 0, closed, activeBales);
  function walkTo(pos, x, z, r, movement = world.swimmer) {
    const p = movement.travel(pos.x, pos.z, x, z, r, 0, closed, activeBales);
    pos.x = p.x;
    pos.z = p.z;
  }

  // Scene & camera setup
  renderer.setPixelRatio(Math.min(devicePixelRatio, phone ? 1 : 1.5));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = false;
  document.body.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.matrixWorldAutoUpdate = false;
  const skyColor = new THREE.Color('#bfe3ff');
  scene.fog = new THREE.Fog(skyColor, 60, 190);

  const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.05, phone ? 80 : 128);
  if (renderer.coordinateSystem) {
    camera.coordinateSystem = renderer.coordinateSystem;
    camera.updateProjectionMatrix();
  }
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  const gradient = skyGradient(skyColor, world.seed);
  const compactSky = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 8), gradient.compactMaterial);
  const sky = new THREE.Mesh(subdivideSky(compactSky.geometry), gradient.material);
  sky.renderOrder = 999;
  sky.frustumCulled = false;
  sky.matrixAutoUpdate = false;
  sky.updateMatrix();
  scene.add(sky);

  const hemisphere = new THREE.HemisphereLight('#eef7ff', '#9c9b7a', 1.15);
  // Three reads the hemisphere's world position as a direction. Keep it vertical
  // when the render pipeline rebases the scene around a travelling player.
  hemisphere.updateMatrixWorld();
  hemisphere.matrixWorldAutoUpdate = false;
  const sun = new THREE.DirectionalLight();
  sun.matrixAutoUpdate = false;
  sun.target.matrixAutoUpdate = false;
  sun.target.updateMatrix();
  scene.add(hemisphere, sun, sun.target);
  const updateWeather = weatherScene(scene, gradient, world, hemisphere, sun);

  // Wait for preloaded 3D art assets (started at top of boot)
  const art = await artPromise;

  // Build pasture hub, world chunks, sea cow, snout, and animals
  const pastureGroup = new THREE.Group();
  pastureGroup.matrixAutoUpdate = false;
  pastureGroup.updateMatrix();
  scene.add(pastureGroup);

  buildFence(pastureGroup);
  buildBarn(art, pastureGroup);
  dressPasture(pastureGroup, world.seed);
  const hayProps = buildHayProps(art, pastureGroup);
  const { bales } = hayProps;
  const { group: brushGroup, roll: brushRoll, state: brushState } = buildCowBrush(art, pastureGroup);
  const streamChunks = addBiomes(scene, createLabelTexture, world, art, renderer);
  const seaCow = makeSeaCow(world);
  scene.add(seaCow);
  const snout = buildSnout(art, camera);
  const bisonSnout = createBisonSnout();
  // Keep both muzzles on the same bob, sneeze and perk attachment pivot.
  bisonSnout.visible = false;
  snout.add(bisonSnout);

  const renderPipeline = createRenderPipeline({
    renderer,
    backend,
    scene,
    camera,
    sky,
    compactSky,
    snout,
    phone,
  });
  camera.far = renderPipeline.range;
  camera.updateProjectionMatrix();

  const {
    makeCow,
    makeBison,
    herd,
    syncHerdInstances,
    syncContacts,
    bison,
    lane,
    serverNow,
    segAt,
    syncBison,
    bisonSeg,
    updateChargeLane,
    setCowCoat,
  } = createAnimalSystem(art, world, pastureGroup, scene);
  const sparkles = createSparkles(scene, camera);
  const updateChargeAim = createChargeAim(scene, world);

  // Warm the shared sculpt and polished coat before a brush visit.
  const warmCow = makeCow('warmup');
  setCowCoat(warmCow, true);
  const sparkleSprites = [...scene.children, ...camera.children].filter(o => o.isSprite);
  const coatWarmup = warmCoats(renderer, camera, scene, [warmCow, bison.model, snout, ...sparkleSprites, compactSky])
    .catch(e => ({ error: String(e) }))
    .finally(() => disposeCow(warmCow));

  // Coats are the server's word: yours from `coat`, the room's from `coats`. Each shines until `until` in server time.
  // api.mjs already drops snapshots older than the newest one, so each roster replaces the last.
  let myCoat = null;
  let roomCoats = new Map();
  let myCoatShown = false;
  let myCoatAt = null;
  let coatClock = 0;
  const coatNow = () => Date.now() + coatClock;
  function syncCoats(d) {
    if (Number.isFinite(d.now)) coatClock = d.now - Date.now();
    if (d.coat) myCoat = d.coat;
    if (Array.isArray(d.coats)) roomCoats = new Map(d.coats.map(c => [c.name, c]));
  }
  const coatOf = name => roomCoats.get(name);

  // Cancel any in-progress bite and restore the bale or forage patch cleanly
  function cancelEating() {
    const food = player.eating;
    if (!food) return;
    food.userData.eaten = 0;
    food.scale.setScalar(1);
    if (food.userData.zone) {
      food.updateMatrixWorld(true);
    } else {
      food.position.y = 0.75;
      hayProps.markDirty();
    }
    player.eating = null;
  }

  function syncBales(list) {
    if (!list) return;
    activeBales = list.filter(s => s.in <= 0);
    list.forEach((s, i) => {
      const b = bales[i];
      if (!b) return;
      if (player.eating === b && s.in === 0) return;
      if (player.eating === b) player.eating = null;
      b.userData.spot = s;
      if (s.in > 0) {
        if (b.visible) hayProps.markDirty();
        b.visible = false;
        b.userData.respawn = s.in / 1000;
      } else if (!b.visible || Math.hypot(b.position.x - s.x, b.position.z - s.z) > 0.3) {
        hayProps.placeBale(b, s);
      }
    });
    hayProps.syncInstances();
  }

  function syncFood(data) {
    if ('stormAnchor' in data) stormAnchor = data.stormAnchor ?? SPAWN;
    if (data.stormScale) stormScale = data.stormScale;
    if (data.changes) {
      changes = data.changes;
      const fire = data.storm;
      activeBurn = fire?.kind === 'wildfire' && fire.stage === 'active'
        ? changes.burns.find(b => b.x === fire.x && b.z === fire.z) : null;
      const key = JSON.stringify([changes.bridges, changes.burns]);
      if (key !== overlayKey) {
        overlayKey = key;
        overlayVersion++;
        closed = closedCells(changes);
      }
    }
    syncBales(data.bales);
    if (!data.forage && !('reward' in data)) return;

    const local = new Set((data.forage || []).map(s => s.zone));
    if (data.reward) local.add(data.reward.zone);

    for (const [id, patch] of forage) {
      if (!local.has(id) && (data.forage || id.startsWith('storm-'))) {
        if (player.eating === patch) player.eating = null;
        scene.remove(patch);
        forage.delete(id);
        patch.traverse(o => {
          if (o.isMesh && !o.userData.sharedGeo) o.geometry.dispose();
          if (!o.userData.sharedMat) {
            o.material?.map?.dispose();
            o.material?.dispose();
          }
        });
      }
    }

    for (const spot of [...(data.forage || []), ...(data.reward ? [data.reward] : [])]) {
      let patch = forage.get(spot.zone);
      if (!patch) {
        patch = createForage(spot, createLabelTexture, art);
        forage.set(spot.zone, patch);
        scene.add(patch);
      }
      if (patch.userData.flowers) patch.userData.flowers.visible = scorched(changes, spot.x, spot.z);
      if (player.eating === patch && spot.in === 0) continue;
      if (player.eating === patch) player.eating = null;
      patch.position.set(spot.x, world.groundY(spot.x, spot.z), spot.z);
      patch.scale.setScalar(1);
      patch.visible = spot.in === 0;
      patch.userData.eaten = 0;
      patch.updateMatrixWorld(true);
    }
  }

  function syncCalves(list) {
    if (!list) return;
    calfList = list;
    const keep = new Set(list.map(c => c.name));
    for (const [name, calfMesh] of calves) {
      if (!keep.has(name)) {
        scene.remove(calfMesh);
        disposeCow(calfMesh);
        calves.delete(name);
      }
    }
    for (const c of list) {
      if (calves.has(c.name)) continue;
      const m = makeCow(c.name, { calf: true });
      m.scale.setScalar(0.55);
      m.userData.sprite.scale.multiplyScalar(1.6);
      const anchor = c.mom ?? c;
      m.visible = Math.hypot(anchor.x - player.pos.x, anchor.z - player.pos.z) <= renderPipeline.range + 16;
      const p = m.visible ? calfAt(c, serverNow(), null, world, closed, activeBales) : anchor;
      m.position.set(p.x, 0, p.z);
      m.rotation.y = Math.atan2(brushState.x - c.x, brushState.z - c.z);
      calves.set(c.name, m);
      scene.add(m);
    }
    for (const c of list) calves.get(c.name).userData.calf = c;

    const ordered = [...calves.entries()].sort((a, b) => Number(b[0].slice(4)) - Number(a[0].slice(4)));
    calves.clear();
    for (const [n, m] of ordered) calves.set(n, m);
    renderHud();
  }

  // HUD & leaderboard rendering
  function renderHud() {
    const pts = farm.myPts().toLocaleString();
    const ptsClass = pts.length > 5 ? ' class="long"' : pts.length > 3 ? ' class="mid"' : '';
    const newestCalf = calves.size ? [...calves.keys()][0] : '';
    hudEl.innerHTML =
      `<div class="tag"><small>${escapeHtml(myName || 'cow1')}</small><b${ptsClass}>${pts}</b><i>points</i></div>` +
      '<div class="side">' +
      `<div>hay eaten <b>${hayCount.toLocaleString()}</b> · brushed <b>${brushedCount.toLocaleString()}</b></div>` +
      (trailText ? `<div>${escapeHtml(trailText)}</div>` : '') +
      (newestCalf ? `<div>newest calf <b>${escapeHtml(newestCalf)}</b></div>` : '') +
      (performance.now() < freshUntil ? '<div class="fresh">✨ freshly brushed</div>' : '') +
      '</div>';
  }

  function renderBoard() {
    const online = new Set([myName, ...[...net.peers.values()].map(p => p.name)]);
    const rows = Object.entries(farm.board)
      .sort((a, b) => b[1].pts - a[1].pts)
      .slice(0, 10);
    if (myName && !rows.some(([n]) => n === myName)) {
      rows.push([myName, farm.board[myName] || { pts: 0 }]);
    }
    boardListEl.replaceChildren(
      ...rows.map(([n, v]) => {
        const li = document.createElement('li');
        if (n === myName) li.classList.add('me');
        if (online.has(n)) li.classList.add('on');
        const nameSpan = document.createElement('span');
        const ptsSpan = document.createElement('span');
        nameSpan.textContent = n;
        ptsSpan.textContent = v.pts.toLocaleString();
        li.append(nameSpan, ptsSpan);
        return li;
      }),
    );
  }

  // Farm score server client & grazing HUD
  let input;
  const farm = createFarmClient({
    room: roomName,
    getName: () => myName,
    getAnimal: () => player.animal,
    getPlayerPos: () => player.pos,
    onCharged(hit) {
      if (!hit || hit.at <= lastHit) return;
      lastHit = hit.at;
      charge = null;
      cancelEating();
      knock.vx = hit.dx * 6;
      knock.vz = hit.dz * 6;
      knock.until = performance.now() + 300;
      playBonk();
      toast(`${hit.by} bumped you${hit.pts ? ` · −${hit.pts} points` : ''}`, 2200);
      farm.loadBoard();
    },
    onSessionOpen(s) {
      player.pos.set(s.x, 0, s.z);
      stormScale = s.stormScale || 1;
      stormAnchor = s.stormAnchor ?? SPAWN;
      if (s.players) net.syncPlayers(s.players);
      syncFood(s);
      syncBison(s.bison, s.now);
      syncCoats(s);
      syncCalves(s.calves);
      grazing.update(s, s.reason === 'death');
      perks.update(s.grazing);
    },
    onSnapshot(d, { died, sentX, sentZ, shouldReconcilePos }) {
      if (d.home || died) {
        charge = null;
        player.pos.set(d.x, 0, d.z);
        knock.until = 0;
        knock.stunUntil = 0;
        input.clear();
        cancelEating();
      }
      if (d.players) net.syncPlayers(d.players);
      syncFood(d);
      if (shouldReconcilePos) {
        const next = travel(d.x, d.z, d.x + player.pos.x - sentX, d.z + player.pos.z - sentZ);
        player.pos.set(next.x, 0, next.z);
      }
      grazing.update(d, died);
      perks.update(d.grazing);
      if (d.bison) syncBison(d.bison, d.now);
      syncCoats(d);
      if (d.calves) syncCalves(d.calves);
    },
    onSessionTaken() {
      playing = false;
      charge = null;
      cancelEating();
      grazing.update({});
      perks.update(null);
      input.clear();
      document.exitPointerLock?.();
      overlayEl.classList.remove('hidden');
      toast('this cow joined in another tab.', 3000);
    },
    onBoardUpdate() {
      renderBoard();
      renderHud();
    },
    onPointsUpdate() {
      renderHud();
      renderBoard();
    },
    toast,
  });

  const grazing = grazingUI(body => farm.report('graze', body), toast);
  const perks = createPerkCues({ scene, camera, snout, toast, world, travel });
  perks.connect({ graze: body => farm.report('graze', body), groundY: (x, z) => world.groundY(x, z) });

  // Moo chorus & cow reactions
  const chorus = [];
  function noteMoo(who) {
    const now = performance.now();
    if (chorus.length && now - chorus[chorus.length - 1].t > 2000) chorus.length = 0;
    chorus.push({ who, t: now });
    return new Set(chorus.map(m => m.who)).size;
  }

  function cowMoo(c, vol = 0.2) {
    const u = c.userData;
    u.mooTex ||= createLabelTexture('moo!', '#e8c25a');
    u.sprite.material.map = u.mooTex;
    u.mooT = 1.6;
    if (u.anim) cowBounce(c);
    playMoo(0.85 + Math.random() * 0.35, vol);
  }

  let lastMoo = 0;
  function moo() {
    if (performance.now() - lastMoo < 500) return;
    lastMoo = performance.now();
    if (player.thirdPerson && !reduceMotion.matches) cowBounce(avatar);
    const words = ['moo', 'mooo', 'MOO', 'moo?', 'mooooo'];
    toast(words[Math.floor(Math.random() * words.length)]);
    net.send({ t: 'moo' });
    noteMoo(net.selfId);
    farm.award('moo').then(d => {
      if (d?.awarded) toast(`moo chorus x${d.awarded / 2}! +${d.awarded}`, 1600);
    });
    playMoo(1, 0.35);

    let best = null;
    let bestDist = Infinity;
    for (const c of herd) {
      const d = c.position.distanceTo(player.pos);
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    if (best && bestDist < 35) {
      setTimeout(() => cowMoo(best, Math.max(0.05, 0.3 - bestDist / 140)), 600 + Math.random() * 700);
    }
  }

  function nearestFood() {
    let best = null;
    let bestDist = 2.8 + grazing.reach;
    for (let i = 0; i < bales.length; i++) {
      const b = bales[i];
      if (!b.visible || b.userData.eaten) continue;
      const d = Math.hypot(b.position.x - player.pos.x, b.position.z - player.pos.z);
      if (d < bestDist) {
        bestDist = d;
        best = b;
      }
    }
    for (const b of forage.values()) {
      if (!b.visible || b.userData.eaten) continue;
      const d = Math.hypot(b.position.x - player.pos.x, b.position.z - player.pos.z);
      if (d < bestDist) {
        bestDist = d;
        best = b;
      }
    }
    return best;
  }

  function tryEat() {
    if (charge || player.eating || grazing.blocked) return;
    const repairId = repairTarget(world, changes, player.pos, activeBales);
    if (repairId) {
      farm.award('repair', 'repaired.', { item: repairId });
      return;
    }
    const food = nearestFood();
    if (!food) {
      toast('get closer to hay or a forage patch.');
      return;
    }
    player.eating = food;
    player.eatT = 0;
    food.userData.eaten = 1;
    playCrunch();
  }

  // Multiplayer
  const net = createMultiplayer({
    roomName,
    scene,
    player,
    netStatusEl,
    makeCow,
    makeBison,
    getMyName: () => myName,
    isPlaying: () => playing,
    getRange: () => renderPipeline.range,
    animalY,
    isLunging: () => !!charge?.ready,
    travel,
    walkTo,
    cowMoo,
    noteMoo,
    toast,
    onPeersChange: renderBoard,
    onRemoteAction: () => farm.loadBoard(),
    coatOf,
    coatNow,
    setCowCoat,
    sparkleAt: cow => sparkles.at(cow),
    brush: brushState,
  });

  // Input & view controls
  viewSelectEl.value = renderPipeline.view;
  viewSelectEl.addEventListener('change', () => renderPipeline.setView(viewSelectEl.value, viewSelectEl));

  input = createInput({
    canvas: renderer.domElement,
    player,
    isTouch,
    grazing,
    isPlaying: () => playing,
    onMoo: () => player.animal === 'bison' ? startCharge() : moo(),
    onEat: tryEat,
    onToggleCamera() {
      player.thirdPerson = !player.thirdPerson;
      if (player.thirdPerson) chase = createBisonCamera(world);
      toast(player.thirdPerson ? 'third person' : 'first person', 1000);
    },
    onCycleView() {
      const names = Object.keys(VIEW_PRESETS);
      const next = names[(names.indexOf(renderPipeline.view) + 1) % names.length];
      renderPipeline.setView(next, viewSelectEl);
      toast('view distance: ' + next, 1500);
    },
  });

  // Join card
  const defaultName = 'cow-' + Math.random().toString(36).slice(2, 10);
  nameInputEl.value = myName || defaultName;
  nameInputEl.placeholder = defaultName;

  const animalSelect = document.getElementById('animal');
  animalSelect.value = localStorage.getItem('whimfarm-animal') === 'bison' ? 'bison' : 'cow';
  function updateAction() {
    const action = animalSelect.value === 'bison' ? 'charge' : 'moo';
    for (const el of document.querySelectorAll('.voice-action, #tmoo')) el.textContent = action;
  }
  updateAction();
  animalSelect.addEventListener('change', updateAction);
  const portrait = createPortrait(scene, camera, makeCow, makeBison);
  let chase;
  let avatar = null;
  let lastHit = 0;
  let charge = null;
  let nextCharge = 0;
  let chargeAim = null;
  function dryLunge(yaw) {
    const { x, z } = player.pos;
    if (!world.free(x, z)) return false;
    const tx = x - Math.sin(yaw) * CHARGE.length, tz = z - Math.cos(yaw) * CHARGE.length;
    const end = world.travel(x, z, tx, tz, COW_RADIUS, 0, closed, activeBales);
    return Math.hypot(end.x - tx, end.z - tz) < 1e-6;
  }
  async function startCharge() {
    if (!playing || performance.now() < knock.stunUntil || !farm.hasSession || player.eating || grazing.blocked || charge) return;
    const now = performance.now();
    if (now < nextCharge) return toast(`charge in ${Math.ceil((nextCharge - now) / 1000)}s`);
    if (!dryLunge(player.yaw)) return toast('charge needs a clear path on land');
    const run = charge = { yaw: player.yaw, left: 0, ready: false };
    try {
      const start = await farm.report('move', {});
      if (charge !== run || !start || start.home || !dryLunge(run.yaw)) return;
      playSnort(0.35);
      run.ready = true;
      run.left = CHARGE.length;
    } catch {
      toast('could not start charge');
    } finally {
      if (!run.ready && charge === run) charge = null;
    }
  }

  function join(gesture = true) {
    if (gesture) resumeAudio();
    myName = cleanName(nameInputEl.value) || defaultName;
    player.animal = animalSelect.value;
    localStorage.setItem('whimfarm-animal', player.animal);
    localStorage.setItem(NAME_KEY, myName);
    if (avatar) { scene.remove(avatar); disposeCow(avatar); avatar = null; }
    player.thirdPerson = false;
    const isBison = player.animal === 'bison';
    bisonSnout.visible = isBison;
    for (const part of snout.userData.muzzle) part.visible = !isBison;
    avatar = isBison ? makeBison(myName) : makeCow(myName);
    avatar.visible = avatar.userData.sprite.visible = false;
    avatar.traverse(o => { if (o.isMesh) o.userData.rank = -1; });
    if (!isBison && myCoatShown) setCowCoat(avatar, true);
    scene.add(avatar);
    charge = null;
    farm.ensureLocalRow(myName);

    farm
      .startSession()
      .then(() => farm.loadBoard())
      .catch(e => {
        console.warn('score server:', e);
        if (e.status === 403) {
          playing = false;
          input.clear();
          document.exitPointerLock?.();
          overlayEl.classList.remove('hidden');
          toast('that name belongs to another cow. pick another.', 3000);
        }
      });

    nameInputEl.blur();
    playing = true;
    overlayEl.classList.add('hidden');
    renderHud();
    renderBoard();
    if (gesture) input.requestLock();
    net.start();
  }

  document.getElementById('join').addEventListener('click', () => join());
  nameInputEl.addEventListener('keydown', e => {
    if (e.key === 'Enter') join();
  });

  renderHud();
  renderBoard();
  farm.loadBoard();
  setInterval(() => farm.loadBoard(), 10000);

  // Minimap
  const drawMinimap = createMinimap({
    canvas: minimapEl,
    world,
    phone,
    trail,
    onZoneChange(name) {
      if (playing) toast(name, 1500);
    },
  });

  // Pasture obstacle helpers
  const SAFE_SPOTS = [
    [brushState.x, brushState.z],
    [SPAWN.x, SPAWN.z],
  ];
  const onSafeGround = (x, z) => SAFE_SPOTS.some(([sx, sz]) => Math.hypot(x - sx, z - sz) < 7);
  // Ground a lunge can't reach into: the barn and its door, the brush, spawn and the sea cow memorial.
  const chargeSafe = (x, z) =>
    !world.dryAt(x, z) || onSafeGround(x, z) || inBarn(x, z, 2) || Math.hypot(x - BARN.x, z - BARN.z - BARN.d / 2) <= 4 ||
    Math.hypot(x - world.seaCow.x, z - world.seaCow.z) <= world.seaCow.r + 10;
  const randomPastureSpot = (margin = 6) =>
    new THREE.Vector3(
      (Math.random() * 2 - 1) * (FENCE - margin),
      0,
      (Math.random() * 2 - 1) * (FENCE - margin),
    );
  const inBarn = (x, z, pad) =>
    Math.abs(x - BARN.x) < BARN.w / 2 + pad && Math.abs(z - BARN.z) < BARN.d / 2 + pad;
  const nearBrush = (x, z, pad) =>
    Math.hypot(x - brushState.x, z - brushState.z) < brushState.r + pad ||
    Math.hypot(x - brushState.postX, z - brushState.z) < brushState.postR + pad;
  const isBlockedSpot = (x, z, pad) => inBarn(x, z, pad) || nearBrush(x, z, pad);

  // Simulation loop state & scratch vectors
  let lastFrameMs = performance.now();
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let motion = 0;
  let elapsedTime = 0;
  const fwd = new THREE.Vector3();
  const right = new THREE.Vector3();
  const stepVec = new THREE.Vector3();

  let lastMap = -Infinity;
  let lastHerdUp = -1e9;
  let lastReport = 0;
  let wasSwimming = false;
  let lastStormCheck = -Infinity;
  let lastStormAnchor = null;
  let lastBioX = Infinity;
  let lastBioZ = Infinity;
  let lastWeatherLabel = '';
  let herdAccum = 0;
  let lastGroundX = Infinity;
  let lastGroundZ = Infinity;
  let lastGroundY = 0;
  let immersion = 0;
  const swimY = t => -1.06 + (reduceMotion.matches ? 0 : .045 * Math.sin(t * 3.8));
  function animalY(x, z, t) {
    return world.dryAt(x, z) ? world.groundY(x, z) : swimY(t);
  }
  let lastPromptCheck = -Infinity;
  let lastPromptX = Infinity;
  let lastPromptZ = Infinity;
  let lastPromptOverlay = -1;
  let lastPromptShow = false;
  let lastTravelX = Infinity;
  let lastTravelZ = Infinity;
  let lastTravelBales = null;
  let lastTravelOverlay = -1;
  let cachedAllowed = { x: SPAWN.x, z: SPAWN.z };

  function frame(scheduleNext) {
    const now = performance.now();
    const rawDt = Math.max(0, (now - lastFrameMs) / 1000);
    lastFrameMs = now;
    const dt = Math.min(rawDt, 0.05);
    elapsedTime += rawDt;
    const t = elapsedTime;

    renderPipeline.adjustDetail(now);
    const range = renderPipeline.range;

    const anchor = stormAnchor ?? SPAWN;
    if (now - lastStormCheck >= 250 || anchor !== lastStormAnchor) {
      lastStormCheck = now;
      lastStormAnchor = anchor;
      storm = stormAt(world, serverNow(), stormScale, anchor);
    }

    const weatherLabel = storm
      ? ' · ' + storm.kind + (storm.stage === 'active' ? '' : ' ' + storm.stage)
      : '';
    const bxCell = Math.floor(player.pos.x * 0.5);
    const bzCell = Math.floor(player.pos.z * 0.5);
    if (bxCell !== lastBioX || bzCell !== lastBioZ || weatherLabel !== lastWeatherLabel) {
      lastBioX = bxCell;
      lastBioZ = bzCell;
      lastWeatherLabel = weatherLabel;
      const caption = world.biomeAt(player.pos.x, player.pos.z).name + weatherLabel;
      if (zoneNameEl.textContent !== caption) zoneNameEl.textContent = caption;
    }

    sand = updateWeather(storm, player.pos.x, player.pos.z, serverNow() / 1000, range, rawDt);

    const frameX = player.pos.x;
    const frameZ = player.pos.z;

    // Player movement
    let mx = 0;
    let mz = 0;
    const stunned = now < knock.stunUntil;
    if (playing && !player.eating && !stunned && !grazing.blocked) {
      if (input.keys.has('KeyW') || input.keys.has('ArrowUp')) mz += 1;
      if (input.keys.has('KeyS') || input.keys.has('ArrowDown')) mz -= 1;
      if (input.keys.has('KeyD') || input.keys.has('ArrowRight')) mx += 1;
      if (input.keys.has('KeyA') || input.keys.has('ArrowLeft')) mx -= 1;
      mx += input.move.x;
      mz -= input.move.y;
    }

    const mag = Math.min(1, Math.hypot(mx, mz));
    fwd.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
    right.set(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
    const swimming = !world.dryAt(frameX, frameZ);
    const slide = perks.b2.glide({
      player, world, dt, trotting: input.isTrotting, pace: pace(world, storm, frameX, frameZ),
      free: playing && !swimming && !player.eating && !stunned && !grazing.blocked,
      wantX: fwd.x * mz + right.x * mx, wantZ: fwd.z * mz + right.z * mx,
    });
    if (charge) {
      if (charge.ready) {
        const stride = Math.min(charge.left, 7 * Math.min(rawDt, 0.15));
        walkTo(player.pos, frameX - Math.sin(charge.yaw) * stride, frameZ - Math.cos(charge.yaw) * stride, COW_RADIUS, world);
        charge.left -= stride;
        if (charge.left <= 0 || Math.hypot(player.pos.x - frameX, player.pos.z - frameZ) < stride * 0.8) {
          charge.left = 0;
        }
      }
    } else if (slide) {
      walkTo(player.pos, frameX + slide.x, frameZ + slide.z, COW_RADIUS);
      if (Math.hypot(player.pos.x - frameX - slide.x, player.pos.z - frameZ - slide.z) > 1e-6) perks.b2.blocked();
    } else if (mag > 0.05) {
      const speed = (perks.b2.burst(now) ?? (input.isTrotting ? 7 : 3.6)) * mag * pace(world, storm, frameX, frameZ) * (swimming ? SWIM_PACE : 1);
      fwd.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
      right.set(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
      stepVec
        .copy(fwd)
        .multiplyScalar(mz)
        .addScaledVector(right, mx)
        .normalize()
        .multiplyScalar(speed * dt);
      walkTo(player.pos, frameX + stepVec.x, frameZ + stepVec.z, COW_RADIUS);
    }

    const walkedX = player.pos.x;
    const walkedZ = player.pos.z;
    const nearPasture = Math.hypot(player.pos.x, player.pos.z) <= range + FENCE + 16;

    if (Math.hypot(player.pos.x - world.seaCow.x, player.pos.z - world.seaCow.z) < world.seaCow.r + 12) {
      pushOffSeaCow(player.pos, COW_RADIUS, now / 1000, world);
    }
    if (nearPasture) {
      for (const c of herd) {
        const dx = player.pos.x - c.position.x;
        const dz = player.pos.z - c.position.z;
        const d = Math.hypot(dx, dz);
        if (d < 1.6 && d > 0.001) {
          if (player.animal === 'bison') {
            walkTo(c.position, c.position.x - (dx / d) * (2.8 - d), c.position.z - (dz / d) * (2.8 - d), 1.2);
          } else {
            player.pos.x += (dx / d) * (1.6 - d);
            player.pos.z += (dz / d) * (1.6 - d);
          }
        }
      }
    }

    // Eating animation & completion
    let dip = 0;
    if (player.eating) {
      const b = player.eating;
      player.eatT += dt;
      const k = Math.min(1, player.eatT / 1.3);
      dip = Math.sin(k * Math.PI) * 0.35 + Math.sin(player.eatT * 18) * 0.03;
      b.scale.setScalar(Math.max(0.05, 1 - k));
      if (!b.userData.zone) {
        b.position.y = 0.75 * b.scale.x;
        hayProps.markDirty();
      }
      if (k >= 1) {
        b.visible = false;
        b.userData.respawn = 20;
        player.eating = null;
        if (!b.userData.zone) hayProps.markDirty();
        if (b.userData.zone) {
          farm.award('forage', b.userData.name, { zone: b.userData.zone });
        } else {
          const msg = (hayCount + 1) % 10 === 0 ? hayCount + 1 + ' bales!' : 'nom.';
          farm.award('hay', msg, { bale: bales.indexOf(b), yaw: player.yaw }).then(d => {
            if (d?.awarded) {
              hayCount++;
              localStorage.setItem(HAY_KEY, String(hayCount));
              renderHud();
            }
          });
        }
        net.send({ t: 'eat' });
      }
    }

    // Interaction prompt (eat / repair)
    const canPrompt = playing && !grazing.blocked && !player.eating;
    if (!canPrompt) {
      if (lastPromptShow) {
        lastPromptShow = false;
        promptEl.classList.remove('show');
      }
    } else if (
      now - lastPromptCheck >= 80 ||
      Math.abs(player.pos.x - lastPromptX) > 0.1 ||
      Math.abs(player.pos.z - lastPromptZ) > 0.1 ||
      overlayVersion !== lastPromptOverlay
    ) {
      lastPromptCheck = now;
      lastPromptX = player.pos.x;
      lastPromptZ = player.pos.z;
      lastPromptOverlay = overlayVersion;
      const repair = repairTarget(world, changes, player.pos, activeBales);
      const near = repair || nearestFood();
      const doing = repair ? 'repair' : near ? 'eat ' + (near.userData.name || 'hay') : '';
      if (doing && promptEl.dataset.doing !== doing) {
        promptEl.dataset.doing = doing;
        promptEl.innerHTML = (isTouch ? 'tap eat · ' : '<kbd>E</kbd>') + escapeHtml(doing);
      }
      const show = !!near;
      if (show !== lastPromptShow) {
        lastPromptShow = show;
        promptEl.classList.toggle('show', show);
      }
    }

    const travelled = Math.hypot(walkedX - frameX, walkedZ - frameZ);
    motion += (Math.min(1, travelled / Math.max(dt * 3.6, 0.001)) - motion) * -Math.expm1(-13 * dt);
    player.bob += travelled * 2.45;
    const sway = reduceMotion.matches ? 0 : motion;
    const bob = Math.sin(player.bob) * sway;
    if (reduceMotion.matches) dip *= 0.2;
    camera.rotation.set(player.pitch - dip, player.yaw, Math.sin(player.bob * 0.5) * 0.007 * sway);
    snout.position.y = -0.5 + bob * 0.011 + (reduceMotion.matches ? 0 : 0.003 * Math.sin(t * 2.5));
    perks.tick({ player, forage, now, t, playing, reduced: reduceMotion.matches });
    // Only a grant seen while playing puffs; the first coat after a join or reload just shows.
    if (myCoat) {
      if (myCoatAt !== null && myCoat.at > myCoatAt && myCoat.until > coatNow()) sparkles.self();
      myCoatAt = myCoat.at;
    }
    const myBrushed = !!myCoat && myCoat.until > coatNow();
    if (myBrushed !== myCoatShown) {
      setSnoutCoat(snout, myBrushed);
      if (avatar && player.animal === 'cow') setCowCoat(avatar, myBrushed);
      myCoatShown = myBrushed;
    }

    // NPC pasture herd (throttled when far outside the pasture)
    herdAccum += dt;
    const stepHerd = nearPasture || herdAccum >= 0.2;
    const hdt = nearPasture ? dt : herdAccum;
    if (stepHerd) herdAccum = 0;

    for (const c of herd) {
      if (c.visible !== nearPasture) c.visible = nearPasture;
      if (!stepHerd) continue;
      const u = c.userData;
      if (u.mooT > 0 && (u.mooT -= hdt) <= 0) u.sprite.material.map = u.nameTex;
      if (nearPasture) u.tail.rotation.z = Math.sin(t * 2 + u.phase) * 0.3;

      if (!u.target) {
        if ((u.wait -= hdt) <= 0) {
          do u.target = randomPastureSpot();
          while (isBlockedSpot(u.target.x, u.target.z, 2.5));
          u.chk = null;
        }
        if (nearPasture) u.head.position.y = 1.35 + Math.sin(t * 1.5 + u.phase) * 0.05;
        if (nearPasture && Math.random() < hdt * 0.02) cowMoo(c, 0.06);
        continue;
      }

      const dx = u.target.x - c.position.x;
      const dz = u.target.z - c.position.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.5) {
        u.target = null;
        u.chk = null;
        u.wait = 3 + Math.random() * 8;
        continue;
      }

      // Unstick if pinned for >2.5s without advancing 0.5m
      if (!u.chk) {
        u.chk = { x: c.position.x, z: c.position.z, t };
      } else if (Math.hypot(c.position.x - u.chk.x, c.position.z - u.chk.z) > 0.5) {
        u.chk = { x: c.position.x, z: c.position.z, t };
      } else if (t - u.chk.t > 2.5) {
        const back = c.rotation.y + Math.PI + (Math.random() - 0.5) * 1.2;
        let tgt = null;
        for (let i = 0; i < 20 && !tgt; i++) {
          const dist = 6 + Math.random() * 8;
          const x = c.position.x + Math.sin(back) * dist;
          const z = c.position.z + Math.cos(back) * dist;
          const lim = FENCE - 6;
          if (Math.abs(x) < lim && Math.abs(z) < lim && !isBlockedSpot(x, z, 2.5)) {
            tgt = new THREE.Vector3(x, 0, z);
          }
        }
        if (!tgt) {
          do tgt = randomPastureSpot();
          while (isBlockedSpot(tgt.x, tgt.z, 2.5));
        }
        u.target = tgt;
        walkTo(c.position, c.position.x + Math.sin(back) * 0.3, c.position.z + Math.cos(back) * 0.3, 1.2);
        u.chk = { x: c.position.x, z: c.position.z, t };
        continue;
      }

      const want = Math.atan2(dx, dz);
      let diff = want - c.rotation.y;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      c.rotation.y += diff * Math.min(1, hdt * 2);
      walkTo(
        c.position,
        c.position.x + Math.sin(c.rotation.y) * u.speed * hdt,
        c.position.z + Math.cos(c.rotation.y) * u.speed * hdt,
        1.2,
      );

      if (nearPasture) {
        const pdx = c.position.x - player.pos.x;
        const pdz = c.position.z - player.pos.z;
        const pd = Math.hypot(pdx, pdz);
        if (pd < 1.6 && pd > 0.001) {
          walkTo(
            c.position,
            c.position.x + (pdx / pd) * (1.6 - pd),
            c.position.z + (pdz / pd) * (1.6 - pd),
            1.2,
          );
        }
        u.head.position.y = 1.55;
        c.position.y = world.groundY(c.position.x, c.position.z);
        if (storm?.stage === 'warning' && t >= (u.alertAt ?? 0)) {
          cowBounce(c);
          u.alertAt = t + 1.4 + Math.random();
        }
      }
    }

    // Calves
    if (calves.size) {
      const sn = serverNow();
      const bseg = bisonSeg(sn);
      const bpos = bseg && segAt(bseg, sn);
      for (const m of calves.values()) {
        const u = m.userData;
        const c = u.calf;
        const calfAnchor = c.mom ?? c;
        if (Math.hypot(calfAnchor.x - player.pos.x, calfAnchor.z - player.pos.z) > range + 16) {
          m.visible = false;
          continue;
        }
        const target = calfAt(c, sn, bpos, world, closed, activeBales);
        if (!m.visible) {
          m.position.set(target.x, 0, target.z);
          m.visible = true;
        }
        const ox = m.position.x;
        const oz = m.position.z;
        const k = Math.min(1, dt * 4);
        walkTo(m.position, ox + (target.x - ox) * k, oz + (target.z - oz) * k, CALF_RADIUS, world);
        const dx = m.position.x - ox;
        const dz = m.position.z - oz;
        const d = Math.hypot(dx, dz);
        const speed = d / Math.max(dt, 1e-3);
        if (d > 1e-3) {
          let diff = Math.atan2(dx, dz) - m.rotation.y;
          diff = Math.atan2(Math.sin(diff), Math.cos(diff));
          m.rotation.y += diff * Math.min(1, dt * 6);
        }
        m.position.y = world.groundY(m.position.x, m.position.z);
        u.head.position.y = speed > 0.2 ? 1.55 : 1.3 + Math.sin(t * 1.5 + (c.born % 7)) * 0.05;
        u.tail.rotation.z = Math.sin(t * 4 + (c.born % 5)) * 0.4;
        tickCow(m);
      }
    }

    // BISON1
    const bs = bisonSeg(serverNow());
    if (bs) {
      const bm = bison.model;
      const u = bm.userData;
      const sn = serverNow();
      const p = segAt(bs, sn);
      if (!bm.visible || bs.mode === 'charge') {
        bison.x = p.x;
        bison.z = p.z;
      } else {
        const k = Math.min(1, dt * 8);
        const slide = world.swimmer.travel(
          bison.x,
          bison.z,
          bison.x + (p.x - bison.x) * k,
          bison.z + (p.z - bison.z) * k,
          BISON_R,
          0,
          closed,
        );
        bison.x = slide.x;
        bison.z = slide.z;
      }
      p.x = bison.x;
      p.z = bison.z;
      bm.visible = true;
      bm.position.set(p.x, 0, p.z);

      let diff = Math.atan2(bs.dx, bs.dz) - bm.rotation.y;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      bm.rotation.y += diff * Math.min(1, dt * (bs.mode === 'snort' ? 8 : 3));

      const charging = bs.mode === 'charge';
      bm.position.y = animalY(p.x, p.z, t);

      lane.visible = bs.mode === 'snort' && !!bs.charge;
      if (lane.visible) updateChargeLane(bs.charge, t);

      if (bs.mode === 'snort') {
        tickBison(bm, 1.02, Math.sin(t * 16) * 0.12, 0.18);
        u.sprite.material.map = u.snortTex;
        if (bison.snorted !== bs.t0) {
          bison.snorted = bs.t0;
          const d = Math.hypot(p.x - player.pos.x, p.z - player.pos.z);
          if (d < 35) playSnort(Math.max(0.05, 0.35 - d / 120));
          if (bs.target === myName && playing) {
            toast(
              isTouch ? 'BISON1 is snorting at you. trot!' : 'BISON1 is snorting at you. trot! (shift)',
              1500,
            );
          }
        }
      } else {
        tickBison(bm, charging ? 0.95 : bm.position.y < 0 ? 1.55 : 1.15, 0, charging ? 0.26 : 0);
        u.sprite.material.map = u.nameTex;
      }

      // Charge hit knockback & stun (cancels any active bite cleanly)
      if (
        playing && player.animal === 'cow' &&
        charging &&
        sn < bs.t1 &&
        bison.hitCharge !== bs.t0 &&
        !stunned &&
        world.dryAt(player.pos.x, player.pos.z) && !onSafeGround(player.pos.x, player.pos.z)
      ) {
        const dx = player.pos.x - p.x;
        const dz = player.pos.z - p.z;
        const d = Math.hypot(dx, dz);
        if (d < BISON_R + 0.8) {
          bison.hitCharge = bs.t0;
          const side = dx * bs.dz - dz * bs.dx >= 0 ? 1 : -1;
          knock.vx = (bs.dx + bs.dz * side * 0.8) * 9;
          knock.vz = (bs.dz - bs.dx * side * 0.8) * 9;
          knock.until = now + 400;
          knock.stunUntil = now + 2000;
          cancelEating();
          input.clear();
          playBonk();
          toast('bonked by BISON1', 2000);
        }
      }

      // Solid body separation
      const pdx = player.pos.x - p.x;
      const pdz = player.pos.z - p.z;
      const pd = Math.hypot(pdx, pdz);
      if (pd < BISON_R + 0.8 && pd > 0.001) {
        player.pos.x += (pdx / pd) * (BISON_R + 0.8 - pd);
        player.pos.z += (pdz / pd) * (BISON_R + 0.8 - pd);
      }
      for (const c of herd) {
        const cx = c.position.x - p.x;
        const cz = c.position.z - p.z;
        const cd = Math.hypot(cx, cz);
        if (cd < BISON_R + 1.2 && cd > 0.001) {
          walkTo(
            c.position,
            c.position.x + (cx / cd) * (BISON_R + 1.2 - cd),
            c.position.z + (cz / cd) * (BISON_R + 1.2 - cd),
            1.2,
          );
        }
      }
    }

    if (now < knock.until) {
      player.pos.x += knock.vx * dt;
      player.pos.z += knock.vz * dt;
    }
    if (stunned) {
      if (!reduceMotion.matches) camera.rotation.z += Math.sin(t * 9) * 0.04;
    }

    pastureGroup.visible = nearPasture;
    setCowView(playing ? player.pos.x : -16, playing ? player.pos.z : 0, range);
    if (nearPasture) syncHerdInstances();
    net.tick(dt, t);
    sparkles.tick();

    // Resolve final player position against world collision
    let allowed;
    if (
      mag <= 0.05 &&
      now >= knock.until &&
      walkedX === player.pos.x &&
      walkedZ === player.pos.z &&
      player.pos.x === lastTravelX &&
      player.pos.z === lastTravelZ &&
      activeBales === lastTravelBales &&
      overlayVersion === lastTravelOverlay
    ) {
      allowed = cachedAllowed;
    } else {
      allowed = travel(walkedX, walkedZ, player.pos.x, player.pos.z);
      lastTravelX = allowed.x;
      lastTravelZ = allowed.z;
      lastTravelBales = activeBales;
      lastTravelOverlay = overlayVersion;
      cachedAllowed = allowed;
    }
    player.pos.set(allowed.x, 0, allowed.z);

    const inWater = !world.dryAt(allowed.x, allowed.z);
    if (inWater) charge = null;
    grazing.breath(serverNow(), inWater);
    chargeAim = null;
    if (playing && player.animal === 'bison' && !charge && now >= nextCharge && now >= knock.stunUntil && !player.eating && dryLunge(player.yaw)) {
      const others = [...net.peers.values(), ...net.players.values()];
      chargeAim = { x: player.pos.x, z: player.pos.z, yaw: player.yaw };
      chargeAim.targets = chargeTargets(chargeAim.x, chargeAim.z, chargeAim.yaw, others, chargeSafe);
    }
    updateChargeAim(chargeAim, chargeAim?.targets);

    if (charge?.ready && charge.left <= 0) {
      charge = null;
      lastReport = now;
      nextCharge = now + 1500;
      farm.award('charge').then(d => {
        if (!d?.hit) return toast('no points taken');
        nextCharge = performance.now() + CHARGE.cooldownMs;
        toast(`bumped ${(d.hits ?? [d.hit]).map(h => h.name).join(', ')} +${d.awarded}`);
        farm.loadBoard();
      });
    }

    // Cow brush interaction & spin animation
    if (nearPasture) {
      const bx = brushState.x - player.pos.x;
      const bz = brushState.z - player.pos.z;
      const bd = Math.hypot(bx, bz);
      const facing = (-Math.sin(player.yaw) * bx - Math.cos(player.yaw) * bz) / Math.max(bd, 0.001) > 0.8;
      const touching = playing && (bd < 2.2 || (bd < 3.2 && facing));
      if (touching && !brushState.touching && t - brushState.lastTouch > 2.5) {
        brushedCount += 1;
        localStorage.setItem(BRUSH_KEY, String(brushedCount));
        freshUntil = now + 20000;
        renderHud();
        playBrush();
        net.send({ t: 'brush' });
        if (now - lastBrushPts > 20000) {
          lastBrushPts = now;
          farm.award('brush', 'ahh. freshly brushed.');
        } else {
          toast('ahh. freshly brushed', 1600);
        }
      }
      if (touching) brushState.lastTouch = t;
      brushState.touching = touching;
      const targetSpin = t - brushState.lastTouch < 1.5 ? 9 : 0;
      brushState.spin += (targetSpin - brushState.spin) * Math.min(1, dt * (targetSpin ? 3 : 0.8));
      brushGroup.rotation.y += brushState.spin * dt;
      brushRoll.position.x = touching ? Math.sin(t * 40) * 0.015 : 0;
    }
    if (freshUntil && now > freshUntil) {
      freshUntil = 0;
      renderHud();
    }

    hayProps.syncInstances();

    if (allowed.x !== lastGroundX || allowed.z !== lastGroundZ) {
      lastGroundX = allowed.x;
      lastGroundZ = allowed.z;
      lastGroundY = world.groundY(allowed.x, allowed.z);
      grazing.position(allowed.x, allowed.z);
    }
    immersion += ((inWater ? 1 : 0) - immersion) * (1 - Math.exp(-dt * 12));
    const surface = lastGroundY + immersion * swimY(t);
    camera.position.set(
      allowed.x,
      surface + EYE_HEIGHT + immersion * .22 - dip * .6 + bob * .032,
      allowed.z,
    );

    const preview = portrait(playing ? null : animalSelect.value, t, reduceMotion.matches);
    snout.visible = playing && !player.thirdPerson;
    if (avatar) avatar.visible = playing && player.thirdPerson;
    if (avatar?.visible) {
      avatar.position.set(allowed.x, surface, allowed.z);
      avatar.rotation.y = (charge?.yaw ?? player.yaw) + Math.PI;
      if (player.animal === 'bison') {
        tickBison(avatar, inWater ? 1.55 : charge ? 0.95 : 1.15, 0, inWater ? 0 : dip + (charge ? 0.3 : 0));
      } else {
        avatar.userData.head.position.y = inWater ? 1.72 : 1.55 - dip * 1.6;
        avatar.userData.tail.rotation.z = Math.sin(t * 2.1) * 0.35;
        tickCow(avatar);
      }
      avatar.updateMatrixWorld();
      chase(camera, avatar, player.yaw, player.pitch, dt);
    }

    syncContacts(preview?.position ?? player.pos, calves, net.peers, preview ?? avatar, bales, perks.goose, net.players, t);

    // Minimap & trail updates (5 Hz)
    if (now - lastMap >= 200) {
      lastMap = now;
      drawMinimap({
        player,
        forage,
        calves,
        storm,
        sand,
        changes,
        closed,
        overlayVersion,
        now,
        chargeAim,
      });
      if (playing) {
        const text = trail.update(player.pos, closed, activeBales);
        if (text !== trailText) {
          trailText = text;
          renderHud();
        }
      }
    }

    // Multiplayer & server position sync
    if (now - net.lastPush > 100) {
      net.lastPush = now;
      net.pushState();
    }

    const bisonNear = bison.seg && Math.hypot(bison.x - player.pos.x, bison.z - player.pos.z) < 25;
    if (playing && !charge && farm.hasSession && (inWater !== wasSwimming || now - lastReport > (bisonNear ? 500 : 1000))) {
      wasSwimming = inWater;
      lastReport = now;
      farm.report('move').catch(e => {
        if (e.status === 404) {
          farm.resetSession();
          farm.startSession().catch(() => {});
        }
      });
    }

    // Whole herd at the brush (+10, once per minute, may spawn a calf)
    if (playing && net.peers.size >= 1 && now - lastHerdUp > 60000) {
      const near = (x, z) => Math.hypot(x - brushState.x, z - brushState.z) < 6;
      if (near(player.pos.x, player.pos.z) && [...net.peers.values()].every(p => near(p.x, p.z))) {
        lastHerdUp = now;
        farm.award('herd', 'herd up at the brush!').then(d => {
          if (d?.calf) {
            syncCalves([d.calf, ...calfList]);
            toast(`${d.calf.name} is born to ${d.calf.dam}!`, 4000);
          }
        });
      }
    }

    // Water & sea cow animation
    tickWater(t);
    const seaCowNear =
      Math.hypot(allowed.x - world.seaCow.x, allowed.z - world.seaCow.z) < range + world.seaCow.r + 16;
    seaCow.visible = seaCowNear;
    if (seaCowNear) seaCow.userData.update(now / 1000, t);

    // Frustum update, chunk streaming, and budgeted WebGL2 render
    const frustum = renderPipeline.updateFrustum({
      brushGroup,
      brushState,
      bisonModel: bison.model,
      lane,
      seaCow,
      herd,
      calves,
      peers: net.peers,
      eating: player.eating,
    });
    const chunkCount = streamChunks(
      camera.position.x,
      camera.position.z,
      range,
      renderPipeline.detail,
      changes,
      closed,
      overlayVersion,
      frustum,
      camera.rotation.y,
      camera.rotation.x,
      activeBurn,
    );
    renderPipeline.setChunks(chunkCount);
    renderPipeline.drawBudgeted();

    scheduleNext();
  }

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  window.cow1 = {
    coatWarmup,
    backend,
    get diagnostics() {
      return renderPipeline.diagnostics();
    },
    trail,
    player,
    bales,
    forage,
    herd,
    calves,
    brush: brushState,
    net,
    board: () => farm.board,
    bison,
    perks,
    knock,
    serverNow,
    world,
    get storm() {
      return storm;
    },
  };
  console.info('whim.farm renderer: ' + backend);

  if (location.hash === '#play') {
    join(false);
    addEventListener('pointerdown', resumeAudio, { once: true });
    addEventListener('keydown', resumeAudio, { once: true });
    toast(isTouch ? 'stick to walk · drag to look' : 'wasd to walk · click to look', 3500);
  }
  createFrameLoop(frame).start();
}

boot();
