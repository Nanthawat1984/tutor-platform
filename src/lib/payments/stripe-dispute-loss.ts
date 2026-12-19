import { z } from 'zod';

const movement = z.object({ id: z.string().regex(/^txn_[A-Za-z0-9]+$/), currency: z.literal('thb'),
  amount: z.number().int().safe(), fee: z.number().int().safe(), net: z.number().int().safe(),
}).refine(row => BigInt(row.net) === BigInt(row.amount)-BigInt(row.fee), 'inconsistent_balance_transaction');

export function parseStripeDisputeMovements(input: unknown) {
  const parsed = z.array(movement).max(1000).parse(input);
  const byId = new Map<string, z.infer<typeof movement>>();
  for (const row of parsed) {
    const prior = byId.get(row.id);
    if (prior && (prior.amount !== row.amount || prior.fee !== row.fee || prior.net !== row.net)) {
      throw new Error('conflicting_dispute_balance_transaction');
    }
    byId.set(row.id, row);
  }
  return [...byId.values()];
}

export function summarizeStripeDisputeLoss(input: unknown) {
  const rows = parseStripeDisputeMovements(input);
  let principal = 0n;
  let fees = 0n;
  let net = 0n;
  for (const row of rows) { principal += BigInt(row.amount); fees += BigInt(row.fee); net += BigInt(row.net); }
  const safe = (value: bigint) => {
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) throw new Error('dispute_total_overflow');
    return Number(value);
  };
  return { principalLossSatang: safe(principal<0n ? -principal : 0n),
    platformFeeLossSatang: safe(fees>0n ? fees : 0n), netLossSatang: safe(net<0n ? -net : 0n) };
}
