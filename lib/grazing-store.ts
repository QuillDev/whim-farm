import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { stmt } from './stmt.ts';
import { utcDay, type Sofr } from './sofr.ts';
import { at, type Seg } from './bison.ts';
import { applyHit, begin, feed, MAX_HP, need, offers } from './grazing.mjs';

type Spot = { x: number; z: number };
type Identity = { room: string; name: string };
type State = {
  awaitingFirstBite?: boolean; pendingDeathDay?: number; lastBiteDay?: number;
  barn?: { balance: number; day: number; paid: number; remainder?: number };
  hp: number; rev: number; life: number; deathCause: string | null; run: ReturnType<typeof begin> | null;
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
export function grazeOnFood(s: State, foodPoints: number, now: number) {
  s.run ??= begin(randomBytes(16).toString('hex'), now, s.hp);
  feed(s.run, foodPoints);
  s.hp = s.run.hp;
}
// A basis point over a 360-day year earns 1/3,600,000 of a point per hay.
const point = 3_600_000;
export function accrueBarn(s: State, now: number, rate: Sofr, deposit = 0) {
  if (!s.barn && !deposit) return 0;
  const barn = s.barn ??= { balance: 0, day: -1, paid: 0 };
  barn.balance += deposit;
  const day = utcDay(now);
  if (day <= barn.day) return 0;
  const earned = Math.min(3 * point, barn.balance * Math.round(rate.percentRate * 100));
  const total = (barn.remainder ?? 0) + earned;
  barn.remainder = total % point;
  barn.day = day;
  barn.paid = Math.floor(total / point);
  return barn.paid;
}
export function snapshot(s: State, now: number, sofr: Sofr) {
  const r = s.run;
  return { health: s.hp, maxHealth: MAX_HP, life: s.life, deathCause: s.deathCause,
    barn: { sofr, balance: s.barn?.balance ?? 0, interestToday: s.barn?.day === utcDay(now) ? s.barn.paid : 0 },
    grazing: r && { level: r.level, xp: r.xp, need: need(r.level), buffs: r.buffs, cargo: r.cargo,
      hitsTaken: r.hitsTaken, offer: r.xp >= need(r.level) ? offers(r.seed, r.level) : [] } };
}
export function rememberCharge(db: DatabaseSync, room: string, charge: Seg) {
  stmt(db, 'delete from bison_charges where room=? and t0<?').run(room, charge.t0 - 60_000);
  stmt(db, 'insert into bison_charges values(?,?,?) on conflict do nothing').run(room, charge.t0, JSON.stringify(charge));
}

// Check closest approach of the two moving bodies within the charge's lifetime. A
// delayed report cannot move the cow for more than its saved five seconds of travel.
function contact(charge: Seg, a: Spot, b: Spot, from: number, now: number) {
  const walkStart = Math.max(from, now - 5000);
  function delta(t: number) {
    const k = now > walkStart ? Math.max(0, (t - walkStart) / (now - walkStart)) : 1, p = at(charge, t);
    return { x: a.x + (b.x - a.x) * k - p.x, z: a.z + (b.z - a.z) * k - p.z };
  }
  const lo = Math.max(from, charge.t0), hi = Math.min(now, charge.t1);
  if (lo > hi || charge.t1 <= charge.t0) return false;
  function overlaps(t: number, end: number) {
    const p = delta(t), q = delta(end), dx = q.x-p.x, dz = q.z-p.z;
    const k = Math.min(1, Math.max(0, -(p.x*dx + p.z*dz) / (dx*dx + dz*dz || 1)));
    return Math.hypot(p.x + k*dx, p.z + k*dz) < 2.4;
  }
  const split = Math.max(lo, Math.min(walkStart, hi));
  return overlaps(lo, split) || overlaps(split, hi);
}
type Exposure = { slot: number; kind: string; starts: number; until: number };
export function settleDamage(db: DatabaseSync, room: string, s: State, a: Spot, b: Spot, now: number,
  safe: boolean, exposure: Exposure | null) {
  let cause: string | undefined;
  function hit(n: number, why: string) {
    const hp = applyHit(s.run ?? s, n);
    if (hp !== s.hp || !s.run) cause = why;
    s.hp = hp;
  }
  if (!safe) {
    const charges = stmt(db, 'select seg from bison_charges where room=? and t0>? and t0 between ? and ? order by t0')
      .all(room, s.lastCharge, Math.max(s.checked, now - 60_000) - 2500, now);
    for (const row of charges) {
      const c = JSON.parse(String(row.seg)) as Seg;
      if (contact(c, a, b, s.checked, now)) { s.lastCharge = c.t0; hit(2, 'BISON1'); if (!s.hp) break; }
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
  s.life++; s.deathCause = cause!; s.run = s.storm = null; s.hp = MAX_HP;
  return { cause, home: true, reason: 'death' };
}
