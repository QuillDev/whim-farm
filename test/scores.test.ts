import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import { calfAt } from "../lib/calves.mjs";
import { BARN, CHUNK, FENCE, SPAWN, fences, worldFor } from "../lib/world.mjs";

process.env.WHIM_FARM_DB = join(mkdtempSync(join(tmpdir(), "whim-farm-")), "test.db");
const { POST: session } = await import("../app/api/session/route.ts");
const { POST: move } = await import("../app/api/move/route.ts");
const { POST: graze } = await import("../app/api/graze/route.ts");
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
// a laggy cow waits three seconds between reports.
async function cow(name: string, room: string, key = "", { speed = 5, lag = false, animal = "cow" } = {}) {
  const s = (await post(session, { name, room, key, animal })).body;
  const c = {
    session: s.session as string,
    key: s.key as string,
    seq: 0, life: s.life as number,
    x: s.x as number,
    z: s.z as number,
    bales: s.bales as Bale[],
    forage: s.forage as (Bale & { zone: string })[],
    world: worldFor(room),
    bridges: new Set<string>(),
    async report(x?: number, z?: number) {
      const { status, body } = await post(move, { session: c.session, seq: ++c.seq, life: c.life, x: x ?? c.x, z: z ?? c.z });
      assert.equal(status, 200);
      c.life = body.life; c.x = body.x; c.z = body.z; c.bales = body.bales; c.forage = body.forage;
      c.bridges = new Set(body.changes.bridges.flatMap((b: { cells: string[] }) => b.cells));
      return body;
    },
    // walk the generated world's paths to a spot, the way a player steers round water
    async followTrail(cx: number, cz: number) {
      let ix = Math.floor(c.x / CHUNK), iz = Math.floor(c.z / CHUNK);
      while (ix !== cx || iz !== cz) {
        if (ix !== cx) ix += Math.sign(cx - ix); else iz += Math.sign(cz - iz);
        const p = c.world.chunk(ix, iz).finds[0];
        await c.travelTo(p.x, p.z);
      }
    },
    async travelTo(x: number, z: number) {
      const path = c.world.routeAvoiding(c.x, c.z, x, z, c.bridges, c.bales.filter(b => !b.in));
      assert.ok(path, `no way from ${c.x},${c.z} to ${x},${z}`);
      for (const p of path.slice(1)) await c.stepTo(p.x, p.z);
    },
    async stepTo(x: number, z: number) {
      for (let i = 0; i < 500; i++) {
        const d = Math.hypot(x - c.x, z - c.z);
        if (d < .0001) return;
        const ms = lag ? 3000 : 1000, k = Math.min(1, speed * ms / 1000 / d);
        tick(ms);
        const before = { x: c.x, z: c.z };
        await c.report(c.x + (x - c.x) * k, c.z + (z - c.z) * k);
        assert.ok(Math.hypot(c.x - before.x, c.z - before.z) > .0001, `stopped at ${c.x},${c.z} on way to ${x},${z}`);
      }
      assert.fail(`did not arrive at ${x},${z}`);
    },
    act(kind: string, extra: object = {}) {
      return post(points, { session: c.session, seq: ++c.seq, life: c.life, kind, x: c.x, z: c.z, ...extra });
    },
    async eatNearest() {
      // Resume from the farm's actual position after any clamped or refused claims.
      await c.report();
      const i = c.bales.reduce((best, b, j, all) => !b.in && (all[best].in || Math.hypot(c.x-b.x,c.z-b.z) < Math.hypot(c.x-all[best].x,c.z-all[best].z)) ? j : best, 0);
      await c.travelTo(c.bales[i].x, c.bales[i].z);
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
  await daisy.travelTo(BRUSH.x, BRUSH.z + 2);
  assert.equal((await daisy.act("brush")).body.awarded, 5);
  await bessie.travelTo(BRUSH.x + 2, BRUSH.z + 3);
  await daisy.report();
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
  assert.ok(Math.hypot(hop.x - SPAWN.x, hop.z - SPAWN.z) < 46);
  cheat.x = hop.x; cheat.z = hop.z;
  // walking out through the fence stops her at the fence
  await cheat.travelTo(40, 14);
  tick(5000);
  const out = (await post(move, { session: cheat.session, seq: ++cheat.seq, x: 999, z: 14 })).body;
  assert.ok(out.clamped && out.x < FENCE && out.x >= 40);
  cheat.x = out.x; cheat.z = out.z;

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
  assert.ok(eaten.body.bales[eaten.bale].in > 0);
  tick(1300);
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
  await solo.travelTo(BRUSH.x, BRUSH.z + 2);
  assert.equal((await solo.act("herd")).status, 409);
  const away = await cow("away", "test-d");
  await away.travelTo(away.x, away.z + 1);
  assert.equal((await solo.act("herd")).status, 409);
  // nor one whose other cow came to the brush and then closed her tab
  await away.travelTo(BRUSH.x + 2, BRUSH.z);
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
  const initial = await bold.report(), home = bisonAt(initial.bison, initial.now);
  await bold.travelTo(home.x, home.z);
  for (let i = 0; i < 240 && !seen; i++) {
    tick(1000);
    const r = await bold.report();
    if (r.bison.mode === "snort") seen = r.bison;
    else {
      // amble toward her, stopping 6m short, at a walk
      const p = bisonAt(r.bison, r.now), d = Math.hypot(p.x - bold.x, p.z - bold.z);
      if (d > 6) {
        const path = bold.world.routeAvoiding(bold.x, bold.z, p.x, p.z, bold.bridges, bold.bales.filter(b => !b.in));
        if (path?.[1]) {
          const q = path[1], k = Math.min(1, 4 / Math.hypot(q.x - bold.x, q.z - bold.z));
          const there = await bold.report(bold.x + (q.x - bold.x) * k, bold.z + (q.z - bold.z) * k);
          if (there.bison.mode === "snort") seen = there.bison;
        }
      }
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
  await safe.travelTo(BRUSH.x, BRUSH.z + 2);
  for (let i = 0; i < 300; i++) {
    tick(1000);
    const b = (await post(move, { session: safe.session, seq: ++safe.seq, x: safe.x, z: safe.z })).body.bison;
    assert.notEqual(b.mode, "snort");
  }
});

test("a cow walks out a gate into the room's world, swims slower than she trots and catches her breath on shore", async () => {
  const c = await cow("rambler", "world-edge");
  for (const invalid of [null, "Infinity", 1e300]) {
    const rejected = await post(move, { session:c.session, seq:++c.seq, x:invalid, z:c.z });
    assert.equal(rejected.status,400);
  }
  assert.deepEqual([(await c.report()).x,c.z],[SPAWN.x,SPAWN.z]);
  const outside = c.world.route(SPAWN.x, SPAWN.z, FENCE + 12, 0);
  assert.ok(outside, "the east gate leads somewhere");
  await c.travelTo(FENCE + 12, 0);
  const there = (await post(move, { session: c.session, seq: ++c.seq, x: c.x, z: c.z })).body;
  assert.deepEqual([there.x, there.z, there.clamped], [FENCE + 12, 0, false]);
  const { x, z } = c.world.seaCow;
  await c.travelTo(x + 17, z);
  tick(5000);
  const swim = await c.report(x, z);
  assert.equal(swim.clamped, false);
  assert.equal(c.world.biomeAt(swim.x, swim.z).id, "water");
  // Spend the rest of her saved movement in the pool, then try a land-speed trot.
  await c.report(x - 12, z);
  const start = c.x;
  tick(1000);
  await c.report(start + 7, z);
  assert.ok(c.x > start + 3 && c.x < start + 5);
  await c.stepTo(x + 17, z);
  tick(30000);
  const dry = await c.report();
  assert.deepEqual([dry.x, dry.health, dry.life], [x + 17, 3, 0]);
});

test("a bison can swim across a channel but cannot lunge from bank to bank", async () => {
  const b = await cow("banks", "test-swimming", "", { animal: "bison" });
  const from = { x: 57, z: -101 }, to = { x: 61, z: -101 };
  await b.travelTo(from.x, from.z);
  assert.equal((await lunge(b, from, to)).status, 409);
  const stayed = await b.report();
  assert.deepEqual([stayed.x, stayed.z], [from.x, from.z]);
  tick(1000);
  const across = await b.report(to.x, to.z);
  assert.deepEqual([across.x, across.z, across.clamped], [to.x, to.z, false]);
});

test("a swimming bison cannot charge and drowns if she stays in, even across a reconnect", async () => {
  const room = "test-swimming", opts = { animal: "bison" };
  const b = await cow("paddler", room, "", opts);
  const { x, z } = b.world.seaCow;
  await b.travelTo(x + 17, z);
  tick(5000);
  const wet = await b.report(x, z);
  assert.equal(wet.x, x);
  assert.equal((await lunge(b, { x, z }, { x: x + 3, z })).status, 409);
  tick(19999 - 750);
  const still = await b.report();
  assert.deepEqual([still.x, still.health], [x, 3]);
  tick(1);
  assert.equal((await b.report()).health, 2);
  const back = await cow("paddler", room, b.key, opts);
  tick(4000);
  assert.equal((await back.report()).health, 1);
  tick(4000);
  const death = await back.report();
  assert.deepEqual([death.deathCause, death.life, death.health], ["drowning", 1, 3]);
  assert.ok(Math.hypot(death.x - BARN.x, death.z - BARN.z - BARN.d / 2) < 4);
  tick(30000);
  assert.equal((await back.report()).health, 3);
});

test("a cow can follow a far truffle trail, but two cows can't eat the same patch before it regrows", async () => {
  const room = "test-truffle-trail", c = await cow("grazer", room), pal = await cow("other grazer", room);
  // Follow a waystone trail well past the old island, with only legal reports.
  const target = c.world.chunk(-9, 4).finds[0];
  assert.ok(target);
  for (const traveler of [c,pal]) {
    await traveler.followTrail(-9, 4);
    assert.ok(traveler.x < -500 && traveler.z > 250);
    const local = traveler.forage.find(f => f.zone === "find");
    assert.ok(local && Math.hypot(local.x - target.x, local.z - target.z) < CHUNK);
    await traveler.travelTo(local.x, local.z);
  }
  const home = await cow("stay-at-home", room);
  assert.equal((await home.act("forage", { zone: "find", x: c.x, z: c.z })).status, 409);
  const eaten = await c.act("forage", { zone: "find", pts: 999 });
  assert.equal(eaten.body.awarded, 8);
  assert.equal((await pal.act("forage", { zone: "find" })).status, 409);
  assert.ok((await pal.report()).forage.find((p: {zone:string}) => p.zone === "find").in > 0);
  assert.deepEqual(await boardOf(room), [{ name: "grazer", pts: 8 }, { name: "other grazer", pts: 0 }, { name: "stay-at-home", pts: 0 }]);
  tick(20_000);
  assert.equal((await pal.act("forage", { zone: "find" })).body.awarded, 8);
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
  for (const room of ["pasture", "test-bridges"]) {
    const w = worldFor(room);
    for (const crossing of [null, ...w.crossings]) {
      const lost = new Set<string>(crossing?.cells ?? []);
      for (const g of [BRUSH, w.seaCow.plaque, ...w.sites]) assert.ok(w.routeAvoiding(SPAWN.x, SPAWN.z, g.x, g.z, lost), `${room}: lost a ${crossing?.kind}, cut off ${g.x},${g.z}`);
    }
  }
});

test("a saved-up diagonal trot cannot cut through a fence or the barn", async () => {
  const c = await cow("sidestep", "world-walls");
  await c.travelTo(34, 17);
  tick(5000);
  const fence = await post(move, { session: c.session, seq: ++c.seq, x: 68, z: 8 });
  assert.ok(fence.body.clamped && fence.body.x < FENCE && fence.body.x > 40);
  assert.ok(fence.body.z < 10, "slides along the rail");
  const pal = await cow("barnwalker", "world-walls");
  await pal.travelTo(-18, -19);
  tick(5000);
  const barn = await post(move, { session: pal.session, seq: ++pal.seq, x: -18, z: -40 });
  assert.ok(barn.body.clamped && barn.body.z >= BARN.z + BARN.d / 2 && barn.body.z < -21);
});

test("an honest trot round a hay bale is believed", async () => {
  const c = await cow("roundabout", "test-round");
  const side = (b: Bale, d: number) => c.world.free(b.x + d, b.z, .8, undefined, c.bales);
  const bale = c.bales.find(b => !b.in && side(b, -1.7) && side(b, 1.7))!;
  await c.travelTo(bale.x - 1.7, bale.z);
  tick(1000);
  const round = await post(move, { session: c.session, seq: ++c.seq, life: c.life, x: bale.x + 1.7, z: bale.z });
  assert.equal(round.body.clamped, false);
  assert.deepEqual([round.body.x, round.body.z], [bale.x + 1.7, bale.z]);
});

test("a herd-up at the brush has a calf every cow in the room sees, at most one per 10 minutes", async () => {
  const daisy = await cow("calf-dam", "test-calf");
  const bessie = await cow("calf-pal", "test-calf");
  await daisy.travelTo(BRUSH.x, BRUSH.z + 2);
  await bessie.travelTo(BRUSH.x + 2, BRUSH.z + 3);

  await daisy.report();
  const herd = (await daisy.act("herd")).body;
  assert.deepEqual([herd.awarded, herd.calf.name, herd.calf.dam], [10, "CALF1", "calf-dam"]);
  assert.equal(herd.pts, 10);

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
  await lone.travelTo(BRUSH.x, BRUSH.z + 2);
  assert.equal((await lone.act("herd")).status, 409);
  assert.equal((await lone.act("calf")).status, 400);
  assert.deepEqual((await post(move, { session: lone.session, seq: ++lone.seq, x: lone.x, z: lone.z })).body.calves, []);
});

test("a calf keeps by her dam while she's online, the same spot for every cow, and never in water or walls", async () => {
  const dam = await cow("calf-walk-dam", "test-calf-walk");
  const pal = await cow("calf-walk-pal", "test-calf-walk");
  await dam.travelTo(BRUSH.x, BRUSH.z + 2);
  await pal.travelTo(BRUSH.x + 2, BRUSH.z + 3);
  await dam.report();
  assert.equal((await dam.act("herd")).body.calf.name, "CALF1");
  const seen = async (c: typeof dam) => (await post(move, { session: c.session, seq: ++c.seq, x: c.x, z: c.z })).body.calves[0];

  // the dam walks off across the pasture; at each stop both cows' pages put the calf in the same place, close to her
  for (const [x, z] of [[0, 0], [20, 30], [-40, 10], [-18, -22]]) {
    await dam.travelTo(x, z);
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
    fences.some((f) => x >= f.x1 - 0.3 && x <= f.x2 + 0.3 && z >= f.z1 - 0.3 && z <= f.z2 + 0.3);
  const moms = [null, { x: sc.plaque.x, z: sc.plaque.z }, { x: BARN.x, z: BARN.z + BARN.d / 2 + 1 }, { x: -44, z: 20 }];
  for (const mom of moms)
    for (let s = 0; s < 3600; s += 7) {
      const p = calfAt({ ...alone, mom }, Date.now() + s * 1000, null, world);
      assert.ok(!solid(p.x, p.z), `calf inside something at ${p.x},${p.z}`);
      if (!mom) assert.ok(Math.hypot(p.x - alone.x, p.z - alone.z) < 8);
    }
});

test("a storm stays near the explorer who saw the warning, through restart, harvest and reconnect", async () => {
  const room = "test-storm-explorer", scout = await cow("weather scout", room);
  const { stormAt, inStorm } = await import("../public/storms.mjs");
  await scout.followTrail(6,-3);
  let r = await scout.report();
  // Wait for a fresh warning after reaching the trail.
  while (r.storm) { tick(30_000); r = await scout.report(); }
  for (let n = 0; n < 70 && !r.storm; n++) { tick(30_000); r = await scout.report(); }
  assert.equal(r.storm?.stage, "warning");
  const e = stormAt(scout.world, r.now, r.stormScale, r.stormAnchor)!;
  assert.deepEqual([e.x,e.z,e.kind], [r.storm.x,r.storm.z,r.storm.kind]);
  assert.ok(Math.hypot(e.x-scout.x,e.z-scout.z) <= 128);
  for (const p of [SPAWN, BRUSH, BARN, scout.world.seaCow, scout.world.seaCow.plaque]) assert.equal(inStorm(scout.world,e,p.x,p.z),false);
  // Reopen the real SQLite file, like a restarted server.
  const runtime = globalThis as { whimFarmDb?: import("node:sqlite").DatabaseSync };
  runtime.whimFarmDb?.close(); delete runtime.whimFarmDb;
  const reconnect = (await post(session, { name:"weather scout", key:scout.key, room })).body;
  assert.deepEqual(reconnect.stormAnchor,r.stormAnchor);
  assert.deepEqual(reconnect.storm,r.storm);
  scout.session = reconnect.session; scout.seq = 0;
  const home = await cow("homebody", room), zone = "storm-" + e.biome;
  tick(e.start + 62000 - Date.now());
  assert.equal((await home.report()).storm.stage,"active");
  tick(120000);
  assert.equal((await scout.report()).storm.stage,"aftermath");
  assert.equal((await home.act("forage", {zone, x:e.x, z:e.z})).status,409);
  await scout.travelTo(e.x, e.z);
  assert.equal((await scout.act("forage",{zone})).body.awarded,12);
  tick(2000); assert.equal((await scout.act("forage",{zone})).status,409);
  assert.deepEqual(await boardOf(room), [{name:"weather scout",pts:12},{name:"homebody",pts:0}]);
});

test("a flood seen coming still washes out the bridge while the room sleeps, until repaired from its bank", async () => {
  const room = "test-bridge-repair", w = worldFor(room);
  const { stormAt } = await import("../lib/storms.mjs");
  let flood;
  for (let i = 0; i < 1500; i++) {
    const e = stormAt(w, Date.now());
    if (e?.stage === "warning" && e.kind === "flood" && e.bridge.size) { flood = e; break; }
    tick(30000);
  }
  assert.ok(flood);
  const c = await cow("bridge keeper", room);
  assert.equal((await c.report()).storm.kind,"flood");
  tick(flood.start + 421000 - Date.now());
  const again = await cow("bridge keeper", room, c.key), visitor = await cow("bridge visitor", room);
  const outage = (await again.report()).changes.bridges[0];
  assert.ok(outage?.cells.length);
  assert.equal((await visitor.act("repair", {item:outage.id})).status,409);
  const closed = new Set<string>(outage.cells);
  let bank, deck;
  for (const k of closed) {
    const [ix,iz] = k.split(':').map(Number);
    for (const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const p = w.centre(`${ix+dx}:${iz+dz}`);
      if (w.free(p.x,p.z,.8,closed) && w.routeAvoiding(again.x,again.z,p.x,p.z,closed)) { bank = p; deck = w.centre(k); break; }
    }
    if (bank) break;
  }
  assert.ok(bank && deck);
  await again.travelTo(bank.x,bank.z);
  assert.equal((await again.act("repair", {item:"bridge:unknown"})).status,409);
  tick(5000);
  const blocked = await again.report(deck.x,deck.z);
  assert.ok(blocked.clamped && !closed.has(w.cellOf(blocked.x,blocked.z)));
  const fixed = await again.act("repair",{item:outage.id});
  assert.equal(fixed.status,200); assert.equal(fixed.body.pts,0);
  assert.deepEqual((await visitor.report()).changes.bridges,[]);
  tick(5000); assert.equal((await again.report(deck.x,deck.z)).clamped,false);
});

test('three paid bales offer a buff, and only a return to the barn banks it', async (t) => {
  let n = 924; t.mock.method(Math, 'random', () => ((n = Math.imul(n, 1664525) + 1013904223 >>> 0) / 2**32));
  const room = 'test-build', c = await cow('lunch break', room);
  const action = (c: Awaited<ReturnType<typeof cow>>, action: string, extra = {}) =>
    post(graze, { session: c.session, seq: ++c.seq, life: c.life, x: c.x, z: c.z, action, ...extra });
  const first = await c.eatNearest();
  assert.deepEqual([first.body.awarded, first.body.grazing.xp, first.body.grazing.offer], [2, 2, []]);
  await c.eatNearest();
  const third = (await c.eatNearest()).body, offer = third.grazing.offer;
  assert.equal(third.pts, 6);
  assert.equal(new Set(offer).size, 3);
  const replacement = await cow('lunch break', room, c.key);
  assert.equal((await action(c, 'pick', { id: offer[0], level: 1 })).status, 410);
  for (const extra of [{ id: 'fake', level: 1 }, { id: offer[0], level: 2 }])
    assert.equal((await action(replacement, 'pick', extra)).status, 409);
  const picked = (await action(replacement, 'pick', { id: offer[0], level: 1 })).body;
  assert.deepEqual([picked.grazing.level, picked.grazing.xp, picked.grazing.buffs], [2, 0, { [offer[0]]: 1 }]);
  await replacement.travelTo(SPAWN.x, SPAWN.z);
  assert.equal((await action(replacement, 'bank')).status, 409);
  assert.deepEqual(await boardOf(room), [{ name: 'lunch break', pts: 6 }]);
  await replacement.travelTo(BARN.x, BARN.z + BARN.d / 2 + 2);
  const banked = (await action(replacement, 'bank')).body;
  assert.deepEqual([banked.pts, banked.grazing], [12, null]);
  assert.equal((await action(replacement, 'bank')).status, 409);
  const next = (await replacement.eatNearest()).body;
  assert.deepEqual([next.pts, next.grazing.level, next.grazing.xp, next.grazing.buffs], [14, 1, 2, {}]);
});

test('a charging bison takes two hearts, once, even before the first bite', async (t) => {
  let n = 1; t.mock.method(Math, 'random', () => ((n = Math.imul(n, 1664525) + 1013904223 >>> 0) / 2**32));
  const c = await cow('brave', 'test-charge');
  const report = async () => (await post(move, { session: c.session, seq: ++c.seq, life: c.life, x: c.x, z: c.z })).body;
  let d = await report();
  const home = bisonAt(d.bison, d.now); await c.travelTo(home.x, home.z); d = await report();
  for (let i = 0; d.bison.mode !== 'snort' && i < 300; i++) {
    const p = bisonAt(d.bison, Date.now()), dist = Math.hypot(p.x-d.x,p.z-d.z), step = Math.min(5, Math.max(0, dist-5));
    tick(1000); c.x = d.x + (p.x-d.x)*step/(dist||1); c.z = d.z + (p.z-d.z)*step/(dist||1); d = await report();
  }
  assert.equal(d.bison.mode, 'snort');
  c.x = d.x; c.z = d.z;
  tick(Math.ceil(d.bison.charge.t1 - Date.now()) + 1); // both reports missed the charge itself
  const hit = await report();
  assert.deepEqual([hit.health, hit.cause, hit.grazing], [1, 'BISON1', null]);
  assert.equal((await report()).health, 1);
});

test('a cud stash keeps a quarter of the cargo as points when BISON1 rounds the cow up', async (t) => {
  let n = 530; t.mock.method(Math, 'random', () => ((n = Math.imul(n, 1664525) + 1013904223 >>> 0) / 2**32));
  const room = 'test-stash', c = await cow('stasher', room);
  const report = async () => (await post(move, { session: c.session, seq: ++c.seq, life: c.life, x: c.x, z: c.z })).body;
  assert.equal((await c.eatNearest()).body.pts, 2);
  const runtime = globalThis as { whimFarmDb?: import('node:sqlite').DatabaseSync };
  runtime.whimFarmDb!.prepare("update grazing set state=json_set(state,'$.hp',2,'$.run.hp',2,'$.run.cargo',41,'$.run.buffs.stash',1) where room=? and name=?")
    .run(room, 'stasher');
  let d = await report();
  const home = bisonAt(d.bison, d.now); await c.travelTo(home.x, home.z); d = await report();
  for (let i = 0; d.bison.mode !== 'snort' && i < 300; i++) {
    const p = bisonAt(d.bison, Date.now()), dist = Math.hypot(p.x-d.x,p.z-d.z), step = Math.min(5, Math.max(0, dist-5));
    tick(1000); c.x = d.x + (p.x-d.x)*step/(dist||1); c.z = d.z + (p.z-d.z)*step/(dist||1); d = await report();
  }
  assert.equal(d.bison.mode, 'snort');
  const { charge } = d.bison, lane = bisonAt(charge, charge.t1);
  tick(Math.max(0, charge.t0 - 50 - Date.now()));
  c.x = lane.x; c.z = lane.z; const stood = await report(); // trot into her lane during the snort
  tick(Math.ceil(charge.t1 - Date.now()) + 1);
  const dead = await report();
  assert.deepEqual([dead.home, dead.grazing, dead.kept, dead.pts], [true, null, 10, 12]); // 41 cargo / 4 = 10
  assert.equal((await report()).pts, 12);
  assert.deepEqual(await boardOf(room), [{ name: 'stasher', pts: 12 }]);
});

test('a taste tour adds cargo for the first bite of each forage kind, not for repeats or hay', async () => {
  const room = 'test-tour', c = await cow('taster', room);
  const first = (await c.eatNearest()).body;
  assert.equal(first.grazing.cargo, 2);
  const runtime = globalThis as { whimFarmDb?: import('node:sqlite').DatabaseSync };
  runtime.whimFarmDb!.prepare("update grazing set state=json_set(state,'$.run.buffs.tour',1) where room=? and name=?").run(room, 'taster');
  assert.equal((await c.eatNearest()).body.grazing.cargo, 4);
  const eat = async (zone: string) => {
    await c.report();
    const p = c.forage.find(f => f.zone === zone)!;
    await c.travelTo(p.x, p.z);
    if (p.in) tick(p.in);
    tick(1300);
    const r = await c.act('forage', { zone });
    assert.equal(r.status, 200);
    return r.body;
  };
  await c.report();
  const [a, b] = c.forage.map(f => f.zone);
  const one = await eat(a);
  assert.deepEqual([one.grazing.cargo, one.grazing.tasted], [4 + one.awarded + 5, 1]);
  const again = await eat(a);
  assert.deepEqual([again.grazing.cargo, again.grazing.tasted], [one.grazing.cargo + again.awarded, 1]);
  const two = await eat(b);
  assert.deepEqual([two.grazing.cargo, two.grazing.tasted], [again.grazing.cargo + two.awarded + 5, 2]);
});

const setRun = (room: string, name: string, sql: string, ...args: unknown[]) =>
  (globalThis as { whimFarmDb?: import('node:sqlite').DatabaseSync }).whimFarmDb!
    .prepare(`update grazing set state=json_set(state,${sql}) where room=? and name=?`).run(...(args as never[]), room, name);
async function eatZone(c: Awaited<ReturnType<typeof cow>>, zone: string) {
  await c.report();
  const p = c.forage.find(f => f.zone === zone)!;
  await c.travelTo(p.x, p.z);
  if (p.in) tick(p.in);
  tick(1300);
  const r = await c.act('forage', { zone });
  assert.equal(r.status, 200, `${zone}: ${JSON.stringify(r.body)}`);
  return r.body;
}

test('trail mix pays +10 cargo for three different forage kinds in a row; a repeat restarts it, hay does not', async () => {
  const room = 'test-mix', c = await cow('mixer', room);
  await c.eatNearest();
  setRun(room, 'mixer', "'$.run.buffs.mix',1");
  await c.report();
  const [a, b, d] = c.forage.map(f => f.zone);
  const one = await eatZone(c, a);
  const repeat = await eatZone(c, a); // starts the recipe over from this bite
  assert.deepEqual([repeat.grazing.cargo - one.grazing.cargo, repeat.grazing.recipe], [repeat.awarded, [a]]);
  const two = await eatZone(c, b);
  const hay = (await c.eatNearest()).body; // hay between ingredients doesn't break the recipe
  assert.deepEqual(hay.grazing.recipe, [a, b]);
  const three = await eatZone(c, d);
  assert.deepEqual([three.grazing.cargo - hay.grazing.cargo, three.grazing.mixes, three.grazing.recipe], [three.awarded + 10, 1, []]);
  assert.equal(two.grazing.mixes, 0);
});

test('a barn owl circles the nearest ripe forage patch after every third bite', async () => {
  const room = 'test-owl', c = await cow('owler', room);
  await c.eatNearest();
  setRun(room, 'owler', "'$.run.buffs.owl',1");
  assert.equal((await c.eatNearest()).body.grazing.owl, null);
  assert.equal((await c.eatNearest()).body.grazing.owl, null);
  const third = (await c.eatNearest()).body;
  const ripe = third.forage.filter((f: { in: number }) => !f.in)
    .sort((p: Bale, q: Bale) => Math.hypot(p.x-c.x, p.z-c.z) - Math.hypot(q.x-c.x, q.z-c.z))[0];
  assert.deepEqual(third.grazing.owl, { x: ripe.x, z: ripe.z, zone: ripe.zone });
});

test('the deck never offers a card past its last useful rank', async () => {
  const { offers } = await import('../lib/grazing.mjs');
  const maxed = { nose: 1, owl: 1, gate: 1, stash: 3, clover: 4, butter: 1, fence: 1, dinner: 1, mud: 1, picky: 1, chew: 1, fever: 1, goose: 1, picnic: 1, burr: 1 };
  for (let level = 1; level < 200; level++) {
    const deck = offers(`deck-${level}`, level, maxed);
    assert.equal(deck.length, 3);
    for (const id of deck) assert.ok(!(id in maxed), `${id} offered at max rank`);
  }
});

test('fence runner: three seconds trotting along a fence charges a burst, turning away spends it; a walk or open ground does not', async () => {
  const room = 'test-fence', c = await cow('railer', room, '', { speed: 7 });
  await c.eatNearest();
  setRun(room, 'railer', "'$.run.buffs.fence',1");
  await c.travelTo(-43, 8);
  const trot = async (dx: number, dz: number) => { tick(1000); return (await c.report(c.x + dx, c.z + dz)).grazing; };
  const charging = [await trot(0, 7), await trot(0, 7), await trot(0, 7)];
  assert.deepEqual(charging.map(g => g.charged), [false, false, true]);
  const spent = await trot(7, 0);
  assert.deepEqual([spent.charged, spent.bursts], [false, 1]);
  await c.travelTo(-43, 10);
  const walked = [await trot(0, 3.6), await trot(0, 3.6), await trot(0, 3.6), await trot(0, 3.6)];
  assert.deepEqual(walked.map(g => g.charged), [false, false, false, false]); // a walk is no fence run
  await c.travelTo(-34, 10);
  const open = [await trot(0, 7), await trot(0, 7), await trot(0, 7), await trot(0, 7)];
  assert.deepEqual([open.map(g => g.charged), open[3].bursts], [[false, false, false, false], 1]);
});

test('muddy boots: crossing the bog makes the next three bites on dry land pay +3 cargo each; no bog, no clods', async () => {
  const room = 'test-mud', c = await cow('wader', room), dry = await cow('tiptoe', room);
  for (const [k, name] of [[c, 'wader'], [dry, 'tiptoe']] as const) { await k.eatNearest(); setRun(room, name, "'$.run.buffs.mud',1"); }
  const plain = (await dry.eatNearest()).body;
  assert.deepEqual([plain.grazing.mud, plain.grazing.clods], [0, 0]);
  await c.travelTo(0, 48);
  assert.equal(c.world.biomeAt(c.x, c.z).id, 'bog');
  await c.travelTo(0, 30);
  let before = (await c.report()).grazing;
  assert.equal(before.mud, 3);
  const gains = [];
  for (let i = 0; i < 4; i++) {
    const b = (await c.eatNearest()).body;
    gains.push(b.grazing.cargo - before.cargo - b.awarded); before = b.grazing;
  }
  assert.deepEqual([gains, before.mud, before.clods], [[3, 3, 3, 0], 0, 3]);

  // a bite still standing in the bog keeps the mud on her hooves
  const boggy = 'test-mud-5', b = await cow('bog snacker', boggy);
  await b.eatNearest();
  setRun(boggy, 'bog snacker', "'$.run.buffs.mud',1");
  await b.report();
  const inBog = (await b.report()).grazing;
  const honey = await eatZone(b, 'bog');
  assert.equal(b.world.biomeAt(b.x, b.z).id, 'bog');
  assert.deepEqual([honey.grazing.cargo - inBog.cargo, honey.grazing.mud], [honey.awarded, 3]);
});

test('dinner bell: a moo rings every ripe patch within 30m once, priced by rarity; eaten, far or unbuffed food stays quiet', async () => {
  const room = 'test-dinner', c = await cow('ringer', room), deaf = await cow('quiet', room);
  for (const [k, name] of [[c, 'ringer'], [deaf, 'quiet']] as const) await k.eatNearest();
  setRun(room, 'ringer', "'$.run.buffs.dinner',1");
  await c.report();
  const truffle = c.forage.find(f => f.zone === 'find')!;
  await c.travelTo(truffle.x + 1, truffle.z);
  tick(2000);
  const ring = async () => {
    const moo = (await c.act('moo')).body;
    return { moo, rings: moo.grazing.dinner.rings as { zone: string; pts: number }[], near: (f: Bale) => Math.hypot(f.x - moo.x, f.z - moo.z) <= 30 };
  };
  const first = await ring();
  assert.ok(first.moo.forage.some((f: Bale) => !first.near(f)), 'needs food out of earshot');
  // truffles ring higher than the clover beside them
  assert.deepEqual(first.rings.map(r => [r.zone, r.pts]).sort(), [['find', 8], ['meadow', 3]]);
  assert.deepEqual(first.moo.forage.filter((f: Bale & { zone: string }) => first.near(f)).map((f: { zone: string }) => f.zone).sort(), ['find', 'meadow']);
  await eatZone(c, 'find');
  tick(2000);
  assert.deepEqual((await ring()).rings.map(r => r.zone), ['meadow']); // the eaten truffle stays quiet
  tick(2000);
  assert.equal((await deaf.act('moo')).body.grazing.dinner, null);
});

test('picky eater: picking it shows a craving; eating it pays +12 cargo and rolls a different one, other bites pay normally', async (t) => {
  t.mock.method(Math, 'random', () => 0.999); // always the last kind she could crave, so a repeat would roll it again
  const { offers, need } = await import('../lib/grazing.mjs');
  const room = 'test-picky', c = await cow('fussy', room);
  await c.eatNearest();
  let seed = 0; while (!offers(`picky-${seed}`, 1, {}).includes('picky')) seed++;
  setRun(room, 'fussy', "'$.run.seed',?,'$.run.xp',?", `picky-${seed}`, need(1));
  const picked = (await post(graze, { session: c.session, seq: ++c.seq, life: c.life, x: c.x, z: c.z, action: 'pick', id: 'picky', level: 1 })).body;
  const crave = picked.grazing.crave;
  assert.ok(c.forage.some(f => f.zone === crave.zone));
  const other = c.forage.find(f => f.zone !== crave.zone)!.zone;
  const start = { x: c.x, z: c.z };
  const normal = await eatZone(c, other);
  assert.deepEqual([normal.grazing.cargo - picked.grazing.cargo, normal.grazing.crave, normal.grazing.craved], [normal.awarded, crave, 0]);
  // The other bite can take her outside the original patch list.
  await c.travelTo(start.x, start.z);
  const craved = await eatZone(c, crave.zone);
  assert.deepEqual([craved.grazing.cargo - normal.grazing.cargo, craved.grazing.craved], [craved.awarded + 12, 1]);
  assert.notEqual(craved.grazing.crave.zone, crave.zone);
  // a new craving is never the kind she just ate, even when it is the only roll left
  const { craveFrom } = await import('../lib/grazing-b2.mjs');
  const run = { crave: null, craveLast: 'meadow' };
  craveFrom(run, [{ zone: 'meadow', name: 'clover' }, { zone: 'salt', name: 'salt lick' }], () => 0);
  assert.deepEqual(run.crave, { zone: 'salt', name: 'salt lick' });
});

test('butter hooves: a slide keeps her speed up to a trot, turns wide, and stops on level ground', async () => {
  const { glide } = await import('../lib/grazing-b2.mjs');
  const slide = { dx: 0, dz: 1, speed: 6.5 };
  const next = glide(slide, 1, 0, 0.1, 0.1)!; // steer hard right for a tenth of a second
  assert.equal(next.speed, 6.5);
  assert.ok(Math.abs(Math.atan2(next.dx, next.dz) - 0.12) < 1e-9); // 1.2 rad/s, not the 90 degrees asked for
  assert.equal(glide({ ...slide, speed: 20 }, 0, 0, 0.1, 0.1)!.speed, 7);
  assert.equal(glide(slide, 0, 0, 0.01, 0.1), null);
});

async function chargeAt(c: Awaited<ReturnType<typeof cow>>, offset: number, refill: () => void) {
  const report = async () => (await post(move, { session: c.session, seq: ++c.seq, life: c.life, x: c.x, z: c.z })).body;
  let d = await report();
  const home = bisonAt(d.bison, d.now); await c.travelTo(home.x, home.z); d = await report();
  for (let i = 0; d.bison.mode !== 'snort' && i < 300; i++) {
    const p = bisonAt(d.bison, Date.now()), dist = Math.hypot(p.x-d.x,p.z-d.z), step = Math.min(5, Math.max(0, dist-5));
    tick(1000); c.x = d.x + (p.x-d.x)*step/(dist||1); c.z = d.z + (p.z-d.z)*step/(dist||1); d = await report();
  }
  assert.equal(d.bison.mode, 'snort');
  // hold still through the snort so she aims at this spot, then sidestep as the charge starts
  refill();
  const { charge } = d.bison;
  tick(Math.max(0, charge.t0 + 10 - Date.now()));
  c.x = d.x - charge.dz * offset; c.z = d.z + charge.dx * offset; await report();
  tick(Math.ceil(charge.t1 - Date.now()) + 1);
  return report();
}

test('squeaky gate: a close dodge makes the next bite pay double base cargo, once; a hit rings nothing', async (t) => {
  let n = 123; t.mock.method(Math, 'random', () => ((n = Math.imul(n, 1664525) + 1013904223 >>> 0) / 2**32));
  const room = 'test-gate', c = await cow('dodger', room);
  await c.eatNearest();
  setRun(room, 'dodger', "'$.run.buffs.gate',1");
  const dodged = await chargeAt(c, 3.5, () => setRun(room, 'dodger', "'$.hp',3,'$.run.hp',3,'$.run.gates',0,'$.run.gate',false"));
  assert.deepEqual([dodged.health, dodged.grazing.gate, dodged.grazing.gates], [3, true, 1]);
  const before = dodged.grazing.cargo;
  const doubled = (await c.eatNearest()).body;
  assert.deepEqual([doubled.grazing.cargo - before, doubled.grazing.gate], [2 * doubled.awarded, false]);
  const plain = (await c.eatNearest()).body;
  assert.equal(plain.grazing.cargo - doubled.grazing.cargo, plain.awarded);

  const farRoom = 'test-gate-far', f = await cow('wide berth', farRoom);
  await f.eatNearest();
  setRun(farRoom, 'wide berth', "'$.run.buffs.gate',1");
  const far = await chargeAt(f, 7, () => setRun(farRoom, 'wide berth', "'$.hp',3,'$.run.hp',3,'$.run.gates',0,'$.run.gate',false"));
  assert.deepEqual([far.health, far.grazing.gate, far.grazing.gates], [3, false, 0]); // 7m is no close shave

  const hitRoom = 'test-gate-hit', h = await cow('rammed', hitRoom);
  await h.eatNearest();
  setRun(hitRoom, 'rammed', "'$.run.buffs.gate',1");
  const rammed = await chargeAt(h, 0, () => setRun(hitRoom, 'rammed', "'$.hp',3,'$.run.hp',3,'$.run.gates',0,'$.run.gate',false"));
  assert.deepEqual([rammed.health, rammed.grazing.gate, rammed.grazing.gates], [1, false, 0]);
});

test('active disasters take hearts on exposure; death returns only this cow to the barn and keeps paid points', async (t) => {
  let n = 924; t.mock.method(Math, 'random', () => ((n = Math.imul(n, 1664525) + 1013904223 >>> 0) / 2**32));
  const room = 'test-hazard-hearts', c = await cow('storm rider', room), other = await cow('quiet cow', room);
  const { stormAt } = await import('../lib/storms.mjs');
  const report = async (c: Awaited<ReturnType<typeof cow>>, life: number) =>
    (await post(move, { session: c.session, seq: ++c.seq, x: c.x, z: c.z, life })).body;
  let life = 0;
  const known = new Set<string>();
  for (let i = 0; i < 8 && known.size < 5; i++) {
    const bite = await c.eatNearest();
    assert.equal(bite.body.awarded, 2);
    let future = Date.now() + 300000, e = stormAt(c.world, future);
    while (e?.stage !== 'warning') { future += 1000; e = stormAt(c.world, future); }
    if (i === 0) await c.travelTo(e.x,e.z);
    tick(future - Date.now());
    const warning = i === 0 ? await other.report() : await c.report();
    e = stormAt(c.world, Date.now(), warning.stormScale, warning.stormAnchor)!;
    assert.equal(e.stage, 'warning');
    await c.travelTo(e.x, e.z);
    if (i === 0) {
      assert.equal((await c.report()).storm.stage, 'warning');
      tick(e.start + 181000 - Date.now()); // no report while the storm was active
    } else tick(Math.max(0, Math.ceil(e.start + 60000 - Date.now()) + 1));
    const entry = await report(c, life); // BISON1 may already have hit her on the trail
    if (i === 0) assert.equal(entry.life, life+1);
    else assert.equal(entry.life, life);
    if (entry.health === 3 && i > 0) {
      tick(6000);
      const hurt = await report(c, life);
      assert.deepEqual([hurt.health, hurt.cause], [entry.health-1, e.kind]);
      assert.equal((await report(c, life)).health, hurt.health);
    }
    assert.equal((await report(other, 0)).health, 3);
    tick(16000);
    const dead = (await c.act('forage', { life, zone: 'storm-'+e.biome })).body;
    assert.deepEqual([dead.health, dead.life, dead.grazing, dead.home, dead.deathCause, dead.pts, dead.awarded], [3, life+1, null, true, e.kind, bite.body.pts, 0]);
    assert.deepEqual([dead.x, dead.z], [BARN.x, BARN.z + BARN.d/2 + 2]);
    const stale = await report(c, life);
    assert.deepEqual([stale.home, stale.x, stale.z, stale.pts], [true, dead.x, dead.z, dead.pts]);
    c.life = life = dead.life; c.x = dead.x; c.z = dead.z;
    known.add(e.kind);
    tick(Math.max(0, e.start + 420001 - Date.now()));
  }
  assert.equal(known.size, 5);
  const plaque = c.world.seaCow.plaque;
  await c.travelTo(plaque.x, plaque.z);
  const calm = await report(c, life);
  assert.deepEqual([calm.health, calm.grazing], [3, null]);
  assert.equal((await c.act('moo')).status, 409);
  assert.deepEqual(await boardOf(room), [{ name: 'storm rider', pts: calm.pts }, { name: 'quiet cow', pts: 0 }]);
});

test('taking the same food magnet twice extends reach without multiplying food points', async () => {
  const { begin, feed, need, pick, rangeBonus, bonus } = await import('../lib/grazing.mjs');
  const run = begin('grazing-137', Date.now()); // this picker offers the magnet at both levels
  for (const level of [1, 2]) {
    const before = rangeBonus(run);
    while (run.xp < need(level)) feed(run, 2);
    assert.ok(pick(run, 'magnet', level));
    assert.ok(rangeBonus(run) > before);
  }
  assert.equal(bonus(run, true), 18);
});

test("only a brush the farm accepts shines a coat for 10 minutes, renewed by the next brush, kept on rejoin in any room and seen by the room", async () => {
  const daisy = await cow("coat-daisy", "test-coat");
  const pal = await cow("coat-pal", "test-coat");
  const coatOf = (body: { coats: { name: string; brushed: boolean; until: number; at: number }[] }, name: string) => body.coats.find(c => c.name === name);

  // a brush from across the pasture is refused and leaves the coat dull
  assert.equal((await daisy.act("brush", { x: BRUSH.x, z: BRUSH.z })).status, 409);
  assert.equal((await daisy.report()).coat.brushed, false);

  await daisy.travelTo(BRUSH.x, BRUSH.z + 2);
  const brushedAt = Date.now();
  const first = (await daisy.act("brush")).body;
  assert.deepEqual(first.coat, { brushed: true, until: brushedAt + 600_000, at: brushedAt });
  assert.deepEqual(coatOf(await pal.report(), "coat-daisy"), { name: "coat-daisy", brushed: true, until: brushedAt + 600_000, at: brushedAt });
  // other accepted claims never brush a coat
  assert.equal((await pal.act("moo")).status, 200);
  assert.equal(coatOf(await pal.report(), "coat-pal")!.brushed, false);

  // a second brush inside the cooldown is refused and moves nothing
  tick(5_000);
  assert.equal((await daisy.act("brush")).status, 429);
  assert.equal((await daisy.report()).coat.until, brushedAt + 600_000);

  // a later brush restarts the 10 minutes from then
  tick(295_000);
  const renewedAt = Date.now();
  assert.equal((await daisy.act("brush")).body.coat.until, renewedAt + 600_000);

  // the coat follows her name into another room, where only that room's cows see her
  await pal.report();
  const away = (await post(session, { name: "coat-daisy", room: "test-coat-2", key: daisy.key })).body;
  assert.deepEqual(away.coat, { brushed: true, until: renewedAt + 600_000, at: renewedAt });
  assert.deepEqual(away.coats.map((c: { name: string }) => c.name), ["coat-daisy"]);

  // the coat survives a reload, and is still shining just before it runs out
  tick(599_000);
  const back = (await post(session, { name: "coat-daisy", room: "test-coat", key: daisy.key })).body;
  assert.deepEqual(back.coat, { brushed: true, until: renewedAt + 600_000, at: renewedAt });
  assert.equal(coatOf(back, "coat-daisy")!.brushed, true);

  tick(1_000);
  assert.equal((await pal.report()).coat.brushed, false);
  const later = (await post(session, { name: "coat-daisy", room: "test-coat", key: daisy.key })).body;
  assert.equal(later.coat.brushed, false);
  assert.equal(coatOf(await pal.report(), "coat-daisy")!.brushed, false);
});

test('salt of the earth: a salt lick doubles the next berry bite once, and salt does not stack', async () => {
  let c, room = '';
  for (let i = 0; i < 40 && !c; i++) {
    room = `test-salt-${i}`;
    const t = await cow('salter', room);
    const zones = t.forage.map(f => f.zone);
    if (zones.includes('salt') && (zones.includes('woods') || zones.includes('ridge')) &&
      zones.some(z => !['salt', 'woods', 'ridge'].includes(z))) c = t;
  }
  assert.ok(c);
  await c.eatNearest();
  setRun(room, 'salter', "'$.run.buffs.salt',1");
  await c.report();
  // a long trail can meet BISON1 or a storm; keep her hearts full so only the salt is judged
  setRun(room, 'salter', "'$.run.buffs.hide',99");
  const eat = (zone: string) => eatZone(c, zone);
  const berry = c.forage.some(f => f.zone === 'woods') ? 'woods' : 'ridge';
  const plain = await eat(berry); // no salt yet: base only
  const salt1 = await eat('salt');
  assert.equal(salt1.grazing.salted, true);
  const salt2 = await eat('salt'); // a second lick doesn't stack
  const other = c.forage.map(f => f.zone).find(z => !['salt', 'woods', 'ridge'].includes(z))!;
  const unseasoned = await eat(other); // only berries take the salt; it waits for one
  assert.deepEqual([unseasoned.grazing.cargo - salt2.grazing.cargo, unseasoned.grazing.salted], [unseasoned.awarded, true]);
  const seasoned = await eat(berry);
  assert.deepEqual([seasoned.grazing.cargo - unseasoned.grazing.cargo, seasoned.grazing.salted], [2 * seasoned.awarded, false]);
  const after = await eat(berry);
  assert.equal(after.grazing.cargo - seasoned.grazing.cargo, after.awarded);
  assert.equal(plain.grazing.salted, false);
});

test('storm cellar: an aftermath find opens a drop box that sends half the cargo home once, only there', async (t) => {
  let n = 924; t.mock.method(Math, 'random', () => ((n = Math.imul(n, 1664525) + 1013904223 >>> 0) / 2**32));
  const room = 'test-cellar', c = await cow('cellarer', room);
  const { stormAt } = await import('../lib/storms.mjs');
  const action = (extra: object) => post(graze, { session: c.session, seq: ++c.seq, life: c.life, x: c.x, z: c.z, ...extra });
  await c.eatNearest();
  setRun(room, 'cellarer', "'$.run.buffs.cellar',1,'$.run.cargo',40");
  let future = Date.now() + 300000, e = stormAt(c.world, future);
  while (e?.stage !== 'warning') { future += 1000; e = stormAt(c.world, future); }
  tick(future - Date.now());
  const warning = await c.report();
  e = stormAt(c.world, Date.now(), warning.stormScale, warning.stormAnchor)!;
  tick(Math.ceil(e.start + 181000 - Date.now())); // wait out the storm, then walk to its find
  setRun(room, 'cellarer', "'$.hp',3,'$.run.hp',3");
  await c.travelTo(e.x, e.z);
  assert.equal((await action({ action: 'cellar' })).status, 409); // no box before the find
  tick(1300);
  const find = (await c.act('forage', { zone: 'storm-' + e.biome })).body;
  assert.ok(find.grazing.cellar);
  const loaded = find.grazing.cargo;
  await c.travelTo(e.x + 8, e.z);
  assert.equal((await action({ action: 'cellar' })).status, 409); // only at the box
  await c.travelTo(find.grazing.cellar.x, find.grazing.cellar.z);
  const sent = (await action({ action: 'cellar' })).body;
  assert.deepEqual([sent.grazing.cargo, sent.pts - find.pts, sent.grazing.cellar], [loaded - Math.floor(loaded / 2), Math.floor(loaded / 2), null]);
  assert.equal((await action({ action: 'cellar' })).status, 409); // one use
});

test('bridge toll: after repairing a bridge, coming back with 20+ cargo banks 10, once; a light load passes free', async () => {
  const room = "test-toll", w = worldFor(room);
  const { stormAt } = await import("../lib/storms.mjs");
  let flood;
  for (let i = 0; i < 1500; i++) {
    const e = stormAt(w, Date.now());
    if (e?.stage === "warning" && e.kind === "flood" && e.bridge.size) { flood = e; break; }
    tick(30000);
  }
  assert.ok(flood);
  const c = await cow("toller", room);
  await c.report();
  tick(flood.start + 421000 - Date.now());
  const outage = (await c.report()).changes.bridges[0];
  const closed = new Set<string>(outage.cells);
  let bank;
  for (const k of closed) {
    const [ix,iz] = k.split(':').map(Number);
    for (const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const p = w.centre(`${ix+dx}:${iz+dz}`);
      if (w.free(p.x,p.z,.8,closed) && w.routeAvoiding(c.x,c.z,p.x,p.z,closed)) { bank = p; break; }
    }
    if (bank) break;
  }
  assert.ok(bank);
  await c.eatNearest();
  setRun(room, 'toller', "'$.run.buffs.toll',1,'$.hp',3,'$.run.hp',3");
  await c.travelTo(bank.x, bank.z);
  const fixed = (await c.act('repair', { item: outage.id })).body;
  assert.ok(fixed.grazing.toll);
  const spot = fixed.grazing.toll;
  setRun(room, 'toller', "'$.run.cargo',15,'$.hp',3,'$.run.hp',3");
  await c.travelTo(spot.x + 14, spot.z);
  await c.travelTo(spot.x, spot.z);
  const light = await c.report();
  assert.deepEqual([light.grazing.cargo, light.pts, light.grazing.tolls], [15, fixed.pts, 0]); // under 20 crosses free
  setRun(room, 'toller', "'$.run.cargo',30,'$.hp',3,'$.run.hp',3");
  await c.travelTo(spot.x + 14, spot.z);
  await c.travelTo(spot.x, spot.z);
  const paid = await c.report();
  assert.deepEqual([paid.grazing.cargo, paid.pts - fixed.pts, paid.grazing.tolls, paid.grazing.toll], [20, 10, 1, null]);
  await c.travelTo(spot.x + 14, spot.z); await c.travelTo(spot.x, spot.z);
  assert.equal((await c.report()).pts, paid.pts); // the bell banks once
});

test('last straw: at one heart hay carries nothing, and an unload without healing pays 25% extra', async () => {
  const room = 'test-straw', c = await cow('straw', room);
  const action = (extra: object) => post(graze, { session: c.session, seq: ++c.seq, life: c.life, x: c.x, z: c.z, ...extra });
  await c.eatNearest();
  setRun(room, 'straw', "'$.run.buffs.straw',1,'$.run.cargo',40");
  const healthy = (await c.eatNearest()).body;
  assert.deepEqual([healthy.grazing.cargo, healthy.grazing.straw], [42, false]); // full hearts: hay pays as usual
  setRun(room, 'straw', "'$.hp',1,'$.run.hp',1");
  const lit = (await c.eatNearest()).body;
  assert.deepEqual([lit.grazing.cargo, lit.grazing.straw, lit.awarded], [42, true, 2]);
  await c.travelTo(BARN.x, BARN.z + BARN.d / 2 + 2);
  const banked = (await action({ action: 'bank' })).body;
  assert.equal(banked.pts - lit.pts, 52); // floor(42 * 1.25)

  const { begin, feed } = await import('../lib/grazing.mjs');
  const healed = begin('straw-heal', Date.now(), 1);
  Object.assign(healed.buffs, { straw: 1, clover: 4 });
  feed(healed, 2);
  assert.deepEqual([healed.hp, healed.straw], [2, false]); // a heal puts the trail out
});

test('four-leaf engine: offered only with clover cure and spare rumen; full-heart heals grow leaves that buy one reroll', async () => {
  const { offers, BUFFS } = await import('../lib/grazing.mjs');
  const evo = (have: Record<string, number>) => Array.from({ length: 400 }, (_, i) => offers(`leaf-${i}`, 3, have)).flat();
  assert.ok(!evo({ clover: 1 }).includes('leaf'));
  assert.ok(!evo({ rumen: 1 }).includes('leaf'));
  assert.ok(evo({ clover: 1, rumen: 1 }).includes('leaf'));
  assert.ok(!evo({ magnet: 1 }).includes('wagon') && evo({ magnet: 1, pannier: 1 }).includes('wagon'));
  assert.ok(BUFFS.leaf && BUFFS.wagon);

  const room = 'test-leaf', c = await cow('leafy', room);
  const action = (extra: object) => post(graze, { session: c.session, seq: ++c.seq, life: c.life, x: c.x, z: c.z, ...extra });
  await c.eatNearest();
  setRun(room, 'leafy', "'$.run.buffs.clover',4,'$.run.buffs.rumen',1,'$.run.buffs.leaf',1");
  let d;
  for (let i = 0; i < 4; i++) d = (await c.eatNearest()).body; // full hearts: each heal grows a leaf, capped at 3
  assert.equal(d.grazing.leaves, 3);
  assert.ok(d.grazing.offer.length);
  const before = d.grazing.offer, level = d.grazing.level;
  const rolled = (await action({ action: 'reroll', level })).body;
  assert.equal(rolled.grazing.leaves, 0);
  assert.notDeepEqual(rolled.grazing.offer, before);
  assert.equal((await action({ action: 'reroll', level })).status, 409); // no leaves left
  assert.equal((await action({ action: 'pick', id: before.find((x: string) => !rolled.grazing.offer.includes(x)), level })).status, 409);
  assert.equal((await action({ action: 'pick', id: rolled.grazing.offer[0], level })).status, 200);
});

test('chuck wagon: every third different patch drops a half-price bale anyone nearby can eat, once', async () => {
  const room = 'test-wagon', c = await cow('wagoner', room), pal = await cow('wagon pal', room);
  await c.eatNearest();
  setRun(room, 'wagoner', "'$.run.buffs.wagon',1");
  // the sea cow memorial is quiet ground where nobody eats: take the nearest new kind away from it, as seen right now
  const m = c.world.seaCow, used: string[] = [];
  const next = async () => {
    await c.report();
    const f = c.forage.filter(f => !f.zone.startsWith('wagon:') && !used.includes(f.zone) && Math.hypot(f.x - m.x, f.z - m.z) > m.r + 12)
      .sort((p, q) => Math.hypot(p.x - c.x, p.z - c.z) - Math.hypot(q.x - c.x, q.z - c.z))[0];
    assert.ok(f, 'no free patch in sight');
    used.push(f.zone);
    return f.zone;
  };
  const a = await next();
  await eatZone(c, a);
  await eatZone(c, a); // the same patch again doesn't count
  const second = await eatZone(c, await next());
  assert.equal(second.grazing.wagons, 0);
  const third = await eatZone(c, await next());
  assert.equal(third.grazing.wagons, 1);
  const bale = third.forage.find((f: { zone: string }) => f.zone.startsWith('wagon:'));
  assert.deepEqual([bale.pts, Math.round(bale.x), Math.round(bale.z)], [Math.max(1, Math.floor(third.awarded / 2)), Math.round(third.x), Math.round(third.z)]);
  await pal.travelTo(bale.x, bale.z);
  tick(1300);
  const ate = await pal.act('forage', { zone: bale.zone });
  assert.deepEqual([ate.status, ate.body.awarded], [200, bale.pts]);
  tick(1300);
  assert.equal((await c.act('forage', { zone: bale.zone })).status, 409);
  assert.ok(!(await pal.report()).forage.some((f: { zone: string }) => f.zone === bale.zone));
});

// Batch 3 cards. Each starts from a real first bite, then hands the cow one card in the test db.
type Grazer = Awaited<ReturnType<typeof cow>>;
async function eatBale(c: Grazer, extra: object = {}) {
  await c.report();
  const i = c.bales.reduce((best, b, j, all) => !b.in && (all[best].in || Math.hypot(c.x-b.x,c.z-b.z) < Math.hypot(c.x-all[best].x,c.z-all[best].z)) ? j : best, 0);
  await c.travelTo(c.bales[i].x, c.bales[i].z);
  tick(1300);
  const r = await c.act('hay', { bale: i, ...extra });
  assert.equal(r.status, 200);
  return r.body;
}

test('chew it twice: every fourth bite repeats the previous bite\'s base cargo, never its bonus', async () => {
  const room = 'test-chew', c = await cow('chewer', room);
  await c.eatNearest();
  setRun(room, 'chewer', "'$.run.buffs.chew',1,'$.run.buffs.tour',1,'$.run.chewBites',0");
  const one = await eatBale(c), two = await eatBale(c);
  assert.equal(two.grazing.cargo - one.grazing.cargo, 2);
  const truffle = await eatZone(c, 'find'); // third bite: 8 base, +5 taste tour bonus
  assert.equal(truffle.grazing.cargo - two.grazing.cargo, 8 + 5);
  const hay = await eatBale(c); // fourth: the hay remembers the truffle's 8, not the 13
  assert.deepEqual([hay.grazing.cargo - truffle.grazing.cargo, hay.grazing.chews, hay.grazing.chewed], [2 + 8, 1, 8]);
  const fifth = await eatBale(c);
  assert.deepEqual([fifth.grazing.cargo - hay.grazing.cargo, fifth.grazing.chews], [2, 1]);
  const pts = (await c.report()).pts;
  assert.equal(pts, 2 + 2 + 2 + 8 + 2 + 2); // the repeat is cargo, never extra points
});

test('hay fever: the fifth hay bite sneezes one ripe wild patch the snout points at into cargo, shared like any harvest', async () => {
  const room = 'test-fever', c = await cow('sneezer', room), pal = await cow('fever pal', room);
  await c.eatNearest();
  setRun(room, 'sneezer', "'$.run.buffs.fever',1,'$.run.feverBites',3");
  // forage bites don't count toward the fifth hay bite
  const berry = await eatZone(c, c.forage[0].zone);
  assert.equal(berry.grazing.feverBites, 3);
  const fourth = await eatBale(c);
  assert.deepEqual([fourth.grazing.feverBites, fourth.grazing.sneezes], [4, 0]);
  // facing away: the sneeze goes off but harvests nothing
  await c.report();
  const i = c.bales.findIndex(b => !b.in), bale = c.bales[i];
  await c.travelTo(bale.x, bale.z);
  const patch = c.forage.filter(f => !f.in).sort((p, q) => Math.hypot(p.x-c.x,p.z-c.z) - Math.hypot(q.x-c.x,q.z-c.z))[0];
  const facing = Math.atan2(-(patch.x - c.x), -(patch.z - c.z));
  tick(1300);
  const away = (await c.act('hay', { bale: i, yaw: facing + Math.PI })).body;
  assert.deepEqual([away.grazing.cargo - fourth.grazing.cargo, away.grazing.sneezes, away.grazing.sneezed], [2, 1, null]);
  // the fifth bite facing the nearest ripe patch takes it, for its base price
  setRun(room, 'sneezer', "'$.run.feverBites',4");
  await c.report();
  const j = c.bales.findIndex(b => !b.in);
  await c.travelTo(c.bales[j].x, c.bales[j].z);
  const target = c.forage.filter(f => !f.in).sort((p, q) => Math.hypot(p.x-c.x,p.z-c.z) - Math.hypot(q.x-c.x,q.z-c.z))[0] as Bale & { zone: string; pts: number };
  assert.ok(Math.hypot(target.x - c.x, target.z - c.z) <= 90);
  await pal.travelTo(target.x, target.z); // a second cow waits at the patch
  assert.ok(pal.forage.some(f => f.zone === target.zone && f.x === target.x && f.z === target.z && !f.in));
  tick(1300);
  const aim = Math.atan2(-(target.x - c.x), -(target.z - c.z));
  const hit = (await c.act('hay', { bale: j, yaw: aim })).body;
  assert.deepEqual(hit.grazing.sneezed, { zone: target.zone, x: target.x, z: target.z, pts: target.pts });
  assert.equal(hit.grazing.cargo - away.grazing.cargo, 2 + target.pts);
  assert.ok(hit.forage.find((f: { zone: string }) => f.zone === target.zone).in > 0);
  assert.equal((await pal.act('forage', { zone: target.zone })).status, 409);
});

test('golden goose: eats one cargo a bite, lays a 15-cargo egg after six, and only one cow can pick it up', async () => {
  const room = 'test-goose', c = await cow('goosey', room), pal = await cow('egg thief', room), far = await cow('far cow', room);
  await c.eatNearest(); await pal.eatNearest(); await far.eatNearest();
  setRun(room, 'goosey', "'$.run.buffs.goose',1,'$.run.gooseFed',0");
  let last = (await c.report()).grazing.cargo;
  for (let i = 1; i <= 5; i++) {
    const b = await eatBale(c);
    assert.deepEqual([b.grazing.cargo - last, b.grazing.eggs.length], [1, 0]);
    last = b.grazing.cargo;
  }
  const laid = await eatBale(c);
  assert.equal(laid.grazing.cargo - last, 1);
  assert.equal(laid.grazing.eggs.length, 1);
  const egg = laid.grazing.eggs[0];
  const take = (who: Grazer) => post(graze, { session: who.session, seq: ++who.seq, life: who.life, x: who.x, z: who.z, action: 'egg', id: egg.id });
  assert.equal((await take(far)).status, 409); // too far away
  await pal.travelTo(egg.x + 1, egg.z);
  const before = (await pal.report()).grazing.cargo;
  const got = await take(pal);
  assert.deepEqual([got.status, got.body.grazing.cargo - before], [200, 15]);
  assert.equal((await take(c)).status, 409); // already taken
  assert.deepEqual((await c.report()).grazing.eggs, []);
  assert.equal((await c.report()).grazing.cargo, laid.grazing.cargo);
});

test('picnic blanket: four bites then three still seconds heal a heart for her and hurt cows within 8m, never past full', async () => {
  const room = 'test-picnic', c = await cow('picnicker', room), near = await cow('close friend', room), away = await cow('far friend', room);
  await c.eatNearest();
  setRun(room, 'picnicker', "'$.run.buffs.picnic',1,'$.run.blanket',2");
  assert.equal((await eatBale(c)).grazing.blanket, 3); // one bite, one charge
  const spot = { x: c.x, z: c.z };
  await near.travelTo(spot.x + 4, spot.z); await away.travelTo(spot.x + 14, spot.z);
  const hurt = (who: string, hp: number) => setRun(room, who, `'$.hp',${hp},'$.run.hp',${hp}`);
  hurt('picnicker', 2); hurt('close friend', 1); hurt('far friend', 1);
  const charged = await eatBale(c); // fourth bite charges the blanket
  assert.equal(charged.grazing.blanket, 4);
  // she settles, then steps early: the charge stays and the three seconds start over from the new spot
  const wait = async () => { tick(1000); await near.report(); await away.report(); return c.report(); };
  await wait(); tick(1000); await c.report(c.x + 1, c.z);
  await wait();
  let r = await wait(); // three seconds after she first settled, two after the step
  assert.deepEqual([r.health, r.grazing.blanket], [2, 4]);
  r = await wait();
  assert.deepEqual([r.health, r.grazing.blanket, r.grazing.picnics, r.grazing.healed], [3, 0, 1, 1]);
  assert.equal((await near.report()).health, 2);
  assert.equal((await away.report()).health, 1);
  // at full hearts she stays at three while a hurt friend still gets a heart
  setRun(room, 'picnicker', "'$.run.blanket',4");
  for (let i = 0; i < 4; i++) { tick(1000); await near.report(); r = await c.report(); }
  assert.deepEqual([r.health, r.grazing.blanket, r.grazing.picnics], [3, 0, 2]);
  assert.equal((await near.report()).health, 3);
  // with nobody hurt nearby, the blanket keeps its charge
  setRun(room, 'picnicker', "'$.run.blanket',4");
  for (let i = 0; i < 4; i++) { tick(1000); await near.report(); r = await c.report(); }
  assert.deepEqual([r.health, r.grazing.blanket, r.grazing.picnics], [3, 4, 2]);
});

test('burr coat: the first three wild patches after a brush stick burrs; a moo shakes them off for +2 cargo each', async () => {
  const room = 'test-burr', c = await cow('burry', room);
  await c.eatNearest();
  setRun(room, 'burry', "'$.run.buffs.burr',1");
  const zone = c.forage[0].zone;
  const unbrushed = await eatZone(c, zone);
  assert.equal(unbrushed.grazing.burrs, 0);
  await c.travelTo(BRUSH.x, BRUSH.z + 2);
  tick(19_000);
  assert.equal((await c.act('brush')).status, 200);
  const hay = await eatBale(c); // hay is no wild patch
  assert.equal(hay.grazing.burrs, 0);
  let last;
  for (let i = 1; i <= 4; i++) last = await eatZone(c, zone);
  assert.equal(last.grazing.burrs, 3);
  tick(1000);
  const before = last.grazing.cargo;
  const moo = await c.act('moo');
  assert.deepEqual([moo.body.grazing.cargo - before, moo.body.grazing.burrs, moo.body.awarded], [6, 0, 0]);
  tick(1000);
  assert.equal((await c.act('moo')).body.grazing.cargo, before + 6);
  assert.equal((await eatZone(c, zone)).grazing.burrs, 0); // only three per brush
  setRun(room, 'burry', "'$.run.burrs',3,'$.run.cargo',598");
  tick(1000);
  assert.equal((await c.act('moo')).body.grazing.cargo, 600); // cargo still stops at 600
  // with dinner bell, a full coat makes that moo ring twice; a partial coat or a bare moo rings once
  setRun(room, 'burry', "'$.run.buffs.dinner',1,'$.run.burrs',3,'$.run.cargo',10");
  tick(1000);
  const full = (await c.act('moo')).body.grazing;
  assert.deepEqual([full.dinner.echo, full.cargo], [true, 16]);
  setRun(room, 'burry', "'$.run.burrs',2");
  tick(1000);
  assert.ok(!(await c.act('moo')).body.grazing.dinner.echo);
  tick(1000);
  assert.ok(!(await c.act('moo')).body.grazing.dinner.echo);
});

// A bison player's lunge: a fresh report where she starts, then the charge 0.75s later from where it ended.
async function lunge(b: Awaited<ReturnType<typeof cow>>, from: { x: number; z: number }, to: { x: number; z: number }, wait = 750) {
  await b.report(from.x, from.z);
  tick(wait);
  return b.act("charge", { x: to.x, z: to.z });
}

const setPts = (room: string, name: string, pts: number) =>
  (globalThis as { whimFarmDb?: import('node:sqlite').DatabaseSync }).whimFarmDb!
    .prepare("update scores set pts = ? where room = ? and name = ?").run(pts, room, name);

test("a bison player's lunge takes up to 8 board points from each of the 3 cows nearest her line within 4.8m, once, never below zero", async () => {
  const room = "test-pvp";
  const w = worldFor(room);
  // the lunge runs 4.5m east from (x-5, z); cows stand 0.5m, 3m, 4m and 4.5m off it, one more 6m off
  const spot = [[30, 30], [30, -10], [-30, 30], [20, 0], [25, 10]].map(([x, z]) => ({ x, z }))
    .find(p => [-7, -6, -5, -4, -3, -2, -1, 0, 1].every(dx => [-4, -2, 0, 2, 4, 6].every(dz => w.free(p.x + dx, p.z + dz, .8))))!;
  const at = { prey: [0, .5], third: [-3, -3], wide: [-2, 4], fourth: [-1, 4.5], beyond: [-2, 6] } as const;
  const cows: Record<string, Awaited<ReturnType<typeof cow>>> = {};
  for (const [name, [dx, dz]] of Object.entries(at)) {
    cows[name] = await cow(name, room);
    await cows[name].travelTo(spot.x + dx, spot.z + dz);
  }
  const bully = await cow("bully", room, "", { animal: "bison" });
  await bully.travelTo(spot.x - 5, spot.z);
  for (const [name, pts] of [["prey", 20], ["third", 10], ["wide", 3], ["fourth", 10], ["beyond", 10]] as const) setPts(room, name, pts);
  for (const c of Object.values(cows)) await c.report();
  const start = { x: bully.x, z: bully.z }, end = { x: bully.x + 4.5, z: bully.z };

  const hit = await lunge(bully, start, end);
  assert.equal(hit.status, 200);
  // 8 + 8 + all 3 the wide cow had; the fourth cow is a fourth hit, the far one out of reach
  assert.deepEqual([hit.body.awarded, hit.body.hits, hit.body.hit, hit.body.pts],
    [19, [{ name: "prey", pts: 8 }, { name: "third", pts: 8 }, { name: "wide", pts: 3 }], { name: "prey", pts: 8 }, 19]);
  assert.deepEqual(await boardOf(room), [
    { name: "bully", pts: 19 }, { name: "prey", pts: 12 }, { name: "beyond", pts: 10 }, { name: "fourth", pts: 10 },
    { name: "third", pts: 2 }, { name: "wide", pts: 0 },
  ]);
  // each hit cow hears about it once, with the lunge's heading for her knockback
  for (const [name, pts] of [["prey", 8], ["third", 8], ["wide", 3]] as const) {
    const told = await cows[name].report();
    assert.deepEqual([told.charged.by, told.charged.pts, told.charged.dx, told.charged.dz], ["bully", pts, 1, 0]);
    assert.equal((await cows[name].report()).charged, undefined);
  }
  assert.equal((await cows.fourth.report()).charged, undefined);

  // another bison can't hit the same cows again within 15s; only the one left out is fair game
  const pack = await cow("pack", room, "", { animal: "bison" });
  await pack.travelTo(start.x, start.z);
  for (const c of Object.values(cows)) await c.report();
  assert.deepEqual((await lunge(pack, start, end)).body.hits, [{ name: "fourth", pts: 8 }]);
  // a resent charge and a second lunge before 15s pay nothing
  assert.equal((await post(points, { session: bully.session, seq: bully.seq, life: bully.life, kind: "charge", ...end })).status, 409);
  assert.equal((await lunge(bully, start, end)).status, 429);
  assert.deepEqual((await boardOf(room)).find((r: { name: string }) => r.name === "bully").pts, 19);

  // after the cooldown she only takes what each cow has left, never past zero
  tick(15_000);
  for (const c of Object.values(cows)) await c.report();
  const again = await lunge(bully, start, end);
  assert.deepEqual([again.body.awarded, again.body.hits], [10, [{ name: "prey", pts: 8 }, { name: "third", pts: 2 }, { name: "wide", pts: 0 }]]);
  assert.deepEqual((await boardOf(room)).filter((r: { name: string }) => ["prey", "third", "wide"].includes(r.name)),
    [{ name: "prey", pts: 4 }, { name: "third", pts: 0 }, { name: "wide", pts: 0 }]);

  // a cow that stopped reporting drops out of view
  tick(3_500);
  assert.deepEqual((await bully.report()).players, []);
});

test("safe zones protect both players: no points move and no bump is sent", async () => {
  const room = "test-pvp-refuge", prey = await cow("shelter", room), b = await cow("visitor", room, "", { animal: "bison" });
  await prey.travelTo(BRUSH.x, BRUSH.z + 2);
  assert.equal((await prey.act("brush")).body.awarded, 5);
  const before = await boardOf(room);
  for (const { x, z } of [
    { x: BARN.x + BARN.w / 2 + 2, z: BARN.z }, // side of the barn, away from its door
    { x: SPAWN.x + 7, z: SPAWN.z },
    { x: BRUSH.x + 7, z: BRUSH.z },
  ]) {
    for (const [start, end, target] of [[5, 1, -.5], [-.5, 4, 4], [4, -.5, 2]]) {
      await prey.travelTo(x + target, z);
      await b.travelTo(x + start, z);
      await prey.report();
      const result = await lunge(b, { x: x + start, z }, { x: x + end, z });
      assert.deepEqual([result.status, result.body.hit, result.body.awarded], [200, null, 0]);
      assert.deepEqual(await boardOf(room), before);
      assert.equal((await prey.report()).charged, undefined);
      await b.report(x + end, z);
    }
  }
});

test("a charge only counts as a real short lunge from a fresh spot, not from a cow, an old report, a teleport or through a fence", async () => {
  const room = "test-pvp-cheat";
  const prey = await cow("rail", room), bully = await cow("horns", room, "", { animal: "bison" });
  await prey.eatNearest(); await prey.eatNearest();
  const pts = (await boardOf(room)).find((r: { name: string }) => r.name === "rail").pts;
  // the cow waits just outside the east fence, the bison just inside it
  await prey.travelTo(FENCE + 1.1, 20);
  await bully.travelTo(FENCE - 3, 20);
  const inside = { x: bully.x, z: bully.z };

  const tries: [string, () => Promise<{ status: number; body: { hit?: unknown } }>, number][] = [
    ["a cow charging", async () => { await prey.report(); tick(750); return prey.act("charge", { x: prey.x + 4, z: prey.z }); }, 403],
    ["from a report 3s old", async () => { await prey.report(); return lunge(bully, inside, { x: inside.x - 4, z: inside.z }, 3000); }, 409],
    ["a 20m jump", async () => { await prey.report(); return lunge(bully, inside, { x: inside.x, z: inside.z - 20 }, 2000); }, 409],
    ["through the fence", async () => { await prey.report(); return lunge(bully, inside, { x: FENCE + 1.5, z: 20 }); }, 409],
  ];
  for (const [why, go, status] of tries) {
    tick(1000);
    assert.deepEqual([why, (await go()).status], [why, status]);
  }
  // a refused lunge leaves her where she was, still inside the fence
  assert.ok((await bully.report()).x < FENCE);
  // a lunge along the inside of the rail passes within reach of her, but horns don't go through a fence
  await bully.travelTo(FENCE - 1.1, 17);
  await prey.report();
  const along = await lunge(bully, { x: bully.x, z: bully.z }, { x: bully.x, z: 22 });
  assert.deepEqual([along.status, along.body.hit], [200, null]);
  assert.deepEqual((await boardOf(room)).find((r: { name: string }) => r.name === "rail").pts, pts);
  assert.deepEqual((await boardOf(room)).find((r: { name: string }) => r.name === "horns").pts, 0);
});

test("BISON1 charges the cow and leaves the bison player standing beside her unhurt", async (t) => {
  let n = 530; t.mock.method(Math, "random", () => ((n = Math.imul(n, 1664525) + 1013904223 >>> 0) / 2**32));
  const room = "test-charge-kin";
  const c = await cow("brave2", room), kin = await cow("kin", room, "", { animal: "bison" });
  const report = async () => {
    const k = (await post(move, { session: kin.session, seq: ++kin.seq, life: kin.life, x: c.x + 0.5, z: c.z })).body;
    kin.x = k.x; kin.z = k.z;
    return (await post(move, { session: c.session, seq: ++c.seq, life: c.life, x: c.x, z: c.z })).body;
  };
  let d = await report();
  const home = bisonAt(d.bison, d.now); await c.travelTo(home.x, home.z);
  await kin.travelTo(c.x + 0.5, c.z); d = await report();
  for (let i = 0; d.bison.mode !== "snort" && i < 300; i++) {
    const p = bisonAt(d.bison, Date.now()), dist = Math.hypot(p.x-d.x,p.z-d.z), step = Math.min(5, Math.max(0, dist-5));
    tick(1000); c.x = d.x + (p.x-d.x)*step/(dist||1); c.z = d.z + (p.z-d.z)*step/(dist||1); d = await report();
  }
  assert.deepEqual([d.bison.mode, d.bison.target], ["snort", "brave2"]);
  c.x = d.x; c.z = d.z;
  tick(Math.ceil(d.bison.charge.t1 - Date.now()) + 1);
  assert.equal((await report()).health, 1);
  const unhurt = (await post(move, { session: kin.session, seq: ++kin.seq, life: kin.life, x: kin.x, z: kin.z })).body;
  assert.deepEqual([unhurt.health, Math.hypot(unhurt.x - c.x - 0.5, unhurt.z - c.z) < 1], [3, true]);
});
