import { CLOD, CRAVE } from './grazing-b2.mjs';
import { feedB3 } from './grazing-b3.mjs';

export const MAX_HP = 3;

export const BUFFS = {
  magnet: { icon: '🧲', name: 'Hay magnet', description: 'Reach farther for food. Each rank adds a little less reach.' },
  rumen: { icon: '☘️', name: 'Spare rumen', description: '+1 XP from every bite per rank.' },
  clover: { icon: '🍀', name: 'Clover cure', description: 'Heal a heart every 4 bites. Upgrades shorten it to 3, 2, then 1 bite.', max: 4 },
  pannier: { icon: '🧺', name: 'Hay pannier', description: '+1 cargo from every bite per rank.' },
  hide: { icon: '🛡️', name: 'Thick hide', description: 'Survive one more bison hit or disaster exposure.' },
  tour: { icon: '🗺️', name: 'Taste tour', description: 'The first bite of each forage kind this run (8 kinds, storm finds too) adds +5 cargo per rank.' },
  stash: { icon: '🐄', name: 'Cud stash', description: 'Rounded up by BISON1 or a storm? Keep a quarter of your cargo as points per rank, up to three quarters.', max: 3 },
  nose: { icon: '👃', name: 'Nose for trouble', description: "Stand still and sniff: your snout turns toward the nearest ripe forage kind you haven't eaten this run. No minimap pin; follow your nose.", max: 1 },
  mix: { icon: '🥜', name: 'Trail mix', description: 'Eat three different forage kinds in a row for +10 cargo per rank. Repeat a kind and the recipe starts over; hay never breaks it. You can cook the same recipe again.', max: 3 },
  owl: { icon: '🦉', name: 'Barn owl', description: 'A little owl rides with you. Every three bites it flies ahead to circle the nearest ripe forage patch, then lands back on you when you catch up.', max: 1 },
  gate: { icon: '🔔', name: 'Squeaky gate', description: 'Dodge a BISON1 charge within 5m and your cowbell rings: your next bite pays double base cargo. Getting hit doesn\'t count.', max: 1 },
  butter: { icon: '🧈', name: 'Butter hooves', description: 'Let go of trot on a downhill slope to slide. You keep your speed, but take wider turns until you hit level ground.', max: 1 },
  fence: { icon: '🪵', name: 'Fence runner', description: 'Trot alongside a fence for three seconds to charge a short burst. Turn away to spend it. Now the fence is the fast way around, not just the edge of the map.', max: 1 },
  dinner: { icon: '🛎️', name: 'Dinner bell', description: 'Moo to make nearby ripe food ring once. Rarer food rings higher. You can find truffles by ear even when the grass hides them.', max: 1 },
  mud: { icon: '🥾', name: 'Muddy boots', description: 'Crossing the bog coats your hooves. Your next three bites on dry land each shake off a clod worth +3 cargo. You want a route through the bog, not around it.', max: 1 },
  picky: { icon: '💭', name: 'Picky eater', description: 'A little thought bubble shows one forage your cow craves. Eat it for +12 cargo and roll a new craving. Other bites still pay normally.', max: 1 },
  salt: { icon: '🧂', name: 'Salt of the earth', description: 'A salt lick seasons your next berry bite (blackberries or snowberries) for double base cargo. Salt doesn\'t stack.', max: 1 },
  cellar: { icon: '📦', name: 'Storm cellar', description: 'Eating a storm-aftermath find opens a one-use drop box right there. Use it to send half your cargo home as points and keep roaming.', max: 1 },
  toll: { icon: '🌉', name: 'Bridge toll', description: 'Repair a broken bridge and hang your cowbell on it. Next time you come back to it carrying 20+ cargo, the bell banks 10 of it. Only you pay.', max: 1 },
  straw: { icon: '🌾', name: 'Last straw', description: 'At one heart, hay gives no cargo. The first bale you eat lights a trail home; unload at the barn without healing and it pays 25% extra.', max: 1 },
  leaf: { icon: '☘', name: 'Four-leaf engine', description: 'Evolution of Clover cure + Spare rumen. When Clover cure would heal you at full hearts, grow a leaf instead (up to 3). Spend three leaves to reroll a level-up choice.', max: 1, needs: ['clover', 'rumen'] },
  wagon: { icon: '🛒', name: 'Chuck wagon', description: 'Evolution of Hay magnet + Hay pannier. Every third different patch you eat drops a little bale there worth half that bite\'s base cargo. Circle back for it, or another cow can.', max: 1, needs: ['magnet', 'pannier'] },
  chew: { icon: '🦷', name: 'Chew it twice', description: "Every fourth bite repeats the previous bite's base cargo. Eat a truffle third and plain hay fourth: the hay remembers the truffle.", max: 1 },
  fever: { icon: '🤧', name: 'Hay fever', description: 'Every fifth hay bite makes you sneeze and harvest the nearest ripe wild patch your snout points at (within 90m) for its base cargo. Point your snout before you take that fifth bite.', max: 1 },
  goose: { icon: '🪿', name: 'Golden goose', description: "A goose follows you and eats one cargo from each bite. After six fed bites it lays a golden egg worth 15 cargo to the first cow to walk over it. Leave early and you've just fed a goose.", max: 1 },
  picnic: { icon: '🧺', name: 'Picnic blanket', description: 'Grazing charges your blanket. After four bites, stand still for three seconds to heal one heart for yourself and every cow within 8m. Move early, or have nobody hurt, and you keep the charge.', max: 1 },
  burr: { icon: '🦔', name: 'Burr coat', description: 'The first three wild patches you eat after brushing each stick a burr to your coat. Moo to shake them off for +2 cargo each. With Dinner bell, shaking off a full coat makes that moo ring the bell twice.', max: 1 },
};
// Berries a salted bite seasons.
export const BERRIES = ['woods', 'ridge'];
export const TOLL_AWAY = 12, TOLL_BACK = 4, TOLL_MIN = 20, TOLL_BANK = 10;
// A dodge pays when the charge passed this close without touching her (a hit is 2.4m).
export const GATE_RANGE = 5;
export const TASTES = 8;

// Seed is only picker entropy. The server starts the build on the first validated bite.
export function begin(seed, now, hp = MAX_HP) {
  /** @type {Record<string, number>} */
  const buffs = {};
  /** @type {string[]} */
  const tasted = [], ate = [], recipe = [];
  const owl = /** @type {{ x: number, z: number, zone: string } | null} */ (null);
  const spot = /** @type {{ x: number, z: number } | null} */ (null);
  const toll = /** @type {{ x: number, z: number, away: boolean } | null} */ (null);
  /** @type {string[]} */
  const patches = [];
  return { seed, started: now, level: 1, xp: 0, buffs, cargo: 0, hp, maxHp: MAX_HP, cureBites: 0, hitsTaken: 0, tasted,
    ate, recipe, mixes: 0, owl, owlBites: 0, owlCall: false, gate: false, gates: 0, near: { t0: -1, d: Infinity }, dodged: -1,
    salted: false, cellar: spot, cellared: 0, toll, tolls: 0, straw: false, leaves: 0, rerolls: 0, patches, patchCount: 0, wagons: 0 };
}

export function need(level) {
  return 6 * level;
}

// Cards at their last useful rank, and evolutions whose parts she lacks, stay out of the deck.
export function offers(seed, level, buffs = {}, rerolls = 0) {
  const key = rerolls ? `${seed}:${level}:${rerolls}` : `${seed}:${level}`;
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  /** @type {Record<string, { max?: number, needs?: string[] }>} */
  const rules = BUFFS;
  const deck = Object.keys(BUFFS).filter(id =>
    (buffs[id] || 0) < (rules[id].max ?? Infinity) && (rules[id].needs ?? []).every(n => buffs[n]));
  for (let i = 0; i < Math.min(3, deck.length); i++) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    const j = i + (h >>> 0) % (deck.length - i);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck.slice(0, 3);
}

export function pick(run, id, level) {
  if (level !== run.level || run.xp < need(level) || !offers(run.seed, level, run.buffs, run.rerolls).includes(id)) return false;
  run.xp -= need(level);
  run.level++;
  run.buffs[id] = (run.buffs[id] || 0) + 1;
  return true;
}

// Only pass the server's base food price, never the score award (which can include other bonuses).
// taste is the forage kind the server checked; hay has none.
export function feed(run, foodPoints, taste) {
  if (!Number.isInteger(foodPoints) || foodPoints < 1 || foodPoints > 12) return;
  run.xp = Math.min(Math.max(2000, need(run.level)), run.xp + foodPoints + (run.buffs.rumen || 0));
  let cargo = foodPoints + (run.buffs.pannier || 0);
  if (taste && run.buffs.tour && !(run.tasted ??= []).includes(taste)) {
    run.tasted.push(taste);
    cargo += 5 * run.buffs.tour;
  }
  if (taste && !(run.ate ??= []).includes(taste)) run.ate.push(taste);
  if (taste && run.buffs.mix) {
    const recipe = run.recipe ??= [];
    if (recipe.includes(taste)) recipe.splice(0, recipe.length, taste);
    else recipe.push(taste);
    if (recipe.length === 3) {
      cargo += 10 * run.buffs.mix;
      run.mixes = (run.mixes || 0) + 1;
      recipe.length = 0;
    }
  }
  if (run.gate) {
    cargo += foodPoints;
    run.gate = false;
  }
  if (taste && BERRIES.includes(taste) && run.salted) {
    cargo += foodPoints;
    run.salted = false;
  }
  if (taste === 'salt' && run.buffs.salt) run.salted = true;
  // Last straw: at one heart a bale feeds her but carries nothing, and the first one lights the way home.
  if (!taste && run.buffs.straw && run.hp === 1) {
    cargo = 0;
    run.straw = true;
  }
  if (run.buffs.owl && (run.owlBites = (run.owlBites || 0) + 1) >= 3) {
    run.owlBites = 0;
    run.owlCall = true;
  }
  if (run.buffs.mud && run.mud > 0 && !run.boggy) {
    cargo += CLOD;
    run.mud--;
    run.clods = (run.clods || 0) + 1;
  }
  if (taste && run.buffs.picky && taste === run.crave?.zone) {
    cargo += CRAVE;
    run.crave = null;
    run.craveLast = taste;
    run.craved = (run.craved || 0) + 1;
  }
  run.cargo = Math.min(600, run.cargo + cargo);
  if (run.hp > 0 && run.buffs.clover && ++run.cureBites >= Math.max(1, 5 - run.buffs.clover)) {
    if (run.hp >= run.maxHp && run.buffs.leaf) run.leaves = Math.min(3, (run.leaves || 0) + 1);
    else if (run.hp < run.maxHp) run.straw = false;
    run.hp = Math.min(run.maxHp, run.hp + 1);
    run.cureBites = 0;
  }
  feedB3(run, foodPoints, taste);
}

export function rangeBonus(run) {
  const rank = run?.buffs.magnet || 0;
  return 6 * rank / (rank + 3);
}

// Works before the first bite too: an idle cow only needs hp.
export function applyHit(cow, damage) {
  if (cow.hp <= 0 || !Number.isInteger(damage) || damage <= 0) return cow.hp;
  if (cow.hitsTaken < (cow.buffs?.hide || 0)) cow.hitsTaken++;
  else cow.hp = Math.max(0, cow.hp - damage);
  return cow.hp;
}

// Cargo a rounded-up cow keeps as points.
export function stashed(run) {
  return Math.floor(run.cargo * Math.min(3, run.buffs.stash || 0) / 4);
}

export function bonus(run, extracted) {
  if (!extracted) return 0;
  return run.straw ? Math.floor(run.cargo * 1.25) : run.cargo;
}

// Four-leaf engine: three leaves buy a fresh hand of cards for the level she is choosing.
export function reroll(run, level) {
  if (!run.buffs.leaf || (run.leaves || 0) < 3 || level !== run.level || run.xp < need(level)) return false;
  run.leaves -= 3;
  run.rerolls = (run.rerolls || 0) + 1;
  return true;
}
