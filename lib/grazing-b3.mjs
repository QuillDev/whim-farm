// Batch 3 buffs: chew it twice, hay fever, golden goose, picnic blanket, burr coat.
// The server prices all of it; feed() calls feedB3 with the base price of each bite.
export const CHEW_EVERY = 4, FEVER_EVERY = 5, GOOSE_BITES = 6, EGG_CARGO = 15, BLANKET_BITES = 4, BURRS = 3, BURR_CARGO = 2;

export function pocketCargo(run, n) {
  run.cargo = Math.min(600, run.cargo + n);
}

export function feedB3(run, base, taste) {
  const b = run.buffs;
  let extra = 0;
  // The repeat is the previous bite's base price, never its bonuses, so it can't feed on itself.
  if (b.chew && (run.chewBites = (run.chewBites || 0) + 1) >= CHEW_EVERY) {
    run.chewBites = 0;
    if (run.lastBase) {
      extra += run.lastBase;
      run.chews = (run.chews || 0) + 1;
      run.chewed = run.lastBase;
    }
  }
  run.lastBase = base;
  if (b.fever && !taste && (run.feverBites = (run.feverBites || 0) + 1) >= FEVER_EVERY) {
    run.feverBites = 0;
    run.sneezeCall = true;
  }
  if (b.goose) {
    extra -= 1;
    if ((run.gooseFed = (run.gooseFed || 0) + 1) >= GOOSE_BITES) {
      run.gooseFed = 0;
      run.eggCall = true;
    }
  }
  if (b.picnic && (run.blanket || 0) < BLANKET_BITES && (run.blanket = (run.blanket || 0) + 1) === BLANKET_BITES) run.still = null;
  if (b.burr && taste && (run.burrSlots || 0) > 0) {
    run.burrSlots--;
    run.burrs = Math.min(BURRS, (run.burrs || 0) + 1);
  }
  run.cargo = Math.min(600, Math.max(0, run.cargo + extra));
}

// A moo shakes every burr off for cargo. full says the coat was full of burrs (the dinner bell echo).
export function shakeBurrs(run) {
  const n = run.burrs || 0;
  if (!n) return { n, full: false };
  run.burrs = 0;
  run.shaken = (run.shaken || 0) + 1;
  pocketCargo(run, BURR_CARGO * n);
  return { n, full: n >= BURRS };
}

// What the page needs to draw these cues.
export function snapshotB3(r) {
  return { chewBites: r.chewBites ?? 0, chews: r.chews ?? 0, chewed: r.chewed ?? 0, feverBites: r.feverBites ?? 0,
    sneezes: r.sneezes ?? 0, sneezed: r.sneezed ?? null, gooseFed: r.gooseFed ?? 0, eggsLaid: r.eggsLaid ?? 0,
    eggsFound: r.eggsFound ?? 0, blanket: r.blanket ?? 0, picnics: r.picnics ?? 0, healed: r.healed ?? 0,
    burrs: r.burrs ?? 0, burrSlots: r.burrSlots ?? 0, shaken: r.shaken ?? 0 };
}
