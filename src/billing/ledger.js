export function calculateIssuedCredits({ user, mode, balance, paid, gifts, trial, usageRows, bonus: currentBonus }) {
  const counts = { charged: 0, reserved: 0, released: 0, trial: 0, bonus: 0, paid: 0 };
  for (const row of usageRows) {
    if (Object.hasOwn(counts, row.state)) counts[row.state]++;
    if (row.state === 'charged' || row.state === 'reserved') {
      if (Object.hasOwn(counts, row.creditSource)) counts[row.creditSource]++;
    }
  }
  const issued = paid + (currentBonus ? 0 : gifts) + trial;
  const expected = {
    available: issued - counts.charged - counts.reserved,
    held: counts.reserved,
    used: counts.charged,
  };
  const bonusCharged = usageRows.filter(row => row.state === 'charged' && row.creditSource === 'bonus').length;
  const bonusHeld = usageRows.filter(row => row.state === 'reserved' && row.creditSource === 'bonus').length;
  const bonusExpected = {
    available: gifts - bonusCharged - bonusHeld,
    held: bonusHeld,
    used: bonusCharged,
  };
  const bonus = currentBonus || { available: 0, held: 0, used: 0 };
  return {
    user,
    mode,
    balance,
    expected,
    issued: { paid, trial, gifted: gifts, total: issued },
    bonus,
    bonusExpected,
    counts,
    mismatch: balance.available !== expected.available ||
      balance.held !== expected.held ||
      balance.used !== expected.used ||
      (currentBonus &&
        (bonus.available !== bonusExpected.available ||
          bonus.held !== bonusExpected.held ||
          bonus.used !== bonusExpected.used)),
  };
}
