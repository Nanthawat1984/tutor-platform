'use client';

import {useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {Button} from '@/components/ui/button';
import {formatCurrency} from '@/lib/utils';
import type {PackageRefundItem} from '@/lib/payments/d1-package-refund-list';

const statusLabels:Record<string,string>={queued:'รอดำเนินการ',submitted:'รอยืนยันเงินคืน',succeeded:'ยืนยันเงินคืนแล้ว',failed:'คืนเงินไม่สำเร็จ — ต้องตรวจสอบ'};

export function PackageRefundList({items}:{items:PackageRefundItem[]}) {
  const router=useRouter();
  const [busy,setBusy]=useState<string|null>(null);
  const [message,setMessage]=useState('');
  const [queued,setQueued]=useState<string[]>([]);
  const reviewKeys=useRef(new Map<string,string>());
  async function recordTaxReview(event:React.FormEvent<HTMLFormElement>,item:PackageRefundItem) {
    event.preventDefault();
    if(busy) return;
    const form=new FormData(event.currentTarget);
    const decision=String(form.get('decision'));
    const reference=String(form.get('reference')||'').trim();
    const note=String(form.get('note')||'').trim();
    const fingerprint=JSON.stringify([item.id,item.observedRefundSatang,item.principalLossSatang,item.taxWithheldSatang,decision,reference,note]);
    let key=reviewKeys.current.get(fingerprint);
    if(!key) {key=crypto.randomUUID();reviewKeys.current.set(fingerprint,key);}
    setBusy(item.id);setMessage('');
    try {
      const response=await fetch(`/api/admin/package-payments/${encodeURIComponent(item.id)}/tax-review`,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({decision,reference,note,idempotencyKey:key}),
      });
      setMessage(response.ok?'บันทึกการตรวจและเลขอ้างอิงแล้ว ยอดครูยังต้องผ่านการกระทบยอดก่อนปล่อย':
        'ยังบันทึกการตรวจไม่ได้ ข้อมูลเงินคืนอาจเปลี่ยนแล้ว กรุณาตรวจรายการล่าสุด');
    } catch {setMessage('ยังยืนยันการบันทึกไม่ได้ กรุณาตรวจสถานะก่อนส่งซ้ำ');}
    finally {setBusy(null);router.refresh();}
  }
  async function submit(event:React.FormEvent<HTMLFormElement>,item:PackageRefundItem) {
    event.preventDefault();
    if(busy) return;
    const form=new FormData(event.currentTarget);
    const value=String(form.get('amount')||'').trim();
    if(!/^\d{1,12}(\.\d{1,2})?$/.test(value)) {setMessage('กรอกยอดเงินบาทไม่เกินสองตำแหน่งทศนิยม');return;}
    const [whole,fraction='']=value.split('.');
    const amount=Number(whole)*100+Number(fraction.padEnd(2,'0'));
    if(!Number.isSafeInteger(amount)||amount<=0||amount>item.cashSatang+item.walletSatang) {
      setMessage('ยอดคืนต้องมากกว่าศูนย์และไม่เกินยอดชำระ');return;
    }
    setBusy(item.id);setMessage('');
    try {
      const response=await fetch(`/api/admin/package-payments/${encodeURIComponent(item.id)}/refund`,{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({totalRefundSatang:amount,note:String(form.get('note')||'').trim(),revokeRemainingSessions:true}),
      });
      if(!response.ok) {
        setMessage('ยังส่งคำขอไม่ได้ กรุณาตรวจสถานะรายการและคลาสที่จองค้างก่อนลองอีกครั้ง');
      } else {
        setQueued(current=>[...current,item.id]);
        setMessage('บันทึกคำขอแล้ว ยังไม่ถือว่าคืนเงินสำเร็จจนกว่าจะมีผลยืนยัน');
      }
    } catch {setMessage('ยังยืนยันผลคำขอไม่ได้ กรุณาตรวจสถานะก่อนส่งซ้ำ');}
    finally {setBusy(null);router.refresh();}
  }
  return <section className="space-y-4 border-t border-slate-200 pt-6">
    <h2 className="text-xl font-bold text-slate-900">คืนเงินแพ็กเกจผ่าน Stripe</h2>
    <p className="text-sm text-slate-600">แสดง 50 รายการล่าสุด แอดมินระบุยอดคืนเป็นรายกรณี เงินสดคืนช่องทางเดิม และเครดิตคืนกระเป๋าเมื่อยืนยันผลแล้ว</p>
    {message&&<p role="status" className="text-sm text-slate-700">{message}</p>}
    {!items.length&&<p className="text-sm text-slate-500">ยังไม่มีแพ็กเกจที่ชำระผ่าน Stripe</p>}
    {items.map(item=><article key={item.id} className="rounded-2xl border border-slate-200 bg-white p-5">
      <h3 className="font-semibold">{item.title} • {item.parentName}</h3>
      <p className="text-sm text-slate-600">เงินสด {formatCurrency(item.cashSatang/100)} • เครดิต {formatCurrency(item.walletSatang/100)} • สิทธิ์เหลือ {item.remaining} ครั้ง</p>
      {item.taxReviewRequired===1&&<p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">ต้องตรวจเอกสารภาษีหลังคืนเงินหรือข้อพิพาท • มีประวัติหักภาษี {formatCurrency(item.taxWithheldSatang/100)} เก็บเอกสารเดิมไว้และบันทึกหลักฐานการปรับแก้ก่อนปลดยอดครู <a href="/admin/tax-report" className="font-semibold underline">เปิดรายงานภาษี</a></p>}
      {item.taxReviewDecision&&<p className="mt-2 text-sm text-slate-600">การตรวจล่าสุด: {item.taxReviewDecision==='correction_required'?'ต้องแก้เอกสาร':'บันทึกเลขอ้างอิงหลักฐานแล้ว'}{item.taxReviewCurrent===0?' • ยอดเงินเปลี่ยนหลังการตรวจ ต้องตรวจใหม่':''}</p>}
      {item.taxReviewReference&&<p className="mt-1 break-words text-sm text-slate-600">เลขอ้างอิง: {item.taxReviewReference} • {item.taxReviewNote}</p>}
      {item.taxReviewRequired===1&&<form className="mt-3 space-y-2 rounded-lg border border-amber-200 p-3" onSubmit={event=>recordTaxReview(event,item)}>
        <label className="block text-sm">ผลตรวจ<select name="decision" className="mt-1 block w-full rounded-lg border p-2"><option value="correction_required">ต้องแก้เอกสาร</option><option value="evidence_recorded">บันทึกเลขอ้างอิงหลักฐานแล้ว</option></select></label>
        <label className="block text-sm">เลขอ้างอิงเอกสารหรือการตรวจ<input name="reference" required maxLength={200} className="mt-1 block w-full rounded-lg border p-2"/></label>
        <label className="block text-sm">รายละเอียดการตรวจ<textarea name="note" required maxLength={500} className="mt-1 block w-full rounded-lg border p-2"/></label>
        <Button type="submit" disabled={busy!==null}>บันทึกการตรวจภาษี</Button>
      </form>}
      {item.reconciliationPending===1&&item.requestStatus==='succeeded'&&<p className="mt-2 text-sm text-amber-800">เงินคืนยืนยันแล้ว แต่ยอดครูยังกันไว้ระหว่างกระทบยอด{item.taxReviewRequired===1?'และตรวจเอกสารภาษี':''}</p>}
      {item.requestStatus||queued.includes(item.id)?<p className="mt-3 text-sm text-amber-800">{statusLabels[item.requestStatus||'queued']||'กำลังตรวจสอบ'}{item.requestStatus&&` • เงินสด ${formatCurrency(item.refundCashSatang/100)} • เครดิต ${formatCurrency(item.refundWalletSatang/100)}`}</p>:
        item.openBookings>0?<p className="mt-3 text-sm text-amber-800">ต้องจัดการคลาสที่จองค้าง {item.openBookings} รายการก่อนขอคืนเงิน</p>:
        item.blocked?<p className="mt-3 text-sm text-amber-800">รายการนี้ต้องกระทบยอดก่อนขอคืนเงิน</p>:
        <form className="mt-4 space-y-3" onSubmit={event=>submit(event,item)}>
          <label className="block text-sm">ยอดคืนรวมเงินสดและเครดิต (บาท)<input name="amount" inputMode="decimal" required className="mt-1 block w-full rounded-lg border border-slate-300 p-2"/></label>
          <label className="block text-sm">เหตุผลอนุมัติ<textarea name="note" required maxLength={500} className="mt-1 block w-full rounded-lg border border-slate-300 p-2"/></label>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" required/>ยืนยันยอดคืนและยกเลิกสิทธิ์เรียนที่เหลือทั้งหมดของแพ็กเกจนี้</label>
          <Button type="submit" disabled={busy!==null}>{busy===item.id?'กำลังบันทึก…':'อนุมัติคำขอคืนเงินและยกเลิกสิทธิ์ที่เหลือ'}</Button>
        </form>}
    </article>)}
  </section>;
}
