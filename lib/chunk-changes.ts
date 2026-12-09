import type { DatabaseSync } from 'node:sqlite';
import { repairTarget } from '../public/chunk-changes.mjs';
import { stmt } from './stmt.ts';

type Spot = { x: number, z: number };
type Patch = Spot & { id: string };
type Burn = Patch & { radius: number };
type Bridge = { id: string, cells: string[] };
type World = {
  centre(k: string): Spot; cellOf(x: number, z: number): string; dryAt(x: number, z: number): boolean;
  free(x: number, z: number, radius: number, avoid: Set<string>, extras: Spot[]): boolean;
};
type Event = Spot & { slot: number, stage: string, kind: string, bridge: Iterable<string> };
const VIEW = 192, FIRE_RADIUS = 27, FLOOD_SPACING = 128;

export function initChunkChanges(d: DatabaseSync) {
  d.exec(`create table if not exists harvests (
    room text not null, id text not null, x real not null, z real not null, ready_at integer not null, primary key (room,id));
    create index if not exists harvest_area on harvests(room,x,z);
    create index if not exists harvest_expiry on harvests(room,ready_at);
    create table if not exists burns (
    room text not null, id text not null, x real not null, z real not null, radius real not null, primary key (room,id));
    create index if not exists burn_area on burns(room,x,z);
    create table if not exists washouts (
    room text not null, id text not null, cells text not null, x1 real not null, x2 real not null,
    z1 real not null, z2 real not null, primary key (room,id));
    create index if not exists washout_area on washouts(room,x1,z1);
    create table if not exists damage_clock (room text primary key, slot integer not null);`);
}

function damageNear(d: DatabaseSync, room: string, x: number, z: number) {
  const reach = VIEW + FIRE_RADIUS;
  const burns = stmt(d, `select id,x,z,radius from burns where room=? and x between ? and ? and z between ? and ?`)
    .all(room,x-reach,x+reach,z-reach,z+reach) as Burn[];
  const bridges = stmt(d, `select id,cells from washouts where room=? and x1<=? and x2>=? and z1<=? and z2>=?`)
    .all(room,x+VIEW,x-VIEW,z+VIEW,z-VIEW).map(row => ({id: row.id, cells: JSON.parse(String(row.cells))}) as Bridge);
  return { burns, bridges };
}
export function localChanges(d: DatabaseSync, room: string, x: number, z: number, now: number) {
  const harvests = stmt(d, `select id,x,z,ready_at as readyAt from harvests where room=? and ready_at>? and x between ? and ? and z between ? and ?`)
    .all(room,now,x-VIEW,x+VIEW,z-VIEW,z+VIEW) as (Patch & {readyAt: number})[];
  return { harvests, ...damageNear(d, room, x, z) };
}

// One conditional write arbitrates the harvest even when two connections race.
export function harvest(d: DatabaseSync, room: string, p: Patch, now: number, readyAt: number, aftermath = false) {
  if (readyAt <= now) return false;
  const result = stmt(d, `insert into harvests(room,id,x,z,ready_at) select ?,?,?,?,?
    where ? or not exists (select 1 from burns where room=? and x between ? and ? and z between ? and ?
      and (x-?)*(x-?)+(z-?)*(z-?)<=radius*radius)
    on conflict(room,id) do update set ready_at=excluded.ready_at, x=excluded.x,z=excluded.z where harvests.ready_at<=?`)
    .run(room,p.id,p.x,p.z,readyAt,Number(aftermath),room,p.x-FIRE_RADIUS,p.x+FIRE_RADIUS,p.z-FIRE_RADIUS,p.z+FIRE_RADIUS,p.x,p.x,p.z,p.z,now);
  if (result.changes) stmt(d, 'delete from harvests where room=? and ready_at<=?').run(room, now);
  return !!result.changes;
}

export function applyStormDamage(d: DatabaseSync, room: string, world: Pick<World, 'cellOf'|'centre'>, event: Event | null) {
  if (!event || !['active','aftermath'].includes(event.stage)) return;
  const { slot, x, z, kind } = event;
  if (kind !== 'wildfire' && kind !== 'flood') return;
  const cells = kind === 'flood' ? [...new Set(event.bridge)].sort() : [];
  if (kind === 'flood' && !cells.length) return;
  d.exec('savepoint storm_damage');
  try {
    // The anchor owner settles pending slots in order. A repaired or skipped
    // event must not deal damage again even after a restart.
    const fresh = stmt(d, `insert into damage_clock values(?,?) on conflict(room) do update set slot=excluded.slot where slot<excluded.slot`).run(room, slot).changes;
    if (fresh && kind === 'wildfire') {
      stmt(d, 'insert or ignore into burns values(?,?,?,?,?)').run(room,`burn:${world.cellOf(x,z)}`,x,z,FIRE_RADIUS);
    } else if (fresh) {
      const points = cells.map(k => world.centre(k)), xs = points.map(p => p.x), zs = points.map(p => p.z);
      const x1=Math.min(...xs), x2=Math.max(...xs), z1=Math.min(...zs), z2=Math.max(...zs);
      // One local loop may lose a crossing, never a second crossing nearby.
      stmt(d, `insert into washouts select ?,?,?,?,?,?,? where not exists
        (select 1 from washouts where room=? and x1<=? and x2>=? and z1<=? and z2>=?)`)
        .run(room,`bridge:${cells[0]}`,JSON.stringify(cells),x1,x2,z1,z2,room,x2+FLOOD_SPACING,x1-FLOOD_SPACING,z2+FLOOD_SPACING,z1-FLOOD_SPACING);
    }
    d.exec('release storm_damage');
  } catch (error) {
    d.exec('rollback to storm_damage; release storm_damage'); throw error;
  }
}

export function repairChange(d: DatabaseSync, room: string, world: World, cow: Spot, id: string, extras: Spot[] = []) {
  const changes = damageNear(d,room,cow.x,cow.z);
  if (!id || repairTarget(world,changes,cow,extras,id) !== id) return false;
  const table = id.startsWith('bridge:') ? 'washouts' : 'burns';
  return !!stmt(d, `delete from ${table} where room=? and id=?`).run(room,id).changes;
}
