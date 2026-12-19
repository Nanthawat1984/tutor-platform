import {NextRequest,NextResponse} from 'next/server';
import {z} from 'zod';
import {getSessionUser} from '@/lib/auth/session';
import {getSessionDatabase} from '@/lib/auth/session-db';
import type {D1BookingDatabase} from '@/lib/bookings/d1-booking-payment';
import {recordD1TaxReview} from '@/lib/tax/d1-review';

const bodySchema=z.object({decision:z.enum(['correction_required','evidence_recorded']),
  reference:z.string().trim().min(1).max(200),note:z.string().trim().min(1).max(500),
  idempotencyKey:z.string().regex(/^[A-Za-z0-9:_-]{16,128}$/)}).strict();
export async function POST(request:NextRequest,{params}:{params:Promise<{id:string}>}) {
  const session=await getSessionUser();
  if(!session) return NextResponse.json({error:'unauthorized'},{status:401});
  if(session.role!=='admin') return NextResponse.json({error:'forbidden'},{status:403});
  if(request.headers.get('Origin')!==request.nextUrl.origin) return NextResponse.json({error:'origin_required'},{status:403});
  const body=bodySchema.safeParse(await request.json().catch(()=>null));
  if(!body.success) return NextResponse.json({error:'invalid_input'},{status:400});
  const db=getSessionDatabase();
  if(!db) return NextResponse.json({error:'server_not_configured'},{status:503});
  try {
    const result=await recordD1TaxReview(db as D1BookingDatabase,{...body.data,kind:'package',paymentId:(await params).id,actorId:session.uid});
    return NextResponse.json({ok:true,...result});
  } catch {return NextResponse.json({error:'tax_review_not_recorded'},{status:409});}
}
