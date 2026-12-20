import { getSessionDatabase } from '@/lib/auth/session-db';
import { listD1PublicTutorIds, listD1PublicTutors } from '@/lib/catalog/public-tutors';

export interface PublicTutorCourse {
  id: string;
  title: string;
  description: string | null;
  subjectName: string;
  level: string;
  format: string;
  pricePerSession: number;
  durationMinutes: number;
  locations: string[];
}

export interface PublicTutor {
  id: string;
  name: string;
  bio: string | null;
  education: string | null;
  experienceYears: number;
  teachingStyle: string[];
  photoURL: string | null;
  isVerified: boolean;
  rating: number;
  totalReviews: number;
  courses: PublicTutorCourse[];
  locations: string[];
  updatedAt: Date | null;
}

export async function getPublicTutorById(id: string): Promise<PublicTutor | null> {
  try {
    const d1 = getSessionDatabase();
    if (!d1 || !id.trim()) return null;
    return (await listD1PublicTutors(d1, id))[0] ?? null;
  } catch {
    return null;
  }
}

export async function listPublicTutors(): Promise<PublicTutor[]> {
  try {
    const d1 = getSessionDatabase();
    if (!d1) return [];
    return await listD1PublicTutors(d1);
  } catch {
    return [];
  }
}

export async function listPublicTutorIds(): Promise<{ id: string; updatedAt: Date | null }[]> {
  try {
    const d1 = getSessionDatabase();
    if (!d1) return [];
    return await listD1PublicTutorIds(d1);
  } catch {
    return [];
  }
}
