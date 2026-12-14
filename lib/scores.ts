import { createHash, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { stmt } from "./stmt.ts";
import { grazeOnFood, initGrazing, loadGrazing, rememberCharge, settleDamage, snapshot, storeGrazing, utcDay } from './grazing-store.ts';
import { craveFrom, ringDinner, stride } from './grazing-b2.mjs';
import { bonus, pick, rangeBonus, reroll, TOLL_AWAY, TOLL_BACK, TOLL_BANK, TOLL_MIN } from './grazing.mjs';
import { afterBite, brushBurrs, eggsNear, initB3, mooBurrs, spreadBlanket, takeEgg } from './grazing-b3-store.ts';
import { inStorm, pace, stormAt, stormClock } from "./storms.mjs";
import { BARN, BRUSH_SPOT as BRUSH, CHUNK, COW_RADIUS, FENCE, SPAWN, SWIM_PACE, cleanRoom, rng, worldFor } from "./world.mjs";
import { initChunkChanges, localChanges, harvest, applyStormDamage, repairChange } from "./chunk-changes.ts";
import { closedCells, scorched } from "../public/chunk-changes.mjs";
import { CHARGE } from "./charge.mjs";
import { BISON, type Seg, at as bisonAt, clearLength, inBarn, safeGround as bisonSafeGround, spawnBison, stepBison } from "./bison.ts";

// The server decides what each action is worth and how often it can pay out,
// so a client can only claim actions, never a score. It also keeps where each
// cow is and where her hay is, so a claim only pays if she could have done it.
const RULES = {
  repair: { pts: 0, cooldownMs: 0 },
  hay: { pts: 2, cooldownMs: 1200 }, // eating a bale takes 1.3s
  forage: { pts: 0, cooldownMs: 1200 }, // price comes from the patch below
  brush: { pts: 5, cooldownMs: 19_000 }, // the sim pays once per 20s
  herd: { pts: 10, cooldownMs: 59_000 }, // the sim pays once a minute
  moo: { pts: 2, cooldownMs: 400 }, // per cow in the chorus; moos are 500ms apart
  charge: { pts: 0, cooldownMs: CHARGE.cooldownMs }, // a bison player's lunge; the price is taken from the cows she hits
} as const;
type Kind = keyof typeof RULES;
const MAX_CHORUS = 8;
const CHORUS_GAP_MS = 2500; // moos less than 2s apart chain, plus lag
const LIVE_MS = 45_000;
const ONLINE_MS = 10_000; // a cow in the pasture reports where she is every second
// Players drawn without p2p, and the only ones a lunge can hit: reported in the last 3s, nearby.
const NEAR_MS = 3_000, NEAR_RANGE = 50, NEAR_MAX = 15;
// A lunge is a short straight trot just after a report, so it can't start from an old position.
const CHARGE_FRESH_MS = 2_000;
const BOARD_SIZE = 200;

const BALES = 12;
// All cows see the same food. Only a harvest changes the seeded world.
const PATCHES = [
  { zone: "woods", name: "blackberries", pts: 3 },
  { zone: "salt", name: "salt lick", pts: 4 },
  { zone: "ridge", name: "snowberries", pts: 5 },
  { zone: "bog", name: "honeycaps", pts: 6 },
  { zone: "meadow", name: "clover", pts: 3 },
  { zone: "coast", name: "sea beet", pts: 4 },
  { zone: "find", name: "truffles", pts: 8 },
];
type Spot = { x: number; z: number };
type Land = ReturnType<typeof worldFor>;
type Food = Spot & { id: string };
type Patch = Food & { i: number };
const localPatches = new WeakMap<Land, Map<string, Patch[]>>();
// Pick the nearest supply of each kind around this chunk. Returning to a trail
// shows the same food; a cow can keep following it across a chunk boundary.
function patchesAt(w: Land, x: number, z: number) {
  const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK), key = `${cx}:${cz}`;
  let cache = localPatches.get(w);
  if (!cache) localPatches.set(w, cache = new Map());
  const cached = cache.get(key);
  if (cached) return cached;
  const found = new Map<number, Patch>();
  const mx = (cx + .5) * CHUNK, mz = (cz + .5) * CHUNK;
  function offer(zone: string, s: Spot) {
    const i = PATCHES.findIndex(p => p.zone === zone), old = found.get(i);
    if (i < 0 || (old && Math.hypot(mx - old.x, mz - old.z) <= Math.hypot(mx - s.x, mz - s.z))) return;
    for (const [dx, dz] of [[0,0], [2,0], [-2,0], [0,2], [0,-2], [3,3], [-3,-3]]) {
      const x = s.x + dx, z = s.z + dz;
      if ((zone === "find" || w.biomeAt(x, z).id === zone) && w.free(x, z)) {
        found.set(i, { i, x, z, id: `${zone}:${w.cellOf(s.x, s.z)}` }); break;
      }
    }
  }
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const ch = w.chunk(cx + dx, cz + dz);
    for (const s of ch.sites) if (!s.memorial) offer(s.biome, s);
    for (const s of ch.finds) offer("find", s);
  }
  if (cache.size >= 64) cache.delete(cache.keys().next().value!);
  const patches = [...found.values()]; cache.set(key, patches); return patches;
}
const BALE_RESPAWN_MS = 20_000;
// a trot is 7 m/s, and bumping into cows or the barn can push a cow a bit further
const MAX_SPEED = 7 * 1.3;
// a cow can save up to 5s of walking, so reports held up by lag and then sent all at once still add up
const SAVED_WALK_MS = 5_000;
// Only a hop this short may be believed round an obstacle: one honest report, not a saved-up jump.
const DETOUR_HOP = MAX_SPEED * 1.5;
const EAT_RANGE = 4; // the sim eats from 2.8m
const BRUSH_RANGE = 4.5; // the sim brushes from 3.2m
const HERD_RANGE = 8; // the sim wants everyone within 6m
const SEQ_WINDOW = 31;
const CALF_GAP_MS = 10 * 60_000; // a room gets at most one calf per 10 minutes
const CALVES_SHOWN = 12;
const BRUSHED_MS = 10 * 60_000; // a brushed coat shines for 10 minutes after the last brush

export class Refusal extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const g = globalThis as { whimFarmDb?: DatabaseSync };

function db(): DatabaseSync {
  if (g.whimFarmDb) return g.whimFarmDb;
  const path = process.env.WHIM_FARM_DB ?? "data/whim-farm.db";
  mkdirSync(dirname(path), { recursive: true });
  const d = new DatabaseSync(path);
  d.exec(`
    pragma journal_mode = wal;
    pragma synchronous = normal;
    pragma busy_timeout = 5000;
    create table if not exists visits (day text not null, event text not null, n integer not null, primary key(day,event));
    create table if not exists sessions (
      id text primary key, room text not null, name text not null,
      created_at integer not null, last_seen integer not null);
    create index if not exists sessions_room_seen on sessions (room, last_seen);
    create table if not exists scores (
      room text not null, name text not null, pts integer not null,
      primary key (room, name));
    create index if not exists scores_room_pts on scores (room, pts desc, name);
    drop table if exists last_award;
    create table if not exists names (name text primary key, key_hash text not null);
    create table if not exists cows (
      session text primary key, x real not null, z real not null, at integer not null,
      seq integer not null, seen integer not null);
    create table if not exists cooldowns (
      room text not null, name text not null, kind text not null, at integer not null,
      primary key (room, name, kind));
    create table if not exists moos (room text not null, name text not null, at integer not null);
    create index if not exists moos_room_at on moos (room, at);
    create table if not exists bison (room text primary key, seg text not null);
    create table if not exists wagon_bales (room text not null, id text not null, x real not null, z real not null,
      pts integer not null, expires integer not null, primary key(room,id));
    create table if not exists calves (
      room text not null, n integer not null, dam text not null, x real not null, z real not null, born integer not null,
      primary key (room, n));
  `);
  d.exec(`create table if not exists coats (name text primary key, brushed_until integer not null, brushed_at integer not null)`);
  d.exec(`create table if not exists storm_anchors (room text primary key, slot integer not null, x real not null, z real not null, due real)`);
  initChunkChanges(d);
  // Food now grows at shared, seeded positions. Names and scores carry over.
  if ((d.prepare("pragma user_version").get() as { user_version: number }).user_version < 2) {
    d.exec(`drop table if exists bales; delete from bison; pragma user_version = 2`);
  }
  if ((d.prepare("pragma user_version").get() as { user_version: number }).user_version < 3) {
    d.exec("alter table cows add column chunk_world integer not null default 0; pragma user_version = 3");
  }
  if ((d.prepare("pragma user_version").get() as { user_version: number }).user_version < 4) {
    d.exec(`alter table sessions add column animal text not null default 'cow';
      alter table cows add column reported integer not null default 0;
      create table charge_hits (room text not null, name text not null, by text not null, pts integer not null,
        dx real not null, dz real not null, at integer not null, sent integer not null, primary key (room, name));
      pragma user_version = 4`);
  }
  initGrazing(d);
  initB3(d);
  g.whimFarmDb = d;
  return d;
}

export function countVisit(event: "landing" | "play" | "joined" | "first_bite" | "retry" | "retention") {
  stmt(db(), "insert into visits values (date('now'), ?, 1) on conflict(day,event) do update set n=n+1").run(event);
}

export const cleanName = (n: unknown) =>
  String(n ?? "")
    .replace(/[\u0000-\u001f\u007f<>]/g, "")
    .trim()
    .slice(0, 16);

export { cleanRoom };

const hash = (key: string) => createHash("sha256").update(key).digest("hex");

// the first browser to play a name gets its key; after that only that key can play it
function ownName(name: string, keyIn: unknown) {
  if (typeof keyIn !== "string") throw new Refusal(400, "old page, reload");
  const d = db();
  const row = stmt(d, "select key_hash from names where name = ?").get(name) as { key_hash: string } | undefined;
  if (row) {
    if (hash(keyIn) !== row.key_hash) throw new Refusal(403, "that name belongs to another cow");
    return keyIn;
  }
  const key = randomBytes(16).toString("hex");
  stmt(d, "insert into names values (?, ?)").run(name, hash(key));
  return key;
}

const pasture = { barn: BARN, brush: BRUSH, spawn: SPAWN };

const hayByWorld = new WeakMap<Land, Food[]>();
function hayOf(w: Land) {
  const cached = hayByWorld.get(w);
  if (cached) return cached;
  const random = rng(w.seed ^ 0x62616c65), hay: Food[] = [];
  for (let j = 0; j < BALES * 100 && hay.length < BALES; j++) {
    const x = (random() * 2 - 1) * (FENCE - 4), z = (random() * 2 - 1) * (FENCE - 4);
    if (!inBarn(pasture, x, z, 3) && Math.hypot(x - BRUSH.x, z - BRUSH.z) > 5 && Math.hypot(x - SPAWN.x, z - SPAWN.z) > 6 && w.free(x, z, 2, undefined, hay)) hay.push({ id: `hay:${hay.length}`, x, z });
  }
  hayByWorld.set(w, hay); return hay;
}

const stormScaleOf = (room: string) => room.startsWith("test-") && process.env.WHIM_FAST_WEATHER === "1" ? 5 : 1;
function weatherOf(room: string, now: number) {
  const d = db(), w = worldFor(room), scale = stormScaleOf(room), clock = stormClock(w, now, scale);
  type Plan = Spot & { slot: number; due: number | null };
  const get = () => stmt(d, "select slot,x,z,due from storm_anchors where room=?").get(room) as Plan | undefined;
  let plan = get();
  function finish(p: Plan | undefined) {
    if (!p || p.due === null || p.due > now) return;
    const e = stormAt(w, p.due + 1, scale, p);
    if (e) applyStormDamage(d, room, w, e);
    stmt(d, "update storm_anchors set due=null where room=? and slot=?").run(room, p.slot);
  }
  // If the room slept through a storm it saw coming, keep the damage. Don't
  // invent weather for all the slots nobody visited while it was asleep.
  finish(plan);
  if (!clock) return { anchor: null, e: null, scale };
  if (plan?.slot !== clock.slot) {
    const near = (stmt(d, `select c.x,c.z from sessions s join cows c on c.session=s.id
      where s.room=? and s.last_seen>? order by (c.x!=? or c.z!=?) desc,s.last_seen desc,s.id limit 1`)
      .get(room, now - ONLINE_MS, SPAWN.x, SPAWN.z) as Spot | undefined) ?? SPAWN;
    stmt(d, `insert into storm_anchors values(?,?,?,?,?) on conflict(room) do update set
      slot=excluded.slot,x=excluded.x,z=excluded.z,due=excluded.due where storm_anchors.slot!=excluded.slot`)
      .run(room, clock.slot, near.x, near.z, clock.start + 60000 / scale);
    plan = get()!; finish(plan);
  }
  const anchor = plan.x === SPAWN.x && plan.z === SPAWN.z ? null : { x: plan.x, z: plan.z };
  return { anchor, e: stormAt(w, now, scale, anchor), scale };
}
type Weather = ReturnType<typeof weatherOf>;
type Changes = ReturnType<typeof localChanges>;
const readyAt = (changes: Changes, id: string) => changes.harvests.find(h => h.id === id)?.readyAt ?? 0;
function foodOf(now: number, room: string, position: Spot, weather?: Weather, preloadedChanges?: Changes) {
  const { anchor, e, scale } = weather ?? weatherOf(room, now), w = worldFor(room);
  const changes = preloadedChanges ?? localChanges(db(), room, position.x, position.z, now);
  const spot = (p: Food) => ({ x: p.x, z: p.z, in: Math.max(0, readyAt(changes, p.id) - now) });
  const reward = e?.stage === "aftermath" && !readyAt(changes, `storm:${e.slot}`);
  return {
    changes, stormScale: scale, stormAnchor: anchor, storm: e ? { slot: e.slot, kind: e.kind, stage: e.stage, x: e.x, z: e.z } : null,
    reward: reward ? { x: e.x, z: e.z, zone: "storm-" + e.biome, name: e.food, pts: 12, in: 0 } : null,
    bales: hayOf(w).map(spot),
    forage: [...patchesAt(w, position.x, position.z).filter(p => !scorched(changes, p.x, p.z)).map(p => ({ ...PATCHES[p.i], ...spot(p) })),
      ...wagonsNear(room, position, now)],
  };
}

// Chuck wagon bales: anyone nearby can eat one, once, until it goes stale.
const WAGON_MS = 5 * 60_000, WAGON_VIEW = 96;
function wagonsNear(room: string, p: Spot, now: number) {
  const rows = stmt(db(), `select id,x,z,pts from wagon_bales where room=? and expires>? and x between ? and ? and z between ? and ?`)
    .all(room, now, p.x - WAGON_VIEW, p.x + WAGON_VIEW, p.z - WAGON_VIEW, p.z + WAGON_VIEW) as { id: string; x: number; z: number; pts: number }[];
  return rows.map(r => ({ zone: `wagon:${r.id}`, name: 'wagon bale', pts: r.pts, x: r.x, z: r.z, in: 0 }));
}

const DOOR = { x: BARN.x, z: BARN.z + BARN.d / 2 + 2 };
const safeGround = (room: string, p: Spot) => atDoor(p) || bisonSafeGround(pasture, p, BISON.safe) || memorial(room, p);
const atDoor = (p: Spot) => Math.hypot(p.x - BARN.x, p.z - BARN.z - BARN.d / 2) <= 4;
function memorial(room: string, p: Spot) {
  const m = worldFor(room).seaCow;
  return Math.hypot(p.x - m.x, p.z - m.z) <= m.r + 10;
}

// Domain refusals after checking the cow still consume the sequence and settle
// any damage. Unexpected errors roll the whole request back, food and points too.
function atomic<T>(fn: () => T) {
  const d = db(); d.exec('begin immediate');
  try { const value = fn(); d.exec('commit'); return value; }
  catch (err) { d.exec(err instanceof Refusal ? 'commit' : 'rollback'); throw err; }
}
export function startSession(nameIn: unknown, roomIn: unknown, keyIn: unknown, animalIn?: unknown) {
  return atomic(() => {
    const session = openSession(nameIn, roomIn, keyIn, animalIn === "bison" ? "bison" : "cow");
    if (session.room === 'pasture') countVisit('joined');
    return session;
  });
}
function openSession(nameIn: unknown, roomIn: unknown, keyIn: unknown, animal: string) {
  const name = cleanName(nameIn);
  if (!name) throw new Refusal(400, "name required");
  const room = cleanRoom(roomIn);
  const key = ownName(name, keyIn);
  const id = randomBytes(16).toString("hex");
  const now = Date.now();
  const d = db();
  stmt(d, "insert into sessions values (?, ?, ?, ?, ?, ?)").run(id, room, name, now, now, animal);
  const old = stmt(d, `select c.x,c.z,c.at,c.chunk_world from cows c join sessions s on c.session=s.id
    where s.room=? and s.name=? order by s.created_at desc,s.rowid desc limit 1`).get(room, name) as (Spot & { chunk_world: number; at: number }) | undefined;
  // Rotate the bearer token; keep position, food availability and the one cow's build.
  const pos = old ?? SPAWN;
  stmt(d, "insert into cows values (?, ?, ?, ?, 0, 0, ?, ?)").run(id, pos.x, pos.z, old?.at ?? now, old?.chunk_world ?? 1, now);
  stmt(d, `delete from cows where session in (select id from sessions where room=? and name=? and id!=?)`).run(room, name, id);
  stmt(d, 'update sessions set last_seen=0 where room=? and name=? and id!=? and last_seen!=0').run(room, name, id);
  stmt(d, "insert into scores values (?, ?, 0) on conflict do nothing").run(room, name);
  const checked = checkCow(cowOf(id), 0, pos.x, pos.z, undefined, true);
  return { ...view(checked), session: id, name, room, key, animal, ...foodOf(checked.now, room, checked.cow, checked.weather), now: checked.now, bison: checked.bison, players: playersNear(checked.cow, checked.now), calves: calvesOf(room, checked.now, checked.online), coats: coatsOnline(room, checked.now) };
}

type Cow = { session: string; room: string; name: string; animal: string; x: number; z: number; at: number; reported: number; seq: number; seen: number; recovered?: boolean };

function cowOf(id: unknown): Cow {
  const session = String(id ?? "");
  const d = db();
  const row = stmt(d, "select s.room, s.name, s.animal, c.x, c.z, c.at, c.reported, c.seq, c.seen, c.chunk_world from sessions s join cows c on c.session = s.id where s.id = ?")
    .get(session) as (Omit<Cow, "session"> & { chunk_world: number }) | undefined;
  if (!row && stmt(d, 'select 1 from sessions where id=?').get(session)) throw new Refusal(410, 'another tab owns this cow');
  if (!row) throw new Refusal(404, "unknown session");
  // Tabs created before the grazing migration may still have duplicate cow rows.
  const latest = stmt(d, 'select id from sessions where room=? and name=? order by created_at desc,rowid desc limit 1').get(row.room, row.name);
  if (latest?.id !== session) throw new Refusal(410, 'another tab owns this cow');
  if (!row.chunk_world) {
    // A legacy land coordinate may now be deep water. Try a nearby exit once;
    // only these pre-chunk saves may return to spawn if none exists.
    const w = worldFor(row.room), p = w.travel(row.x, row.z, row.x, row.z);
    const valid = w.free(p.x, p.z) ? p : SPAWN;
    row.recovered = row.x !== valid.x || row.z !== valid.z;
    row.x = valid.x; row.z = valid.z;
    stmt(d, "update cows set x=?,z=?,chunk_world=1 where session=?").run(row.x,row.z,session);
  }
  stmt(d, "update sessions set last_seen = ? where id = ?").run(Date.now(), session);
  return { session, ...row };
}

// every request carries a number that only goes up, so a copied request can't be sent again.
// requests can overtake each other on the way, so the last 31 numbers are remembered too.
// returns false for a late request (an older number arriving after a newer one).
function takeSeq(cow: Cow, seqIn: unknown) {
  const seq = Number(seqIn);
  if (!Number.isSafeInteger(seq) || seq < 1) throw new Refusal(400, "old page, reload");
  if (seq > cow.seq) {
    const shift = seq - cow.seq;
    cow.seen = shift > SEQ_WINDOW ? 0 : ((cow.seen << shift) | (1 << (shift - 1))) & 0x7fffffff;
    cow.seq = seq;
    return true;
  }
  const bit = cow.seq - 1 - seq;
  if (seq === cow.seq || bit >= SEQ_WINDOW || cow.seen & (1 << bit)) throw new Refusal(409, "replayed");
  cow.seen |= 1 << bit;
  return false;
}

const activeBales = (w: Land, changes: Changes) => hayOf(w).filter(b => !readyAt(changes, b.id));

// Clamp the requested step before querying any destination chunk. A straight
// sweep stops at whatever stands between two reports, so a cow who walked round
// a bale or a post is only believed when a way round fits in the same trot.
function walk(cow: Cow, x: unknown, z: unknown, now: number, weather: Weather) {
  if (typeof x !== "number" || typeof z !== "number" || !Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > Number.MAX_SAFE_INTEGER || Math.abs(z) > Number.MAX_SAFE_INTEGER) throw new Refusal(400, "position required");
  if (cow.recovered) { cow.at = now; return { clamped: true, changes: undefined as Changes | undefined }; }
  const from = Math.min(now, Math.max(cow.at, now - SAVED_WALK_MS));
  const reach = MAX_SPEED * (now - from) / 1000;
  const start = { x: cow.x, z: cow.z }, dist = Math.hypot(x - start.x, z - start.z);
  const w = worldFor(cow.room), { e } = weather;
  const changes = localChanges(db(), cow.room, cow.x, cow.z, now), avoid = closedCells(changes), extras = activeBales(w, changes);
  if (!w.swimmer.free(cow.x, cow.z, COW_RADIUS, avoid, extras)) {
    const p = w.swimmer.travel(cow.x, cow.z, cow.x, cow.z, COW_RADIUS, 0, avoid, extras);
    cow.x = p.x; cow.z = p.z; cow.at = now;
    return { clamped: true, changes: undefined as Changes | undefined };
  }
  if (!dist || !reach) return { clamped: !!dist, changes };
  const active = e?.stage === "active";
  let left = reach, spent = 0;
  const trot = (tx: number, tz: number) => {
    const dx = tx - cow.x, dz = tz - cow.z, length = Math.hypot(dx, dz);
    let remaining = length;
    while (left > 1e-8 && remaining > 1e-8) {
      // Sample along the sweep: a report may cross water even with both ends dry.
      const p = (active ? pace(w, e, cow.x, cow.z) : 1) * (w.dryAt(cow.x, cow.z) ? 1 : SWIM_PACE);
      const step = Math.min(remaining, left * p, 1);
      const walked = w.swimmer.travel(cow.x, cow.z, cow.x + dx / length * step, cow.z + dz / length * step, COW_RADIUS, 0, avoid, extras);
      cow.x = walked.x; cow.z = walked.z; spent += walked.distance / p;
      remaining -= step; left -= step / p;
    }
  };
  const arrived = () => Math.hypot(x - cow.x, z - cow.z) <= 1e-8;
  trot(x, z);
  if (!arrived() && dist <= Math.min(reach, DETOUR_HOP) && w.swimmer.free(x, z, COW_RADIUS, avoid, extras)) {
    const blocked = { x: cow.x, z: cow.z, spent };
    // The page walks a frame at a time and slides at every one, so walk her the same way first.
    cow.x = start.x; cow.z = start.z; left = reach; spent = 0;
    for (let stuck = false; !stuck && !arrived() && left > 1e-8;) {
      const px = cow.x, pz = cow.z, d = Math.hypot(x - px, z - pz), hop = Math.min(d, .25);
      trot(px + (x - px) / d * hop, pz + (z - pz) / d * hop);
      stuck = Math.hypot(cow.x - px, cow.z - pz) < 1e-6;
    }
    const path = arrived() ? null : w.swimmer.routeAvoiding(start.x, start.z, x, z, avoid, extras);
    if (path) {
      const open = (a: Spot, b: Spot) => { const p = w.swimmer.travel(a.x, a.z, b.x, b.z, COW_RADIUS, 0, avoid, extras); return Math.hypot(p.x - b.x, p.z - b.z) <= 1e-8; };
      cow.x = start.x; cow.z = start.z; left = reach; spent = 0;
      // The route follows cell centres; cut every corner a cow could cut.
      for (let i = 0; i < path.length - 1 && left > 1e-8;) {
        let j = path.length - 1;
        while (j > i + 1 && !open(path[i], path[j])) j--;
        trot(path[j].x, path[j].z); i = j;
      }
    }
    if (!arrived()) { cow.x = blocked.x; cow.z = blocked.z; spent = blocked.spent; }
  }
  if (arrived()) { cow.x = x; cow.z = z; }
  cow.at = from + Math.min(reach, spent) * 1000 / MAX_SPEED;
  return { clamped: !arrived(), changes: cow.x === start.x && cow.z === start.z ? changes : undefined };
}

function save(cow: Cow) {
  stmt(db(), "update cows set x = ?, z = ?, at = ?, reported = ?, seq = ?, seen = ? where session = ?")
    .run(cow.x, cow.z, cow.at, cow.reported, cow.seq, cow.seen, cow.session);
}

function checkCow(cow: Cow, seq: unknown, x: unknown, z: unknown, life: unknown, opening = false) {
  const now = Date.now(), d = db(), s = loadGrazing(d, cow, now);
  const fresh = opening || takeSeq(cow, seq), before = { x: cow.x, z: cow.z };
  const wrongLife = !opening && (life ?? 0) !== s.life;
  const weather = weatherOf(cow.room, now);
  const walked = !opening && fresh && !wrongLife ? walk(cow, x, z, now, weather) : { clamped: false, changes: undefined };
  const clamped = walked.clamped;
  if (!opening && fresh && !wrongLife) cow.reported = now;
  if (s.run && !opening && fresh && !wrongLife) stride(s.run, worldFor(cow.room).biomeAt, before, cow, now);
  const safe = safeGround(cow.room, cow);
  const { e, scale } = weather;
  // A cow who stays at the warned site is exposed even if her next report
  // arrives after the storm. Wildfire spreads from 4m to 27m during activity.
  const exposure = e && e.stage !== 'aftermath' && inStorm(worldFor(cow.room), e, cow.x, cow.z)
    ? { slot: e.slot, kind: e.kind, until: e.start + 180000 / scale,
      starts: e.start + (60000 + (e.kind === 'wildfire' ? 5000 * Math.max(0, Math.hypot(cow.x-e.x,cow.z-e.z)-4) : 0)) / scale } : null;
  save(cow);
  const online = cowsOnline(cow.room, now);
  // BISON1 leaves bison players alone: she neither picks them nor hurts them.
  const bison = bisonOf(cow.room, now, online.filter(c => c.animal !== "bison"));
  const swimming = !worldFor(cow.room).dryAt(cow.x, cow.z);
  const damage = settleDamage(d, cow.room, s, before, cow, now, safe, exposure, cow.animal === "bison", swimming);
  if (cow.room === 'pasture') {
    if (opening) {
      s.awaitingFirstBite = true;
      delete s.pendingDeathDay;
    }
    if (damage.home) s.pendingDeathDay = utcDay(now);
  }
  if (damage.home) { Object.assign(cow, DOOR, { at: now }); save(cow); }
  if (damage.kept) stmt(d, 'update scores set pts=pts+? where room=? and name=?').run(damage.kept, cow.room, cow.name);
  // Bridge toll: once she has left the repaired bridge, coming back with a load banks part of it.
  const toll = s.run?.toll;
  if (toll && !damage.home) {
    const far = Math.hypot(cow.x - toll.x, cow.z - toll.z);
    if (far > TOLL_AWAY) toll.away = true;
    else if (toll.away && far <= TOLL_BACK && s.run!.cargo >= TOLL_MIN) {
      s.run!.cargo -= TOLL_BANK;
      s.run!.tolls = (s.run!.tolls || 0) + 1;
      s.run!.toll = null;
      stmt(d, 'update scores set pts=pts+? where room=? and name=?').run(TOLL_BANK, cow.room, cow.name);
    }
  }
  if (!damage.home && !wrongLife) spreadBlanket(d, cow, s, online, now);
  s.rev++; storeGrazing(d, cow, s);
  const event = wrongLife ? { home: true, reason: 'death', cause: s.deathCause } : damage;
  const changes = damage.home ? undefined : walked.changes;
  return { cow, s, bison, online, weather, changes, now, fresh, clamped: clamped || !!event.home, event };
}
type Checked = ReturnType<typeof checkCow>;
// Golden goose eggs nearby, for a cow with a build (only she can carry one home).
function withEggs<T extends { grazing: object | null }>(snap: T, cow: Cow, now: number) {
  if (snap.grazing) Object.assign(snap.grazing, { eggs: eggsNear(db(), cow.room, cow, now) });
  return snap;
}
function view({ cow, s, event, now }: Checked) {
  return { x: cow.x, z: cow.z, rev: s.rev, pts: ptsOf(cow.room, cow.name), coat: coatOf(cow.name, now), ...withEggs(snapshot(s), cow, now), ...event, ...chargedOf(cow) };
}
// A cow hit by a bison player hears about it once, on her next response, to play the knockback.
function chargedOf(cow: Cow) {
  const hit = stmt(db(), "select by, pts, dx, dz, at from charge_hits where room = ? and name = ? and sent = 0").get(cow.room, cow.name) as
    { by: string; pts: number; dx: number; dz: number; at: number } | undefined;
  if (!hit) return {};
  stmt(db(), "update charge_hits set sent = 1 where room = ? and name = ?").run(cow.room, cow.name);
  return { charged: { by: hit.by, pts: hit.pts, dx: hit.dx, dz: hit.dz, at: hit.at } };
}
// Other players who reported a moment ago, nearest first, so a page without p2p can still draw them.
function playersNear(cow: Cow, now: number) {
  const rows = stmt(db(), `select s.name, s.animal, c.x, c.z from sessions s join cows c on c.session = s.id
    where s.room = ? and s.name != ? and c.reported > ? and c.x between ? and ? and c.z between ? and ?`)
    .all(cow.room, cow.name, now - NEAR_MS, cow.x - NEAR_RANGE, cow.x + NEAR_RANGE, cow.z - NEAR_RANGE, cow.z + NEAR_RANGE) as
    { name: string; animal: string; x: number; z: number }[];
  const far = (p: Spot) => Math.hypot(p.x - cow.x, p.z - cow.z);
  return rows.filter(p => far(p) <= NEAR_RANGE).sort((a, b) => far(a) - far(b)).slice(0, NEAR_MAX);
}
export function move(sessionId: unknown, seq: unknown, x: unknown, z: unknown, life?: unknown) {
  return atomic(() => {
    const cow = cowOf(sessionId), checked = checkCow(cow, seq, x, z, life), now = checked.now;
    return { ...view(checked), clamped: checked.clamped, ...foodOf(now, cow.room, cow, checked.weather, checked.changes), now, bison: checked.bison, players: playersNear(cow, now), calves: calvesOf(cow.room, now, checked.online), coats: coatsOnline(cow.room, now) };
  });
}

export function graze(sessionId: unknown, seq: unknown, x: unknown, z: unknown, action: unknown, id: unknown, level: unknown, life?: unknown) {
  return atomic(() => {
    const cow = cowOf(sessionId), checked = checkCow(cow, seq, x, z, life);
    if (checked.event.home) return view(checked);
    const s = checked.s, run = s.run;
    if (!checked.fresh || !run) throw new Refusal(409, 'no current build');
    if (memorial(cow.room, cow)) throw new Refusal(409, 'quiet ground');
    if (action === 'pick') {
      if (!pick(run, id, level)) throw new Refusal(409, 'not a current choice');
      if (id === 'picky') craveFrom(run, foodOf(checked.now, cow.room, cow, checked.weather).forage, Math.random);
    } else if (action === 'reroll') {
      if (!reroll(run, level)) throw new Refusal(409, 'no reroll');
    } else if (action === 'cellar') {
      if (!run.cellar || Math.hypot(run.cellar.x - cow.x, run.cellar.z - cow.z) > EAT_RANGE) throw new Refusal(409, 'no drop box here');
      const sent = Math.floor(run.cargo / 2);
      run.cargo -= sent; run.cellar = null; run.cellared = (run.cellared || 0) + sent;
      stmt(db(), 'update scores set pts=pts+? where room=? and name=?').run(sent, cow.room, cow.name);
    } else if (action === 'egg') {
      if (!takeEgg(db(), cow.room, id, cow, run, checked.now)) throw new Refusal(409, 'no egg here');
    } else if (action === 'bank') {
      if (!atDoor(cow)) throw new Refusal(409, 'return to the barn door');
      stmt(db(), 'update scores set pts=pts+? where room=? and name=?').run(bonus(run, true), cow.room, cow.name);
      s.run = null;
    } else throw new Refusal(400, 'unknown grazing action');
    storeGrazing(db(), cow, s);
    return { ...view(checked), ...(action === 'bank' ? { reason: 'bank' } : {}) };
  });
}

function liveCows(room: string) {
  const row = stmt(db(), "select count(distinct name) as n from sessions where room = ? and last_seen > ?")
    .get(room, Date.now() - LIVE_MS) as { n: number };
  return row.n;
}

// where each cow in the pasture is now (her latest tab if she has two)
function cowsOnline(room: string, now: number) {
  const rows = stmt(
    db(),
    `select s.name, s.animal, c.x, c.z from sessions s join cows c on c.session = s.id
     where s.room = ? and s.last_seen > ? order by s.last_seen desc`,
  ).all(room, now - ONLINE_MS) as { name: string; animal: string; x: number; z: number }[];
  if (rows.length <= 1) return rows;
  const seen = new Set<string>();
  const out: typeof rows = [];
  for (const r of rows) {
    if (seen.has(r.name)) continue;
    seen.add(r.name);
    out.push(r);
  }
  return out;
}

// the server alone keeps when each cow was last brushed; pages only draw it.
// a name is one cow everywhere, so her coat follows her between rooms.
function coatOf(name: string, now: number) {
  const row = stmt(db(), "select brushed_until, brushed_at from coats where name = ?").get(name) as { brushed_until: number; brushed_at: number } | undefined;
  const until = row?.brushed_until ?? 0;
  return { brushed: until > now, until, at: row?.brushed_at ?? 0 };
}
function coatsOnline(room: string, now: number) {
  const rows = stmt(db(), `select distinct s.name, c.brushed_until, c.brushed_at from sessions s
    left join coats c on c.name = s.name where s.room = ? and s.last_seen > ?`)
    .all(room, now - ONLINE_MS) as { name: string; brushed_until: number | null; brushed_at: number | null }[];
  return rows.map(r => ({ name: r.name, brushed: (r.brushed_until ?? 0) > now, until: r.brushed_until ?? 0, at: r.brushed_at ?? 0 }));
}

function ptsOf(room: string, name: string) {
  const row = stmt(db(), "select pts from scores where room = ? and name = ?").get(room, name) as
    | { pts: number }
    | undefined;
  return row?.pts ?? 0;
}

// moos from different cows less than 2s apart chain into a chorus of every cow in the chain
function chorusSize(room: string, now: number) {
  const moos = stmt(db(), "select name, at from moos where room = ? and at > ? order by at desc")
    .all(room, now - CHORUS_GAP_MS * MAX_CHORUS * 2) as { name: string; at: number }[];
  const names = new Set<string>();
  let last = now;
  for (const m of moos) {
    if (last - m.at > CHORUS_GAP_MS) break;
    names.add(m.name);
    last = m.at;
  }
  return Math.min(names.size, MAX_CHORUS);
}

export function claim(sessionId: unknown, seq: unknown, kindIn: unknown, x: unknown, z: unknown, item?: unknown, life?: unknown, yaw?: unknown) {
  return atomic(() => scoreClaim(sessionId, seq, kindIn, x, z, item, life, yaw));
}
function scoreClaim(sessionId: unknown, seq: unknown, kindIn: unknown, x: unknown, z: unknown, item: unknown, life: unknown, yaw: unknown) {
  if (typeof kindIn !== "string" || !Object.hasOwn(RULES, kindIn)) throw new Refusal(400, "unknown action");
  const kind = kindIn as Kind;
  const cow = cowOf(sessionId);
  const d = db();
  const from = { x: cow.x, z: cow.z };
  if (kind === "charge") {
    // A refused lunge still uses up its number, so the same request can't be tried again later.
    try { aimCharge(cow, x, z); } catch (err) { takeSeq(cow, seq); save(cow); throw err; }
  }
  const checked = checkCow(cow, seq, x, z, life), now = checked.now;
  if (checked.event.home) return { ...view(checked), awarded: 0 };
  if (!checked.fresh) throw new Refusal(409, 'stale claim');
  if (memorial(cow.room, cow)) throw new Refusal(409, 'quiet ground');
  const { room, name } = cow;
  const last = stmt(d, "select at from cooldowns where room = ? and name = ? and kind = ?").get(room, name, kind) as
    | { at: number }
    | undefined;
  if (last && now - last.at < RULES[kind].cooldownMs) throw new Refusal(429, "too soon");

  if (kind === "charge") return charge(checked, from);
  let pts: number = RULES[kind].pts;
  const w = worldFor(room);
  if (kind === "repair") {
    const changes = checked.changes ?? localChanges(d, room, cow.x, cow.z, now);
    if (typeof item !== "string" || !repairChange(d, room, w, cow, item, activeBales(w, changes))) throw new Refusal(409, "no broken bridge in reach");
    const run = checked.s.run;
    if (run?.buffs.toll && item.startsWith('bridge:')) { run.toll = { x: cow.x, z: cow.z, away: false }; storeGrazing(d, cow, checked.s); }
  }
  const edible = kind === "hay" || kind === "forage";
  let taste: string | undefined, wagonBale = false;
  if (edible) {
    let food: Food | undefined, ready = now + BALE_RESPAWN_MS, aftermath = false;
    if (kind === "forage" && typeof item === "string" && item.startsWith("storm-")) {
      const { e, scale } = checked.weather;
      if (e?.stage !== "aftermath" || item !== "storm-" + e.biome) throw new Refusal(409, "nothing growing here yet");
      food = { x: e.x, z: e.z, id: `storm:${e.slot}` }; ready = e.start + 420000 / scale; aftermath = true; pts = 12; taste = 'storm';
    } else if (kind === "forage" && typeof item === "string" && item.startsWith("wagon:")) {
      const bale = stmt(d, 'select id,x,z,pts from wagon_bales where room=? and id=? and expires>?').get(room, item.slice(6), now) as
        { id: string; x: number; z: number; pts: number } | undefined;
      if (bale && Math.hypot(bale.x - cow.x, bale.z - cow.z) <= EAT_RANGE + rangeBonus(checked.s.run)) {
        // One delete arbitrates two cows reaching the same wagon bale.
        if (!stmt(d, 'delete from wagon_bales where room=? and id=?').run(room, bale.id).changes) throw new Refusal(409, "already picked or burned");
        pts = bale.pts; wagonBale = true;
        food = { x: bale.x, z: bale.z, id: `wagon:${bale.id}` };
      }
    } else if (kind === "forage") {
      const p = patchesAt(w, cow.x, cow.z).find(p => PATCHES[p.i].zone === item);
      if (p) { food = p; pts = PATCHES[p.i].pts; taste = PATCHES[p.i].zone; }
    } else if (typeof item === "number" && Number.isInteger(item)) food = hayOf(w)[item];
    if (!food) throw new Refusal(409, "no food there");
    if (Math.hypot(food.x - cow.x, food.z - cow.z) > EAT_RANGE + rangeBonus(checked.s.run)) throw new Refusal(409, "too far from the food");
    if (!wagonBale && !harvest(d, room, food, now, ready, aftermath)) throw new Refusal(409, "already picked or burned");
  }
  if (kind === "brush" && Math.hypot(cow.x - BRUSH.x, cow.z - BRUSH.z) > BRUSH_RANGE)
    throw new Refusal(409, "too far from the brush");
  if (kind === "herd") {
    const herd = checked.online;
    if (herd.length < 2) throw new Refusal(409, "no herd online");
    if (herd.some((c) => Math.hypot(c.x - BRUSH.x, c.z - BRUSH.z) > HERD_RANGE))
      throw new Refusal(409, "not everyone is at the brush");
  }
  let calf: ReturnType<typeof calve> = null;
  if (kind === "herd") calf = calve(room, cow, now);
  if (kind === "moo") {
    stmt(d, "delete from moos where at < ?").run(now - 60_000);
    stmt(d, "insert into moos values (?, ?, ?)").run(room, name, now);
    const k = chorusSize(room, now);
    pts = k >= 2 ? pts * k : 0;
  }

  stmt(d, "insert into cooldowns values (?, ?, ?, ?) on conflict do update set at = excluded.at").run(
    room,
    name,
    kind,
    now,
  );
  if (kind === "brush") stmt(d, `insert into coats values (?, ?, ?) on conflict do update set brushed_until = excluded.brushed_until, brushed_at = excluded.brushed_at`)
    .run(name, now + BRUSHED_MS, now);
  if (edible) {
    if (checked.s.awaitingFirstBite) {
      countVisit('first_bite');
      delete checked.s.awaitingFirstBite;
    }
    if (room === 'pasture') {
      const day = utcDay(now);
      if (checked.s.pendingDeathDay === day) countVisit('retry');
      delete checked.s.pendingDeathDay;
      // A cow can return after a day when she joined but never ate.
      const previous = checked.s.lastBiteDay ?? utcDay(Number(stmt(d,
        'select min(created_at) as first from sessions where room=? and name=?',
      ).get(room, name)!.first));
      if (day > previous) countVisit('retention');
      checked.s.lastBiteDay = Math.max(previous, day);
    }
    grazeOnFood(checked.s, pts, now, taste);
    const run = checked.s.run!;
    if (taste === 'storm' && run.buffs.cellar) run.cellar = { x: cow.x, z: cow.z };
    // Chuck wagon: every third different patch drops a little bale where she ate it.
    if (run.buffs.wagon && kind === "forage" && !wagonBale && taste !== 'storm') {
      const seen: string[] = run.patches ??= [];
      const id = `${room}:${String(item)}:${Math.round(cow.x)}:${Math.round(cow.z)}`;
      const patch = patchesAt(w, cow.x, cow.z).find(p => PATCHES[p.i].zone === item)?.id ?? id;
      if (!seen.includes(patch)) {
        seen.push(patch);
        if (seen.length > 24) seen.shift();
        run.patchCount = (run.patchCount || 0) + 1;
        if (run.patchCount % 3 === 0) {
          const bale = randomBytes(6).toString('hex');
          stmt(d, 'delete from wagon_bales where expires<=?').run(now);
          stmt(d, 'insert into wagon_bales values(?,?,?,?,?,?)').run(room, bale, cow.x, cow.z, Math.max(1, Math.floor(pts / 2)), now + WAGON_MS);
          run.wagons = (run.wagons || 0) + 1;
        }
      }
    }
    if (run.owlCall) {
      // The owl circles the nearest patch that is ripe right now; it stays with her if none is.
      const { forage } = foodOf(now, room, cow, checked.weather);
      const ripe = forage.filter(f => !f.in && !f.zone.startsWith('wagon:')).sort((a, b) => Math.hypot(a.x-cow.x, a.z-cow.z) - Math.hypot(b.x-cow.x, b.z-cow.z))[0];
      run.owl = ripe ? { x: ripe.x, z: ripe.z, zone: ripe.zone } : null;
      run.owlCall = false;
    }
    if (run.buffs.picky) craveFrom(run, foodOf(now, room, cow, checked.weather).forage, Math.random);
    afterBite(d, room, cow, yaw, checked.s, () => {
      const changes = localChanges(d, room, cow.x, cow.z, now);
      return patchesAt(w, cow.x, cow.z).filter(p => !scorched(changes, p.x, p.z))
        .map(p => ({ ...p, ...PATCHES[p.i], in: Math.max(0, readyAt(changes, p.id) - now) }));
    }, now, now + BALE_RESPAWN_MS);
    storeGrazing(d, cow, checked.s);
  }
  if (kind === "moo" && checked.s.run?.buffs.dinner) {
    const food = foodOf(now, room, cow, checked.weather);
    ringDinner(checked.s.run, now, cow, food.reward ? [...food.forage, food.reward] : food.forage);
    storeGrazing(d, cow, checked.s);
  }
  if ((kind === "brush" && brushBurrs(checked.s)) || (kind === "moo" && mooBurrs(checked.s))) storeGrazing(d, cow, checked.s);
  stmt(d,
    "insert into scores values (?, ?, ?) on conflict do update set pts = pts + excluded.pts",
  ).run(room, name, pts);
  const unchanged = !edible && kind !== "repair" ? checked.changes : undefined;
  return { ...view(checked), awarded: pts, ...foodOf(now, room, cow, checked.weather, unchanged), now, coats: coatsOnline(room, now), ...(calf ? { calf } : {}) };
}

// A lunge only starts from a fresh report and is one short trot: no old positions, no saved-up jumps.
function aimCharge(cow: Cow, x: unknown, z: unknown) {
  if (cow.animal !== "bison") throw new Refusal(403, "only a bison can charge");
  if (typeof x !== "number" || typeof z !== "number") throw new Refusal(400, "position required");
  const since = Date.now() - cow.reported, length = Math.hypot(x - cow.x, z - cow.z);
  if (since > CHARGE_FRESH_MS) throw new Refusal(409, "stale charge");
  if (length < CHARGE.min || length > CHARGE.max || length > MAX_SPEED * since / 1000 + 1) throw new Refusal(409, "not a lunge");
  // Straight only: a lunge never takes the detour a saved-up walk may, so it can't round a fence or a wall.
  const w = worldFor(cow.room), changes = localChanges(db(), cow.room, cow.x, cow.z, Date.now());
  if (!w.free(cow.x, cow.z, COW_RADIUS)) throw new Refusal(409, "charge blocked");
  const straight = w.travel(cow.x, cow.z, x, z, COW_RADIUS, 0, closedCells(changes), activeBales(w, changes));
  if (Math.hypot(straight.x - x, straight.z - z) > 1e-6) throw new Refusal(409, "charge blocked");
}
function charge(checked: Checked, from: Spot) {
  const { cow, now } = checked, { room, name } = cow, d = db(), w = worldFor(room);
  if (checked.clamped) throw new Refusal(409, "charge blocked");
  const changes = localChanges(d, room, from.x, from.z, now), avoid = closedCells(changes), extras = activeBales(w, changes);
  const length = Math.hypot(cow.x - from.x, cow.z - from.z), dx = (cow.x - from.x) / length, dz = (cow.z - from.z) / length;
  const miss = () => ({ ...view(checked), awarded: 0, hit: null });
  const protectedSpot = (p: Spot) => inBarn(pasture, p.x, p.z, 2) || safeGround(room, p);
  if (protectedSpot(from) || protectedSpot(cow) || clearLength(pasture, from, dx, dz, length, BISON.safe) < length) return miss();
  const rows = stmt(d, `select s.name, c.x, c.z from sessions s join cows c on c.session = s.id
    left join charge_hits h on h.room = s.room and h.name = s.name
    where s.room = ? and s.name != ? and c.reported > ? and (h.at is null or h.at <= ?)`)
    .all(room, name, now - NEAR_MS, now - RULES.charge.cooldownMs) as { name: string; x: number; z: number }[];
  const victims: { name: string; gap: number }[] = [];
  for (const v of rows) {
    const k = Math.min(length, Math.max(0, (v.x - from.x) * dx + (v.z - from.z) * dz));
    const touch = { x: from.x + dx * k, z: from.z + dz * k }, gap = Math.hypot(v.x - touch.x, v.z - touch.z);
    if (gap > CHARGE.reach || protectedSpot(v)) continue;
    const reach = w.travel(touch.x, touch.z, v.x, v.z, .2, 0, avoid, extras); // no horns through a wall
    if (Math.hypot(reach.x - v.x, reach.z - v.z) <= 1e-6) victims.push({ name: v.name, gap });
  }
  if (!victims.length) return miss();
  // the cows closest to her line take the hit
  const hits: { name: string; pts: number }[] = [];
  for (const v of victims.sort((a, b) => a.gap - b.gap || a.name.localeCompare(b.name)).slice(0, CHARGE.hits)) {
    const take = Math.min(CHARGE.take, ptsOf(room, v.name));
    stmt(d, "update scores set pts = pts - ? where room = ? and name = ?").run(take, room, v.name);
    stmt(d, `insert into charge_hits values (?, ?, ?, ?, ?, ?, ?, 0) on conflict do update set
      by = excluded.by, pts = excluded.pts, dx = excluded.dx, dz = excluded.dz, at = excluded.at, sent = 0`).run(room, v.name, name, take, dx, dz, now);
    hits.push({ name: v.name, pts: take });
  }
  const awarded = hits.reduce((sum, h) => sum + h.pts, 0);
  stmt(d, "update scores set pts = pts + ? where room = ? and name = ?").run(awarded, room, name);
  stmt(d, "insert into cooldowns values (?, ?, 'charge', ?) on conflict do update set at = excluded.at").run(room, name, now);
  return { ...view(checked), awarded, hit: hits[0], hits };
}

export function board(roomIn: unknown, sessionId?: unknown) {
  if (sessionId) cowOf(sessionId);
  const room = cleanRoom(roomIn);
  const rows = stmt(db(), "select name, pts from scores where room = ? order by pts desc, name limit ?")
    .all(room, BOARD_SIZE) as { name: string; pts: number }[];
  return { room, live: liveCows(room), board: rows.map((r) => ({ name: r.name, pts: r.pts })) };
}

// BISON1: no points either way, she just makes the pasture livelier. see lib/bison.ts
const bisonHomes = new WeakMap<Land, Spot>();
function bisonWorld(room: string, now: number) {
  const w = worldFor(room);
  let home = bisonHomes.get(w);
  if (!home) {
    for (const s of w.sites) {
      if (s.memorial || Math.hypot(s.x - SPAWN.x, s.z - SPAWN.z) < 15) continue;
      for (const [dx, dz] of [[3,0], [-3,0], [0,3], [0,-3]]) {
        const x = s.x + dx, z = s.z + dz;
        if (w.free(x, z, 1.5)) { home = { x, z }; break; }
      }
      if (home) break;
    }
    home ??= { x: 28, z: -22 }; bisonHomes.set(w, home);
  }
  const changes = localChanges(db(), room, home.x, home.z, now), avoid = closedCells(changes), extras = activeBales(w, changes);
  return { limit: FENCE - COW_RADIUS, barn: BARN, brush: BRUSH, spawn: SPAWN, home,
    obstacles: [...avoid, ...extras.map(b => b.id)].sort().join("|"),
    dry: w.dryAt,
    clear(from: Spot, to: Spot, swimming = false) {
      const p = (swimming ? w.swimmer : w).travel(from.x, from.z, to.x, to.z, 1.5, 0, avoid, extras);
      return Math.hypot(p.x - to.x, p.z - to.z) < 1e-8;
    },
  };
}
const checkedObstacles = new WeakMap<Land, string>();
function clearSegment(world: ReturnType<typeof bisonWorld>, s: Seg): boolean {
  const end = bisonAt(s, s.t1), from = { x: s.x0, z: s.z0 };
  const steps = Math.max(1, Math.ceil(Math.hypot(end.x-from.x, end.z-from.z) / .5));
  if (!Number.isFinite(steps) || steps > 512) return false;
  let last = from;
  for (let i = 1; i <= steps; i++) {
    const p = { x: from.x + (end.x-from.x)*i/steps, z: from.z + (end.z-from.z)*i/steps };
    if (!world.clear(last, p, s.mode !== "charge")) return false;
    last = p;
  }
  return !s.charge || clearSegment(world, s.charge);
}
function bisonOf(room: string, now: number, online: { name: string; x: number; z: number }[]): Seg {
  const world = bisonWorld(room, now);
  const d = db();
  const row = stmt(d, "select seg from bison where room = ?").get(room) as { seg: string } | undefined;
  const land = worldFor(room), stored = row ? (JSON.parse(row.seg) as Seg) : null;
  const invalid = stored && checkedObstacles.get(land) !== world.obstacles && !clearSegment(world, stored);
  const before = !stored || invalid ? spawnBison(world, now) : stored;
  checkedObstacles.set(land, world.obstacles);
  const seg = stepBison(world, before, now, online);
  if (invalid && stored) {
    const canceled = stored.charge ?? (stored.mode === 'charge' ? stored : null);
    if (canceled) stmt(d, 'delete from bison_charges where room=? and t0=?').run(room, canceled.t0);
  }
  if (seg !== before && seg.mode === 'snort' && seg.charge) rememberCharge(d, room, seg.charge);
  if (!stored || seg !== stored) stmt(d, "insert into bison values (?, ?) on conflict do update set seg = excluded.seg").run(room, JSON.stringify(seg));
  return seg;
}

// a herd-up at the brush can end in a calf, at most one per room every 10 minutes.
// the cow that called the herd is the dam.
function calve(room: string, dam: Cow, now: number) {
  const d = db();
  const last = stmt(d, "select max(n) as n, max(born) as born from calves where room = ?").get(room) as {
    n: number | null;
    born: number | null;
  };
  if (last.born !== null && now - last.born < CALF_GAP_MS) return null;
  const n = (last.n ?? 0) + 1;
  const a = Math.random() * Math.PI * 2;
  const x = BRUSH.x + Math.cos(a) * 4;
  const z = BRUSH.z + Math.abs(Math.sin(a)) * 4 + 1;
  stmt(d, "insert into calves values (?, ?, ?, ?, ?, ?)").run(room, n, dam.name, x, z, now);
  return { name: "CALF" + n, dam: dam.name, x, z, born: now, mom: { x: dam.x, z: dam.z } };
}

// each calf comes with where the farm last saw her dam (null when she's offline); pages work out the rest with calfAt
function calvesOf(room: string, now: number, online?: { name: string; x: number; z: number }[]) {
  const rows = stmt(db(), "select n, dam, x, z, born from calves where room = ? order by n desc limit ?")
    .all(room, CALVES_SHOWN) as { n: number; dam: string; x: number; z: number; born: number }[];
  const list = rows.length ? (online ?? cowsOnline(room, now)) : [];
  return rows.map((c) => {
    const mom = list.find((o) => o.name === c.dam && worldFor(room).dryAt(o.x, o.z));
    return { name: "CALF" + c.n, dam: c.dam, x: c.x, z: c.z, born: c.born, mom: mom ? { x: mom.x, z: mom.z } : null };
  });
}
