import { queueD1LineNotification } from '@/lib/line/d1-outbox';

export type D1NotificationDatabase = {
  prepare(sql: string): {
    bind(...values: (string | number | null)[]): {
      first(): Promise<unknown>;
      run(): Promise<{ success: boolean; meta: { changes: number } }>;
    };
  };
};

export async function createD1Notification(
  db: D1NotificationDatabase,
  input: { userId: string; type: string; entityId: string; title: string; body: string; data?: Record<string, unknown> },
): Promise<boolean> {
  try {
    const result = await db.prepare(`
      INSERT INTO notifications (id, user_id, type, entity_id, title, body, data_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, type, entity_id) DO NOTHING
    `).bind(
      crypto.randomUUID(), input.userId, input.type, input.entityId, input.title, input.body,
      JSON.stringify(input.data || {}),
    ).run();
    if (result.meta.changes !== 1) return false;
    try {
      await queueD1LineNotification(db, {
        recipientId: input.userId,
        eventType: input.type,
        entityId: input.entityId,
        title: input.title,
        body: input.body,
      });
    } catch {
      // Keep the in-app notification authoritative if LINE queueing fails.
      console.error('[d1-notification] LINE outbox write failed');
    }
    return true;
  } catch (error) {
    console.error('[d1-notification] write failed', error instanceof Error ? error.message : 'unknown');
    return false;
  }
}
