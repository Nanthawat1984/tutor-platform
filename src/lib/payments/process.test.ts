import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-expect-error Node's built-in TypeScript runner needs the explicit extension.
import { markPaymentPaid, releaseEscrowForBooking } from './process.ts';

// ─────────────────────────────────────────────────────────────────
// In-memory Firestore mock — surface needed by payments/process.ts:
// collection().doc().get/update/set, collection().add,
// collection().where(field,'==',v).limit(n).get(), runTransaction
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
        data: () => (store[path] ? clone(store[path]) : undefined),
        id,
        ref: makeDocRef(name, id),
      }),
      update: (data: Record<string, any>) => {
        if (!store[path]) store[path] = {};
        applyUpdates(store[path], data);
      },
      set: (data: Record<string, any>, opts?: { merge?: boolean }) => {
        store[path] = opts?.merge ? { ...store[path], ...data } : { ...data };
      },
      delete: () => { delete store[path]; },
    };
  }
  const clone = (v: any) => JSON.parse(JSON.stringify(v)) as any; // plain snapshot for tx reads
  const mockTx = {
    get: async (ref: any) => {
      const snap = store[ref.path];
      return { exists: !!snap, data: () => (snap ? clone(store[ref.path]) : undefined), id: ref.id };
    },
    update: (ref: any, data: Record<string, any>) => {
      if (!store[ref.path]) store[ref.path] = {};
      applyUpdates(store[ref.path], data);
    },
    set: (ref: any, data: Record<string, any>) => { store[ref.path] = { ...data }; },
  };
  const db = {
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
        // in-memory where('field','==',v) + limit + get
        where: (field: string, op: string, value: any) => {
          if (op !== '==') throw new Error(`mock supports only == (got ${op})`);
          const matches = () =>
            Object.entries(store)
              .filter(([p]) => p.startsWith(`${name}/`))
              .filter(([, d]) => d[field] === value)
              .map(([p, d]) => ({
                id: p.split('/')[1],
                data: () => clone(d),
                ref: makeDocRef(name, p.split('/')[1]),
              }))
              .sort((a, b) => (b.data().createdAt || 0) - (a.data().createdAt || 0));
          return {
            limit: (_n: number) => ({ get: async () => docsSnapshot(matches()) }),
            get: async () => docsSnapshot(matches()),
          };
        },
        limit: () => ({ get: async () => docsSnapshot(Object.entries(store).filter(([p]) => p.startsWith(`${name}/`)).map(([p, d]) => ({ id: p.split('/')[1], data: () => clone(d), ref: makeDocRef(name, p.split('/')[1]) }))) }),
        get: async () => docsSnapshot(Object.entries(store).filter(([p]) => p.startsWith(`${name}/`)).map(([p, d]) => ({ id: p.split('/')[1], data: () => clone(d), ref: makeDocRef(name, p.split('/')[1]) }))),
      };
    },
    runTransaction: (cb: (tx: any) => Promise<any>) => cb(mockTx),
    _store: store,
  };
  function docsSnapshot(docs: any[]) {
    return { empty: docs.length === 0, size: docs.length, docs, forEach: (fn: any) => docs.forEach(fn) };
  }
  return db;
}

const seedPayment = (db: any, id: string, patch: Record<string, any>) => {
  db._store[`payments/${id}`] = {
    bookingId: 'b1',
    parentId: 'par1',
    teacherId: 't1',
    amount: 500,
    netAmount: 400,
    status: 'pending',
    kind: 'session',
    escrowProcessed: false,
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
};
const seedBooking = (db: any, id: string, patch: Record<string, any>) => {
  db._store[`bookings/${id}`] = { status: 'pending', parentId: 'par1', teacherId: 't1', ...patch };
};

// ─────────────────────────────────────────────────────────────────
// บั๊ก 1: markPaymentPaid ต้องเติม escrow ของครูเสมอ
// (เดิม: เติมเฉพาะตอน booking ยังเป็น 'pending' — payment ที่จ่าย
// ตอน booking ยืนยันแล้วหรือ doc ถูกลบไปแล้ว จะไม่ถูกเติม escrow
// แต่ releaseEscrowForBooking ยังหัก pendingBalance ภายหลัง)
// ─────────────────────────────────────────────────────────────────
test('บั๊ก1: markPaymentPaid เติม escrow แม้ booking ยืนยันไปแล้ว (wasPending=false)', async () => {
  const db = makeMockDb();
  seedBooking(db, 'b1', { status: 'confirmed' });
  seedPayment(db, 'p1', { bookingId: 'b1' });
  await markPaymentPaid(db as any, 'p1');
  const wallet = db._store['wallets/t1'];
  assert.ok(wallet, 'wallet ครูต้องถูกสร้าง');
  assert.equal(wallet.pendingBalance, 400, 'escrow ต้องถูกเติมครบ netAmount');
});

test('บั๊ก1: markPaymentPaid เติม escrow แม้ booking doc ไม่อยู่แล้ว (เช่น ถูกลบ)', async () => {
  const db = makeMockDb();
  // ไม่ seed bookings/b1 — doc หายไปก่อนจ่าย แต่ยอดจ่ายเข้ามาจริง
  seedPayment(db, 'p1', { bookingId: 'b1' });
  await markPaymentPaid(db as any, 'p1');
  const wallet = db._store['wallets/t1'];
  assert.ok(wallet, 'wallet ครูต้องถูกสร้าง');
  assert.equal(wallet.pendingBalance, 400, 'escrow ต้องถูกเติมครบถึงแม้ไม่มี booking doc');
});

// ─────────────────────────────────────────────────────────────────
// บั๊ก 2: releaseEscrowForBooking ต้องไม่หัก pendingBalance ลงติดลบ
// (เดิม: หักด้วย increment(-netAmount) ตรง ๆ — ถ้า escrow ถูกเติมไม่ครบ
// จากบั๊ก 1 หรือปอยมีรายการอื่นขาวฝายแล้ว ยอด pending จะติดลบ แต่
// totalEarned/available ยังโชว์ครบ ทำให้บัญชีครูไม่สมดุล)
// และต้อง idempotent: เรียกซ้ำเครดิตเพียงครั้งเดียว
// ─────────────────────────────────────────────────────────────────
test('บั๊ก2: release หัก pending ได้ไม่เกินยอดที่เติมไว้ (clamp ≥ 0) และเครดิต available ครบ', async () => {
  const db = makeMockDb();
  seedBooking(db, 'b2', { status: 'completed' });
  seedPayment(db, 'p2', { bookingId: 'b2', teacherId: 't2', status: 'paid', escrowProcessed: true });
  // สถานการณ์ข้อมูลจริง: escrow เติมมาไม่ครบ (เหลือ 200 แต่ net 400)
  db._store['wallets/t2'] = { teacherId: 't2', pendingBalance: 200, availableBalance: 0, totalEarned: 0 };
  await releaseEscrowForBooking(db as any, 'b2');
  const wallet = db._store['wallets/t2'];
  const pay = db._store['payments/p2'];
  assert.equal(pay.payoutAmount, 400, 'net 400 < 1,000 → ยกเว้นภาษี ผลจ่ายเก๋ต้องเป็น net ครบ');
  assert.equal(wallet.availableBalance, 400, 'available ต้องได้รับครบ');
  assert.equal(wallet.pendingBalance, 0, 'pending ต้องหักไม่เกินเติมเดิม (200 → 0 ไม่ติดลบ)');
  assert.equal(wallet.totalEarned, 400);
});

test('บั๊ก2: release เรียกซ้ำ 2 ครั้ง ต้องไม่เครดิตซ้ำ (idempotent)', async () => {
  const db = makeMockDb();
  seedBooking(db, 'b3', { status: 'completed' });
  seedPayment(db, 'p3', { bookingId: 'b3', teacherId: 't3', status: 'paid', escrowProcessed: true });
  await releaseEscrowForBooking(db as any, 'b3');
  await releaseEscrowForBooking(db as any, 'b3');
  const wallet = db._store['wallets/t3'];
  assert.equal(wallet.availableBalance, 400, 'เครดิตเข้าครั้งเดียวเท่านั้น');
  assert.equal(wallet.pendingBalance, 0, 'หักครั้งเดียวเท่านั้น');
});
