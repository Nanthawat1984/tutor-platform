import type Stripe from 'stripe';

export type StripeTransferAllocation = {
  id: string;
  payoutId: string;
  paymentId: string;
  accountId: string;
  chargeId: string;
  amountSatang: number;
  livemode: boolean;
  paymentKind?: 'booking' | 'package';
};

function positiveSatang(value: number) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error('invalid_settlement_amount');
}

function identifier(value: string) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw new Error('invalid_settlement_identifier');
}

export function stripeTransferRequest(allocation: StripeTransferAllocation) {
  positiveSatang(allocation.amountSatang);
  for (const id of [allocation.id, allocation.payoutId, allocation.paymentId]) identifier(id);
  if (!/^acct_[A-Za-z0-9]+$/.test(allocation.accountId)
    || !/^ch_[A-Za-z0-9]+$/.test(allocation.chargeId)) throw new Error('invalid_settlement_source');
  const params: Stripe.TransferCreateParams = {
    amount: allocation.amountSatang, currency: 'thb', destination: allocation.accountId,
    source_transaction: allocation.chargeId,
    transfer_group: `tutorfinder_${allocation.paymentId}`,
    metadata: { application: 'tutorfinder', allocation_id: allocation.id,
      payment_kind: allocation.paymentKind || 'booking',
      payout_id: allocation.payoutId, payment_id: allocation.paymentId },
  };
  return { params, options: { idempotencyKey: `tutorfinder-allocation-${allocation.id}` } };
}

export function stripeReversalRequest(input: {
  recoveryId: string; transferId: string; paymentId: string; amountSatang: number;
}) {
  positiveSatang(input.amountSatang);
  identifier(input.recoveryId);
  identifier(input.paymentId);
  if (!/^tr_[A-Za-z0-9]+$/.test(input.transferId)) throw new Error('invalid_settlement_source');
  const params: Stripe.TransferCreateReversalParams = {
    amount: input.amountSatang,
    metadata: { application: 'tutorfinder', recovery_id: input.recoveryId, payment_id: input.paymentId },
  };
  return { transferId: input.transferId, params,
    options: { idempotencyKey: `tutorfinder-recovery-${input.recoveryId}` } };
}
