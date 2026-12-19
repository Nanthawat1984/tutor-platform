import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStripeDisputeMovements, summarizeStripeDisputeLoss } from './stripe-dispute-loss';

const debit = { id: 'txn_debit', currency: 'thb', amount: -10000, fee: 500, net: -10500 };
test('dispute fees remain separate from principal loss', () => {
  assert.deepEqual(summarizeStripeDisputeLoss([debit]), {
    principalLossSatang: 10000, platformFeeLossSatang: 500, netLossSatang: 10500,
  });
});
test('fund reinstatement offsets principal while retained fees remain platform costs', () => {
  assert.deepEqual(summarizeStripeDisputeLoss([debit, { id: 'txn_credit', currency: 'thb', amount: 10000, fee: 0, net: 10000 }]), {
    principalLossSatang: 0, platformFeeLossSatang: 500, netLossSatang: 500,
  });
});
test('repeated identical movements count once and conflicting duplicates fail', () => {
  assert.equal(parseStripeDisputeMovements([debit,debit]).length, 1);
  assert.throws(() => parseStripeDisputeMovements([debit,{ ...debit,amount: -20000,net: -20500 }]), /conflicting/);
});
test('foreign currency, inconsistent net and invalid amounts are not used in loss accounting', () => {
  assert.throws(() => summarizeStripeDisputeLoss([{ ...debit,currency: 'usd' }]));
  assert.throws(() => summarizeStripeDisputeLoss([{ ...debit,net: -10000 }]));
  assert.throws(() => summarizeStripeDisputeLoss([{ ...debit,amount: NaN }]));
  assert.throws(() => summarizeStripeDisputeLoss([{ ...debit,amount: 0.5 }]));
});
