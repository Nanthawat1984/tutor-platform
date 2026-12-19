import {NextRequest,NextResponse} from 'next/server';
import {z} from 'zod';
import {getSessionUser} from '@/lib/auth/session';
import {getSessionDatabase} from '@/lib/auth/session-db';
import type {D1BookingDatabase} from '@/lib/bookings/d1-booking-payment';
import {queueD1StripePackageRefund} from '@/lib/payments/d1-stripe-package-refund-request';

const inputSchema=z.object({totalRefundSatang:z.number().int().safe().positive(),
  note:z.string().trim().min(1).max(500),revokeRemainingSessions:z.literal(true)}).strict();

export async function POST(request:NextRequest,{params}:{params:Promise<{id:string}>}) {
  const session=await getSessionUser();
  if(!session) return NextResponse.json({error:'unauthorized'},{status:401});
  if(session.role!=='admin') return NextResponse.json({error:'forbidden'},{status:403});
  if(request.headers.get('Origin')!==request.nextUrl.origin) return NextResponse.json({error:'origin_required'},{status:403});
  const parsed=inputSchema.safeParse(await request.json().catch(()=>null));
  if(!parsed.success) return NextResponse.json({error:'invalid_input'},{status:400});
  const db=getSessionDatabase();
  if(!db) return NextResponse.json({error:'server_not_configured'},{status:503});
  try {
    const result=await queueD1StripePackageRefund(db as D1BookingDatabase,{
      paymentId:(await params).id,actorId:session.uid,totalRefundSatang:parsed.data.totalRefundSatang,note:parsed.data.note,
    });
    return NextResponse.json({ok:true,refundPending:true,...result},{status:202});
  } catch(error) {
    const known=new Set(['package_refund_not_eligible','stripe_refund_conflict','invalid_refund_amount','refund_below_gateway_minimum']);
    const code=error instanceof Error && known.has(error.message)?error.message:'refund_request_failed';
    return NextResponse.json({error:code},{status:409});
  }
}
