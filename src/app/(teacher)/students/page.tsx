import { redirect } from 'next/navigation';
import { GraduationCap, School, StickyNote, Users } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { DashboardLayout, EmptyState } from '@/components/layout/dashboard';
import { TEACHER_NAV_ITEMS } from '@/components/layout/nav';
import { formatDate } from '@/lib/utils';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { listD1TeacherStudents, type D1TeacherStudent } from '@/lib/students/d1';

export default async function StudentsPage() {
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const session = await requireSessionUser();
  if (session.role !== 'teacher') redirect(session.role === 'parent' ? '/my-bookings' : '/admin/dashboard');
  const teacherId = session.uid;
  const students = await listD1TeacherStudents(d1, teacherId) as D1TeacherStudent[];

  return (
    <DashboardLayout
      title="นักเรียน"
      navItems={TEACHER_NAV_ITEMS}
      role="teacher"
      userName={session.displayName || 'คุณครู'}
    >
      {students.length === 0 ? (
        <EmptyState
          icon={<Users className="h-7 w-7" />}
          title="ยังไม่มีนักเรียน"
          description="นักเรียนที่จองเรียนกับคุณจะแสดงที่นี่"
          action={{ label: 'ดูตารางสอน', href: '/schedule' }}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {students.map((student) => (
            <Card key={student.id} hoverable className="flex flex-col">
              <div className="flex items-start gap-3">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-pink-100 to-rose-100 font-bold text-pink-700">
                  {student.photoPath ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={`/api/students/${encodeURIComponent(student.id)}/photo`}
                      alt={`รูปของนักเรียน ${student.name}`}
                      className="h-full w-full rounded-full object-cover"
                    />
                  ) : (
                    student.name.charAt(0).toUpperCase()
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="truncate font-semibold text-gray-900">{student.name}</h3>
                  <p className="mt-0.5 truncate text-sm text-gray-500">{student.courseTitle}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {student.level && <Badge variant="outline">{student.level}</Badge>}
                    {student.lastSession && (
                      <span className="text-xs text-gray-400">
                        ล่าสุด: {formatDate(student.lastSession, 'd MMM yyyy')}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Student profile details */}
              {(student.level || student.school || student.notes) && (
                <div className="mt-4 space-y-2 border-t border-pink-100/60 pt-4 text-sm">
                  {student.school && (
                    <p className="flex items-center gap-2 text-slate-600">
                      <School className="h-4 w-4 shrink-0 text-pink-400" />
                      <span className="truncate">{student.school}</span>
                    </p>
                  )}
                  {student.notes && (
                    <p className="flex items-start gap-2 text-slate-500">
                      <StickyNote className="mt-0.5 h-4 w-4 shrink-0 text-pink-400" />
                      <span className="leading-relaxed">{student.notes}</span>
                    </p>
                  )}
                </div>
              )}

              {!student.level && !student.school && !student.notes && (
                <p className="mt-4 flex items-center gap-2 border-t border-pink-100/60 pt-4 text-xs text-slate-400">
                  <GraduationCap className="h-3.5 w-3.5" />
                  ไม่มีข้อมูลเพิ่มเติมจากผู้ปกครอง
                </p>
              )}
            </Card>
          ))}
        </div>
      )}
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';
