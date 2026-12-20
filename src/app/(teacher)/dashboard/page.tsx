import { redirect } from 'next/navigation';
import Link from 'next/link';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import {
  BookOpen,
  CalendarCheck,
  MessageCircle,
  Plus,
  Star,
  Users,
  Wallet,
} from 'lucide-react';
import { DashboardLayout, StatCard, EmptyState, SectionCard } from '@/components/layout/dashboard';
import { TEACHER_NAV_ITEMS } from '@/components/layout/nav';
import { AnnouncementsCard } from '@/components/layout/announcements-card';
import { listD1ActiveAnnouncements } from '@/lib/announcements/d1';

export default async function TeacherDashboard() {
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const session = await requireSessionUser();
  if (session.role === 'parent') redirect('/my-bookings');
  if (session.role === 'admin') redirect('/admin/dashboard');
  const teacherId = session.uid;
  const [courseRow, bookingRow, reviewRow, statsRow] = await Promise.all([
    d1.prepare('SELECT count(*) AS count FROM courses WHERE teacher_id = ? AND is_active = 1').bind(teacherId).first() as Promise<{ count?: number } | null>,
    d1.prepare("SELECT count(*) AS count FROM bookings WHERE teacher_id = ? AND status = 'confirmed'").bind(teacherId).first() as Promise<{ count?: number } | null>,
    d1.prepare('SELECT coalesce(avg(r.rating), 0) AS rating, count(*) AS count FROM reviews AS r WHERE r.teacher_id = ? AND r.is_visible = 1').bind(teacherId).first() as Promise<{ rating?: number; count?: number } | null>,
    d1.prepare('SELECT total_students AS totalStudents, rating, total_reviews AS totalReviews FROM teacher_profiles WHERE account_id = ?').bind(teacherId).first() as Promise<{ totalStudents?: number; rating?: number; totalReviews?: number } | null>,
  ]);
  const stats = [
    { label: 'นักเรียนทั้งหมด', value: Number(statsRow?.totalStudents || 0), icon: <Users className="h-6 w-6" />, iconGradient: 'from-pink-500 to-rose-600' },
    { label: 'คอร์สที่เปิดสอน', value: Number(courseRow?.count || 0), icon: <BookOpen className="h-6 w-6" />, iconGradient: 'from-indigo-500 to-blue-600' },
    { label: 'คะแนนเฉลี่ย', value: Number(statsRow?.rating ?? reviewRow?.rating ?? 0) > 0 ? Number(statsRow?.rating ?? reviewRow?.rating).toFixed(1) : '—', icon: <Star className="h-6 w-6" />, iconGradient: 'from-amber-500 to-orange-500' },
    { label: 'รีวิวทั้งหมด', value: Number(statsRow?.totalReviews ?? reviewRow?.count ?? 0), icon: <MessageCircle className="h-6 w-6" />, iconGradient: 'from-emerald-500 to-teal-600' },
  ];
  const announcements = await listD1ActiveAnnouncements(d1, 'teacher');
  return <DashboardLayout title="แดชบอร์ด" navItems={TEACHER_NAV_ITEMS} role="teacher" userName={session.displayName || 'คุณครู'}><div className="mb-7"><h2 className="text-2xl font-extrabold text-slate-900">สวัสดีตอนเช้า คุณครู! 👋</h2><p className="mt-1 text-sm text-slate-500">นี่คือสรุปภาพรวมของคุณวันนี้</p></div><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{stats.map((stat) => <StatCard key={stat.label} {...stat} />)}</div><div className="mt-6 grid gap-5 lg:grid-cols-2"><SectionCard title="เซสชันที่กำลังจะมาถึง"><EmptyState icon={<CalendarCheck className="h-7 w-7" />} title={Number(bookingRow?.count || 0) > 0 ? `มี ${Number(bookingRow?.count)} เซสชัน` : 'ยังไม่มีเซสชัน'} description="รายละเอียดเซสชันจะแสดงที่หน้าการเช็คชื่อ" action={{ label: 'จัดการตารางสอน', href: '/schedule' }} /></SectionCard><SectionCard title="ดำเนินการด่วน"><div className="grid grid-cols-2 gap-3"><Link href="/courses/new" className="rounded-2xl border border-pink-100 bg-white p-4 text-center text-sm font-bold text-pink-700"><Plus className="mx-auto mb-2 h-5 w-5" />สร้างคอร์สใหม่</Link><Link href="/profile/payout" className="rounded-2xl border border-pink-100 bg-white p-4 text-center text-sm font-bold text-pink-700"><Wallet className="mx-auto mb-2 h-5 w-5" />ตั้งค่ารับเงิน</Link></div></SectionCard></div><AnnouncementsCard announcements={announcements} /></DashboardLayout>;
}

export const dynamic = 'force-dynamic';
