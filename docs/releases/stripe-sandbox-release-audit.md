# TutorFinder Stripe Sandbox — release audit

สถานะ: **ยังไม่พร้อมเปิดธุรกรรมหรือประกาศจบงานข้อ 2 และ 3**

เอกสารนี้แยกหลักฐานจากระบบจริงออกจากโค้ดและผลทดสอบในเครื่อง ใช้ร่วมกับ `.agent/state.md` ซึ่งเป็นจุดทำงานต่อ ไม่ใช้แผน Firebase เดิมเป็นหลักฐานว่า Cloudflare ถูกปล่อยแล้ว

## ขอบเขตที่ได้รับอนุญาต

- ใช้ TutorFinder Test Sandbox ก่อน โดยรักษาบัญชีและทรัพย์สิน Meta Ads Live เดิม
- ตรวจการเชื่อมต่อและใช้ webhook/ข้อมูลจำลองได้
- ผู้ใช้ให้ข้ามการทดสอบที่สร้าง charge, transfer, refund หรือ reversal ผ่านผู้ให้บริการ การทดสอบการเงินจึงใช้ gateway จำลองในเครื่อง
- การทดสอบ onboarding ที่ต้องให้ผู้ใช้ทำเองถูกยกเลิกแล้ว ห้ามเริ่มขั้นตอนนั้นใหม่โดยอัตโนมัติ
- Wallet credit นับเป็นค่าคลาสเต็มส่วนและรายได้ครูหลังหักค่าธรรมเนียม 20% แหล่งทุนจ่ายส่วนเครดิตยังต้องมีข้อสรุปและหลักฐานรองรับ

## ระบบจริงที่ตรวจยืนยันผ่าน MCP / `cf` CLI

| รายการ | หลักฐานที่พบ |
| --- | --- |
| Worker | `tutorfinder` (`3d69f5fa39c74d9c82c3e596eeaeb888`) |
| Deployment ปัจจุบัน | `fdee1c08-aee8-48b4-a46a-1ae38d231d61` |
| Version รับ traffic 100% | `197d1e91-a437-43af-bfd9-52cce70283fc` (single active version, `created_on=2026-12-19T09:44:58.459994Z`) |
| ขนาด Upload / Startup | `7177.06 KiB / gzip: 1714.94 KiB` / `Worker Startup Time: 64 ms` |
| Rollback reference | `5cafab20-7c04-43df-a203-7ce9a57b5285` / `db29946a-9c34-4563-ba14-8b4bc811e758` (`0087` initial); ประวัติ `36cee4c2` / `79e07126` (`0086`), `5a5107e4`, `8369667c` |
| D1 | `tutorfinder` / `4a08e9da-d5a3-4c45-8fa2-a9515d06c8e6` |
| Migration ล่าสุดใน D1 | `0087_financial_environment_boundary.sql` (`87` applied, `0` pending, `232` schema objects) |
| Environment marker | `application_financial_environment`: `[{"id":1,"environment":"sandbox"}]` (immutable; remote D1 `PRAGMA recursive_triggers=0`) |
| จำนวนรายการใน D1 | `payments=0`, `package_payment_records=0`, `stripe_sandbox_connection_checks=1`, `stripe_events=1`, `PRAGMA foreign_key_check=0` |
| R2 / Domain / Cron | `tutorfinder-private` / `tutorfinder.pilotai.space` (`production: enabled, previews: disabled`) / `workers.dev` & previews disabled / cron `* * * * *` |
| Public health | `ok=true`, `paymentProvider=mock`, `stripeConfigured=true`, `lineNotificationsEnabled=false`, `slipAgentEnabled=false` |
| Bindings (14 รายการ) | `APP_URL`, `ASSETS`, `DB`, `FINANCIAL_ENVIRONMENT=sandbox`, `LINE_LIFF_ID`, `PAYMENT_PROVIDER=mock`, `PRIVATE_FILES`, `STRIPE_CONNECT_ENABLED=false`, `STRIPE_CONNECT_LIVE_ENABLED=false`, `STRIPE_PAYMENTS_LIVE_ENABLED=false`, `STRIPE_RECOVERY_WORKER_ENABLED=false`, `STRIPE_REFUND_WORKER_ENABLED=false`, `STRIPE_SECRET_KEY` (secret, redacted), `STRIPE_WEBHOOK_SECRET` (secret, redacted) |
| Observability | `enabled=true`, `head_sampling_rate=1`, `redact_query_string=true`, `logs: { enabled: true, head_sampling_rate: 1, invocation_logs: false, persist: true }`, `traces: { enabled: true, head_sampling_rate: 0.1, persist: true }` (`invocation_logs=false` เพื่อตัด cron summary logs ~43.2k/เดือน) |
| Stripe Sandbox | `TutorFinder Test` / `acct_1UjXgDHaiFCuBNwp` / `livemode=false` (Meta Ads Live `acct_1T7rVTHAoXssVYp2` ไม่ถูกแตะ) |
| Sandbox webhook | `we_1Uk38cHaiFCuBNwphLoJNNaj`, **enabled**, 15 events; ลายเซ็นจริงตรวจผ่านแล้วในรอบ `0086` |
| Webhook URL | `https://tutorfinder.pilotai.space/api/payments/stripe-webhook` |

การมี secret binding เพียงอย่างเดียวไม่พิสูจน์บัญชี ในรอบ `0086` ได้ตรวจเพิ่มจาก runtime แล้ว: TEST key อ่าน own account ได้ตรง TutorFinder Test และรับ event ที่ Stripe เซ็นจริงสำเร็จตามหลักฐานด้านล่าง โดยยังไม่เปิด Stripe payment mode

## ชุดงานในเครื่องและ Artifact Manifest

- Base commit: `1cc367e1db09d2cee140d194a016a16a0fef37a5`; working tree มีการเปลี่ยนแปลงที่ยังไม่ commit
- สถานะ mixed worktree (`git status --short --untracked-files=all`): `395` entries (`M=137`, `D=1` `postcss.config.js`, `??=257`, `0` staged; `291` เมื่อยุบ `cloudflare/migrations/`); ไม่พบ credential file ที่ถูก track หรือเสนอ stage
  - ข้อควรระวังตอน commit: แยก `business-plan.md` (draft 110 KB) ออก; มีไฟล์ log เดิม 14 ไฟล์ภายใต้ `.playwright-mcp/console-*.log` ที่ถูก track อยู่แล้ว (ควรเพิ่ม `.playwright-mcp/` ลง `.gitignore` และ `git rm --cached -r .playwright-mcp`); ตรวจสอบ `next-env.d.ts` ก่อน stage; ห้ามใช้ `git add -A`
- D1 จริงใช้ migration ครบ `87` ไฟล์แล้ว (`0045`–`0085` main rollout, `0086` connection proof, `0087` environment boundary); `pendingCount=0`
- **Artifact manifest ปัจจุบัน (`.agent/published-release-artifact.json`, version `197d1e91`):**
  - ขอบเขต: `.cloudflare/output/v1/workers/default/bundle`
  - `files=972`, `sha256=9023846d6c95d676647d54772e7a27598ccec496836e8b9bedd85403b1f0a4f5`, `stripeCredentialPatternCount=0`
- **ประวัติ fingerprint ก่อนหน้า:**
  - รอบ `0087` แรก (`db29946a`, เก็บที่ `.agent/published-release-artifact-vdb29946a.json`): `972` ไฟล์, `sha256=d1f81e0ba9413fc9f72a71191b4855fc0f0a944db6ec26bcf07c476363fe3c82` (whole `workers/default` dir ref: `1072` ไฟล์, `sha256=8f7f3f6a3059d8cd92528e9133dcd0714eafbc5ecc940329a3ec921660881143`)
  - รอบ `0086` (`79e07126`, เก็บที่ `.agent/published-release-artifact-v79e07126.json`): `1068` ไฟล์, `sha256=e2b20bd670ae36aea432ad0fbe339005db76c4d3d9927e176474a6ad965f9953`
  - รอบ audit แรกก่อนปรับ config (ประวัติเท่านั้น): `968` ไฟล์, `sha256=716804cd89ea03607153ebdbaef9f6ebf6b60df6929329c3b893a7a368462938`
- วิธี hash: เรียง relative path แบบ POSIX; แต่ละไฟล์สร้าง `path + NUL + SHA256(file) + LF`; hash ข้อมูลที่ต่อกันด้วย SHA-256

Hash นี้ระบุ artifact ที่ตรวจและปล่อยจริง ไม่ใช่หลักฐานว่าโค้ดทุกไฟล์ใน mixed working tree ได้รับการ review แล้ว ต้องสร้าง fingerprint ใหม่หาก build เปลี่ยน

## หลักฐานการตรวจรอบล่าสุด (wave `#37` / `#39` และ `0087`)

- `pnpm typecheck`: ผ่าน (exit `0`, 13s)
- `pnpm test`: ผ่าน **`276/276`** (0 fail/cancelled/skipped/todo, `26064.2627 ms`)
- `pnpm build:vinext`: ผ่าน (exit `0`, 54s; 938 client-ref, 396 SSR, 1809 RSC modules)
- `npx cf deploy --prebuilt --no-provision --dry-run`: ผ่าน (exit `0`, 105 assets, **`7177.06 KiB / gzip: 1714.94 KiB`**; ยืนยัน `observability.logs.invocationLogs === false` และ 12 config bindings / 14 live)
- `node scripts/bootstrap-live-d1.mjs --simulate`: ผ่าน (exit `0`):
  `{"mode":"simulate","ok":true,"positive":{"environment":"live","migrationsApplied":87,"schemaObjectCount":232,"foreignKeyViolations":0},"negativeChecks":{"sandboxRejected":true,"existingPaymentsRejected":true,"existingMigrationsRejected":true}}`
- Smoke tests บน built Worker / Miniflare:
  - wave `#37`: `scripts/smoke-d1-worker.mjs` พร้อม alias loader (ผ่าน, 15s) และ `scripts/smoke-financial-environment-worker-http.mjs` (ผ่าน, 20s)
  - รอบ `0087` (`#19`/`#22`): ผ่านครบทั้ง 5 สคริปต์รวม `smoke-stripe-worker-http.mjs` (หลังแก้ assertion บรรทัด 86–87 จาก `500`/`processing_failed` เป็น `400`/`environment_mismatch`), `smoke-kyc-worker-http.mjs`, `smoke-admin-review-worker-http.mjs`
- Static checks (`0087`): `node scripts/verify-stripe-payment.cjs`, `node scripts/verify-security-hardening.cjs`, และ `node scripts/audit-d1-schema.mjs .agent/remote-schema-0087.json` (`baselineNumber=87`, `pendingCount=0`, `foreignKeyViolations=0`, diffs/missing/extra `[]`) ผ่าน
- Emoji scan: `src/lib/worker-scheduled.ts` (`0`), `scripts/bootstrap-live-d1.mjs` (`0`)
- Secret-prefix scan บน `.cloudflare/output` (`1073` ไฟล์, นับเฉพาะความยาว/จำนวน): `sk_live_=2` (maxLen 8), `sk_test_=2` (maxLen 8), `rk_live_=0`, `rk_test_=0`, `whsec_=5` (maxLen 6), **`tokenLengthOver20=0`**
- Live HTTP probes บน `https://tutorfinder.pilotai.space` (wave `#39`):
  - `GET /api/health` -> `200` (`ok=true`, `paymentProvider=mock`, `stripeConfigured=true`, `lineNotificationsEnabled=false`, `slipAgentEnabled=false`)
  - `GET /` -> `200` (`text/html`)
  - `POST /api/payments/stripe-webhook` (unsigned) -> `400` (`invalid_signature`)
  - `GET /admin/dashboard` (unauth) -> `307` -> `/login`
  - `GET /api/admin/ops-snapshot` (unauth) -> `401` (`unauthorized`)

*หมายเหตุขอบเขต: ผล smoke tests และ unit tests ด้านบนเป็นหลักฐานระดับเครื่อง/pre-deploy local scope เท่านั้น ไม่ใช่การทำธุรกรรมหรือจ่ายเงินจริงบนระบบ production สำหรับหลักฐานการรับ signed webhook บน deployment จริง (เฉพาะเหตุการณ์ที่ไม่ใช่รายการเงิน `customer.created`) ดูหัวข้อ "หลักฐานเชื่อมต่อ Sandbox จาก provider จริง" ด้านล่าง*

## รายการ `0087` และ wave `#33`/`#39` hardening ที่ดำเนินการแล้ว

1. **Immutable DB environment marker (`cloudflare/migrations/0087_financial_environment_boundary.sql`):**
   - สร้างตาราง singleton `application_financial_environment` (existing Sandbox DB seed `(1, 'sandbox')`) และใช้ `CREATE TRIGGER IF NOT EXISTS` เพื่อ idempotency hygiene
   - Marker **ไม่สามารถเปลี่ยนค่าได้แม้ฐานข้อมูลว่าง** ห้าม promote Sandbox DB เดิมเป็น Live ในที่เดิม; ฐานข้อมูล Live ใหม่ต้อง pre-seed `(1, 'live')` **ก่อน** ใช้ `0087` และก่อน bootstrap/binding
   - **ข้อควรระวัง D1:** ตรวจบน remote D1 แล้วพบ `PRAGMA recursive_triggers=0` ดังนั้นคำสั่ง `INSERT OR REPLACE` จะข้าม `BEFORE DELETE` trigger ได้ (ส่วน `UPDATE`, `DELETE`, และ `ON CONFLICT DO UPDATE` ยังถูกบล็อก และโค้ดแอปปกติไม่เขียนลงตารางนี้)
2. **Official Live D1 bootstrap script (`scripts/bootstrap-live-d1.mjs`):**
   - ใช้ `0087_financial_environment_boundary.sql` เป็น single source of truth; มี `--simulate` (in-memory `node:sqlite` `DatabaseSync`) และ `--database-id <uuid> --confirm-live-bootstrap` (ยังไม่ถูกเรียกบน remote)
   - ใช้ `process.execPath` -> `node_modules/cf/bin/cf` แบบไม่ผ่าน shell, ปฏิเสธ Sandbox UUID `4a08e9da-d5a3-4c45-8fa2-a9515d06c8e6` โดยตรง (`refusing_sandbox_database_id`), และปฏิเสธ DB ที่มี `'sandbox'`/`'live'`, `d1_migrations`, `payments`, หรือตารางที่ไม่คาดคิด
   - ทดสอบแล้ว: ไม่มี flag -> exit `2` พร้อมคำเตือน; Sandbox UUID -> exit `1` โดยไม่เรียก network
3. **Worker boundary guard & safe JSON logging (`src/worker-entry.ts`):**
   - เพิ่ม `logEvent('error', 'financial_environment_guard_blocked', { reason, method, path })` โดยใช้ closed reason union (`missing_db` | `environment_mismatch` | `environment_request_blocked` | `environment_read_failed`), ตัด query string ออกจาก path และไม่ log secret หรือ raw error
   - คง fail-closed `503 { error: 'financial_environment_unavailable' }` พร้อม `Cache-Control: no-store` (หมายเหตุ: `scheduled()` ยังอาศัย uncaught error logging หาก `assertDatabaseEnvironment` throw)
4. **Non-retryable cross-mode webhook (`src/app/api/payments/stripe-webhook/route.ts`):**
   - ดักจับ `stripe_environment_mismatch` แยกต่างหาก พร้อม `logEvent('warn', 'stripe_webhook_environment_mismatch', { eventType, livemode })` และตอบ **`400 { error: 'environment_mismatch' }`** เพื่อไม่ให้ Stripe retry นานถึง 3 วัน
5. **`STRIPE_CONNECT_LIVE_ENABLED` parity (`src/lib/payments/financial-environment.ts`, `cloudflare.config.ts`, `.env.example`):**
   - เพิ่ม `STRIPE_CONNECT_LIVE_ENABLED` ลงใน `cloudflare.config.ts` (`"false"`), `FinancialEnvironmentConfig`, `serverFinancialConfiguration()` (พร้อม `STRIPE_CONNECT_ENABLED`, `STRIPE_REFUND_WORKER_ENABLED`, `STRIPE_RECOVERY_WORKER_ENABLED`), Sandbox `requested` check, และ Live `/api/payments/connect/` guard โดยไม่บล็อกโหมด Live ที่ไม่ใช้ Connect (`connect.ts` ยังคงรับเฉพาะ `sk_` ตามตั้งใจ)
   - เติม `STRIPE_PAYMENTS_LIVE_ENABLED=false`, `STRIPE_REFUND_WORKER_ENABLED=false`, `STRIPE_RECOVERY_WORKER_ENABLED=false` ลง `.env.example`
6. **Live `mock_` SQL defense-in-depth (`src/lib/bookings/d1-booking-payment.ts`, `src/lib/d1-package-purchase.ts`):**
   - เพิ่มเงื่อนไข SQL ในโหมด Live ปฏิเสธ ref ที่ขึ้นต้นด้วย `mock_` เมื่อ `payment_provider='stripe'` โดยยังคงอนุญาต `method='bank_transfer'` และ `amount_satang=0` ขณะพักการสร้าง gateway payment ใหม่ (ทั้งสองโมดูลยังอ่าน `process.env.FINANCIAL_ENVIRONMENT` โดยมี `worker-entry.ts` ป้องกันต้นน้ำ)
7. **Sandbox banner accessibility & emoji cleanup (`src/components/payments/financial-environment-banner.tsx`, `src/lib/worker-scheduled.ts`):**
   - Banner: ไม่มี emoji (`FlaskConical` พร้อม `aria-hidden="true"`), ใช้ semantic tokens (`bg-candy-sun`, `text-foreground`), ลบเส้นขอบสีด้านเดียว, เพิ่ม `role="status"` / `aria-live="polite"`, default `process.env.FINANCIAL_ENVIRONMENT ?? 'sandbox'`
   - `src/lib/worker-scheduled.ts`: ลบ emoji เดิม 3 ตัวในหัวข้อแจ้งเตือนแอดมิน (บรรทัด 249, 270, 296: `'สรุปยอดโอนเงินประจำสัปดาห์'`, `'ถึงเวลาโอนเงินครู'`, `'สัญญาณเตือนระบบ'`); scan ทั้งไฟล์พบ `0` emoji
8. **Observability Ultra-Low-Cost optimization (`cloudflare.config.ts`):**
   - ปรับ `logs.invocationLogs: false` บน `197d1e91` (จาก `true` บน `db29946a`) เพื่อหยุดบันทึก summary log ของ cron `* * * * *` (~43.2k invocations/เดือน) โดยยังคง `logs.enabled: true`, `headSamplingRate: 1`, `persist: true` สำหรับ log จาก `console.*` / `logEvent`, `traces.headSamplingRate: 0.1`, และ `redactQueryString: true`

## สถานะระบบเก่าบน GCP / Firebase และ Billing Blocker (`tutor-platform-4e38f`)

- **Billing status (`gcloud billing projects describe tutor-platform-4e38f`):** `billingAccountName=billingAccounts/0147DC-4B2E2D-C653D1`, **`billingEnabled=false`**
- **Cloud Run:** `0` services ทุก region และ `0` revisions ใน `asia-southeast1` / `asia-east1` (ไม่พบทั้ง `tutor-platform` และ `ssrtutorplatform4e38f`)
- **Firebase App Hosting:** backend metadata `tutor-platform` (`asia-southeast1`, `ABIU: Disabled`, อัปเดต `2026-12-07 04:50:54`) ยังค้างอยู่และ URL คืน **`404`**
- **Cloud Functions:** พบ **`19` ฟังก์ชัน Gen1 เก่ายังเป็น `ACTIVE`** (256 MB ต่อตัว, อัปเดต `2026-12-06T21:50:54-55Z`; ไม่มี `paymentWebhook`):
  - `asia-southeast1` (`15`): `onBookingCreated`, `opsAlertMonitor`, `onBookingStatusChange`, `scheduledClassUpcomingReminder`, `onUserLineLinked`, `retryLineNotifications`, `onReviewCreated`, `onSessionReportCreated`, `lineWebhook`, `onPaymentCreated`, `onLineNotificationCreated`, `scheduledPaymentSweep`, `onAttendanceCreated`, `onAttendanceUpdated`, `onPaymentStatusChange`
  - `us-central1` (`4`): `dailyBookingReminder`, `weeklyPayoutSummary`, `weeklyPayoutReminder`, `updateTeacherStats`
- **Cloud Scheduler** (`asia-southeast1`, `us-central1`): `PERMISSION_DENIED` (`BILLING_DISABLED`)
- **ผลพยายามลบ (หลังผู้ใช้ยืนยันให้ cleanup):** ถูกบล็อกด้วย **`HTTP 403 PERMISSION_DENIED`** ทั้ง `gcloud functions delete` (`Read access to project 'tutor-platform-4e38f' was denied: please check billing account associated and retry`) และ `firebase apphosting:backends:delete` (`Write access to project 'tutor-platform-4e38f' was denied: please check billing account associated and retry`) เพราะ `billingEnabled=false`
- **ผลตรวจหลังพยายามลบ:** คงเหลือ `19` functions, `0` Cloud Run services/revisions, TutorFinder health ยังคง `200`; ด้วย `billingEnabled=false` ทรัพยากรเก่าเหล่านี้ถูก suspend/ไม่คิดเงินแล้ว แนวทางปลดบล็อกคือเปิด billing ชั่วคราวเพื่อลบแล้วปิดทันที หรือลบผ่าน GCP/Firebase Console / ปิดโปรเจกต์ `tutor-platform-4e38f` (เฉพาะเมื่อไม่ใช้ Firestore/Auth/Storage แล้ว) **ห้ามเปิด billing ใหม่โดยไม่มีคำอนุมัติจากผู้ใช้**

## แผนถอด Firebase fallback 4 ระยะ (จาก `#32`)

**ขอบเขตจริง (`git grep`):** `98` ไฟล์ใน `src/app` (104 อ้าง `getSessionDatabase`), `16` ไฟล์ใน `src/lib`, `12` ไฟล์ใน `src/components`+`src/hooks` (import `firebase/client`), `18` สคริปต์ `scripts/*.cjs`, และ `7` สคริปต์ verifier ที่ผูกกับไฟล์ Firebase (`verify-stripe-payment.cjs`, `verify-security-hardening.cjs`, `verify-bank-transfer-review.cjs`, `verify-connect-testmode.cjs`, `verify-line-oa.cjs`, `verify-receipt-connect.cjs`, `verify-line-webhook.cjs`)

**คำแนะนำ:** อย่าลบ `functions/` หรือ `apphosting.yaml` และอย่าถอด fallback ทั้ง 98 ไฟล์ตอนนี้ ให้ commit baseline Cloudflare/D1/`0087` ที่ทำงานอยู่ให้เรียบร้อยก่อน แล้วทำเป็น 4 batch:

1. **Batch 1 (Config/Functions, ความเสี่ยงต่ำ):** หลังลบ 19 Cloud Functions บน GCP แล้ว ย้าย assertion ของ verifier ทั้ง 6 สคริปต์ + `functions/`/`firestore.rules` ใน `verify-security-hardening.cjs` มาตรวจ Cloudflare แทน จากนั้น archive/ลบ `functions/`, `apphosting.yaml`, และ emulator scripts ใน `firebase.json`
2. **Batch 2 (API routes, `55` ไฟล์):** ลบ branch Firebase fallback ทีละ route (อัปเดต `verify-stripe-payment.cjs` ไปพร้อม payment routes)
3. **Batch 3 (Pages & layouts, `66` ไฟล์ + Client SDK `12` ไฟล์):** ลบ branch ฝั่ง server และแทนที่ `firebase/client` imports ใน uploaders/chat/hooks
4. **Batch 4 (Libraries & deps):** ลบ `src/lib/firebase/`, dead Firestore-only libs, และถอด `firebase` / `firebase-admin` ออกจาก `package.json`

## งานที่ต้องปิดก่อนเปิดการเงิน (Business / External Blockers)

1. ตรวจและจัดชุด source/config/migrations จาก mixed working tree (`395` entries ที่ยังไม่ commit) ให้ชัดเจนก่อนเปิด Live หรือเริ่มแผนถอด Firebase 4 batch
2. ปิดข้อสรุปแหล่งทุนสำหรับเครดิตที่แพลตฟอร์มออกให้ โดยไม่อนุมานว่าเงิน Meta Ads (`acct_1T7rVTHAoXssVYp2`) เป็นเงิน TutorFinder
3. ปิดการอนุมัติและหลักฐานแก้ภาษีที่ใช้เปลี่ยนยอดจริง ปัจจุบัน tax-review บันทึกเลขอ้างอิงและ snapshot เท่านั้น ไม่รับรองเอกสารหรือปลด hold
4. ตรวจ remaining tax-exposed booking/package holds และสร้าง **Live D1 ใหม่ผ่าน `scripts/bootstrap-live-d1.mjs`** (ไม่ promote Sandbox DB เดิมในที่เดิม)
5. การทดสอบ manual Connect onboarding ถูกยกเลิกแล้ว; ไม่ทำ provider charges/financial UAT หรือเปิด Live money flags จนกว่าจะได้รับอนุมัติครบถ้วน
6. (รอตัดสินใจเรื่อง billing) ปลดบล็อก `billingEnabled=false` ชั่วคราวหรือปิดโปรเจกต์ `tutor-platform-4e38f` หากต้องการลบ 19 legacy Cloud Functions และ App Hosting metadata เก่า

## ผลเทียบ schema จริงกับ baseline 0044 (ประวัติก่อน rollout หลัก)

- อ่านเฉพาะ DDL 113 รายการและชื่อ migration 44 รายการจาก D1 ไม่ส่งออกข้อมูลลูกค้า
- ชื่อ migration ตรงกับไฟล์ในเครื่องครบ 44 รายการ ไม่มี schema object ขาดหรือเกิน
- เปรียบเทียบ SQL เป็น token โดยละเฉพาะรูปแบบช่องว่างและ comments; รักษาข้อความ/ค่าที่อยู่ในเครื่องหมายคำพูดไว้
- ความต่างเริ่มต้นของ `line_outbox` และ `parent_favorites` เป็นช่องว่างหลังวงเล็บ เมื่อเทียบ token แล้ว baseline ตรงกันทั้งหมด
- สร้างฐาน SQLite ใน memory จาก DDL จริง แล้วใช้ migration 0045–0085 ทั้ง 41 ไฟล์สำเร็จ ผล schema ตรงกับการใช้ migrations ทั้งหมดจากฐานเริ่มต้นในเครื่อง
- `foreign_key_check` ของฐานจำลองไม่พบปัญหา ทั้งนี้ไม่มีข้อมูลลูกค้าในฐานจำลอง จึงไม่ใช่หลักฐานของผล backfill/foreign key บนข้อมูลจริง
- ทดสอบด้านลบโดยเปลี่ยนค่า role ใน CHECK constraint ของ fixture: ตัวตรวจปฏิเสธและระบุตาราง `accounts` ได้
- ทำซ้ำได้ด้วย `node scripts/audit-d1-schema.mjs` เมื่อมี metadata snapshot ที่ `.agent/remote-schema-0044.json`; รายงานอยู่ `.agent/schema-baseline-comparison.json` ทั้งสองไฟล์ถูก ignore จาก Git

## บันทึก rollout ฐานข้อมูลจริง (`0045`–`0085` และ `0087`)

- รอบ `0045`–`0085`: เก็บ Time Travel bookmark ใน `.agent/pre-migration-checkpoint.json`, apply 41 ไฟล์ครบ, schema `227` รายการตรง local, `PRAGMA foreign_key_check=0`, เก็บ snapshot `.agent/remote-schema-0085.json`
- รอบ `0087`:
  - เก็บ Time Travel bookmark ก่อน apply ไว้ที่ `.agent/pre-0087-migration-checkpoint.json` (`000006f4-00000000-00005146-852fd5f1391ea7afb37b6fc2f9c31009`, `version=production`, `num_tables=74`, `file_size=1355776`); ไม่ได้เรียก restore
  - `pending` มีเพียง `0087_financial_environment_boundary.sql`; apply สำเร็จ
  - ตรวจหลัง apply: `d1_migrations` = `87`, `application_financial_environment` = `[{"id":1,"environment":"sandbox"}]`, `PRAGMA foreign_key_check` = `[]`, row counts เดิมคงอยู่ (`payments=0`, `package_payment_records=0`, `stripe_sandbox_connection_checks=1`, `stripe_events=1`)
  - เก็บ snapshot DDL ที่ `.agent/remote-schema-0087.json` (`87` migrations, `232` objects, ไม่มีข้อมูลลูกค้า) และผ่าน `audit-d1-schema.mjs` โดยไม่มี diff
- แนวทางอ้างอิง: [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/), [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) และ [D1 batch transactions](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)

## บันทึก application rollout แบบ mock (ประวัติและปัจจุบัน)

- **รอบแรก (`5a5107e4-f3c7-4f59-9936-8fadc6eac625`, rollback จาก `8369667c` / `e0087488`):** ปรับ config ใช้ UUID D1/R2/domain เดิมและปิด flags ทั้งหมด; dry-run `1712.34 KiB gzip`; fingerprint 1068 ไฟล์ `af52f36c42cf066bbdc7a41cbc8905363096000e0a1c880a6a380aba220f2d0d`
- **รอบ `0086` (`36cee4c2-7610-42bb-81fc-dde9fef9f13d` / `79e07126-c687-4d44-98fd-308f0b96392a`):** ปล่อย connection-check probe; manifest เก็บที่ `.agent/published-release-artifact-v79e07126.json` (`1068` ไฟล์, `e2b20bd670ae36aea432ad0fbe339005db76c4d3d9927e176474a6ad965f9953`)
- **รอบ `0087` แรก (`5cafab20-7c04-43df-a203-7ce9a57b5285` / `db29946a-9c34-4563-ba14-8b4bc811e758`):** deploy `0087` พร้อม `observability.logs.invocation_logs=true`; ปัจจุบันเป็น rollback reference หลัก; manifest เก็บที่ `.agent/published-release-artifact-vdb29946a.json` (`972` ไฟล์, `d1f81e0ba9413fc9f72a71191b4855fc0f0a944db6ec26bcf07c476363fe3c82`)
- **รอบ wave `#39` ปัจจุบัน (`fdee1c08-aee8-48b4-a46a-1ae38d231d61` / `197d1e91-a437-43af-bfd9-52cce70283fc`):** deploy `--prebuilt --no-provision` (ไม่แตะ D1/migrations), ปรับ `observability.logs.invocation_logs=false`, ลบ emoji ใน `src/lib/worker-scheduled.ts`, ครบ 14 bindings, 100% traffic บน version เดียว

## แนวทางย้อนกลับ

- เก็บ rollback reference `5cafab20-7c04-43df-a203-7ce9a57b5285` / `db29946a-9c34-4563-ba14-8b4bc811e758` และประวัติ `36cee4c2` / `79e07126`, `5a5107e4`, `8369667c` ไว้
- หาก artifact ใหม่มีปัญหา ให้ย้อน Worker version ตามขั้นตอน Cloudflare ที่ตรวจ ณ เวลาปล่อย และคงการเงิน/worker flags ปิดไว้
- หลังใช้ additive migrations อย่าลบตาราง/คอลัมน์/ledger เพื่อย้อนโค้ด ให้รักษาข้อมูลและหลักฐานการเงิน แล้วประเมิน compatibility ของโค้ดเก่า
- อย่าลบหรือเปลี่ยนบัญชี Meta Ads Live, credential หรือทรัพย์สินเดิมเพื่อแก้ปัญหา Sandbox

ระบบปัจจุบัน (`197d1e91` / `fdee1c08`) ทำงานภายใต้ `sandbox`/`mock` และ `observability.logs.invocation_logs=false`; webhook Sandbox เปิดรับ 15 events เดิมและทดสอบลายเซ็นจริงผ่านแล้วในรอบ `0086` ส่วนการเงินจริงยังปิด ไม่มี provider charge/transfer/refund/reversal เป็นการทดสอบ

## หลักฐานเชื่อมต่อ Sandbox จาก provider จริง

- เพิ่ม 0086 เป็น audit สำหรับ connection check เท่านั้น ไม่มีคอลัมน์ยอดเงินหรือการลง escrow
- Handler รับเฉพาะ signed `customer.created` ที่มี app/purpose/probe marker, event และ Customer ต้อง `livemode=false`; runtime key ต้อง TEST ก่อนเรียก provider
- อ่านเพียง `GET /v1/account` ด้วย SDK fetch client, timeout 10 วินาที/ไม่ retry network อัตโนมัติ เปรียบเทียบ account ID ก่อนลงหลักฐาน ไม่สร้าง charge/PaymentIntent/transfer/refund/payout
- เปิด `customer.created` ชั่วคราวเป็น event ที่ 16 แล้วสร้าง Test Customer `cus_VpMlhL26EvXrsb` ด้วย description/metadata เท่านั้น ไม่มีอีเมลหรือ payment source
- Stripe event `evt_1Uni1hHaiFCuBNwpp4kqnV72`, probe `tf-connection-mxrt0osv-8id09g5f` ได้รับและตรวจลายเซ็นจริงบนโดเมนที่ deploy
- Runtime คืน verified account `acct_1UjXgDHaiFCuBNwp` ตรง expected account, livemode 0, เวลา `2026-12-17T16:59:34Z`; D1 event status processed
- อ่าน event กลับผ่าน Stripe API: type customer.created, Customer/probe ตรงกัน, `pending_webhooks=0`
- เอา `customer.created` ออกหลังสำเร็จ Endpoint คง enabled ใน Test ด้วย 15 events เดิม ไม่หมุนหรืออ่าน secret และไม่แก้ Meta Ads Live
- ตรวจหลังทดสอบ (รอบ `0086`): Worker 79e07126 รับ traffic 100%, health/home 200, mock, Connect/Live/refund/recovery false, secret names ครบ, payments/package payments 0, foreign-key violations 0
- รายละเอียดที่ไม่มี secret อยู่ `.agent/stripe-connection-probe.json` และ D1 `stripe_sandbox_connection_checks`
- Fingerprint version 79e07126 (รอบ `0086`, เก็บประวัติที่ `.agent/published-release-artifact-v79e07126.json`): 1068 ไฟล์, SHA-256 `e2b20bd670ae36aea432ad0fbe339005db76c4d3d9927e176474a6ad965f9953`; Stripe credential-prefix scan พบ 0 (manifest ของ release ปัจจุบัน `197d1e91` อยู่ที่ `.agent/published-release-artifact.json`)

ส่วนนี้เป็นการพิสูจน์ key/account/signature/delivery จริงด้วยเหตุการณ์ที่ไม่ใช่รายการเงิน ไม่ใช่การทดสอบ onboarding ครูหรือการจ่ายเงินจริง
