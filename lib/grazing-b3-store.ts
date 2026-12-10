import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { stmt } from './stmt.ts';
import { harvest } from './chunk-changes.ts';
import { loadGrazing, storeGrazing } from './grazing-store.ts';
import { EGG_CARGO, pocketCargo, shakeBurrs } from './grazing-b3.mjs';
import { MAX_HP } from './grazing.mjs';

type Spot = { x: number; z: number };
type Identity = { room: string; name: string };
type State = ReturnType<typeof loadGrazing>;
export type Run = NonNullable<State['run']> & {
  eggCall?: boolean; eggsLaid?: number; burrSlots?: number;
  eggsFound?: number; sneezeCall?: boolean; sneezes?: number; sneezed?: { zone: string; x: number; z: number; pts: number } | null;
  blanket?: number; still?: { x: number; z: number; at: number } | null; picnics?: number; healed?: number;
};
type Patch = Spot & { id: string; zone: string; pts: number; in: number };

const EGG_MS = 5 * 60_000; // an egg nobody picks up goes bad after five minutes
const EGG_RANGE = 3; // the page picks it up from 2m
const VIEW = 192;
const SNEEZE_RANGE = 90, SNEEZE_COS = Math.cos(Math.PI / 4); // within 45 degrees of her snout
const BLANKET_STILL_MS = 3000, BLANKET_RANGE = 8;

export function initB3(d: DatabaseSync) {
  d.exec(`create table if not exists eggs (room text not null, id text not null, x real not null, z real not null,
    laid integer not null, primary key(room,id))`);
}

// Golden goose: the egg lies where she was standing; any cow can pick it up once.
export function layEgg(d: DatabaseSync, room: string, at: Spot, now: number) {
  stmt(d, 'delete from eggs where room=? and laid<?').run(room, now - EGG_MS);
  stmt(d, 'insert into eggs values(?,?,?,?,?)').run(room, 'egg:' + randomBytes(8).toString('hex'), at.x, at.z, now);
}
export function eggsNear(d: DatabaseSync, room: string, at: Spot, now: number) {
  return stmt(d, `select e.id, e.x, e.z from eggs e where e.room=? and e.laid>? and e.x between ? and ? and e.z between ? and ?
    and not exists (select 1 from harvests h where h.room=e.room and h.id=e.id and h.ready_at>?)`)
    .all(room, now - EGG_MS, at.x - VIEW, at.x + VIEW, at.z - VIEW, at.z + VIEW, now) as { id: string; x: number; z: number }[];
}
// Shared through the same harvest write as food, so two cows can't both take one egg.
export function takeEgg(d: DatabaseSync, room: string, id: unknown, cow: Spot, run: Run, now: number) {
  if (typeof id !== 'string') return false;
  const egg = stmt(d, 'select id, x, z, laid from eggs where room=? and id=? and laid>?').get(room, id, now - EGG_MS) as
    { id: string; x: number; z: number; laid: number } | undefined;
  if (!egg || Math.hypot(egg.x - cow.x, egg.z - cow.z) > EGG_RANGE) return false;
  if (!harvest(d, room, egg, now, egg.laid + EGG_MS)) return false;
  pocketCargo(run, EGG_CARGO);
  run.eggsFound = (run.eggsFound || 0) + 1;
  return true;
}

// Hay fever: the sneeze harvests the nearest ripe wild patch her snout points at, for its base price.
export function sneeze(d: DatabaseSync, room: string, cow: Spot, yaw: unknown, run: Run, forage: Patch[], now: number, regrow: number) {
  run.sneezeCall = false;
  run.sneezes = (run.sneezes || 0) + 1;
  run.sneezed = null;
  if (typeof yaw !== 'number' || !Number.isFinite(yaw)) return;
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const ahead = forage.filter(p => {
    const dx = p.x - cow.x, dz = p.z - cow.z, dist = Math.hypot(dx, dz);
    return !p.in && dist <= SNEEZE_RANGE && (dx * fx + dz * fz) >= SNEEZE_COS * dist;
  }).sort((a, b) => Math.hypot(a.x - cow.x, a.z - cow.z) - Math.hypot(b.x - cow.x, b.z - cow.z));
  for (const p of ahead) {
    if (!harvest(d, room, p, now, regrow)) continue;
    pocketCargo(run, p.pts);
    run.sneezed = { zone: p.zone, x: p.x, z: p.z, pts: p.pts };
    return;
  }
}

// Picnic blanket: three seconds standing still on a charged blanket heals a heart for her and
// every online cow within 8m, by the server's own positions. Nobody hurt keeps the charge.
export function spreadBlanket(d: DatabaseSync, cow: Identity & Spot, s: State, online: { name: string; x: number; z: number }[], now: number) {
  const run = s.run as Run | null;
  if (!run?.buffs.picnic || (run.blanket || 0) < 4 || s.hp <= 0) return;
  const still = run.still;
  if (!still || Math.hypot(still.x - cow.x, still.z - cow.z) > 0.05) { run.still = { x: cow.x, z: cow.z, at: now }; return; }
  if (now - still.at < BLANKET_STILL_MS) return;
  const others = online.filter(c => c.name !== cow.name && Math.hypot(c.x - cow.x, c.z - cow.z) <= BLANKET_RANGE)
    .map(c => ({ who: { room: cow.room, name: c.name }, s: loadGrazing(d, { room: cow.room, name: c.name }, now) }))
    .filter(o => o.s.hp > 0 && o.s.hp < MAX_HP);
  if (s.hp >= MAX_HP && !others.length) return;
  for (const o of [{ who: cow, s }, ...others]) {
    o.s.hp = Math.min(MAX_HP, o.s.hp + 1);
    if (o.s.run) o.s.run.hp = o.s.hp;
    if (o.s !== s) { o.s.rev++; storeGrazing(d, o.who, o.s); }
  }
  run.blanket = 0;
  run.still = null;
  run.picnics = (run.picnics || 0) + 1;
  run.healed = others.length;
}

// After a priced bite: a sneeze harvests what her snout points at, and a fed goose lays her egg.
export function afterBite(d: DatabaseSync, room: string, cow: Spot, yaw: unknown, s: State, wild: () => Patch[], now: number, regrow: number) {
  const run = s.run as Run;
  if (run.sneezeCall) sneeze(d, room, cow, yaw, run, wild(), now, regrow);
  if (run.eggCall) { layEgg(d, room, cow, now); run.eggCall = false; run.eggsLaid = (run.eggsLaid || 0) + 1; }
}
// Burr coat: a brush leaves room for three burrs.
export function brushBurrs(s: State) {
  const run = s.run as Run | null;
  if (!run?.buffs.burr) return false;
  run.burrSlots = 3;
  return true;
}

// Burr coat: a moo shakes the burrs off for cargo.
export function mooBurrs(s: State) {
  const run = s.run;
  if (!run?.buffs.burr) return false;
  const shaken = shakeBurrs(run);
  // A full coat of burrs makes this moo's dinner bell (rung just before) ring a second time.
  const dinner = (run as Run & { dinner?: { echo?: boolean } }).dinner;
  if (shaken.full && run.buffs.dinner && dinner) dinner.echo = true;
  return true;
}
