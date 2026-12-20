import { redirect } from 'next/navigation';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { D1AdminTeacherList } from '@/components/teacher/d1-admin-review';

export default async function AdminTeachersPage() {
  if (!getSessionDatabase()) redirect('/login');
  return <D1AdminTeacherList />;
}

export const dynamic = 'force-dynamic';
