// Firebase Admin SDK Configuration
// สำหรับใช้ใน server-side (API routes, server actions)
// ⚠️ Lazy init — ไม่ connect ตอน build time

import { initializeApp, getApps, cert, applicationDefault, type App } from 'firebase-admin/app';
import { getAuth as getAdminAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage as getAdminStorage, type Storage } from 'firebase-admin/storage';
import { getFirebaseAdminEnv } from './admin-env';
import { getSessionDatabase } from '../auth/session-db';

let adminApp: App | null = null;
let adminAuth: Auth | null = null;
let adminDb: Firestore | null = null;
let adminStorage: Storage | null = null;

function connectServerEmulators() {
  // ⚠️ production (Cloud Run/Hosting backend) ห้ามต่อ emulator เด็ดขาด
  if (process.env.NODE_ENV === 'production') return;
  if (process.env.FIREBASE_EMULATOR !== 'true') return;

  process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9099';
  process.env.FIREBASE_STORAGE_EMULATOR_HOST ||= '127.0.0.1:9199';
}

function initAdmin() {
  // Cloudflare Workers use D1/R2 as the authoritative store. Never attempt to
  // initialize Firebase Admin in that runtime: there are no Firebase service
  // credentials there, and a legacy page must fail closed instead of throwing.
  if (getSessionDatabase()) return null;
  if (adminApp) return adminApp;
  connectServerEmulators();

  const { projectId, clientEmail, privateKey } = getFirebaseAdminEnv();

  try {
    const credential = projectId && clientEmail && privateKey
      ? cert({ projectId, clientEmail, privateKey } as any)
      : applicationDefault();
    adminApp = getApps().length === 0
      ? initializeApp({
          credential,
          projectId: projectId || process.env.GCLOUD_PROJECT,
          databaseURL: process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL,
        })
      : getApps()[0];
    return adminApp;
  } catch (error) {
    console.error('Firebase Admin init error:', (error as any).message);
    return null;
  }
}

export function getServerAuth() {
  if (getSessionDatabase()) return null;
  if (!adminAuth) {
    const app = initAdmin();
    if (app) adminAuth = getAdminAuth(app);
  }
  return adminAuth;
}

export function getServerDb() {
  if (getSessionDatabase()) return null;
  if (!adminDb) {
    const app = initAdmin();
    if (app) adminDb = getAdminFirestore(app, 'tutor');
  }
  return adminDb;
}

export function getServerStorage() {
  if (getSessionDatabase()) return null;
  if (!adminStorage) {
    const app = initAdmin();
    if (app) adminStorage = getAdminStorage(app);
  }
  return adminStorage;
}
