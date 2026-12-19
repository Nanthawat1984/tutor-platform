import app from 'vinext/server/fetch-handler';
import { runD1ScheduledWork } from '@/lib/worker-scheduled';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import {assertDatabaseEnvironment,environmentAllowsRequest,moneyConfigurationMatches,type FinancialEnvironmentConfig} from '@/lib/payments/financial-environment';
import { logEvent } from '@/lib/log';

type WorkerEnvironment = FinancialEnvironmentConfig & {
  DB?: D1SessionDatabase;
  LINE_CHANNEL_ACCESS_TOKEN?: string;
  LINE_NOTIFICATIONS_ENABLED?: string;
  STRIPE_RECOVERY_WORKER_ENABLED?: string;
  STRIPE_REFUND_WORKER_ENABLED?: string;
};
type ScheduledContext = { waitUntil(promise: Promise<unknown>): void };
type ScheduledController = { cron: string; scheduledTime: number };

const application = app as {
  fetch(request: Request, env?: WorkerEnvironment, ctx?: unknown): Promise<Response>;
};

export default {
  async fetch(request: Request, env: WorkerEnvironment, ctx: unknown) {
    const method = request.method;
    let path = '';
    let reason: 'missing_db' | 'environment_mismatch' | 'environment_request_blocked' | 'environment_read_failed' = 'environment_read_failed';
    try {
      path = new URL(request.url).pathname;
      if (!env.DB) {
        reason = 'missing_db';
        throw new Error(reason);
      }
      const environment = await assertDatabaseEnvironment(env.DB, env);
      if (!environmentAllowsRequest(environment, env, path, method)) {
        reason = 'environment_request_blocked';
        throw new Error(reason);
      }
    } catch (error) {
      if (error instanceof Error && error.message === 'financial_environment_mismatch') {
        reason = 'environment_mismatch';
      }
      logEvent('error', 'financial_environment_guard_blocked', { reason, method, path });
      return Response.json({ error: 'financial_environment_unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
    return application.fetch(request, env, ctx);
  },
  async scheduled(controller: ScheduledController, env: WorkerEnvironment, context: ScheduledContext) {
    if (!env.DB) throw new Error('Missing Cloudflare D1 binding');
    const environment=await assertDatabaseEnvironment(env.DB,env);
    const moneyAllowed=moneyConfigurationMatches(environment,env);
    const work = runD1ScheduledWork(controller.cron, env.DB, new Date(controller.scheduledTime), {
      accessToken: env.LINE_CHANNEL_ACCESS_TOKEN,
      notificationsEnabled: env.LINE_NOTIFICATIONS_ENABLED,
      stripeRecoveryEnabled: moneyAllowed?env.STRIPE_RECOVERY_WORKER_ENABLED:'false',
      stripeRefundEnabled: moneyAllowed?env.STRIPE_REFUND_WORKER_ENABLED:'false',
    });
    context.waitUntil(work);
    await work;
  },
};
