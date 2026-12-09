import { emitEvent } from '../../domain/customerTransactionSupport.ts';
import type { AppDatabase } from '../../db/database.ts';
import { inImmediateTransaction, nowIso } from '../../db/database.ts';
import type { VodafoneExecutorPayload } from '../../../shared/vodafone.ts';
import type { AhramPayAdapter } from './adapter.ts';
import { settleAhramPay } from './settle.ts';
import { loadAhramPay } from './config.ts';
export async function processAhramPayJob(
  db: AppDatabase,
  adapter: AhramPayAdapter,
  publish: (events: number[]) => void,
  clock = Date.now(),
  organizationId: string | null = null,
) {
  const job = inImmediateTransaction(db, () => {
    const row = db
      .prepare(
        "SELECT j.*,d.payload_json FROM vf_provider_jobs j JOIN vf_dispatches d ON d.request_id=j.request_id WHERE j.state IN ('queued','waiting') AND j.next_at<=? AND j.lease_until<=? AND (? IS NULL OR d.organization_id=?) ORDER BY j.next_at LIMIT 1",
      )
      .get(clock, clock, organizationId, organizationId);
    if (!row) return null;
    db.prepare('UPDATE vf_provider_jobs SET lease_until=?,attempts=attempts+1 WHERE request_id=?').run(
      clock + 60000,
      String(row.request_id),
    );
    return row;
  });
  if (!job) return false;
  const id = String(job.request_id);
  try {
    // Unknown idempotency retention: stop automatic POST retries after 15 minutes, never invent a new key.
    if (!job.invoice && Number(job.attempts) > 0 && clock - Date.parse(String(job.created_at)) > 15 * 60000)
      throw new Error('PROVIDER_REPLAY_REVIEW');
    const result = job.invoice
      ? await adapter.lookup(String(job.invoice))
      : await adapter.submit(JSON.parse(String(job.payload_json)) as VodafoneExecutorPayload);
    const previousJson = job.result_json ?? job.last_response_json;
    const previous = previousJson ? JSON.parse(String(previousJson)) : null;
    result.costLyd ??= previous?.costLyd ?? null;
    result.rate ??= previous?.rate ?? null;
    // Preserve the invoice before financial settlement, even if settlement requires later review.
    if (job.invoice && job.invoice !== result.invoice) throw new Error('PROVIDER_IDENTITY_MISMATCH');
    db.prepare('UPDATE vf_provider_jobs SET invoice=?,last_response_json=? WHERE request_id=?').run(
      result.invoice,
      JSON.stringify(result),
      id,
    );
    publish(settleAhramPay(db, id, result));
    db.prepare('UPDATE vf_provider_jobs SET next_at=?,lease_until=0 WHERE request_id=?').run(
      clock + Math.min(60000, 5000 * (1 + Number(job.attempts))),
      id,
    );
  } catch (error) {
    // A notification failure cannot turn a committed financial result back into an open job.
    const committed = db.prepare('SELECT state FROM vf_provider_jobs WHERE request_id=?').get(id);
    if (committed?.state === 'completed' || committed?.state === 'rejected') return true;
    const code = error instanceof Error ? error.message : '';
    const review =
      /PROVIDER_(?:IDENTITY|LOCAL|TERMINAL|REPLAY|INCOMPLETE|INVALID|UNKNOWN)/.test(code) ||
      code === 'PROVIDER_HTTP_409';
    db.prepare(
      'UPDATE vf_provider_jobs SET state=?,message=?,next_at=?,lease_until=0,updated_at=? WHERE request_id=?',
    ).run(
      review ? 'review' : 'waiting',
      review
        ? 'تحتاج العملية مراجعة بيانات المزوّد؛ لا تُعد إرسالها يدويًا.'
        : 'جارٍ التحقق من المزوّد دون تكرار التحويل.',
      clock + Math.min(300000, 10000 * 2 ** Math.min(Number(job.attempts), 5)),
      nowIso(),
      id,
    );
    if (review || !job.message) {
      const row = db.prepare('SELECT organization_id,user_id FROM vf_requests WHERE id=?').get(id)!;
      publish([
        emitEvent(db, 'vodafone.changed', id, String(job.actor_id), String(row.organization_id), {
          userId: String(row.user_id),
        }),
      ]);
    }
  }
  return true;
}
export function startAhramPayWorker(db: AppDatabase, publish: (events: number[]) => void) {
  let busy = false,
    stopped = false;
  const timer = setInterval(() => {
    if (busy || stopped) return;
    const due = db
      .prepare(
        "SELECT r.organization_id FROM vf_provider_jobs j JOIN vf_requests r ON r.id=j.request_id WHERE j.state IN ('queued','waiting') AND j.next_at<=? AND j.lease_until<=? ORDER BY j.next_at LIMIT 1",
      )
      .get(Date.now(), Date.now());
    if (!due) return;
    let adapter: AhramPayAdapter | null;
    try {
      adapter = loadAhramPay(db, String(due.organization_id));
    } catch {
      return;
    }
    if (!adapter) return;
    busy = true;
    void processAhramPayJob(
      db,
      adapter,
      (events) => {
        if (!stopped) publish(events);
      },
      Date.now(),
      String(due.organization_id),
    )
      .catch(() => {
        /* No secret-bearing provider errors in logs. The durable lease expires for recovery. */
      })
      .finally(() => {
        busy = false;
      });
  }, 2000);
  timer.unref();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
