import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { applyStormDamage, harvest, initChunkChanges, localChanges, repairChange } from '../lib/chunk-changes.ts';
import { worldFor } from '../lib/world.mjs';
import { closedCells, repairTarget } from '../public/chunk-changes.mjs';

function store(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'changed-trails-')), path = join(dir,'farm.db');
  let d = new DatabaseSync(path); initChunkChanges(d);
  t.after(() => { d.close(); rmSync(dir, {recursive:true,force:true}); });
  return { get db() { return d; }, reopen() { d.close(); d = new DatabaseSync(path); initChunkChanges(d); } };
}

const room='test-changed-road', world=worldFor(room);
test('shared patches regrow on time after restart, without writes from exploring', t => {
  const s=store(t), patch={id:'truffle:-831:914',x:-1661,z:1829};
  const near=(r: string,now: number) => localChanges(s.db,r,patch.x,patch.z,now).harvests;
  assert.equal(harvest(s.db,room,patch,100,200),true);
  s.reopen(); s.db.exec('pragma query_only=on');
  for(const x of [0,10000,-70000]) assert.equal(localChanges(s.db,room,x,0,150).harvests.length,0);
  assert.deepEqual(near(room,199).map(h=>[h.id,h.readyAt]),[[patch.id,200]]);
  assert.deepEqual(near('another-room',150),[]);
  s.db.exec('pragma query_only=off');
  assert.equal(harvest(s.db,'another-room',patch,150,300),true);
  assert.equal(harvest(s.db,room,patch,199,299),false);
  assert.deepEqual(near(room,200),[]);
  assert.equal(harvest(s.db,room,patch,200,400),true);
});

test('a wildfire stops normal grazing until a cow restores its edge; replay cannot reburn it', t => {
  const s=store(t), p={id:'berries:900:900',x:1801,z:1801};
  const burn={...p,stage:'active',kind:'wildfire',slot:21,bridge:new Set<string>()};
  applyStormDamage(s.db,room,world,burn); s.reopen();
  const near=()=>localChanges(s.db,room,p.x,p.z,900000);
  assert.equal(near().burns.length,1);
  assert.equal(harvest(s.db,room,p,900000,920000),false);
  assert.equal(harvest(s.db,'another-room',p,900000,920000),true);
  const {id,radius}=near().burns[0];
  assert.equal(repairChange(s.db,room,world,{x:0,z:0},id),false);
  const rim=Array.from({length:120},(_,i)=>({x:p.x+radius*Math.cos(i*Math.PI/60),z:p.z+radius*Math.sin(i*Math.PI/60)})).find(q=>world.free(q.x,q.z))!;
  assert.equal(repairChange(s.db,room,world,rim,id),true);
  s.reopen(); applyStormDamage(s.db,room,world,burn);
  assert.deepEqual(near().burns,[]);
  assert.equal(harvest(s.db,room,p,900000,920000),true);
});

test('two floods near the same road leave one gap, blocked until a cow repairs it from an open bank', t => {
  const s=store(t), bridges=(world.crossings as {kind:string, cells:string[]}[]).filter(b=>b.kind==='bridge');
  const first=bridges[0], at=world.centre(first.cells[0]);
  const second=bridges.find(b=>b!==first && b.cells.some(k=>{const q=world.centre(k);return Math.hypot(q.x-at.x,q.z-at.z)<110;}))!;
  const flood=(slot: number, cells: string[])=>applyStormDamage(s.db,room,world,{...at,stage:'aftermath',kind:'flood',slot,bridge:new Set(cells)});
  flood(31,first.cells); flood(32,second.cells); s.reopen();
  const near=()=>localChanges(s.db,room,at.x,at.z,900000);
  assert.equal(near().bridges.length,1);
  const id=near().bridges[0].id, lost=closedCells(near());
  assert.deepEqual(lost,new Set(first.cells));
  const deck=first.cells.map(k=>world.centre(k)).find(q=>world.free(q.x,q.z))!;
  assert.equal(world.free(deck.x,deck.z,.8,lost),false);
  assert.equal(repairChange(s.db,room,world,deck,id),false);
  assert.equal(repairChange(s.db,room,world,{x:0,z:0},id),false);
  const adjacent=first.cells.flatMap(k=>{const q=world.centre(k);return [[2,0],[-2,0],[0,2],[0,-2]].map(([dx,dz])=>({x:q.x+dx,z:q.z+dz}));});
  const bank=adjacent.find(q=>world.free(q.x,q.z,.8,lost))!;
  assert.equal(repairTarget(world,near(),bank),id);
  assert.equal(repairChange(s.db,room,world,bank,id,[bank]),false);
  assert.equal(repairChange(s.db,'another-room',world,bank,id),false);
  assert.deepEqual(closedCells(near()),lost);
  assert.equal(repairChange(s.db,room,world,bank,id),true);
  s.reopen(); flood(31,first.cells); flood(32,second.cells);
  assert.deepEqual(near().bridges,[]);
  assert.equal(world.free(deck.x,deck.z,.8,closedCells(near())),true);
});
