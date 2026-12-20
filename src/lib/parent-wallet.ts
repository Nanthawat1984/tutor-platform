// Shared parent wallet transaction kind.
// D1 runtime operations live in @/lib/payments/d1-parent-wallet.

export type ParentWalletTxKind = 'refund' | 'spend' | 'reversal' | 'adjust';
