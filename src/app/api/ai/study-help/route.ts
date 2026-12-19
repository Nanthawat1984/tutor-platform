import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import { checkRateLimit, sweepRateLimitBuckets } from '@/lib/rate-limit';
import { logEvent } from '@/lib/log';
import { generateStudyHelp, type AiExplainInput, type AiExplainResult } from '@/lib/ai/study-help';

type D1StudyReport = AiExplainInput & {
  id: string;
  teacherId: string;
  aiExplanation: string | null;
  aiPracticeSteps: string | null;
};

function parsePracticeSteps(value: string | null | undefined): string[] {
  try {
    const parsed: unknown = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed.filter((step): step is string => typeof step === 'string').slice(0, 5) : [];
  } catch {
    return [];
  }
}

function cachedStudyHelp(explanation: string, steps: string[]) {
  return NextResponse.json({ ok: true, cached: true, explanation, practiceSteps: steps });
}

function studyHelpError(error: unknown, reportId: string) {
  const message = error instanceof Error ? error.message : '';
  const reason = /^ai_study_help_(disabled|key_unavailable|request_failed|invalid_output)$/.test(message)
    ? message
    : 'ai_study_help_failed';
  const status = reason === 'ai_study_help_disabled' || reason === 'ai_study_help_key_unavailable' ? 503 : 502;
  logEvent('warn', 'ai_study_help_failed', { reportId, reason });
  return NextResponse.json({ error: reason }, { status });
}

async function generateD1StudyHelp(db: D1SessionDatabase, reportId: string, teacherId: string) {
  const report = await db.prepare(`SELECT id, teacher_id AS teacherId, topics_covered AS topicsCovered,
      homework, score, notes, course_title AS courseTitle, ai_explanation AS aiExplanation,
      ai_practice_steps AS aiPracticeSteps
    FROM session_reports WHERE id = ?`)
    .bind(reportId).first() as D1StudyReport | null;
  if (!report) return NextResponse.json({ error: 'report_not_found' }, { status: 404 });
  if (report.teacherId !== teacherId) {
    logEvent('warn', 'ai_study_help_forbidden', { reportId });
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  if (report.aiExplanation) return cachedStudyHelp(report.aiExplanation, parsePracticeSteps(report.aiPracticeSteps));

  let result: AiExplainResult;
  try {
    result = await generateStudyHelp(report);
  } catch (error) {
    return studyHelpError(error, reportId);
  }

  const saved = await db.prepare(`UPDATE session_reports
    SET ai_explanation = ?, ai_practice_steps = ?, ai_model = ?, ai_generated_at = unixepoch(), updated_at = unixepoch()
    WHERE id = ? AND teacher_id = ? AND coalesce(ai_explanation, '') = ''`)
    .bind(result.explanation, JSON.stringify(result.practiceSteps), result.model, reportId, teacherId)
    .run();
  if (!saved.success) return NextResponse.json({ error: 'ai_save_failed' }, { status: 500 });
  if (saved.meta.changes !== 1) {
    const latest = await db.prepare(`SELECT ai_explanation AS aiExplanation, ai_practice_steps AS aiPracticeSteps
      FROM session_reports WHERE id = ? AND teacher_id = ?`).bind(reportId, teacherId).first() as Pick<D1StudyReport, 'aiExplanation' | 'aiPracticeSteps'> | null;
    if (latest?.aiExplanation) return cachedStudyHelp(latest.aiExplanation, parsePracticeSteps(latest.aiPracticeSteps));
    return NextResponse.json({ error: 'ai_save_failed' }, { status: 500 });
  }

  logEvent('info', 'ai_study_help_generated', { reportId });
  return NextResponse.json({ ok: true, cached: false, ...result });
}

// POST /api/ai/study-help { reportId }
// Teacher-only; disabled unless AI_STUDY_HELP_ENABLED=true + OPENAI_API_KEY set.
export async function POST(request: Request) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  sweepRateLimitBuckets();
  const limit = checkRateLimit(`ai:${session.uid}`, 10, 60 * 60_000);
  if (!limit.ok) {
    return NextResponse.json({ error: 'rate_limited' }, {
      status: 429,
      headers: { 'Retry-After': String(Math.ceil(limit.resetAfterMs / 1000)) },
    });
  }

  const body = await request.json().catch(() => ({})) as { reportId?: unknown };
  const reportId = typeof body.reportId === 'string' ? body.reportId.trim() : '';
  if (!reportId || reportId.length > 128) return NextResponse.json({ error: 'missing_report_id' }, { status: 400 });

  const d1 = getSessionDatabase();
  if (d1) return generateD1StudyHelp(d1, reportId, session.uid);

  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { FieldValue } = await import('firebase-admin/firestore');
  const db = getServerDb();
  if (!db) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });

  const ref = db.collection(COLLECTIONS.SESSION_REPORTS).doc(reportId);
  const snap = await ref.get();
  if (!snap.exists) return NextResponse.json({ error: 'report_not_found' }, { status: 404 });
  const report = snap.data() as Record<string, unknown>;
  if (report.teacherId !== session.uid) {
    logEvent('warn', 'ai_study_help_forbidden', { reportId });
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  if (typeof report.aiExplanation === 'string' && report.aiExplanation) {
    return cachedStudyHelp(report.aiExplanation, Array.isArray(report.aiPracticeSteps) ? report.aiPracticeSteps : []);
  }

  try {
    const result = await generateStudyHelp({
      topicsCovered: typeof report.topicsCovered === 'string' ? report.topicsCovered : null,
      homework: typeof report.homework === 'string' ? report.homework : null,
      score: typeof report.score === 'number' ? report.score : null,
      notes: typeof report.notes === 'string' ? report.notes : null,
      studentLevel: typeof report.studentLevel === 'string' ? report.studentLevel : null,
      courseTitle: typeof report.courseTitle === 'string' ? report.courseTitle : null,
    });
    await ref.update({
      aiExplanation: result.explanation,
      aiPracticeSteps: result.practiceSteps,
      aiModel: result.model,
      aiGeneratedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    logEvent('info', 'ai_study_help_generated', { reportId });
    return NextResponse.json({ ok: true, cached: false, ...result });
  } catch (error) {
    return studyHelpError(error, reportId);
  }
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
