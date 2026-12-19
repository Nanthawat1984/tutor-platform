import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-expect-error Node's built-in TypeScript runner needs the explicit extension.
import { calculateTaxWithholding } from './tax-withholding.ts';

test('withholding is exempt below 1,000 baht and applies at the threshold', () => {
  assert.deepEqual(calculateTaxWithholding(99_999), {
    taxWithheldSatang: 0,
    payoutAmountSatang: 99_999,
    taxExemptReason: 'below_threshold_1000',
  });
  assert.deepEqual(calculateTaxWithholding(100_000), {
    taxWithheldSatang: 3_000,
    payoutAmountSatang: 97_000,
    taxExemptReason: null,
  });
});

test('withholding rounds to the nearest satang', () => {
  assert.deepEqual(calculateTaxWithholding(123_450), {
    taxWithheldSatang: 3_704,
    payoutAmountSatang: 119_746,
    taxExemptReason: null,
  });
});

test('withholding rejects negative and non-integer satang amounts', () => {
  assert.throws(() => calculateTaxWithholding(-1), /invalid_net_amount/);
  assert.throws(() => calculateTaxWithholding(100_000.5), /invalid_net_amount/);
});
