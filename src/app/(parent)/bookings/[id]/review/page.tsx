import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Star } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DashboardLayout } from '@/components/layout/dashboard';
import { PARENT_NAV_ITEMS } from '@/components/layout/nav';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { createD1Review, getD1ParentReviewContext } from '@/lib/catalog/d1-learning';

export default async function ReviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | undefined>>;
}) {
  const session = await requireSessionUser();

  const routeParams = await params;
  const bookingId = routeParams.id;

  const d1 = getSessionDatabase();
  if (d1) {
    if (session.role !== 'parent') redirect('/dashboard');
    const context = await getD1ParentReviewContext(d1, { bookingId, parentId: session.uid });
    if (!context) redirect('/bookings');
    async function submitD1Review(formData: FormData) {
      'use server';
      const current = await requireSessionUser();
      const currentDb = getSessionDatabase();
      if (!currentDb || current.role !== 'parent' || current.uid !== session.uid) return;
      const result = await createD1Review(currentDb, {
        bookingId,
        parentId: current.uid,
        rating: Number(formData.get('rating') || 0),
        comment: String(formData.get('comment') || ''),
      });
      if (!result.ok) redirect(`/bookings/${bookingId}/review?error=${encodeURIComponent(result.error)}`);
      redirect('/bookings?reviewed=1');
    }
    if (context.review) redirect('/bookings?reviewed=1');
    return <DashboardLayout title="รีวิวครู" navItems={PARENT_NAV_ITEMS} role="parent" userName={session.displayName || 'ผู้ปกครอง'}><p className="mb-6 text-sm text-slate-500">คอร์ส: {context.booking.courseTitle || 'คอร์สเรียน'} • ครู{context.booking.teacherName || '-'}</p><Card className="max-w-lg"><form action={submitD1Review} className="space-y-6"><div><label className="mb-2 block text-sm font-semibold text-slate-700">ให้คะแนน</label><div className="flex flex-wrap gap-2">{[1, 2, 3, 4, 5].map((star) => <label key={star} className="flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center"><input type="radio" name="rating" value={star} className="peer sr-only" required /><Star className="h-8 w-8 text-slate-300 transition-colors peer-checked:fill-amber-400 peer-checked:text-amber-400 hover:text-amber-400" fill="currentColor" /></label>)}</div></div><div><label htmlFor="comment" className="block text-sm font-semibold text-slate-700">ความคิดเห็น (ไม่บังคับ)</label><textarea id="comment" name="comment" rows={4} maxLength={1000} className="mt-1 min-h-[112px] w-full rounded-xl border border-pink-100 bg-white/90 px-4 py-2.5 text-base shadow-inner-lg focus:border-pink-400 focus:outline-none focus:ring-2 focus:ring-pink-100/60 sm:text-sm" placeholder="บอกถึงความประทับใจของคุณ..." /></div><div className="responsive-actions"><Button type="submit" className="w-full sm:w-auto">ส่งรีวิว</Button><Link href="/bookings" className="inline-flex h-11 w-full items-center justify-center rounded-xl border-2 border-pink-200 bg-white/85 px-5 text-sm font-semibold text-pink-600 sm:w-auto">ยกเลิก</Link></div></form></Card></DashboardLayout>;
  }

  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { FieldValue } = await import('firebase-admin/firestore');
  const { requireRole } = await import('@/lib/auth/guards');
  const db = getServerDb();
  if (!db) return redirect('/login');

  const bookingSnap = await db.collection(COLLECTIONS.BOOKINGS).doc(bookingId).get();

  if (!bookingSnap.exists) {
    return (
      <DashboardLayout title="รีวิวครู" navItems={PARENT_NAV_ITEMS} role="parent" userName={session.displayName || 'ผู้ปกครอง'}>
        <div className="text-center py-12">
          <p className="text-gray-500">ไม่พบการจอง</p>
        </div>
      </DashboardLayout>
    );
  }

  const booking = { id: bookingSnap.id, ...bookingSnap.data() } as any;
  if (booking.parentId !== session.uid || booking.status !== 'completed') redirect('/bookings');

  async function submitReview(formData: FormData) {
    'use server';
    const dbRef = getServerDb();
    if (!dbRef) return;
    const current = (await requireRole(['parent'])).session;
    const currentBookingSnap = await dbRef.collection(COLLECTIONS.BOOKINGS).doc(bookingId).get();
    const currentBooking = currentBookingSnap.data() as any;
    if (!currentBookingSnap.exists || currentBooking?.parentId !== current.uid || currentBooking?.status !== 'completed') {
      redirect('/bookings');
      return;
    }
    const rating = parseInt(formData.get('rating') as string);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return;
    const comment = String(formData.get('comment') || '').trim().slice(0, 1000);
    const parentId = current.uid;

    // Anti-fake: one review per booking + completed-only (checked above) +
    // reject duplicate text from the same parent (copy-paste spam).
    if (comment) {
      const dupSnap = await dbRef.collection(COLLECTIONS.REVIEWS)
        .where('parentId', '==', parentId)
        .where('comment', '==', comment)
        .limit(1)
        .get();
      if (!dupSnap.empty) {
        redirect('/bookings?reviewed=1');
        return;
      }
    }

    const existingReview = await dbRef.collection(COLLECTIONS.REVIEWS)
      .where('bookingId', '==', bookingId)
      .where('parentId', '==', parentId)
      .limit(1)
      .get();
    if (!existingReview.empty) {
      redirect('/bookings?reviewed=1');
      return;
    }

    await dbRef.collection(COLLECTIONS.REVIEWS).add({
      bookingId,
      parentId,
      teacherId: booking.teacherId,
      rating,
      comment: comment || null,
      isVerified: true,
      isVisible: true,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    redirect('/bookings?reviewed=1');
  }

  return (
    <DashboardLayout title="รีวิวครู" navItems={PARENT_NAV_ITEMS} role="parent" userName={session.displayName || 'ผู้ปกครอง'}>
      <p className="mb-6 text-sm text-slate-500">
        คอร์ส: {booking.courseTitle} • ครู{booking.teacherName}
      </p>

      <Card className="max-w-lg">
        <form action={submitReview} className="space-y-6">
          <input type="hidden" name="booking_id" value={bookingId} />

          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-2">ให้คะแนน</label>
            <div className="flex flex-wrap gap-2">
              {[1, 2, 3, 4, 5].map((star) => (
                <label key={star} className="flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center">
                  <input type="radio" name="rating" value={star} className="sr-only peer" required />
                  <Star
                    className="h-8 w-8 text-slate-300 peer-checked:text-amber-400 peer-checked:fill-amber-400 hover:text-amber-400 transition-colors"
                    fill="currentColor"
                  />
                </label>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="comment" className="block text-sm font-semibold text-slate-700">
              ความคิดเห็น (ไม่บังคับ)
            </label>
            <textarea
              id="comment"
              name="comment"
              rows={4}
              className="mt-1 min-h-[112px] w-full rounded-xl border border-pink-100 bg-white/90 px-4 py-2.5 text-base shadow-inner-lg transition-all focus:border-pink-400 focus:outline-none focus:ring-2 focus:ring-pink-100/60 sm:text-sm"
              placeholder="บอกถึงความประทับใจของคุณ..."
            />
          </div>

          <div className="responsive-actions">
            <Button type="submit" className="w-full sm:w-auto">ส่งรีวิว</Button>
            <Link
              href="/bookings"
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border-2 border-pink-200 bg-white/85 px-5 text-sm font-semibold text-pink-600 shadow-card transition-all hover:border-pink-300 hover:bg-pink-50 hover:-translate-y-0.5 hover:shadow-elevated focus:outline-none focus:ring-2 focus:ring-pink-300 focus:ring-offset-2 sm:w-auto"
            >
              ยกเลิก
            </Link>
          </div>
        </form>
      </Card>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';
