export const MAX_HP = 3;

export const BUFFS = {
  magnet: { icon: '🧲', name: 'Hay magnet', description: 'Reach farther for food. Each rank adds a little less reach.' },
  rumen: { icon: '☘️', name: 'Spare rumen', description: '+1 XP from every bite per rank.' },
  clover: { icon: '🍀', name: 'Clover cure', description: 'Heal a heart every 4 bites. Upgrades shorten it to 3, 2, then 1 bite.' },
  pannier: { icon: '🧺', name: 'Hay pannier', description: '+1 cargo from every bite per rank.' },
  hide: { icon: '🛡️', name: 'Thick hide', description: 'Survive one more bison hit or disaster exposure.' },
};

// Seed is only picker entropy. The server starts the build on the first validated bite.
export function begin(seed, now, hp = MAX_HP) {
  /** @type {Record<string, number>} */
  const buffs = {};
  return { seed, started: now, level: 1, xp: 0, buffs, cargo: 0, hp, maxHp: MAX_HP, cureBites: 0, hitsTaken: 0 };
}

export function need(level) {
  return 6 * level;
}

export function offers(seed, level) {
  const key = `${seed}:${level}`;
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  const deck = Object.keys(BUFFS);
  for (let i = 0; i < 3; i++) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    const j = i + (h >>> 0) % (deck.length - i);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck.slice(0, 3);
}

export function pick(run, id, level) {
  if (level !== run.level || run.xp < need(level) || !offers(run.seed, level).includes(id)) return false;
  run.xp -= need(level);
  run.level++;
  run.buffs[id] = (run.buffs[id] || 0) + 1;
  return true;
}

// Only pass the server's base food price, never the score award (which can include other bonuses).
export function feed(run, foodPoints) {
  if (!Number.isInteger(foodPoints) || foodPoints < 1 || foodPoints > 12) return;
  run.xp = Math.min(Math.max(2000, need(run.level)), run.xp + foodPoints + (run.buffs.rumen || 0));
  run.cargo = Math.min(600, run.cargo + foodPoints + (run.buffs.pannier || 0));
  if (run.hp > 0 && run.buffs.clover && ++run.cureBites >= Math.max(1, 5 - run.buffs.clover)) {
    run.hp = Math.min(run.maxHp, run.hp + 1);
    run.cureBites = 0;
  }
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

export function bonus(run, extracted) {
  return extracted ? run.cargo : 0;
}
