import { redirect } from 'next/navigation';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { D1AdminReview } from '@/components/teacher/d1-admin-review';

interface TeacherDetailProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; saved?: string }>;
}

export default async function AdminTeacherDetailPage({ params, searchParams }: TeacherDetailProps) {
  if (!getSessionDatabase()) redirect('/login');
  const { id } = await params;
  const { error, saved } = await searchParams;
  return <D1AdminReview teacherId={id} feedback={{ error, saved }} />;
}

export const dynamic = 'force-dynamic';
