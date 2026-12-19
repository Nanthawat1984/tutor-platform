export function payoutStatusLabel(status:string,provider?:string) {
  if (provider==='stripe' && status==='paid') return 'ส่งเข้า Stripe balance ของครูแล้ว';
  if (provider==='stripe' && status==='processing') return 'กำลังส่งเข้า Stripe balance ของครู';
  return ({ requested:'รอดำเนินการ',processing:'กำลังดำเนินการโอน',paid:'ยืนยันการโอนแล้ว',rejected:'ปฏิเสธ' } as Record<string,string>)[status]
    || 'กำลังตรวจสอบสถานะ';
}
