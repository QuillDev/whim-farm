import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import { calfAt } from "../lib/calves.mjs";
import { BARN, EDGE, FENCE, SPAWN, fences, worldFor } from "../lib/world.mjs";

process.env.WHIM_FARM_DB = join(mkdtempSync(join(tmpdir(), "whim-farm-")), "test.db");
const { POST: session } = await import("../app/api/session/route.ts");
const { POST: move } = await import("../app/api/move/route.ts");
const { POST: points } = await import("../app/api/points/route.ts");
const { GET: board } = await import("../app/api/board/route.ts");

mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 10, 20) });
const tick = (ms: number) => mock.timers.tick(ms);

const post = async (route: (r: Request) => Promise<Response>, body: unknown) => {
  const res = await route(new Request("http://farm/api", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
};
const boardOf = async (room: string) =>
  (await (await board(new Request(`http://farm/api/board?room=${room}`))).json()).board;

const BRUSH = { x: -21, z: -17.5 };
type Bale = { x: number; z: number; in: number };

// a cow played the way the page plays her: every request numbered, trotting, saying where she is every second.
// a laggy cow trots flat out and her reports get held up, then arrive three at a time.
async function cow(name: string, room: string, key = "", { speed = 5, lag = false } = {}) {
  const s = (await post(session, { name, room, key })).body;
  const c = {
    session: s.session as string,
    key: s.key as string,
    seq: 0,
    x: s.x as number,
    z: s.z as number,
    bales: s.bales as Bale[],
    forage: s.forage as (Bale & { zone: string })[],
    world: worldFor(room),
    // walk the generated world's paths to a spot, the way a player steers round water
    async travelTo(x: number, z: number) {
      const path = c.world.route(c.x, c.z, x, z);
      assert.ok(path, `no way from ${c.x},${c.z} to ${x},${z}`);
      for (const p of path.slice(1, -1)) await c.walkTo(p.x, p.z);
      await c.walkTo(x, z);
    },
    async walkTo(x: number, z: number) {
      const held: object[] = [];
      for (;;) {
        const d = Math.hypot(x - c.x, z - c.z);
        tick(1000);
        if (d <= speed) [c.x, c.z] = [x, z];
        else [c.x, c.z] = [c.x + ((x - c.x) * speed) / d, c.z + ((z - c.z) * speed) / d];
        held.push({ session: c.session, seq: ++c.seq, x: c.x, z: c.z });
        const arrived = c.x === x && c.z === z;
        if (lag && held.length < 3 && !arrived) continue;
        for (const m of held.splice(0)) c.bales = (await post(move, m)).body.bales;
        if (arrived) return;
      }
    },
    act(kind: string, extra: object = {}) {
      return post(points, { session: c.session, seq: ++c.seq, kind, x: c.x, z: c.z, ...extra });
    },
    async eatNearest() {
      // Resume from the farm's actual position after any clamped or refused claims.
      const position = (await post(move, { session: c.session, seq: ++c.seq, x: c.x, z: c.z })).body;
      c.x = position.x; c.z = position.z;
      const distance = (b: Bale) => {
        const path = c.world.travel(c.x, c.z, b.x + 1.6, b.z);
        return b.in === 0 && Math.hypot(path.x - b.x - 1.6, path.z - b.z) < .01 ? path.distance : Infinity;
      };
      const i = c.bales.reduce((best, b, index) => distance(b) < distance(c.bales[best]) ? index : best, 0);
      await c.walkTo(c.bales[i].x + 1.6, c.bales[i].z);
      tick(1300);
      return { bale: i, ...(await c.act("hay", { bale: i })) };
    },
  };
  return c;
}

test("honest cows score for hay, the brush, a herd and a moo chorus", async () => {
  const daisy = await cow("daisy", "test-a");
  const bessie = await cow("bessie", "test-a", "", { speed: 7, lag: true });
  await cow("loner", "test-b");

  assert.equal((await daisy.eatNearest()).body.awarded, 2);
  await daisy.walkTo(BRUSH.x, BRUSH.z + 2);
  assert.equal((await daisy.act("brush")).body.awarded, 5);
  await bessie.walkTo(BRUSH.x + 2, BRUSH.z + 3);
  assert.equal((await bessie.act("herd")).body.awarded, 10);

  // a moo alone pays nothing; a second cow mooing within 2s makes a chorus of two
  assert.equal((await daisy.act("moo")).body.awarded, 0);
  tick(1500);
  assert.equal((await bessie.act("moo")).body.awarded, 4);

  assert.deepEqual(await boardOf("test-a"), [
    { name: "bessie", pts: 14 },
    { name: "daisy", pts: 7 },
  ]);
  assert.deepEqual(await boardOf("test-b"), [{ name: "loner", pts: 0 }]);
});

test("cheats are refused and score nothing", async () => {
  const cheat = await cow("cheat", "test-c", "", { speed: 7 }); // reach even the furthest regrowing bale within 20s
  const pal = await cow("pal", "test-c");
  const replay = { session: cheat.session, seq: ++cheat.seq, kind: "moo", x: cheat.x, z: cheat.z };
  await post(points, replay);
  tick(60_000);

  // teleporting across the map after a minute standing still only gets her as far as 5s of trotting
  const jump = (await post(move, { session: cheat.session, seq: ++cheat.seq, x: 44, z: -44 })).body;
  assert.equal(jump.clamped, true);
  assert.ok(Math.hypot(jump.x - 0, jump.z - 14) < 46);
  // so does a burst of small hops sent all at once
  let hop = jump;
  for (let i = 1; i <= 20; i++)
    hop = (await post(move, { session: cheat.session, seq: ++cheat.seq, x: jump.x - i, z: jump.z })).body;
  assert.ok(hop.x > jump.x - 0.5);
  // walking out through the fence stops her at the fence
  await cheat.walkTo(40, 14);
  tick(5000);
  const out = (await post(move, { session: cheat.session, seq: ++cheat.seq, x: 999, z: 14 })).body;
  assert.deepEqual([out.x, out.clamped], [44.2, true]);

  const far = cheat.bales.reduce((f, b, i, all) =>
    Math.hypot(b.x - out.x, b.z - out.z) > Math.hypot(all[f].x - out.x, all[f].z - out.z) ? i : f, 0);
  const refusals: [string, object, number][] = [
    ["hay she isn't near", { kind: "hay", bale: far, x: cheat.bales[far].x, z: cheat.bales[far].z }, 409],
    ["hay that isn't there", { kind: "hay", bale: 99, x: out.x, z: out.z }, 409],
    ["the brush from across the map", { kind: "brush", x: BRUSH.x, z: BRUSH.z }, 409],
    ["a herd nobody brought to the brush", { kind: "herd", x: BRUSH.x, z: BRUSH.z }, 409],
    ["a made-up action", { kind: "pts", pts: 9999, x: out.x, z: out.z }, 400],
  ];
  for (const [why, claim, status] of refusals) {
    tick(1000);
    const r = await post(points, { session: cheat.session, seq: ++cheat.seq, ...claim });
    assert.deepEqual([why, r.status], [why, status]);
  }

  // eating the same bale twice
  const eaten = await cheat.eatNearest();
  assert.equal(eaten.body.awarded, 2);
  const regrowing = eaten.body.bales[eaten.bale];
  await cheat.walkTo(regrowing.x + 1.6, regrowing.z);
  assert.equal((await cheat.act("hay", { bale: eaten.bale })).status, 409);
  // sending a request she already sent
  assert.equal((await post(points, replay)).status, 409);
  // mooing faster than a cow can, even with a pal mooing along
  await pal.act("moo");
  assert.equal((await cheat.act("moo")).body.awarded, 4);
  assert.equal((await cheat.act("moo")).status, 429);
  // a fresh session doesn't reset the wait
  const again = await cow("cheat", "test-c", cheat.key);
  assert.equal((await again.act("moo")).status, 429);
  // playing as another cow without her browser's key
  assert.equal((await post(session, { name: "cheat", room: "test-c", key: "guess" })).status, 403);
  assert.equal((await post(session, { name: "cheat", room: "test-c" })).status, 400);
  // a session nobody was given
  assert.equal((await post(points, { session: "made-up", seq: 1, kind: "moo", x: 0, z: 14 })).status, 404);

  // a herd of one, then a herd whose other cow is across the map
  const solo = await cow("solo", "test-d");
  await solo.walkTo(BRUSH.x, BRUSH.z + 2);
  assert.equal((await solo.act("herd")).status, 409);
  const away = await cow("away", "test-d");
  await away.walkTo(away.x, away.z + 1);
  assert.equal((await solo.act("herd")).status, 409);
  // nor one whose other cow came to the brush and then closed her tab
  await away.walkTo(BRUSH.x + 2, BRUSH.z);
  tick(11_000);
  assert.equal((await solo.act("herd")).status, 409);
  assert.deepEqual(await boardOf("test-d"), [
    { name: "away", pts: 0 },
    { name: "solo", pts: 0 },
  ]);

  assert.deepEqual(await boardOf("test-c"), [
    { name: "cheat", pts: 6 },
    { name: "pal", pts: 0 },
  ]);
});

type Seg = { mode: string; x0: number; z0: number; dx: number; dz: number; speed: number; t0: number; t1: number; target?: string; charge?: Seg };
const bisonAt = (b: Seg, t: number) => {
  const k = (b.speed * (Math.min(Math.max(t, b.t0), b.t1) - b.t0)) / 1000;
  return { x: b.x0 + b.dx * k, z: b.z0 + b.dz * k };
};

test("BISON1 notices a cow, snorts at her, then charges slower than a trot; every cow sees the same bison", async () => {
  const bold = await cow("bold", "test-bison");
  const watcher = await cow("watcher", "test-bison");
  let seen: Seg | undefined;
  for (let i = 0; i < 120 && !seen; i++) {
    tick(1000);
    const r = (await post(move, { session: bold.session, seq: ++bold.seq, x: bold.x, z: bold.z })).body;
    if (r.bison.mode === "snort") seen = r.bison;
    else {
      // amble toward her, stopping 6m short, at a walk
      const p = bisonAt(r.bison, r.now), d = Math.hypot(p.x - bold.x, p.z - bold.z);
      if (d > 6) [bold.x, bold.z] = [bold.x + ((p.x - bold.x) * Math.min(3, d - 6)) / d, bold.z + ((p.z - bold.z) * Math.min(3, d - 6)) / d];
    }
  }
  assert.ok(seen, "she snorted");
  assert.equal(seen.target, "bold");
  assert.equal(seen.charge?.mode, "charge");
  assert.equal(seen.charge?.t0, seen.t1);
  assert.ok(seen.charge!.speed < 7, "a trotting cow outruns her");
  assert.ok(seen.t1 - seen.t0 >= 1000, "the charge is telegraphed");
  const w = (await post(move, { session: watcher.session, seq: ++watcher.seq, x: watcher.x, z: watcher.z })).body;
  assert.deepEqual(w.bison, seen);
  // after the charge she rests and calms down before picking anyone again
  tick(seen.charge!.t1 - seen.t0 + 1500);
  const after = (await post(move, { session: bold.session, seq: ++bold.seq, x: bold.x, z: bold.z })).body.bison;
  assert.notEqual(after.mode, "snort");
});

test("BISON1 never picks a cow standing at the brush", async () => {
  const safe = await cow("safe", "test-bison-safe");
  await safe.walkTo(BRUSH.x, BRUSH.z + 2);
  for (let i = 0; i < 300; i++) {
    tick(1000);
    const b = (await post(move, { session: safe.session, seq: ++safe.seq, x: safe.x, z: safe.z })).body.bison;
    assert.notEqual(b.mode, "snort");
  }
});

test("a cow walks out a gate into the room's world, but water stops her like a wall", async () => {
  const c = await cow("rambler", "world-edge");
  const outside = c.world.route(SPAWN.x, SPAWN.z, FENCE + 12, 0);
  assert.ok(outside, "the east gate leads somewhere");
  await c.travelTo(FENCE + 12, 0);
  const there = (await post(move, { session: c.session, seq: ++c.seq, x: c.x, z: c.z })).body;
  assert.deepEqual([there.x, there.z, there.clamped], [FENCE + 12, 0, false]);
  // a trot into the sea cow's pool stops on its shore, however much walking she has saved up
  const sc = c.world.seaCow;
  await c.travelTo(sc.plaque.x, sc.plaque.z);
  tick(5000);
  const swim = (await post(move, { session: c.session, seq: ++c.seq, x: sc.x, z: sc.z })).body;
  assert.equal(swim.clamped, true);
  assert.notEqual(c.world.biomeAt(swim.x, swim.z).id, "water");
  assert.ok(Math.hypot(swim.x - sc.x, swim.z - sc.z) > sc.r);
});

test("every room grows forage in its own world, each biome at its own price, and refuses distant or repeated claims", async () => {
  const prices = { woods: 3, salt: 4, ridge: 5, bog: 6, meadow: 3, coast: 4, find: 8 } as Record<string, number>;
  for (const zone of ["woods", "salt", "ridge", "bog", "meadow", "coast", "find"]) {
    const room = "world-" + zone;
    const c = await cow("grazer-" + zone, room);
    const patch = c.forage.find(p => p.zone === zone)!;
    if (zone !== "find") assert.equal(c.world.biomeAt(patch.x, patch.z).id, zone);
    assert.equal((await c.act("forage", { zone, x: patch.x, z: patch.z })).status, 409);
    await c.travelTo(patch.x, patch.z);
    assert.equal((await c.act("hay", { bale: 12 })).status, 409);
    const eaten = await c.act("forage", { zone, pts: 999 });
    assert.equal(eaten.body.awarded, prices[zone]);
    assert.equal((await post(points, { session: c.session, seq: c.seq, kind: "forage", zone, x: c.x, z: c.z })).status, 409);
    assert.equal((await c.act("forage", { zone })).status, 429);
    const again = await cow("grazer-" + zone, room, c.key);
    assert.equal((await again.act("forage", { zone })).status, 429);
    // it grows back somewhere else in that biome, and pays again once it has
    const regrowing = eaten.body.forage.find((p: { zone: string }) => p.zone === zone);
    assert.ok(regrowing.in > 0);
    assert.deepEqual(await boardOf(room), [{ name: "grazer-" + zone, pts: prices[zone] }]);
    tick(20_000);
    await c.travelTo(regrowing.x, regrowing.z);
    assert.equal((await c.act("forage", { zone })).body.awarded, prices[zone]);
  }
});

test("every cow in a room and the farm share one world; other rooms get another", async () => {
  const a = await cow("same-a", "test-same"), b = await cow("same-b", "test-same"), elsewhere = await cow("other-c", "test-other-world");
  const shape = (w: ReturnType<typeof worldFor>) => [w.seed, w.sites.map((s: { biome: string; x: number; z: number }) => `${s.biome}@${s.x},${s.z}`).join(" "), w.seaCow.x, w.seaCow.z];
  assert.deepEqual(shape(a.world), shape(b.world));
  assert.notDeepEqual(shape(a.world), shape(elsewhere.world));
  // the forage the farm placed for each cow sits on that room's land
  for (const c of [a, b, elsewhere]) for (const f of c.forage) assert.notEqual(c.world.biomeAt(f.x, f.z).id, "water");
});

test("in any room, losing one bridge or gate still leaves a way from the spawn to the brush, the water and every place", () => {
  const rooms = ["pasture", ...Array.from({ length: 24 }, (_, i) => "test-bridges-" + i)];
  for (const room of rooms) {
    const w = worldFor(room);
    const goals = [{ x: BRUSH.x, z: BRUSH.z + 2 }, ...w.sites];
    for (const crossing of [null, ...w.crossings]) {
      const lost = new Set<number>(crossing?.cells ?? []);
      for (const g of goals) assert.ok(w.routeAvoiding(SPAWN.x, SPAWN.z, g.x, g.z, lost), `${room}: lost a ${crossing?.kind}, cut off ${g.x},${g.z}`);
      // and some shore she can stand on and look at the water
      let shore = false;
      for (let i = 0; i < w.walk.length && !shore; i += 7) {
        const p = w.centre(i);
        if (w.reach[i] && !lost.has(i) && w.biomeAt(p.x + 3, p.z).id === "water") shore = !!w.routeAvoiding(SPAWN.x, SPAWN.z, p.x, p.z, lost);
      }
      assert.ok(shore, `${room}: lost a ${crossing?.kind}, no way to the water`);
    }
  }
});

test("a saved-up diagonal trot cannot cut through a fence or the barn", async () => {
  const c = await cow("sidestep", "world-walls");
  await c.walkTo(34, 17);
  tick(5000);
  const fence = await post(move, { session: c.session, seq: ++c.seq, x: 68, z: 8 });
  assert.deepEqual([fence.body.x, fence.body.clamped], [44.2, true]);
  assert.ok(Math.abs(fence.body.z - 8) < 1e-8);
  const pal = await cow("barnwalker", "world-walls");
  await pal.walkTo(-18, -19);
  tick(5000);
  const barn = await post(move, { session: pal.session, seq: ++pal.seq, x: -18, z: -40 });
  assert.deepEqual([barn.body.x, barn.body.z, barn.body.clamped], [-18, -23.7, true]);
});

test("a herd-up at the brush has a calf every cow in the room sees, at most one per 10 minutes", async () => {
  const daisy = await cow("calf-dam", "test-calf");
  const bessie = await cow("calf-pal", "test-calf");
  await daisy.walkTo(BRUSH.x, BRUSH.z + 2);
  await bessie.walkTo(BRUSH.x + 2, BRUSH.z + 3);

  const herd = (await daisy.act("herd")).body;
  assert.deepEqual([herd.awarded, herd.calf.name, herd.calf.dam], [10, "CALF1", "calf-dam"]);
  assert.equal(herd.pts, 10); // the calf goes to the lessor, not on the board

  // a second herd-up a minute later scores, but no calf: too soon
  const seen = (c: typeof daisy) => post(move, { session: c.session, seq: ++c.seq, x: c.x, z: c.z });
  tick(60_000);
  await seen(daisy);
  const again = (await bessie.act("herd")).body;
  assert.deepEqual([again.awarded, again.calf], [10, undefined]);

  for (const c of [daisy, bessie])
    assert.deepEqual((await seen(c)).body.calves.map((k: { name: string }) => k.name), ["CALF1"]);
  assert.deepEqual((await post(session, { name: "calf-elsewhere", room: "test-other", key: "" })).body.calves, []);

  for (let i = 0; i < 9; i++) tick(60_000), await seen(daisy), await seen(bessie);
  const later = (await daisy.act("herd")).body;
  assert.equal(later.calf.name, "CALF2");
  assert.deepEqual((await seen(bessie)).body.calves.map((k: { name: string }) => k.name), ["CALF2", "CALF1"]);
});

test("a calf can't be claimed without a herd at the brush", async () => {
  const lone = await cow("calf-lone", "test-calf-b");
  await lone.walkTo(BRUSH.x, BRUSH.z + 2);
  assert.equal((await lone.act("herd")).status, 409);
  assert.equal((await lone.act("calf")).status, 400);
  assert.deepEqual((await post(move, { session: lone.session, seq: ++lone.seq, x: lone.x, z: lone.z })).body.calves, []);
});

test("a calf keeps by her dam while she's online, the same spot for every cow, and never in water or walls", async () => {
  const dam = await cow("calf-walk-dam", "test-calf-walk");
  const pal = await cow("calf-walk-pal", "test-calf-walk");
  await dam.walkTo(BRUSH.x, BRUSH.z + 2);
  await pal.walkTo(BRUSH.x + 2, BRUSH.z + 3);
  assert.equal((await dam.act("herd")).body.calf.name, "CALF1");
  const seen = async (c: typeof dam) => (await post(move, { session: c.session, seq: ++c.seq, x: c.x, z: c.z })).body.calves[0];

  // the dam walks off across the pasture; at each stop both cows' pages put the calf in the same place, close to her
  for (const [x, z] of [[0, 0], [20, 30], [-40, 10], [-18, -22]]) {
    await dam.walkTo(x, z);
    const [a, b] = [await seen(dam), await seen(pal)];
    const now = Date.now();
    assert.deepEqual(calfAt(a, now, null, worldFor("test-calf-walk")), calfAt(b, now, null, worldFor("test-calf-walk")));
    for (let s = 0; s < 60; s += 3) {
      const p = calfAt(a, now + s * 1000, null, worldFor("test-calf-walk"));
      assert.ok(Math.hypot(p.x - dam.x, p.z - dam.z) < 4, `calf ${p.x},${p.z} strayed from her dam at ${x},${z}`);
    }
  }

  // she doesn't stand still: over a minute she moves around
  const c = await seen(pal);
  const spots = [0, 20_000, 40_000].map((s) => calfAt(c, Date.now() + s, null, worldFor("test-calf-walk")));
  assert.ok(spots.some((p) => Math.hypot(p.x - spots[0].x, p.z - spots[0].z) > 0.5));

  // with her dam gone she grazes near where she was born; anywhere she goes, she's clear of water, the barn and fences
  tick(15_000);
  const alone = await seen(pal);
  assert.equal(alone.mom, null);
  const world = worldFor("test-calf-walk"), sc = world.seaCow;
  const solid = (x: number, z: number) =>
    world.biomeAt(x, z).id === "water" ||
    (Math.abs(x - BARN.x) < BARN.w / 2 && Math.abs(z - BARN.z) < BARN.d / 2) ||
    fences.some((f) => x >= f.x1 - 0.3 && x <= f.x2 + 0.3 && z >= f.z1 - 0.3 && z <= f.z2 + 0.3) ||
    Math.abs(x) > EDGE;
  const moms = [null, { x: sc.plaque.x, z: sc.plaque.z }, { x: BARN.x, z: BARN.z + BARN.d / 2 + 1 }, { x: -44, z: 20 }];
  for (const mom of moms)
    for (let s = 0; s < 3600; s += 7) {
      const p = calfAt({ ...alone, mom }, Date.now() + s * 1000, null, world);
      assert.ok(!solid(p.x, p.z), `calf inside something at ${p.x},${p.z}`);
      if (!mom) assert.ok(Math.hypot(p.x - alone.x, p.z - alone.z) < 8);
    }
});

test("the room gets one warning, disaster and harvest in order, outside home and the memorial", async () => {
  const room = "test-storm-trail", w = worldFor(room);
  const c = await cow("weather scout", room);
  const { stormAt, inStorm } = await import("../public/storms.mjs");
  const kinds = new Set(), warnings: number[] = [];
  let previous: string | null = null;
  for (let n = 0; n < 360; n++) {
    tick(30_000);
    const e = stormAt(w, Date.now()), stage = e?.stage ?? null;
    if (stage === previous) continue;
    if (previous !== null || warnings.length) assert.equal(stage, previous === 'warning' ? 'active' : previous === 'active' ? 'aftermath' : previous === 'aftermath' ? null : 'warning');
    previous = stage;
    const { body } = await post(move, { session: c.session, seq: ++c.seq, ...SPAWN });
    assert.deepEqual(body.storm, e ? { kind: e.kind, stage, slot: e.slot, x: e.x, z: e.z } : null);
    if (!e) continue;
    assert.ok(inStorm(w, e, e.x, e.z));
    for (const p of [SPAWN, BRUSH, BARN, w.seaCow, w.seaCow.plaque]) assert.equal(inStorm(w, e, p.x, p.z), false);
    kinds.add(e.kind);
    if (stage === 'warning') warnings.push(e.start);
    if (stage === 'active' && e.kind === 'flood') {
      assert.ok(e.bridge.size);
      for (const p of [BRUSH, ...w.sites]) assert.ok(w.routeAvoiding(SPAWN.x, SPAWN.z, p.x, p.z, e.bridge));
      const i = [...e.bridge].find(i => [-1,1,-200,200].some(d => w.reach[i+d] && !e.bridge.has(i+d)))!;
      const d = [-1,1,-200,200].find(d => w.reach[i+d] && !e.bridge.has(i+d))!;
      const bank = w.centre(i+d), deck = w.centre(i);
      const cross = w.travel(bank.x,bank.z,deck.x,deck.z,.8,10,e.bridge);
      assert.ok(!e.bridge.has(w.cellOf(cross.x,cross.z)), 'flooded deck is shut');
    }
  }
  for (let i = 1; i < warnings.length; i++) assert.ok(warnings[i]-warnings[i-1] >= 1_200_000 && warnings[i]-warnings[i-1] <= 1_800_000);
  assert.equal(kinds.size, 5);
});

test("aftermath food pays the cow that walks there, once, and never a cow at spawn", async () => {
  const room = "test-storm-trail", scout = await cow("gatherer",room), home = await cow("homebody",room);
  const {stormAt} = await import('../lib/storms.mjs');
  let e = stormAt(scout.world, Date.now());
  while (e?.stage !== 'warning') { tick(1000); e = stormAt(scout.world, Date.now()); }
  const zone = 'storm-' + e.biome;
  assert.equal((await home.act('forage',{zone})).status,409);
  await scout.travelTo(e.x,e.z);
  tick(Math.max(0,e.start+181000-Date.now()));
  const nearby = await scout.act('forage',{zone});
  assert.equal(nearby.status,200); assert.equal(nearby.body.pts,12);
  assert.equal((await home.act('forage',{zone,x:e.x,z:e.z})).status,409);
  tick(2000); assert.equal((await scout.act('forage',{zone})).status,409);
  const scores = await boardOf(room);
  assert.equal(scores.find((c: {name:string}) => c.name==='gatherer').pts,12);
  assert.equal(scores.find((c: {name:string}) => c.name==='homebody').pts,0);
});
