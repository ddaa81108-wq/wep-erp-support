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
];
