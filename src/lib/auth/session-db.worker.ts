import { env } from 'cloudflare:workers';
import type { D1SessionDatabase } from './d1-session';
import type { PrivateFiles } from '../catalog/teacher-documents';

export function getSessionDatabase(): D1SessionDatabase {
  if (!env.DB) throw new Error('Missing Cloudflare D1 binding');
  return env.DB;
}

export function getPrivateFiles(): PrivateFiles {
  if (!env.PRIVATE_FILES) throw new Error('Missing Cloudflare R2 binding');
  return env.PRIVATE_FILES;
}
