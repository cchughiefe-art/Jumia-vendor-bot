import test from "node:test";
import assert from "node:assert/strict";
import { calculateIssuedCredits } from "../src/billing/ledger.js";

 test("ledger counts charged, reserved and released usage against issued credits", () => {
  const report = calculateIssuedCredits({
    user: "123", mode: "credits", balance: { available: 7, held: 2, used: 3 },
    paid: 5, gifts: 4, trial: 3,
    usageRows: [
      { state: "charged", creditSource: "paid" },
      { state: "charged", creditSource: "trial" },
      { state: "charged", creditSource: "gifted" },
      { state: "reserved", creditSource: "paid" },
      { state: "reserved", creditSource: "trial" },
      { state: "released", creditSource: "paid" },
    ],
  });
  assert.deepEqual(report.expected, { available: 7, held: 2, used: 3 });
  assert.equal(report.mismatch, false);
  assert.equal(report.counts.released, 1);
});

test("ledger keeps gifted bonus reservations separate from standard credits", () => {
  const report = calculateIssuedCredits({
    user: "123", mode: "credits", balance: { available: 9, held: 1, used: 1 },
    paid: 8, gifts: 3, trial: 0,
    usageRows: [
      { state: "charged", creditSource: "bonus" },
      { state: "reserved", creditSource: "bonus" },
    ],
    bonus: { available: 1, held: 1, used: 1 },
  });
  assert.deepEqual(report.expected, { available: 9, held: 1, used: 1 });
  assert.deepEqual(report.bonusExpected, { available: 1, held: 1, used: 1 });
  assert.equal(report.mismatch, false);
});

test("ledger flags inconsistent available and held counters", () => {
  const report = calculateIssuedCredits({
    user: "123", mode: "credits", balance: { available: 99, held: 0, used: 0 },
    paid: 10, gifts: 0, trial: 0, usageRows: [{ state: "reserved", creditSource: "paid" }],
  });
  assert.equal(report.mismatch, true);
  assert.deepEqual(report.expected, { available: 9, held: 1, used: 0 });
});
