// A bison player's lunge, shared by the page (aim preview) and the server (what it pays).
// Every cow within REACH of the lunge's line loses up to TAKE points, at most HITS cows per lunge.
export const CHARGE = { min: 2, max: 8, length: 5.25, reach: 4.8, take: 8, hits: 3, cooldownMs: 15_000 };
