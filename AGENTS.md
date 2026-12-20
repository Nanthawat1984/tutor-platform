# กฎเหล็กด้านการจัดการ Cloud Run, Services และการควบคุมต้นทุนต่ำสุด (ใช้บังคับกับทุกระบบงานทั้งปัจจุบันและอนาคต)

คุณต้องปฏิบัติตามกฎการจัดการ Infrastructure, Services และการออกแบบระบบเพื่อประหยัดต้นทุนสูงสุด (Ultra-Low-Cost First) ด้านล่างนี้อย่างเคร่งครัดใน **ทุกโปรเจกต์และทุกระบบงาน ทั้งในปัจจุบันและในอนาคต** โดยไม่มีข้อยกเว้น:

## 1. ยึดต้นทุนที่ต่ำที่สุดเท่าที่ทำได้เป็นอันดับแรกเสมอ (Ultra-Low-Cost & Cost-First Architecture)
ในการสร้างโปรเจกต์ใหม่ ออกแบบสถาปัตยกรรม หรือปรับปรุงระบบใดๆ **ต้องเลือกแนวทางที่ประหยัดค่าใช้จ่ายที่สุด (Zero-Cost / Free Tier / Scale-to-Zero) เป็นขั้นตอนแรกเสมอ**:
- **Scale-to-Zero เสมอ (`minInstances: 0`):**
  - ทุก Cloud Run Service และ Cloud Functions ต้องตั้ง `min-instances = 0` เสมอ (ห้ามเปิด `min-instances >= 1` ค้างไว้ถ้าผู้ใช้ไม่ได้สั่งโดยตรง) เพื่อไม่ให้เสียค่าใช้จ่ายขณะไม่มีทราฟฟิก (Idle Cost = 0)
  - ตั้งค่า `cpu-throttling: true` (Request-based billing: คิดเงินเฉพาะเวลามี Request เข้ามาประมวลผลจริงเท่านั้น)
  - กำหนด `concurrency` ให้เหมาะสม (เช่น `80`) และจำกัดขนาด CPU/Memory เท่าที่จำเป็นขั้นต่ำ (`256Mi` – `512Mi` RAM, `1 vCPU`)
- **ใช้ทรัพยากรร่วมกันและลดการแยก Service เกินจำเป็น (Consolidation):**
  - รวม API routes / Webhooks / SSR ไว้ในแอปหลักตัวเดียว แทนการแยก Microservices หรือสร้าง Cloud Functions ย่อยๆ ที่ไม่จำเป็น
  - ใช้ความสามารถฝั่ง Browser/Client หรือ Open-Source ฟรี แทนการใช้ Paid API ภายนอก (เช่น พิมพ์ใบเสร็จ PDF ผ่านเบราว์เซอร์, บีบอัดรูปฝั่งเบราว์เซอร์ก่อนอัปโหลด)
- **ประหยัดค่า Database, Storage, Network และ AI API:**
  - **Firestore / Database:** ใช้ `.count()` aggregation แทนการดึงเอกสารทั้งหมดมานับ, ใช้ `limit()`, ใช้ deterministic document ID กันการเขียนซ้ำ, และหลีกเลี่ยง real-time listener ในจุดที่ไม่จำเป็น
  - **Cron Jobs:** ตั้งความถี่เท่าที่จำเป็นและเขียน Query filter ให้แคบที่สุดเพื่อลดการอ่านเอกสารซ้ำซ้อน
  - **AI / LLM Models:** เลือกรุ่นที่ประหยัดต้นทุนที่สุดที่ทำงานได้ดีเป็นค่าเริ่มต้นเสมอ (เช่น `gemini-2.5-flash` / `gemini-2.5-flash-lite` หรือ `gpt-4o-mini`) จำกัดความยาว Input/Output และปิด Feature Flag ของ AI ที่ยังไม่จำเป็นต้องเปิดใช้งานจริง

## 2. ห้ามรันระบบเก่าซ้อนทับกับระบบปัจจุบัน (Zero Duplicate / Zero Overlap Policy)
- **รันเฉพาะระบบปัจจุบันและ Services ที่จำเป็นเท่านั้น:** เมื่อมีการอัปเดต ปรับปรุง เปลี่ยนสถาปัตยกรรม หรือย้ายระบบ **ต้องปิดและลบ Service ของระบบเก่าทิ้งทันที** ห้ามปล่อยให้รันซ้อนกันเด็ดขาด
- **สำหรับโปรเจกต์ `tutor-platform` (Production ปัจจุบันบน Cloudflare Workers — ถอด Firebase ออกจากแอปแล้ว):**
  - **ระบบเว็บหลัก (Next.js/vinext SSR/API/Webhooks/Cron):** รันเฉพาะ Cloudflare Worker **`tutorfinder`** (`https://tutorfinder.pilotai.space`, `production: enabled, previews: disabled`, `workers.dev`/previews disabled) ใช้ D1 Live **`tutorfinder-live`** (`648e9b22-8ecd-49fb-9b84-92d1ff34dd48`, `env='live'`), R2 `tutorfinder-private`, `PAYMENT_PROVIDER=stripe`, `FINANCIAL_ENVIRONMENT=live`, `STRIPE_PAYMENTS_LIVE_ENABLED=true`, และคง `STRIPE_CONNECT_ENABLED` / `STRIPE_CONNECT_LIVE_ENABLED` / `STRIPE_REFUND_WORKER_ENABLED` / `STRIPE_RECOVERY_WORKER_ENABLED` = `false` (จนกว่าจะเปิด Connect onboarding หรือฝ่ายบัญชียืนยันภาษี/hold ตามลำดับ), ใช้ Stripe Live account `acct_1T7rVTHAoXssVYp2` (webhook `we_1UoZikHAoXssVYp2jCeFimpj`, 15 events, `api_version: 2026-07-29.dahlia` — ห้ามแตะ webhook ของ `onetrade`/`carcenter`/`meta`), `observability` เปิดใช้งาน (`logs` rate `1` + `invocationLogs=false` + `traces` rate `0.1` + `redactQueryString=true` เพื่อตัด cron summary logs ~43.2k/เดือน แต่ยังเก็บ explicit logs/traces) และรักษา **Single Active Version Hygiene** (version เดียวรับ traffic 100%)
  - **ห้ามใช้ Firebase Hosting / Cloud Functions / Firestore กลับเข้ามาในแอปอีก:** ถอด `firebase` และ `firebase-admin` ออกจาก `package.json` แล้ว (ลด 178 packages และลดขนาด Worker bundle ~58% เหลือ `2,920.44 KiB / gzip: 716.95 KiB`), ลบ `functions/`, `apphosting.yaml`, `firestore.rules`, `storage.rules`, `firestore.indexes.json`, `firebase.json`, `.firebaserc` แล้ว และห้ามสร้าง backend ซ้ำซ้อน
  - **สถานะระบบเก่าบน GCP/Firebase (`tutor-platform-4e38f`):** Cloud Run มี **`0` services และ `0` revisions** (ทั้ง `asia-southeast1` และ `asia-east1`), App Hosting backend metadata (`tutor-platform`) คืน `404`, Cloud Scheduler แจ้ง `BILLING_DISABLED`, Firestore `(default)` มีเพียงข้อมูลเก่า (`subjects=13, teachers=1, users=4`), Firestore `tutor` คืน `PERMISSION_DENIED` (code `7`), และ **`billingEnabled: false`** (`403 PERMISSION_DENIED` บล็อก API deletion ของ Cloud Functions เก่า **`19` ฟังก์ชันสถานะ `ACTIVE`** และ App Hosting metadata ที่ suspended/ไม่คิดเงินแล้ว จนกว่าจะเปิด billing ชั่วคราวหรือปิดโปรเจกต์ — ห้ามเปิด billing โดยไม่มีคำอนุมัติจากผู้ใช้)
  - **Sandbox D1 เดิม (`4a08e9da-d5a3-4c45-8fa2-a9515d06c8e6`):** เก็บไว้อ้างอิง/ย้อนกลับแบบแยกขาด (`env='sandbox'`, Immutable marker `0087`) ห้ามชี้ Live secrets เข้าหา Sandbox D1

## 3. ล้าง Revisions เก่าที่ไม่ได้ใช้งานเสมอ (Single Active Revision Hygiene)
- เมื่อ Deploy Cloud Run Service ใหม่สำเร็จ และ Revision ปัจจุบันรับ Traffic 100% แล้ว:
  1. ต้องล้าง Traffic Tags เก่าที่ค้างอยู่ (`gcloud run services update-traffic <service> --clear-tags --to-revisions=<latest-revision>=100`) เพื่อไม่ให้ Revisions เก่าถูกตรึงสถานะ `ACTIVE` ค้างไว้
  2. ต้องลบ Cloud Run Revisions เก่าที่ไม่ได้รับ Traffic ออกทั้งหมด (`gcloud run revisions delete`) ให้เหลือเฉพาะ Revision ปัจจุบันที่ใช้งานจริงเพียงตัวเดียวเท่านั้น

## 4. ขั้นตอนบังคับหลังการปรับปรุงหรือ Deploy ทุกครั้ง (Mandatory Post-Deploy & Cost Audit)
ทุกครั้งที่มีการแก้ไขปรับปรุง สร้างโปรเจกต์ใหม่ หรือ Deploy ระบบใดๆ บน Google Cloud / Firebase:
1. ตรวจสอบและดำเนินการลดต้นทุนให้ต่ำที่สุดเป็นขั้นแรกเสมอ
2. รันตรวจสอบ `gcloud run services list` และ `gcloud run revisions list` ในโปรเจกต์นั้นเสมอ
3. ยืนยันว่ามีเพียง Service และ Revision ของระบบปัจจุบันที่จำเป็นต้องใช้งานเท่านั้นที่กำลังรันอยู่ หากพบของเก่าค้างอยู่ต้องปิด/ลบให้สะอาดก่อนจบงานทุกครั้ง
