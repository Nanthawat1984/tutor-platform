import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-expect-error Node's built-in TypeScript runner needs the explicit extension.
import { adminCancelBookingsForAccountCleanup } from './account-cleanup.ts';
import { COLLECTIONS } from '@/types/firestore';

// ─────────────────────────────────────────────────────────────────
// In-memory mock — เพียงพอสำหรับ account-cleanup / process / parent-wallet / packages
// ─────────────────────────────────────────────────────────────────
function isIncrement(v: unknown): v is { operand: number } {
  return !!v && typeof v === 'object' && (v as any).constructor?.name === 'NumericIncrementTransform';
}
function isServerTimestamp(v: unknown): boolean {
  return !!v && typeof v === 'object' && (v as any).constructor?.name === 'ServerTimestampTransform';
}
function applyUpdates(obj: Record<string, any>, updates: Record<string, any>) {
  for (const [key, val] of Object.entries(updates)) {
    if (isIncrement(val)) obj[key] = (Number(obj[key]) || 0) + val.operand;
    else if (isServerTimestamp(val)) obj[key] = Date.now();
    else obj[key] = val;
  }
}
function makeMockDb() {
  const store: Record<string, Record<string, any>> = {};
  let nextId = 0;
  function makeDocRef(name: string, id: string) {
    const path = `${name}/${id}`;
    return {
      id,
      path,
      get: async () => ({
        exists: !!store[path],
        data: () => (store[path] ? { ...store[path] } : undefined),
        id,
        ref: makeDocRef(name, id),
      }),
      update: (data: Record<string, any>) => {
        if (!store[path]) store[path] = {};
        applyUpdates(store[path], data);
      },
      set: (data: Record<string, any>, opts?: { merge?: boolean }) => {
        store[path] = opts?.merge ? { ...(store[path] || {}), ...data } : { ...data };
      },
      delete: () => { delete store[path]; },
    };
  }
  const mockTx = {
    get: async (ref: any) => {
      const snap = store[ref.path];
      return { exists: !!snap, data: () => (snap ? { ...snap } : undefined), id: ref.id };
    },
    update: (ref: any, data: Record<string, any>) => {
      if (!store[ref.path]) store[ref.path] = {};
      applyUpdates(store[ref.path], data);
    },
    set: (ref: any, data: Record<string, any>) => { store[ref.path] = { ...data }; },
  };
  return {
    collection(name: string) {
      return {
        doc(id?: string) {
          if (!id) id = `auto-${nextId++}`;
          return makeDocRef(name, id);
        },
        add: (data: Record<string, any>) => {
          const id = `auto-${nextId++}`;
          store[`${name}/${id}`] = { ...data };
          return { id, ref: makeDocRef(name, id) };
        },
        where: (field: string, op: string, value: any) => {
          if (op !== '==') throw new Error(`mock supports only == (got ${op})`);
          const matches = () =>
            Object.entries(store)
              .filter(([p]) => p.startsWith(`${name}/`))
              .filter(([, d]) => d[field] === value)
              .map(([p, d]) => ({ id: p.split('/')[1], data: () => ({ ...d }), ref: makeDocRef(name, p.split('/')[1]) }));
          return {
            limit: (_n: number) => ({ get: async () => snap(matches()) }),
            get: async () => snap(matches()),
          };
        },
        limit: () => ({ get: async () => snap(all()) }),
        get: async () => snap(all()),
      };
      function all() {
        return Object.entries(store).filter(([p]) => p.startsWith(`${name}/`))
          .map(([p, d]) => ({ id: p.split('/')[1], data: () => ({ ...d }), ref: makeDocRef(name, p.split('/')[1]) }));
      }
    },
    runTransaction: (cb: (tx: any) => Promise<any>) => cb(mockTx),
    _store: store,
  };
  function snap(docs: any[]) {
    return { empty: docs.length === 0, size: docs.length, docs, forEach: (fn: any) => docs.forEach(fn) };
  }
}

const seedPaidBooking = (db: any, id: string, o: {
  teacherId?: string; parent?: string; paidWithCredit?: boolean;
  purchaseId?: string; amount?: number; net?: number; released?: boolean; walletPending?: number;
} = {}) => {
  const teacherId = o.teacherId || 't1';
  const parentId = o.parent || 'par1';
  db._store[`${COLLECTIONS.BOOKINGS}/${id}`] = {
    status: 'confirmed',
    parentId,
    teacherId,
    notes: '',
    ...(o.paidWithCredit ? { paidWithCredit: true, packagePurchaseId: o.purchaseId } : {}),
  };
  if (!o.paidWithCredit) {
    db._store[`${COLLECTIONS.PAYMENTS}/p_${id}`] = {
      bookingId: id,
      parentId,
      teacherId,
      amount: o.amount ?? 500,
      netAmount: o.net ?? 400,
      status: 'paid',
      kind: 'session',
      escrowProcessed: true,
      ...(o.released ? { payoutAmount: 388, taxWithheld: 12, taxWithheldAt: Date.now() } : {}),
    };
    if (!o.released && o.walletPending !== undefined) {
      db._store[`${COLLECTIONS.WALLETS}/${teacherId}`] = {
        teacherId,
        pendingBalance: o.walletPending,
        availableBalance: 0,
        totalEarned: 0,
      };
    } else if (o.released) {
      db._store[`${COLLECTIONS.WALLETS}/${teacherId}`] = {
        teacherId,
        pendingBalance: 0,
        availableBalance: 388,
        totalEarned: 388,
      };
    }
  }
};

// ─────────────────────────────────────────────────────────────────
// สถานการณ์ข้อมูลจริง (base tutor): admin ลบบัญชีผู้ปกครอง → force-cancel
// บุคกิ้ง paid ยังไม่ปล่อย escrow — ต้องคืนเงินผู้ปกครอง + ตัด pending ครู
// ─────────────────────────────────────────────────────────────────
test('adminCleanup: paid ยังไม่ปล่อย escrow → คืน wallet ผู้ปกครอง + ตัด pending ครู + ป้าย refund', async () => {
  const db = makeMockDb();
  // ครูเดียว 2 การจอง (net 400 × 2), wallet เริ่ม pending 800
  seedPaidBooking(db, 'b1', { walletPending: 800 });
  seedPaidBooking(db, 'b2', { walletPending: 800 });
  db._store[`${COLLECTIONS.PARENT_WALLETS}/par1`] = { parentId: 'par1', balance: 0, totalCredited: 0, totalSpent: 0 };

  const res = await adminCancelBookingsForAccountCleanup(db as any, {
    bookingIds: ['b1', 'b2'],
    note: 'ยกเลิกโดย admin (ลบบัญชีผู้ปกครอง)',
  });

  assert.equal(res.bookingsCancelled, 2);
  assert.equal(res.refundTotal, 1000, 'คืน gross 500 × 2');
  assert.equal(res.escrowNeutralized, 2);

  const parentWallet = db._store[`${COLLECTIONS.PARENT_WALLETS}/par1`];
  assert.equal(parentWallet.balance, 1000, 'ผู้ปกครองได้เงินคืนเข้า wallet เต็มก้อนที่จ่ายจริง');

  const teacherWallet = db._store[`${COLLECTIONS.WALLETS}/t1`];
  assert.equal(teacherWallet.pendingBalance, 0, 'pending ต้องถูกตัดให้เหลือ 0 (ไม่ติดลบ)');

  for (const b of ['b1', 'b2']) {
    const pay = db._store[`${COLLECTIONS.PAYMENTS}/p_${b}`];
    assert.equal(pay.refundDestination, 'parent_wallet_credit');
    assert.equal(pay.refundAmount, 500);
    assert.ok(pay.adminCancelRefund, 'ต้องมี trail adminCancelRefund');
    assert.equal(db._store[`${COLLECTIONS.BOOKINGS}/${b}`].status, 'cancelled');
    assert.match(db._store[`${COLLECTIONS.BOOKINGS}/${b}`].notes, /ลบบัญชีผู้ปกครอง/);
  }
});

test('adminCleanup: escrow ปล่อยแล้ว (payoutAmount มีแล้ว) → คืนผู้ปกครองแต่ไม่แตะ pending ครู', async () => {
  const db = makeMockDb();
  seedPaidBooking(db, 'b3', { released: true });
  const res = await adminCancelBookingsForAccountCleanup(db as any, { bookingIds: ['b3'], note: 'x' });
  assert.equal(res.refundTotal, 500);
  assert.equal(db._store[`${COLLECTIONS.PARENT_WALLETS}/par1`].balance, 500);
  const w = db._store[`${COLLECTIONS.WALLETS}/t1`];
  assert.equal(w.pendingBalance, 0, 'ไม่มี pending เดิม — ห้ามหักเพิ่ม');
  assert.equal(w.totalEarned, 388, 'รายได้ที่ครูได้ไปแล้วไม่ถูกล้วง');
});

test('adminCleanup: payment pending/awaiting_review → ยกเลิกเฉย ๆ ไม่มีเงินคืน', async () => {
  const db = makeMockDb();
  db._store[`${COLLECTIONS.BOOKINGS}/b4`] = { status: 'pending', parentId: 'par1', teacherId: 't1' };
  db._store[`${COLLECTIONS.PAYMENTS}/p_b4`] = { bookingId: 'b4', parentId: 'par1', teacherId: 't1', amount: 500, netAmount: 400, status: 'awaiting_review' };
  const res = await adminCancelBookingsForAccountCleanup(db as any, { bookingIds: ['b4'], note: 'x' });
  assert.equal(res.refundTotal, 0);
  assert.equal(db._store[`${COLLECTIONS.PAYMENTS}/p_b4`].status, 'cancelled');
  assert.equal(db._store[`${COLLECTIONS.BOOKINGS}/b4`].status, 'cancelled');
  assert.ok(!db._store[`${COLLECTIONS.PARENT_WALLETS}/par1`], 'ไม่สร้าง wallet คืนเงิน');
});

test('adminCleanup: จองด้วยเครดิตแพ็กเกจ → คืนเครดิต 1 ครั้ง (refundPackageCredit)', async () => {
  const db = makeMockDb();
  seedPaidBooking(db, 'b5', { paidWithCredit: true, purchaseId: 'pu1' });
  db._store[`${COLLECTIONS.PACKAGE_PURCHASES}/pu1`] = {
    parentId: 'par1', teacherId: 't1', sessionsTotal: 10, sessionsUsed: 2, sessionsRemaining: 8,
    status: 'active', lowCreditNotified: false,
  };
  const res = await adminCancelBookingsForAccountCleanup(db as any, { bookingIds: ['b5'], note: 'x' });
  assert.equal(res.refundTotal, 0, 'เครดิตไม่ใช่เงินสด');
  const pu = db._store[`${COLLECTIONS.PACKAGE_PURCHASES}/pu1`];
  assert.equal(pu.sessionsRemaining, 9, 'คืนเครดิต 1 ครั้ง');
  assert.equal(pu.sessionsUsed, 1);
});

test('adminCleanup: เรียกซ้ำบน booking เดิม → ไม่คืนซ้ำ (idempotent)', async () => {
  const db = makeMockDb();
  seedPaidBooking(db, 'b1', { walletPending: 400 });
  db._store[`${COLLECTIONS.PARENT_WALLETS}/par1`] = { parentId: 'par1', balance: 0, totalCredited: 0, totalSpent: 0 };
  await adminCancelBookingsForAccountCleanup(db as any, { bookingIds: ['b1'], note: 'x' });
  await adminCancelBookingsForAccountCleanup(db as any, { bookingIds: ['b1'], note: 'x' });
  assert.equal(db._store[`${COLLECTIONS.PARENT_WALLETS}/par1`].balance, 500, 'เครดิตครั่งเดียวเท่านั้น');
  const w = db._store[`${COLLECTIONS.WALLETS}/t1`];
  assert.equal(w.pendingBalance, 0, 'pending ไม่หักซ้ำ');
});

// บุ๋ม 1: จองด้วยเครดิตแพ็กเกจ ยิงซ้ำต้องไม่คืนเครดิตซ้ำ
test('บุ๋ม1: จองเครดิตแพ็กเกจถูกยิงซ้ำ → คืนเครดิตเพียงครั้งเดียว', async () => {
  const db = makeMockDb();
  seedPaidBooking(db, 'b5', { paidWithCredit: true, purchaseId: 'pu1' });
  db._store[`${COLLECTIONS.PACKAGE_PURCHASES}/pu1`] = {
    parentId: 'par1', teacherId: 't1', sessionsTotal: 10, sessionsUsed: 2, sessionsRemaining: 8,
    status: 'active', lowCreditNotified: false,
  };
  await adminCancelBookingsForAccountCleanup(db as any, { bookingIds: ['b5'], note: 'x' });
  await adminCancelBookingsForAccountCleanup(db as any, { bookingIds: ['b5'], note: 'x' });
  const pu = db._store[`${COLLECTIONS.PACKAGE_PURCHASES}/pu1`];
  assert.equal(pu.sessionsRemaining, 9, 'คืนเครดิตครั้งเดียว — ห้าม +2');
  const bk = db._store[`${COLLECTIONS.BOOKINGS}/b5`];
  assert.ok(bk.accountCleanupRefunded, 'booking ต้องมี marker กันคืนซ้ำ');
});

// บุ๋ม 2: หมายเหตุบน booking ต้องไม่ถูกแปะซ้ำเมื่อยิงซ้ำ
test('บุ๋ม2: ยิงซ้ำด้วยหมายเหตุเดิม → notes ไม่ถูกแปะซ้ำ', async () => {
  const db = makeMockDb();
  seedPaidBooking(db, 'b1', { walletPending: 400 });
  db._store[`${COLLECTIONS.PARENT_WALLETS}/par1`] = { parentId: 'par1', balance: 0, totalCredited: 0, totalSpent: 0 };
  await adminCancelBookingsForAccountCleanup(db as any, { bookingIds: ['b1'], note: 'x' });
  await adminCancelBookingsForAccountCleanup(db as any, { bookingIds: ['b1'], note: 'x' });
  const notes = db._store[`${COLLECTIONS.BOOKINGS}/b1`].notes;
  assert.equal((notes.match(/\bx\b/g) || []).length, 1, 'หมายเหตุต้องมีครั้งเดียว');
});
