import type { Migration } from './migrationTypes.ts';
export const ahramPayMigrations: Migration[] = [
  {
    version: 70,
    name: 'ahrampay_durable_transfer_outbox',
    sql: `CREATE TABLE vf_provider_jobs (
    request_id TEXT PRIMARY KEY REFERENCES vf_requests(id),
    actor_id TEXT NOT NULL REFERENCES users(id),
    state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','waiting','review','completed','rejected')),
    invoice TEXT UNIQUE,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL DEFAULT 0,
    lease_until INTEGER NOT NULL DEFAULT 0,
    result_json TEXT,
    last_response_json TEXT,
    message TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX vf_provider_due ON vf_provider_jobs(state,next_at,lease_until);`,
  },
  {
    version: 71,
    name: 'ahrampay_private_settings',
    sql: `CREATE TABLE vf_provider_settings(organization_id TEXT PRIMARY KEY REFERENCES organizations(id), secret BLOB NOT NULL, updated_at TEXT NOT NULL);`,
  },
  {
    version: 72,
    name: 'ahrampay_masked_sender_receipts',
    sql: `
DROP TRIGGER vf_completed_sender_required;
CREATE TRIGGER vf_completed_sender_required
BEFORE UPDATE OF status ON vf_requests
WHEN NEW.status='completed' AND NEW.kind='transfer' AND NEW.sender_phone=''
AND NOT EXISTS (
  SELECT 1 FROM vf_provider_jobs j
  WHERE j.request_id=NEW.id AND j.state='completed' AND j.invoice IS NOT NULL
    AND json_extract(j.result_json,'$.invoice')=j.invoice
    AND json_extract(j.result_json,'$.status')='completed'
    AND json_extract(j.result_json,'$.amountEgp')=NEW.egp_units
    AND json_array_length(j.result_json,'$.senders')=1
    AND json_extract(j.result_json,'$.senders[0].amountEgp')=NEW.egp_units
    AND json_extract(j.result_json,'$.senders[0].phone') GLOB '01[0125][0-9][*][*][*][*][0-9][0-9][0-9]'
)
BEGIN SELECT RAISE(ABORT,'vf_sender_required'); END;
`,
  },
  {
    version: 73,
    name: 'ahrampay_approved_amount_reconciliation',
    sql: `
DROP TRIGGER vf_request_pending_amendment;
CREATE TRIGGER vf_request_pending_amendment
BEFORE UPDATE OF phone,lyd_units,egp_units,note ON vf_requests
WHEN NOT (
  OLD.kind='transfer' AND NEW.version=OLD.version+1 AND (
    (OLD.status='pending' AND NEW.status='pending' AND NOT EXISTS(SELECT 1 FROM vf_dispatches WHERE request_id=OLD.id))
    OR (OLD.status='executing' AND NEW.status='completed' AND NEW.phone=OLD.phone AND NEW.note=OLD.note AND EXISTS (
      SELECT 1 FROM vf_provider_jobs j WHERE j.request_id=OLD.id AND j.state='completed'
        AND j.invoice=json_extract(j.result_json,'$.invoice')
        AND json_extract(j.result_json,'$.status')='completed'
        AND json_extract(j.result_json,'$.amountEgp')=NEW.egp_units
        AND json_extract(j.result_json,'$.approvedAmountLyd')=NEW.lyd_units
        AND NEW.lyd_units=(NEW.egp_units*1000000)/OLD.rate_micros
    ))
  )
)
BEGIN SELECT RAISE(ABORT,'vf_request_not_editable'); END;
`,
  },
];
