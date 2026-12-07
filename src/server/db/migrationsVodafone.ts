import type { Migration } from './migrationTypes.ts';
export const vodafoneMigrations: Migration[] = [
  {
    version: 62,
    name: 'isolated-vodafone-customer-portal',
    sql: `
ALTER TABLE users ADD COLUMN account_type TEXT NOT NULL DEFAULT 'staff' CHECK(account_type IN ('staff','vodafone_customer'));
CREATE TABLE vf_settings(organization_id TEXT PRIMARY KEY REFERENCES organizations(id),rate_micros INTEGER NOT NULL CHECK(rate_micros>0),version INTEGER NOT NULL DEFAULT 1,updated_at TEXT NOT NULL) STRICT;
CREATE TABLE vf_invites(id TEXT PRIMARY KEY,token_hash TEXT NOT NULL UNIQUE,organization_id TEXT NOT NULL REFERENCES organizations(id),branch_id TEXT NOT NULL REFERENCES branches(id),customer_id TEXT NOT NULL REFERENCES customers(id),expires_at TEXT NOT NULL,claimed_by TEXT REFERENCES users(id),revoked_at TEXT,created_at TEXT NOT NULL) STRICT;
CREATE TABLE vf_accounts(user_id TEXT PRIMARY KEY REFERENCES users(id),organization_id TEXT NOT NULL REFERENCES organizations(id),customer_id TEXT NOT NULL REFERENCES customers(id),status TEXT NOT NULL CHECK(status IN ('pending','active','disabled')),version INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,approved_at TEXT) STRICT;
CREATE UNIQUE INDEX vf_one_live_login_per_card ON vf_accounts(customer_id) WHERE status IN ('pending','active');
CREATE TABLE vf_requests(id TEXT PRIMARY KEY,organization_id TEXT NOT NULL REFERENCES organizations(id),user_id TEXT NOT NULL REFERENCES users(id),customer_id TEXT NOT NULL REFERENCES customers(id),kind TEXT NOT NULL CHECK(kind IN ('transfer','payment')),status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','executing','completed','cancelled','rejected')),phone TEXT NOT NULL DEFAULT '',lyd_units INTEGER NOT NULL CHECK(lyd_units>0),egp_units INTEGER,rate_micros INTEGER,request_key TEXT NOT NULL,signature TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',reason TEXT NOT NULL DEFAULT '',version INTEGER NOT NULL DEFAULT 1,ledger_transaction_id TEXT UNIQUE REFERENCES debt_transactions(id),created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
UNIQUE(user_id,request_key),CHECK((kind='transfer' AND egp_units IS NOT NULL AND rate_micros IS NOT NULL AND egp_units>0 AND rate_micros>0 AND status<>'rejected') OR (kind='payment' AND egp_units IS NULL AND rate_micros IS NULL AND status IN ('pending','completed','rejected'))),CHECK((status='completed')=(ledger_transaction_id IS NOT NULL))) STRICT;
CREATE INDEX vf_request_inbox ON vf_requests(organization_id,status,created_at);
CREATE INDEX vf_request_customer ON vf_requests(user_id,created_at);
CREATE TABLE vf_proofs(request_id TEXT PRIMARY KEY REFERENCES vf_requests(id),mime TEXT NOT NULL CHECK(mime IN ('image/png','image/jpeg')),contents BLOB NOT NULL,sha256 TEXT NOT NULL,created_at TEXT NOT NULL) STRICT;
CREATE TABLE vf_actions(request_id TEXT NOT NULL REFERENCES vf_requests(id),actor_id TEXT NOT NULL REFERENCES users(id),request_key TEXT NOT NULL,signature TEXT NOT NULL,result_json TEXT NOT NULL,PRIMARY KEY(request_id,actor_id,request_key)) STRICT;
CREATE TRIGGER vf_account_scope BEFORE INSERT ON vf_accounts WHEN NOT EXISTS(SELECT 1 FROM users u JOIN customers c ON c.id=NEW.customer_id WHERE u.id=NEW.user_id AND u.organization_id=NEW.organization_id AND c.organization_id=NEW.organization_id AND u.account_type='vodafone_customer' AND u.role='employee' AND u.is_owner=0 AND c.section_key='customer_debts' AND c.deleted_at IS NULL AND c.system_link_key IS NULL) BEGIN SELECT RAISE(ABORT,'vf_account_scope'); END;
CREATE TRIGGER vf_account_binding_immutable BEFORE UPDATE OF user_id,organization_id,customer_id ON vf_accounts BEGIN SELECT RAISE(ABORT,'vf_binding_immutable'); END;
CREATE TRIGGER vf_request_scope BEFORE INSERT ON vf_requests WHEN NOT EXISTS(SELECT 1 FROM vf_accounts a WHERE a.user_id=NEW.user_id AND a.customer_id=NEW.customer_id AND a.organization_id=NEW.organization_id AND a.status='active') BEGIN SELECT RAISE(ABORT,'vf_request_scope'); END;
CREATE TRIGGER vf_request_identity_immutable BEFORE UPDATE OF organization_id,user_id,customer_id,kind,phone,lyd_units,egp_units,rate_micros,request_key,signature ON vf_requests BEGIN SELECT RAISE(ABORT,'vf_request_immutable'); END;
CREATE TRIGGER vf_request_terminal_immutable BEFORE UPDATE ON vf_requests WHEN OLD.status IN ('completed','cancelled','rejected') BEGIN SELECT RAISE(ABORT,'vf_request_terminal'); END;
CREATE TRIGGER vf_posted_scope BEFORE UPDATE OF ledger_transaction_id ON vf_requests WHEN NEW.status='completed' AND NOT EXISTS(SELECT 1 FROM debt_transactions t JOIN customers c ON c.id=t.customer_id WHERE t.id=NEW.ledger_transaction_id AND c.id=NEW.customer_id AND c.organization_id=NEW.organization_id AND c.section_key='customer_debts' AND t.currency='LYD' AND t.amount_units=NEW.lyd_units AND t.entry_type=CASE WHEN NEW.kind='transfer' THEN 'debt' ELSE 'payment' END AND t.transaction_status='posted') BEGIN SELECT RAISE(ABORT,'vf_financial_scope'); END;
CREATE TRIGGER vf_completed_proof BEFORE UPDATE OF status ON vf_requests WHEN NEW.status='completed' AND NEW.kind='transfer' AND NOT EXISTS(SELECT 1 FROM vf_proofs p WHERE p.request_id=NEW.id) BEGIN SELECT RAISE(ABORT,'vf_proof_required'); END;
`,
  },
  {
    version: 63,
    name: 'vodafone-result-and-executor-preparation',
    sql: `
ALTER TABLE vf_requests ADD COLUMN sender_phone TEXT NOT NULL DEFAULT '' CHECK(sender_phone='' OR (length(sender_phone) IN (4,11) AND sender_phone NOT GLOB '*[^0-9]*'));
CREATE TRIGGER vf_sender_final_only BEFORE UPDATE OF sender_phone ON vf_requests WHEN NEW.sender_phone<>'' AND (NEW.status<>'completed' OR NEW.kind<>'transfer') BEGIN SELECT RAISE(ABORT,'vf_sender_final_only'); END;
CREATE TABLE vf_dispatches(request_id TEXT PRIMARY KEY REFERENCES vf_requests(id),organization_id TEXT NOT NULL REFERENCES organizations(id),provider_key TEXT NOT NULL,dispatch_key TEXT NOT NULL UNIQUE,payload_json TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN ('prepared','cancelled','finished')),created_at TEXT NOT NULL) STRICT;
CREATE TRIGGER vf_dispatch_identity BEFORE UPDATE OF request_id,organization_id,provider_key,dispatch_key,payload_json ON vf_dispatches BEGIN SELECT RAISE(ABORT,'vf_dispatch_immutable'); END;
`,
  },
  {
    version: 64,
    name: 'vodafone-recipient-cooldown-index',
    sql: `CREATE INDEX vf_recipient_recent ON vf_requests(organization_id,customer_id,phone,created_at) WHERE kind='transfer';`,
  },
  {
    version: 65,
    name: 'vodafone-three-private-price-tiers',
    sql: `
ALTER TABLE vf_accounts ADD COLUMN price_tier INTEGER NOT NULL DEFAULT 1 CHECK(price_tier BETWEEN 1 AND 3);
CREATE TABLE vf_price_tiers(organization_id TEXT NOT NULL REFERENCES organizations(id),tier INTEGER NOT NULL CHECK(tier IN (2,3)),rate_micros INTEGER NOT NULL CHECK(rate_micros>0),version INTEGER NOT NULL DEFAULT 1,updated_at TEXT NOT NULL,PRIMARY KEY(organization_id,tier)) STRICT;
INSERT INTO vf_price_tiers SELECT organization_id,2,rate_micros,version,updated_at FROM vf_settings;
INSERT INTO vf_price_tiers SELECT organization_id,3,rate_micros,version,updated_at FROM vf_settings;
`,
  },
  {
    version: 66,
    name: 'vodafone-pending-transfer-amendments',
    sql: `
DROP TRIGGER vf_request_identity_immutable;
CREATE TRIGGER vf_request_identity_immutable BEFORE UPDATE OF organization_id,user_id,customer_id,kind,rate_micros,request_key,signature ON vf_requests BEGIN SELECT RAISE(ABORT,'vf_request_immutable'); END;
CREATE TRIGGER vf_request_pending_amendment BEFORE UPDATE OF phone,lyd_units,egp_units,note ON vf_requests WHEN OLD.kind<>'transfer' OR OLD.status<>'pending' OR NEW.status<>'pending' OR NEW.version<>OLD.version+1 OR EXISTS(SELECT 1 FROM vf_dispatches WHERE request_id=OLD.id) BEGIN SELECT RAISE(ABORT,'vf_request_not_editable'); END;
CREATE TABLE vf_transfer_attempts(id INTEGER PRIMARY KEY,request_id TEXT NOT NULL REFERENCES vf_requests(id),organization_id TEXT NOT NULL,customer_id TEXT NOT NULL,phone TEXT NOT NULL,egp_units INTEGER NOT NULL,created_at TEXT NOT NULL) STRICT;
INSERT INTO vf_transfer_attempts(request_id,organization_id,customer_id,phone,egp_units,created_at) SELECT id,organization_id,customer_id,phone,egp_units,created_at FROM vf_requests WHERE kind='transfer';
CREATE INDEX vf_transfer_attempt_recent ON vf_transfer_attempts(organization_id,customer_id,phone,created_at);
`,
  },
  {
    version: 67,
    name: 'vodafone-initial-credential-lifecycle',
    sql: `
CREATE TABLE vf_initial_credentials(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,secret BLOB NOT NULL) STRICT;
CREATE TRIGGER vf_initial_credential_clear AFTER UPDATE OF password_hash,must_change_password ON users WHEN NEW.must_change_password=0 OR NEW.password_hash<>OLD.password_hash BEGIN DELETE FROM vf_initial_credentials WHERE user_id=NEW.id; END;
CREATE TRIGGER vf_initial_credential_disable AFTER UPDATE OF status ON vf_accounts WHEN NEW.status='disabled' BEGIN DELETE FROM vf_initial_credentials WHERE user_id=NEW.user_id; END;
`,
  },
  {
    version: 68,
    name: 'vodafone-admin-confirmation-without-upload',
    sql: `
DROP TRIGGER vf_completed_proof;
CREATE TRIGGER vf_completed_sender_required BEFORE UPDATE OF status ON vf_requests WHEN NEW.status='completed' AND NEW.kind='transfer' AND NEW.sender_phone='' BEGIN SELECT RAISE(ABORT,'vf_sender_required'); END;
`,
  },
  {
    version: 69,
    name: 'vodafone-deposit-collection-link',
    sql: `CREATE TABLE vf_deposit_collection_links(
      request_id TEXT PRIMARY KEY REFERENCES vf_requests(id),
      submission_id TEXT UNIQUE REFERENCES collection_submissions(id),
      unlinked_receipt_id TEXT UNIQUE REFERENCES collection_unlinked_receipts(id),
      transaction_id TEXT NOT NULL UNIQUE REFERENCES debt_transactions(id),
      created_at TEXT NOT NULL,
      CHECK((submission_id IS NULL)<>(unlinked_receipt_id IS NULL))
    ) STRICT;`,
  },
];
