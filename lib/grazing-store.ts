import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { stmt } from './stmt.ts';
import { at, type Seg } from './bison.ts';
import { applyHit, begin, feed, GATE_RANGE, MAX_HP, need, offers, stashed } from './grazing.mjs';
import { batch2 } from './grazing-b2.mjs';
import { snapshotB3 } from './grazing-b3.mjs';

type Spot = { x: number; z: number };
type Identity = { room: string; name: string };
type State = {
  awaitingFirstBite?: boolean; pendingDeathDay?: number; lastBiteDay?: number;
  hp: number; rev: number; life: number; deathCause: string | null; run: ReturnType<typeof begin> | null;
  drownAt?: number;
  checked: number; lastCharge: number; storm: { slot: number; kind: string; next: number; until: number; pulses: number } | null;
};
export function initGrazing(db: DatabaseSync) {
  db.exec(`create table if not exists grazing (room text not null, name text not null, state text not null, primary key(room,name));
    create table if not exists bison_charges (room text not null, t0 real not null, seg text not null, primary key(room,t0));
    create index if not exists sessions_owner on sessions(room,name,created_at)`);
}
export function loadGrazing(db: DatabaseSync, cow: Identity, now: number): State {
  const row = stmt(db, 'select state from grazing where room=? and name=?').get(cow.room, cow.name);
  return row ? JSON.parse(String(row.state)) : { hp: MAX_HP, rev: 0, life: 0, deathCause: null, run: null, checked: now, lastCharge: -1, storm: null };
}
export function storeGrazing(db: DatabaseSync, cow: Identity, s: State) {
  stmt(db, 'insert into grazing values(?,?,?) on conflict(room,name) do update set state=excluded.state').run(cow.room, cow.name, JSON.stringify(s));
}
export function grazeOnFood(s: State, foodPoints: number, now: number, taste?: string) {
  s.run ??= begin(randomBytes(16).toString('hex'), now, s.hp);
  feed(s.run, foodPoints, taste);
  s.hp = s.run.hp;
}
export const utcDay = (now: number) => Math.floor(now / 86_400_000);
export function snapshot(s: State) {
  const r = s.run;
  return { drownAt: s.drownAt, health: s.hp, maxHealth: MAX_HP, life: s.life, deathCause: s.deathCause,
    grazing: r && { level: r.level, xp: r.xp, need: need(r.level), buffs: r.buffs, cargo: r.cargo,
      hitsTaken: r.hitsTaken, tasted: r.tasted?.length ?? 0, ate: r.ate ?? [], recipe: r.recipe ?? [], mixes: r.mixes ?? 0,
      owl: r.owl ?? null, gate: !!r.gate, gates: r.gates ?? 0,
      ...batch2(r),
      salted: !!r.salted, cellar: r.cellar ?? null, toll: r.toll ? { x: r.toll.x, z: r.toll.z } : null, tolls: r.tolls ?? 0,
      straw: !!r.straw, leaves: r.leaves ?? 0, wagons: r.wagons ?? 0,
      ...snapshotB3(r),
      offer: r.xp >= need(r.level) ? offers(r.seed, r.level, r.buffs, r.rerolls) : [] } };
}
export function rememberCharge(db: DatabaseSync, room: string, charge: Seg) {
  stmt(db, 'delete from bison_charges where room=? and t0<?').run(room, charge.t0 - 60_000);
  stmt(db, 'insert into bison_charges values(?,?,?) on conflict do nothing').run(room, charge.t0, JSON.stringify(charge));
}

// Check closest approach of the two moving bodies within the charge's lifetime. A
// delayed report cannot move the cow for more than its saved five seconds of travel.
function closest(charge: Seg, a: Spot, b: Spot, from: number, now: number) {
  const walkStart = Math.max(from, now - 5000);
  function delta(t: number) {
    const k = now > walkStart ? Math.max(0, (t - walkStart) / (now - walkStart)) : 1, p = at(charge, t);
    return { x: a.x + (b.x - a.x) * k - p.x, z: a.z + (b.z - a.z) * k - p.z };
  }
  const lo = Math.max(from, charge.t0), hi = Math.min(now, charge.t1);
  if (lo > hi || charge.t1 <= charge.t0) return Infinity;
  function gap(t: number, end: number) {
    const p = delta(t), q = delta(end), dx = q.x-p.x, dz = q.z-p.z;
    const k = Math.min(1, Math.max(0, -(p.x*dx + p.z*dz) / (dx*dx + dz*dz || 1)));
    return Math.hypot(p.x + k*dx, p.z + k*dz);
  }
  const split = Math.max(lo, Math.min(walkStart, hi));
  return Math.min(gap(lo, split), gap(split, hi));
}
type Exposure = { slot: number; kind: string; starts: number; until: number };
export function settleDamage(db: DatabaseSync, room: string, s: State, a: Spot, b: Spot, now: number,
  safe: boolean, exposure: Exposure | null, bisonProof = false, swimming = false) {
  let cause: string | undefined;
  function hit(n: number, why: string) {
    const hp = applyHit(s.run ?? s, n);
    if (hp !== s.hp || !s.run) cause = why;
    s.hp = hp;
  }
  // Settle missed pulses before clearing the timer on shore, including on reconnect.
  while (s.hp > 0 && s.drownAt !== undefined && s.drownAt <= now) {
    hit(1, 'drowning');
    s.drownAt += 4000;
  }
  if (swimming) s.drownAt ??= now + 20000;
  else delete s.drownAt;
  if (!safe && !bisonProof && !swimming && s.hp > 0) {
    const charges = stmt(db, 'select seg from bison_charges where room=? and t0>? and t0 between ? and ? order by t0')
      .all(room, s.lastCharge, Math.max(s.checked, now - 60_000) - 2500, now);
    for (const row of charges) {
      const c = JSON.parse(String(row.seg)) as Seg;
      const d = closest(c, a, b, s.checked, now), run = s.run;
      if (d < 2.4) { s.lastCharge = c.t0; hit(2, 'BISON1'); if (!s.hp) break; continue; }
      // Squeaky gate: a charge that ends without touching her, having passed close, rings the bell once.
      if (!run?.buffs.gate || run.dodged === c.t0) continue;
      if (run.near?.t0 !== c.t0) run.near = { t0: c.t0, d: Infinity };
      run.near.d = Math.min(run.near.d, d);
      if (c.t1 <= now && run.near.d < GATE_RANGE) { run.gate = true; run.gates = (run.gates || 0) + 1; run.dodged = c.t0; }
    }
  }
  // Continuous exposure: first two pulses six seconds apart, then every four.
  // Settle overdue pulses before leaving the patch; aftermath itself never hurts.
  if (s.storm && !safe) {
    while (s.hp > 0 && s.storm.next <= now && s.storm.next < s.storm.until) {
      hit(1, s.storm.kind); s.storm.next += ++s.storm.pulses >= 2 ? 4000 : 6000;
    }
  }
  if (!exposure || safe) s.storm = null;
  else {
    const first = Math.max(now, exposure.starts) + 6000;
    if (s.storm?.slot !== exposure.slot) s.storm = { ...exposure, next: first, pulses: 0 };
    else if (exposure.starts > now) s.storm.next = first;
  }
  s.checked = now;
  if (s.hp > 0) return cause ? { cause } : {};
  const kept = s.run ? stashed(s.run) : 0;
  delete s.drownAt;
  s.life++; s.deathCause = cause!; s.run = s.storm = null; s.hp = MAX_HP;
  return { cause, home: true, reason: 'death', kept };
}
