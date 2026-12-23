type D1Statement = {
  first(): Promise<unknown>;
  run(): Promise<{ success: boolean; meta: { changes: number } }>;
};

export type D1LineOutboxDatabase = {
  prepare(sql: string): {
    bind(...values: (string | number | null)[]): D1Statement;
  };
};

type OutboxRow = {
  id: string;
  lineUserId: string;
  messagesJson: string;
  attempts: number;
};

type TextMessage = { type: 'text'; text: string };

const batchLimit = 20;
const maxAttempts = 5;

function parseTextMessages(value: string): TextMessage[] | null {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed) || parsed.length < 1 || parsed.length > 5) return null;
    const messages: TextMessage[] = [];
    for (const item of parsed) {
      if (
        !item || typeof item !== 'object' ||
        (item as Record<string, unknown>).type !== 'text' ||
        typeof (item as Record<string, unknown>).text !== 'string' ||
        !(item as Record<string, string>).text.trim() ||
        Array.from((item as Record<string, string>).text).length > 5000
      ) return null;
      messages.push({ type: 'text', text: (item as Record<string, string>).text });
    }
    return messages;
  } catch {
    return null;
  }
}

export async function queueD1LineNotification(
  db: D1LineOutboxDatabase,
  input: { recipientId: string; eventType: string; entityId: string; title: string; body: string },
): Promise<void> {
  const text = Array.from(`${input.title}\n${input.body}`).slice(0, 5000).join('');
  const now = Math.floor(Date.now() / 1000);
  const result = await db.prepare(`
    INSERT INTO line_outbox (
      id, recipient_id, line_user_id, event_type, entity_id, messages_json,
      status, attempts, created_at, updated_at
    )
    SELECT ?, id, line_user_id, ?, ?, ?, 'pending', 0, ?, ?
    FROM accounts
    WHERE id = ? AND disabled_at IS NULL
      AND line_user_id IS NOT NULL AND line_notification_enabled = 1
    ON CONFLICT(recipient_id, event_type, entity_id) DO NOTHING
  `).bind(
    crypto.randomUUID(), input.eventType.slice(0, 40), input.entityId.slice(0, 200),
    JSON.stringify([{ type: 'text', text }]), now, now, input.recipientId,
  ).run();
  if (!result.success) throw new Error('LINE notification could not be queued');
}

export async function dispatchD1LineOutbox(
  db: D1LineOutboxDatabase,
  options: { accessToken?: string; notificationsEnabled?: string },
  now = Math.floor(Date.now() / 1000),
): Promise<number> {
  const enabled = ['1', 'true', 'yes', 'on'].includes((options.notificationsEnabled || '').trim().toLowerCase());
  const accessToken = options.accessToken?.trim();
  if (!enabled || !accessToken) return 0;

  const due = await db.prepare(`
    SELECT json_group_array(json_object(
      'id', id, 'lineUserId', line_user_id, 'messagesJson', messages_json, 'attempts', attempts
    )) AS payload
    FROM (
      SELECT o.id, o.line_user_id, o.messages_json, o.attempts
      FROM line_outbox AS o
      JOIN accounts AS a ON a.id = o.recipient_id
      WHERE a.disabled_at IS NULL AND a.line_notification_enabled = 1
        AND a.line_user_id = o.line_user_id
        AND (
          (o.status = 'pending' AND (o.next_attempt_at IS NULL OR o.next_attempt_at <= ?))
          OR (o.status = 'processing' AND o.next_attempt_at <= ?)
        )
      ORDER BY o.created_at ASC
      LIMIT ?
    )
  `).bind(now, now, batchLimit).first() as { payload?: string } | null;

  let rows: OutboxRow[] = [];
  try {
    const parsed: unknown = JSON.parse(due?.payload || '[]');
    if (Array.isArray(parsed)) rows = parsed as OutboxRow[];
  } catch {
    return 0;
  }

  let delivered = 0;
  for (const row of rows) {
    if (!row.id || !row.lineUserId) continue;
    const attempts = Number(row.attempts || 0) + 1;
    const leaseUntil = now + 120;
    const claim = await db.prepare(`
      UPDATE line_outbox SET status = 'processing', attempts = ?, next_attempt_at = ?, updated_at = ?
      WHERE id = ? AND (
        (status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?))
        OR (status = 'processing' AND next_attempt_at <= ?)
      )
      AND EXISTS (
        SELECT 1 FROM accounts AS a WHERE a.id = line_outbox.recipient_id
          AND a.disabled_at IS NULL AND a.line_notification_enabled = 1
          AND a.line_user_id = line_outbox.line_user_id
      )
    `).bind(attempts, leaseUntil, now, row.id, now, now).run();
    if (claim.meta.changes !== 1) continue;

    const messages = parseTextMessages(row.messagesJson);
    if (!messages) {
      await db.prepare(`
        UPDATE line_outbox SET status = 'failed', last_error = 'invalid_message',
          next_attempt_at = NULL, updated_at = ? WHERE id = ? AND status = 'processing'
      `).bind(now, row.id).run();
      continue;
    }

    let responseStatus = 0;
    try {
      const response = await fetch('https://api.line.me/v2/bot/message/push', {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ to: row.lineUserId, messages }),
      });
      responseStatus = response.status;
      if (response.ok) {
        await db.prepare(`
          UPDATE line_outbox SET status = 'sent', sent_at = ?, next_attempt_at = NULL,
            last_error = NULL, updated_at = ? WHERE id = ? AND status = 'processing'
        `).bind(now, now, row.id).run();
        delivered += 1;
        continue;
      }
    } catch {
      responseStatus = 0;
    }

    const retry = attempts < maxAttempts && (responseStatus === 0 || responseStatus === 429 || responseStatus >= 500);
    const delay = Math.min(60 * (2 ** Math.max(0, attempts - 1)), 3600);
    const status = retry ? 'pending' : 'failed';
    const errorCode = responseStatus === 0 ? 'line_network_error' : `line_http_${responseStatus}`;
    await db.prepare(`
      UPDATE line_outbox SET status = ?, last_error = ?, next_attempt_at = ?, updated_at = ?
      WHERE id = ? AND status = 'processing'
    `).bind(status, errorCode, retry ? now + delay : null, now, row.id).run();
  }
  return delivered;
}
