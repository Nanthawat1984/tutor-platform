// Legacy client-side auth/data hooks stubbed after migrating to Cloudflare D1.
// All Firebase Client SDK imports and calls have been removed.

'use client';

import { useCallback, createContext, useContext, type ReactNode } from 'react';
import type {
  User, TeacherProfile, Course, Booking, Attendance,
  SessionReport, Review, Notification, Payment, Center,
} from '@/types/firestore';
import type { RegistrationConsent } from '@/lib/legal/consent';

type AuthRole = 'teacher' | 'parent';

interface AuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

interface AuthContextType {
  user: AuthUser | null;
  userProfile: User | null;
  loading: boolean;
  needsProfileSetup: boolean;
  signIn: (email: string, password: string) => Promise<User | null>;
  signInWithLine: () => Promise<User | null>;
  signUp: (email: string, password: string, fullName: string, role: AuthRole, consent: RegistrationConsent) => Promise<void>;
  signInWithGoogle: (role?: AuthRole, consent?: RegistrationConsent) => Promise<User | null>;
  signInWithGoogleRedirect: (role?: AuthRole, consent?: RegistrationConsent) => Promise<void>;
  completeProfileSetup: (role: AuthRole, consent: RegistrationConsent) => Promise<User>;
  sendPasswordReset: (email: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

function clientDisabled(): never {
  throw new Error('firebase_client_disabled');
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const signIn = useCallback(async (_email: string, _password: string): Promise<User | null> => clientDisabled(), []);
  const signInWithLine = useCallback(async (): Promise<User | null> => clientDisabled(), []);
  const completeProfileSetup = useCallback(async (_role: AuthRole, _consent: RegistrationConsent): Promise<User> => clientDisabled(), []);
  const signUp = useCallback(async (_email: string, _password: string, _fullName: string, _role: AuthRole, _consent: RegistrationConsent): Promise<void> => clientDisabled(), []);
  const signInWithGoogle = useCallback(async (_role: AuthRole = 'parent', _consent?: RegistrationConsent): Promise<User | null> => clientDisabled(), []);
  const signInWithGoogleRedirect = useCallback(async (_role: AuthRole = 'parent', _consent?: RegistrationConsent): Promise<void> => clientDisabled(), []);
  const sendPasswordReset = useCallback(async (_email: string): Promise<void> => clientDisabled(), []);

  const logout = useCallback(async () => {
    try {
      await fetch('/api/auth/session', { method: 'DELETE' });
    } catch {
      // ignore
    }
  }, []);

  return (
    <AuthContext.Provider value={{
      user: null,
      userProfile: null,
      loading: false,
      needsProfileSetup: false,
      signIn,
      signInWithLine,
      signUp,
      signInWithGoogle,
      signInWithGoogleRedirect,
      completeProfileSetup,
      sendPasswordReset,
      logout,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

export function useCollection<T extends Record<string, unknown>>(
  _collectionName: string,
  _constraints: Array<{ field: string; op: string; value: unknown }> = [],
  _limitCount?: number,
) {
  return { data: [] as T[], loading: false, error: null as Error | null };
}

export function useDocument<T extends Record<string, unknown>>(_collectionName: string, _docId: string) {
  return { data: null as T | null, loading: false };
}

export function useNotifications(_userId: string) {
  const markRead = useCallback(async (_notificationId: string) => {}, []);
  const markAllRead = useCallback(async () => {}, []);
  return { notifications: [] as Notification[], unreadCount: 0, loading: false, markRead, markAllRead };
}

export function useCourses(_filters?: { subjectId?: string; level?: string; limit?: number }) {
  return { data: [] as Course[], loading: false, error: null as Error | null };
}

export function useBookings(_userId: string, _role: 'parent' | 'teacher') {
  return { data: [] as Booking[], loading: false, error: null as Error | null };
}

export function useAttendance(_teacherId: string, _date: string) {
  return { data: [] as Attendance[], loading: false, error: null as Error | null };
}

export async function createCourse(_data: Omit<Course, 'id' | 'createdAt' | 'updatedAt'>): Promise<string> {
  return clientDisabled();
}

export async function updateCourse(_id: string, _data: Partial<Course>): Promise<void> {
  return clientDisabled();
}

export async function deleteCourse(_id: string): Promise<void> {
  return clientDisabled();
}

export async function createBooking(_data: Omit<Booking, 'id' | 'createdAt' | 'updatedAt'>): Promise<string> {
  return clientDisabled();
}

export async function cancelBooking(_id: string): Promise<void> {
  return clientDisabled();
}

export async function confirmBooking(_id: string): Promise<void> {
  return clientDisabled();
}

export async function completeBooking(_id: string): Promise<void> {
  return clientDisabled();
}

export async function markAttendance(_data: Omit<Attendance, 'id' | 'createdAt' | 'updatedAt'>): Promise<void> {
  return clientDisabled();
}

export async function createSessionReport(_data: Omit<SessionReport, 'id' | 'createdAt' | 'updatedAt'>): Promise<void> {
  return clientDisabled();
}

export async function createReview(_data: Omit<Review, 'id' | 'createdAt' | 'updatedAt'>): Promise<void> {
  return clientDisabled();
}

export async function createPayment(_data: Omit<Payment, 'id' | 'createdAt' | 'updatedAt'>): Promise<string> {
  return clientDisabled();
}

export async function updateTeacherProfile(_uid: string, _data: Partial<TeacherProfile>): Promise<void> {
  return clientDisabled();
}

export async function createCenter(_data: Omit<Center, 'id' | 'createdAt' | 'updatedAt'>): Promise<string> {
  return clientDisabled();
}
