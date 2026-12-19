import test from 'node:test';
import assert from 'node:assert/strict';
import { payoutStatusLabel } from './payout-status';

test('a Stripe transfer receipt identifies balance settlement, never bank arrival', () => {
  assert.match(payoutStatusLabel('paid','stripe'),/Stripe balance/);
  assert.doesNotMatch(payoutStatusLabel('paid','stripe'),/ธนาคาร/);
  assert.match(payoutStatusLabel('processing','stripe'),/กำลัง/);
});
test('manual payout and unknown states have safe Thai labels', () => {
  assert.equal(payoutStatusLabel('paid','manual'),'ยืนยันการโอนแล้ว');
  assert.equal(payoutStatusLabel('unknown'),'กำลังตรวจสอบสถานะ');
});
