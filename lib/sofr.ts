import type { DatabaseSync } from 'node:sqlite';
import { stmt } from './stmt.ts';

export type Sofr = { percentRate: number; effectiveDate: string };
export const utcDay = (now: number) => Math.floor(now / 86_400_000);
const url = 'https://markets.newyorkfed.org/api/rates/secured/sofr/last/1.json';

export function initSofr(db: DatabaseSync) {
  // Verified NY Fed observation for first boot if the feed is unavailable.
  db.exec(`create table if not exists sofr (id integer primary key, percentRate real not null, effectiveDate text not null, attempted integer not null);
    insert or ignore into sofr values (1, 3.91, '2026-12-04', -1)`);
}
async function refresh(db: DatabaseSync, day: number) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000), cache: 'no-store' });
    if (!response.ok) return;
    const rate = (await response.json()).refRates?.[0];
    if (rate?.type !== 'SOFR' || !Number.isFinite(rate.percentRate) || rate.percentRate <= 0 ||
        !/^\d{4}-\d{2}-\d{2}$/.test(rate.effectiveDate) || !Number.isFinite(Date.parse(rate.effectiveDate)) ||
        new Date(rate.effectiveDate).toISOString().slice(0, 10) !== rate.effectiveDate || Date.parse(rate.effectiveDate) > Date.now()) return;
    stmt(db, 'update sofr set percentRate=?, effectiveDate=? where id=1 and attempted=? and effectiveDate<=?')
      .run(rate.percentRate, rate.effectiveDate, day, rate.effectiveDate);
  } catch { /* Banking continues with the last published observation. */ }
}
export function currentSofr(db: DatabaseSync, now: number): Sofr {
  const { attempted, ...rate } = stmt(db, 'select percentRate,effectiveDate,attempted from sofr where id=1').get() as Sofr & { attempted: number };
  const day = utcDay(now);
  if (attempted < day && stmt(db, 'update sofr set attempted=? where id=1 and attempted<?').run(day, day).changes) {
    void refresh(db, day);
  }
  return rate;
}
