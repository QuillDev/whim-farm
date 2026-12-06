// Shared cow1 lease math (60 monthly hay payments of $200 at 6%/yr, paid at month end).
export const MONTHLY_PAYMENT = 200;
export const LEASE_MONTHS = 60;
export const MONTHLY_RATE = 0.06 / 12;
export const LEASE_PV =
  (MONTHLY_PAYMENT * (1 - Math.pow(1 + MONTHLY_RATE, -LEASE_MONTHS))) / MONTHLY_RATE;

export function formatUsd(amount) {
  return (
    '$' +
    amount.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

export function leaseLiability(paymentsMade) {
  const k = Math.min(paymentsMade, LEASE_MONTHS);
  const growth = Math.pow(1 + MONTHLY_RATE, k);
  return Math.max(0, LEASE_PV * growth - (MONTHLY_PAYMENT * (growth - 1)) / MONTHLY_RATE);
}

export function leaseScheduleRows() {
  const totalPayments = MONTHLY_PAYMENT * LEASE_MONTHS;
  return [
    ['total hay payments (60 × $200)', totalPayments],
    ['lease liability (pv of hay)', LEASE_PV],
    ['right-of-use asset, day one', LEASE_PV],
    ['interest on the hay, over the term', totalPayments - LEASE_PV],
    ['monthly rou amortization', LEASE_PV / LEASE_MONTHS],
  ];
}
