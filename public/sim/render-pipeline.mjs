import * as THREE from 'three';

const VIEW_KEY = 'whimfarm-view';
export const VIEW_PRESETS = { auto: 1, near: 0.65, normal: 1, far: 1.6 };

export function createRenderPipeline({ renderer, backend, scene, camera, sky, compactSky, snout, phone }) {
  const savedView = localStorage.getItem(VIEW_KEY);
  let view = VIEW_PRESETS[savedView] ? savedView : 'auto';

  const capFor = scale =>
    Object.freeze({
      calls: Math.round((phone ? 260 : 400) * scale * scale),
      triangles: Math.round((phone ? 600000 : 1200000) * scale * scale),
      distance: Math.round((phone ? 150 : 240) * scale),
    });

  let cap = capFor(VIEW_PRESETS[view]);
  let detail = 2;
  let range = cap.distance;
  let fps = 60;
  let calls = 0;
  let triangles = 0;
  let chunks = 0;

  let sampleTime = performance.now();
  let sampleFrames = 0;
  let goodSamples = 0;
  let slowSamples = 0;

  function setDetail(next) {
    detail = next;
    goodSamples = 0;
    slowSamples = 0;
    range = Math.round(cap.distance * [0.8, 0.9, 1][detail]);
    renderer.setPixelRatio(Math.min(devicePixelRatio, phone ? 1 : 1.5) * [0.64, 0.82, 1][detail]);
    updateProjection();
  }

  // Leave headroom for the tower on short views without streaming more terrain.
  function updateProjection() {
    camera.far = Math.max(160, range);
    camera.updateProjectionMatrix();
  }
  updateProjection();

  function setView(next, selectEl) {
    view = next;
    localStorage.setItem(VIEW_KEY, view);
    cap = capFor(VIEW_PRESETS[view]);
    if (selectEl) selectEl.value = view;
    setDetail(2);
  }

  function adjustDetail(now) {
    sampleFrames++;
    if (now - sampleTime < 1100) return;
    fps = (sampleFrames * 1000) / (now - sampleTime);
    sampleTime = now;
    sampleFrames = 0;
    goodSamples = fps > 52 ? goodSamples + 1 : 0;
    slowSamples = fps < 29 ? slowSamples + 1 : 0;
    const next =
      view !== 'auto'
        ? 2
        : slowSamples >= 3
          ? Math.max(0, detail - 1)
          : goodSamples >= 5
            ? Math.min(2, detail + 1)
            : detail;
    if (next === detail || document.hidden) return;
    setDetail(next);
  }

  // Reusable scratch objects to keep render frames allocation-free
  const frustum = new THREE.Frustum();
  const projection = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const cameraWorld = new THREE.Vector3();
  const visibleDraws = [];
  const skipped = [];
  const walkStack = [];
  const drawPool = [];
  let sceneInitialized = false;

  function updateFrustum(dynamicRefs) {
    const ox = -Math.round(camera.position.x / 256) * 256;
    const oz = -Math.round(camera.position.z / 256) * 256;
    if (!sceneInitialized || scene.position.x !== ox || scene.position.z !== oz) {
      sceneInitialized = true;
      scene.position.set(ox, 0, oz);
      scene.updateMatrix();
      scene.matrixWorld.copy(scene.matrix);
      for (let i = 0; i < scene.children.length; i++) {
        scene.children[i].updateMatrixWorld(true);
      }
    } else {
      camera.updateMatrixWorld();
      const { brushGroup, brushState, bisonModel, lane, seaCow, herd, calves, peers, eating } =
        dynamicRefs;
      if (brushGroup.visible && (brushState.spin > 0 || brushState.touching)) {
        brushGroup.updateMatrixWorld();
      }
      if (bisonModel.visible) bisonModel.updateMatrixWorld();
      if (lane.visible) lane.updateMatrixWorld();
      if (seaCow.visible) seaCow.updateMatrixWorld();
      for (let i = 0; i < herd.length; i++) {
        if (herd[i].visible) herd[i].updateMatrixWorld();
      }
      for (const c of calves.values()) {
        if (c.visible) c.updateMatrixWorld();
      }
      for (const p of peers.values()) {
        if (p.cow.visible) p.cow.updateMatrixWorld();
      }
      if (eating && eating.userData.zone) eating.updateMatrixWorld();
    }

    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    cameraWorld.setFromMatrixPosition(camera.matrixWorld);
    frustum.setFromProjectionMatrix(
      projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      camera.coordinateSystem,
    );
    return frustum;
  }

  const refinedSky = sky.geometry, refinedMaterial = sky.material;
  const extraSkyTriangles = (refinedSky.index.count - compactSky.geometry.index.count) / 3;

  function drawBudgeted() {
    sky.geometry = refinedSky;
    sky.material = refinedMaterial;
    let skyDraw;
    visibleDraws.length = 0;
    skipped.length = 0;
    walkStack.length = 0;
    walkStack.push(scene);

    let totalCalls = 0;
    let totalTris = 0;
    let poolIdx = 0;

    while (walkStack.length) {
      const o = walkStack.pop();
      if (!o.visible) continue;
      if (o.isLOD) o.update(camera);
      const ch = o.children;
      for (let i = ch.length - 1; i >= 0; i--) walkStack.push(ch[i]);
      if (!o.isMesh && !o.isSprite) continue;

      let d = 0;
      if (o !== sky && o.parent !== snout) {
        if (o.isSprite) {
          sphere.center.setFromMatrixPosition(o.matrixWorld);
          sphere.radius = 0.75 * o.matrixWorld.getMaxScaleOnAxis();
        } else {
          const owner = o.isInstancedMesh ? o : o.geometry;
          if (!owner.boundingSphere) owner.computeBoundingSphere();
          sphere.copy(owner.boundingSphere).applyMatrix4(o.matrixWorld);
        }
        d = Math.max(0, cameraWorld.distanceTo(sphere.center) - sphere.radius);
        if (d > range) {
          skipped.push(o);
          continue;
        }
        if (o.frustumCulled && !frustum.intersectsSphere(sphere)) continue;
      }

      const geo = o.geometry;
      const mat0 = o.material;
      let n = 0;
      let cost = 0;
      if (!Array.isArray(mat0)) {
        if (mat0?.visible) {
          const passes = mat0.transparent && mat0.side === THREE.DoubleSide && !mat0.forceSinglePass ? 2 : 1;
          const count = o.isSprite
            ? 2
            : Math.min(geo.drawRange.count, geo.index?.count ?? geo.attributes.position.count) / 3;
          const instances = o.isInstancedMesh
            ? o.count
            : geo.isInstancedBufferGeometry
              ? geo.instanceCount
              : 1;
          n = passes;
          cost = passes * count * instances;
        }
      } else {
        for (let j = 0; j < geo.groups.length; j++) {
          const group = geo.groups[j];
          const m = mat0[group.materialIndex ?? 0];
          if (!m?.visible) continue;
          const passes = m.transparent && m.side === THREE.DoubleSide && !m.forceSinglePass ? 2 : 1;
          const instances = o.isInstancedMesh
            ? o.count
            : geo.isInstancedBufferGeometry
              ? geo.instanceCount
              : 1;
          n += passes;
          cost += passes * (group.count / 3) * instances;
        }
      }

      totalCalls += n;
      totalTris += cost;

      let entry = drawPool[poolIdx++];
      if (!entry) entry = drawPool[poolIdx - 1] = { o: null, rank: 0, d: 0, n: 0, cost: 0 };
      entry.o = o;
      entry.rank = o === sky || o.parent === snout ? -1 : (o.userData.rank ?? 2);
      entry.d = d;
      entry.n = n;
      entry.cost = cost;
      visibleDraws.push(entry);
      if (o === sky) skyDraw = entry;
    }

    // Refine the dome only out of spare triangles. Under pressure use the
    // original mesh and exact per-pixel light before ranking foreground draws.
    if (skyDraw && totalTris > cap.triangles) {
      sky.geometry = compactSky.geometry;
      sky.material = compactSky.material;
      skyDraw.cost -= extraSkyTriangles;
      totalTris -= extraSkyTriangles;
    }

    if (totalCalls > cap.calls || totalTris > cap.triangles) {
      visibleDraws.sort((a, b) => a.rank - b.rank || a.d - b.d);
      let usedCalls = 0;
      let usedTris = 0;
      for (let i = 0; i < visibleDraws.length; i++) {
        const e = visibleDraws[i];
        if (usedCalls + e.n > cap.calls || usedTris + e.cost > cap.triangles) {
          skipped.push(e.o);
        } else {
          usedCalls += e.n;
          usedTris += e.cost;
        }
      }
    }

    for (let i = 0; i < skipped.length; i++) skipped[i].visible = false;
    try {
      renderer.info.reset();
      renderer.render(scene, camera);
      calls = renderer.info.render.drawCalls ?? renderer.info.render.calls;
      triangles = renderer.info.render.triangles;
    } finally {
      for (let i = 0; i < skipped.length; i++) skipped[i].visible = true;
    }
  }

  return {
    get view() {
      return view;
    },
    get range() {
      return range;
    },
    get detail() {
      return detail;
    },
    setChunks(count) {
      chunks = count;
    },
    setView,
    adjustDetail,
    updateFrustum,
    drawBudgeted,
    diagnostics() {
      return Object.freeze({ backend, fps, calls, triangles, cap, detail, distance: range, chunks });
    },
  };
}

// Hidden tabs (including headless browsers) pause requestAnimationFrame and throttle page timers,
// so fall back to a tiny Web Worker timer while hidden.
export function createFrameLoop(onFrame) {
  let frameGen = 0;
  let frameQueued = false;
  let ticker = null;
  let tickRun = null;

  function scheduleNext() {
    if (frameQueued) return;
    frameQueued = true;
    const gen = frameGen;
    const run = () => {
      if (gen !== frameGen) return;
      frameQueued = false;
      onFrame(scheduleNext);
    };

    if (!document.hidden) {
      requestAnimationFrame(run);
      return;
    }
    if (ticker === null) {
      try {
        const blob = new Blob(['onmessage = () => setTimeout(() => postMessage(0), 33)'], {
          type: 'text/javascript',
        });
        ticker = new Worker(URL.createObjectURL(blob));
        ticker.onmessage = () => {
          const fn = tickRun;
          tickRun = null;
          fn?.();
        };
      } catch {
        ticker = false;
      }
    }
    if (ticker) {
      tickRun = run;
      ticker.postMessage(0);
    } else {
      setTimeout(run, 33);
    }
  }

  document.addEventListener('visibilitychange', () => {
    frameGen++;
    frameQueued = false;
    scheduleNext();
  });

  return {
    start() {
      onFrame(scheduleNext);
    },
  };
}
