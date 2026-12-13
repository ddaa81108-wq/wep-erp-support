import type { AppDatabase } from '../../db/database.ts';
import { inImmediateTransaction, nowIso } from '../../db/database.ts';
import type { AuthenticatedUser } from '../../security/sessions.ts';
import { customerAccount } from '../../domain/customerAccountRepository.ts';
import { addCustomerTransaction } from '../../domain/customerTransactions.ts';
import { audit, emitEvent } from '../../domain/customerTransactionSupport.ts';
import type { ProviderResult } from './adapter.ts';
import { convertedWholeUnits } from '../../../shared/moneyCalculation.ts';
/** The provider never supplies the customer rate/balance. The original quote is authoritative. */
export function settleAhramPay(db: AppDatabase, id: string, result: ProviderResult, approval?: {
  actor: AuthenticatedUser;
  originalEgp: number;
  executedLyd: number;
}) {
  return inImmediateTransaction(db, () => {
    const job = db.prepare('SELECT * FROM vf_provider_jobs WHERE request_id=?').get(id);
    const row = db.prepare('SELECT * FROM vf_requests WHERE id=?').get(id);
    if (!job || !row) throw new Error('PROVIDER_JOB_MISSING');
    if ((!approval && result.amountEgp !== Number(row.egp_units)) || (job.invoice && job.invoice !== result.invoice))
      throw new Error('PROVIDER_IDENTITY_MISMATCH');
    if (job.state === 'completed' || job.state === 'rejected') {
      if ((job.state === 'completed') !== (result.status === 'completed'))
        throw new Error('PROVIDER_TERMINAL_CONFLICT');
      return [] as number[];
    }
    if (!['pending', 'executing'].includes(String(row.status))) throw new Error('PROVIDER_LOCAL_CONFLICT');
    const amountLyd = approval
      ? convertedWholeUnits(result.amountEgp, Number(row.rate_micros), 'divide', 'floor')
      : Number(row.lyd_units);
    if (approval && (
      approval.actor.role !== 'admin' || approval.actor.accountType !== 'staff' ||
      approval.actor.organizationId !== row.organization_id || job.state !== 'review' ||
      !job.invoice || result.status !== 'completed' || approval.originalEgp !== Number(row.egp_units) ||
      job.last_response_json !== JSON.stringify(result) || amountLyd !== approval.executedLyd || !amountLyd
    )) throw new Error('PROVIDER_APPROVAL_MISMATCH');
    const actor = db
      .prepare('SELECT * FROM users WHERE id=? AND organization_id=?')
      .get(String(job.actor_id), String(row.organization_id));
    if (!actor) throw new Error('PROVIDER_ACTOR_MISSING');
    // Completion of a durable instruction authorized earlier; no dependence on an open browser session.
    const user: AuthenticatedUser = approval?.actor ?? {
      id: String(actor.id),
      username: String(actor.username),
      displayName: String(actor.display_name),
      role: 'admin',
      accountType: 'staff',
      organizationId: String(row.organization_id),
      homeBranchId: String(actor.home_branch_id),
      mustChangePassword: false,
      permissions: new Set(),
      sessionTokenHash: '',
      csrfHash: '',
    };
    const events: number[] = [];
    const successful = result.status === 'completed';
    const failed = result.status === 'rejected' || result.status === 'cancelled_by_admin';
    let ledger: string | null = null;
    if (successful) {
      if (
        !result.senders.length ||
        result.senders.reduce((n, p) => n + p.amountEgp, 0) !== result.amountEgp
      )
        throw new Error('PROVIDER_INCOMPLETE_EXECUTION');
      const account = customerAccount(db, String(row.customer_id), String(row.organization_id));
      const posted = addCustomerTransaction(
        db,
        user,
        account.id,
        {
          requestId: 'vf:' + id,
          expectedVersion: account.version,
          type: 'debt',
          paymentMode: 'partial',
          inputValue: amountLyd!,
          calculationMode: 'direct',
          date: nowIso(),
          note: `فودافون كاش — تحويل — ${id}`,
        },
        'ahrampay:' + id,
      );
      ledger = String((posted.body.transaction as { id: string }).id);
      events.push(...(posted.eventSequences ?? (posted.eventSequence ? [posted.eventSequence] : [])));
    }
    const now = nowIso();
    db.prepare(
      'UPDATE vf_provider_jobs SET invoice=?,state=?,result_json=?,message=?,updated_at=? WHERE request_id=?',
    ).run(
      result.invoice,
      successful ? 'completed' : failed ? 'rejected' : 'waiting',
      JSON.stringify(approval ? { ...result, approvedAmountLyd: amountLyd } : result),
      '',
      now,
      id,
    );
    if (successful || failed) {
      const correctedAmounts = approval ? ',egp_units=?,lyd_units=?' : '';
      db.prepare(
        `UPDATE vf_requests SET status=?,ledger_transaction_id=?,sender_phone=?,reason=?,version=version+1,updated_at=?${correctedAmounts} WHERE id=?`,
      ).run(
        successful ? 'completed' : 'cancelled',
        ledger,
        // The provider receipt retains masked numbers; this legacy column accepts digits only.
        successful && !result.senders[0].phone.includes('*') ? result.senders[0].phone : '',
        failed ? result.reason || 'تعذر التنفيذ لدى المزوّد' : '',
        now,
        ...(approval ? [result.amountEgp, amountLyd!] : []),
        id,
      );
      db.prepare('UPDATE vf_dispatches SET state=? WHERE request_id=?').run(
        successful ? 'finished' : 'cancelled',
        id,
      );
      audit(
        db,
        user.id,
        user.organizationId,
        'vodafone.provider.result',
        'vf_request',
        id,
        'ahrampay:' + id,
        { invoice: result.invoice, status: result.status, transactionId: ledger,
          ...(approval ? { originalEgp: approval.originalEgp, originalLyd: Number(row.lyd_units), executedEgp: result.amountEgp, executedLyd: amountLyd } : {}) },
      );
    }
    if (
      successful ||
      failed ||
      job.message ||
      !job.result_json ||
      JSON.parse(String(job.result_json)).status !== result.status
    )
      events.push(
        emitEvent(db, 'vodafone.changed', id, user.id, user.organizationId, { userId: String(row.user_id) }),
      );
    return events;
  });
}
