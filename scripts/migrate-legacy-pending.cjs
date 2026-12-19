// ─────────────────────────────────────────────────────────────────
// migrate-legacy-pending: ซ่อมยอด escrow ค้างเก่าจากบั๊ก 2 ชนิด
//   (1) booking ถูกยกเลิกโดย admin แต่ payment ยัง 'paid' — คืนเงินผู้ปกครอง
//       + ตัด pending ครู ผ่าน engine เดียวกับ adminCancelBookingsForAccountCleanup
//   (2) pendingBalance ครูไม่ตรง Σ net ของ payment paid-unreleased ที่ booking
//       ยัง active (ช่องว่าง wasPending เก่า) — recompute เป็นยอด derive + เขียน
//       ledger 'walletAdjustments' บันทึกส่วนต่างที่ platform รับภาระเอง
//
// การใช้:
//   node --import ./scripts/register-alias-loader.mjs scripts/migrate-legacy-pending.cjs        (dry-run, อ่านอย่างเดียว)
//   node --import ./scripts/register-alias-loader.mjs scripts/migrate-legacy-pending.cjs --apply (เขียนจริง)
//
// Idempotency ทุกขั้น:
//   - Phase A: payment trail (adminCancelRefund) + booking marker (accountCleanupRefunded) ใน helper
//   - Phase B: wallet ตั้งเป็นค่า derive เสมอ + ledger doc key = `legacy-pending-${teacherId}`
//              รันซ้ำ delta = 0 → ไม่เขียนอะไรเพิ่ม
// ─────────────────────────────────────────────────────────────────
const fs = require('fs');
const path = require('path');

const APPLY = process.argv.includes('--apply');
const sa = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'tutor-platform-4e38f-firebase-adminsdk-fbsvc-9281253d65.json'), 'utf8'));
const admin = require('firebase-admin');
const app = admin.initializeApp({ credential: admin.credential.cert(sa), projectId: sa.project_id });
const db = require('firebase-admin/firestore').getFirestore(app, 'tutor');

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const ADMIN_CANCEL_NOTE = 'ยกเลิกโดย admin (ลบบัญชีผู้ปกครอง)';

// payment จากบั้งหลักฐานงานเดิม (ระบุด้วย prefix 8 ตัว) — กันหลุดกลุ่มเป้าหมาย
const LEGACY_PAYMENT_PREFIXES = ['uLRfwVtN', '5RESe2Ah', 'M3v7f2N9', 'iKioSmIe'];

async function main() {
  console.log(`MODE=${APPLY ? '**** APPLY (เขียนข้อมูลจริง!) ****' : 'DRY-RUN (อ่านอย่างเดียว)'}`);

  // ── หา booking เป้าหมายจาก payment prefix + ตรวจเงื่อนไขจริงในฐาน ──
  const paymentsSnap = await db.collection('payments').get();
  const targetBookings = new Map(); // bookingId -> payment doc
  for (const doc of paymentsSnap.docs) {
    if (!LEGACY_PAYMENT_PREFIXES.some((p) => doc.id.startsWith(p))) continue;
    const pay = doc.data();
    if (pay.status !== 'paid') { console.log(`SKIP ${doc.id}: status=${pay.status} (ไม่ใช่ paid)`); continue; }
    targetBookings.set(pay.bookingId, { paymentId: doc.id, ...pay });
  }
  if (targetBookings.size === 0) { console.log('NO TARGETS — ยอดเก่าถูกซ่อมครบแล้ว (หรือไม่พบ payment prefix)'); }

  // ── Phase A plan / run — ผ่าน engine helper เดียวเท่านั้น ──
  const bookingIds = [...targetBookings.keys()];
  if (bookingIds.length > 0) {
    console.log(`\n== Phase A: refund 4 payment ผ่าน account-cleanup engine (${bookingIds.length} booking) ==`);
    if (APPLY) {
      await import('../src/lib/admin/account-cleanup.ts').then(async ({ adminCancelBookingsForAccountCleanup }) => {
        const res = await adminCancelBookingsForAccountCleanup(db, {
          bookingIds,
          note: ADMIN_CANCEL_NOTE, // หมายเหตุเดิมบน booking — guard ใหม่กันแปะซ้ำ
        });
        console.log('helper result:', JSON.stringify(res));
      });
    } else {
      for (const [bookingId, pay] of targetBookings) {
        console.log(`  จะคืน par=${pay.parentId} +${pay.amount} บาท | wallet ${pay.teacherId} pending −${pay.netAmount} (booking=${bookingId})`);
      }
      const grossTotal = r2([...targetBookings.values()].reduce((s, p) => s + (Number(p.amount) || 0), 0));
      console.log(`  รวมคืนผู้ปกครอง = ${grossTotal} บาท`);
    }
  }

  // ── Phase B: recompute pendingBalance ต่อครู จาก Σ net(paid-unreleased + booking active) ──
  console.log('\n== Phase B: recompute pendingBalance ต่อครู ==');
  const [paymentsAfter, bookingsSnap, walletsSnap] = await Promise.all([
    db.collection('payments').get(),
    db.collection('bookings').get(),
    db.collection('wallets').get(),
  ]);
  const bookingsById = new Map(bookingsSnap.docs.map((d) => [d.id, d.data()]));
  const isActive = (bookingId) => {
    const b = bookingsById.get(bookingId);
    return Boolean(b) && b.status !== 'cancelled';
  };

  const teachers = new Set(walletsSnap.docs.map((d) => d.id));
  let changed = 0;
  for (const walletDoc of walletsSnap.docs) {
    const teacherId = walletDoc.id;
    const wallet = walletDoc.data();
    const current = r2(wallet.pendingBalance);

    // target = Σ net ของ payment paid ที่ยังไม่ปล่อย escrow และ booking ยัง active
    let target = 0;
    const sources = [];
    for (const doc of paymentsAfter.docs) {
      const p = doc.data();
      if (p.teacherId !== teacherId) continue;
      if (p.status !== 'paid') continue;
      if (p.payoutAmount !== undefined || p.taxWithheldAt !== undefined) continue; // ปล่อยแล้ว
      if (p.bookingId && !isActive(p.bookingId)) continue;
      const net = r2(p.netAmount);
      target = r2(target + net);
      sources.push(`${doc.id.slice(0, 8)}(${net})`);
    }

    const delta = r2(target - current);
    console.log(`teacher ${teacherId.slice(0, 8)}…: pending ปัจจุบัน=${current} → target=${target} (delta=${delta}) จาก [${sources.join(', ') || 'ไม่มี'}]`);
    if (delta === 0) { console.log('  → ตรงอยู่แล้ว ไม่ต้องแตะ'); continue; }

    const ledgerRef = db.collection('walletAdjustments').doc(`legacy-pending-${teacherId}`);
    const ledgerSnap = await ledgerRef.get();
    if (!APPLY) { console.log(`  [จะเขียน ถ้า --apply] ledger: walletAdjustments/legacy-pending-${teacherId.slice(0, 8)}… before=${current} after=${target}`); continue; }
    let alreadyAdjusted = ledgerSnap.exists && r2(ledgerSnap.data().after) === target;
    if (alreadyAdjusted) { console.log('  → ledger มีอยู่แล้วและยอดตรง (idempotent) — ข้าม'); continue; }

    await db.runTransaction(async (tx) => {
      const wal = await tx.get(walletDoc.ref);
      const now = r2(wal.exists ? wal.data().pendingBalance : 0);
      if (r2(now) === target) return; // วิ่งซ้ำระหว่างตัวเอง — ยอดตรงแล้ว
      tx.update(walletDoc.ref, {
        pendingBalance: target,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
      tx.set(ledgerRef, {
        teacherId,
        before: now,
        after: target,
        delta: r2(target - now),
        reason: 'migration-legacy-pending: booking ถูกยกเลิกโดย admin แล้ว + ช่องว่าง wasPending เก่า',
        sources,
        appliedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });
    });
    changed += 1;
    console.log(`  ✅ เขียน wallet + ledger (ดราก ${current} → ${target})`);
  }

  console.log(`\nสรุป: Phase A=?${APPLY ? `${bookingIds.length} booking` : '(วางแผนเท่านั้น)'}, Phase B เขียนจริง=${changed} teacher, โหมด=${APPLY ? 'APPLY' : 'DRY-RUN'}`);
  if (!APPLY) console.log('เช็คผลข้างบนก่อน จากนั้นรันซ้ำด้วย --apply เพื่อเขียนจริง');
}

main().then(() => process.exit(0)).catch((e) => { console.error('ERR:', e); process.exit(1); });
