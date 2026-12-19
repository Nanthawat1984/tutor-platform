// verify-account-cleanup: admin ลบบัญชีผู้ปกครอง/นักเรียน ต้องผ่านการยกเลิก
// ทางเงิน (adminCancelBookingsForAccountCleanup) ไม่ใช่ batch ตั้ง status ตรง ๆ
const fs = require('fs');
const path = require('path');

const assert = require('node:assert/strict');

function read(p) {
  return fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
}

const parents = read('src/app/admin/parents/page.tsx');
const students = read('src/app/admin/students/page.tsx');

assert.match(parents, /adminCancelBookingsForAccountCleanup/,
  'admin parents page must route booking cancellation through account-cleanup');
assert.match(students, /adminCancelBookingsForAccountCleanup/,
  'admin students page must route booking cancellation through account-cleanup');

// ครั้งเดิม: batch ตั้ง status เป็น cancelled ตรง ๆ — ห้ามกลับไปทำแบบนั้นกับ bookings
const badParents = parents.match(/bookings\.docs\.forEach\([\s\S]{0,300}?status:\s*'cancelled'/);
assert.ok(!badParents, 'parents page must not batch-set cancelled directly anymore');
const badStudents = students.match(/bookingsSnap\.docs\.forEach\([\s\S]{0,300}?status:\s*'cancelled'/);
assert.ok(!badStudents, 'students page must not batch-set cancelled directly anymore');

// payment paid ต้องไม่ถูกปล่อยข้าม — การคืนเงินผูกกับ helper เดียว
const helper = read('src/lib/admin/account-cleanup.ts');
assert.match(helper, /creditParentWallet/, 'cleanup must refund the parent wallet');
assert.match(helper, /pendingBalance/, 'cleanup must neutralize teacher pendingBalance');
assert.match(helper, /adminCancelRefund/, 'cleanup must label the refund trail on payments');

console.log('✅ verify-account-cleanup passed — admin ลบบัญชีผ่านเส้นทาง refund เดียวกับ dispute');
