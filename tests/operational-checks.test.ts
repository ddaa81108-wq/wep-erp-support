import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { backup } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { collectionFixture } from './helpers/collectionFixture.ts';
import { reconciliationCheck } from '../src/server/operations/reconcileCheck.ts';
import { restoreCheck } from '../src/server/operations/restoreCheck.ts';
import { checkDue, startOperationalChecks } from '../src/server/operations/checkScheduler.ts';
import { checkDirectory, readCheck, cleanCheckRuns } from '../src/server/operations/checkFiles.ts';
import { loadConfig, SCHEMA_VERSION } from '../src/server/config.ts';
import { encryptBackup } from '../src/server/security/backupEncryption.ts';
import type { ReconciliationSummary } from '../src/shared/systemStatus.ts';

test('operational reconciliation and encrypted restore run on isolated read-only copies, preserve live data and reject tampering', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'erp-checks-'));
  const path = join(directory, 'source.sqlite');
  const { db } = collectionFixture(path);
  const financialRows = () => JSON.stringify(db.prepare('SELECT * FROM debt_transactions ORDER BY id').all());
  const before = financialRows();
  try {
    const result = reconciliationCheck(path);
    assert.equal(result.status, 'matched');
    assert.equal(result.organizations.length, 1);
    assert.ok(!JSON.stringify(result).includes('Recovery customer'));
    const rawPath = join(directory, 'raw.sqlite');
    await backup(db, rawPath);
    const encryptedPath = join(directory, 'abdo-erp-test.abdobackup');
    const key = 'Synthetic backup password 123!';
    const keyPath = join(directory, 'key.private');
    writeFileSync(keyPath, key);
    const bytes = Buffer.from(JSON.stringify(await encryptBackup(readFileSync(rawPath), key)));
    writeFileSync(encryptedPath, bytes);
    const manifest = {
      manifestVersion: 1,
      file: basename(encryptedPath),
      fileSizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      schemaVersion: Number(SCHEMA_VERSION),
      createdAt: new Date().toISOString(),
    };
    writeFileSync(encryptedPath + '.json', JSON.stringify(manifest));
    const checks = checkDirectory(path);
    mkdirSync(checks, { recursive: true });
    const restored = await restoreCheck(path, encryptedPath, keyPath, checks);
    assert.equal(restored.status, 'verified');
    assert.equal(restored.financialStatus, 'matched');
    assert.ok(restored.tables! > 40);
    assert.deepEqual(readdirSync(checks), []);
    assert.equal(financialRows(), before);
    bytes[bytes.length - 3] ^= 1;
    writeFileSync(encryptedPath, bytes);
    await assert.rejects(restoreCheck(path, encryptedPath, keyPath, checks), /fingerprint/);
    assert.equal(financialRows(), before);
    const worker = new Worker(new URL('../src/server/operations/operationalWorker.ts', import.meta.url), {
      workerData: { databasePath: path, directory: checks, action: 'reconciliation' },
    });
    await new Promise<void>((resolve, reject) => {
      worker.once('error', reject);
      worker.once('exit', (code) => (code ? reject(new Error('Worker failed')) : resolve()));
    });
    assert.equal(readCheck<ReconciliationSummary>(checks, 'reconciliation', path)?.status, 'matched');
    assert.equal(readCheck(checks, 'reconciliation', join(directory, 'other.sqlite')), null);
    assert.equal(financialRows(), before);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('daily reconciliation uses the Libya 05:15 boundary and monthly restoration never runs per request', () => {
  assert.equal(checkDue('reconciliation', '2026-12-03T04:00:00Z', new Date('2026-12-04T03:14:00Z')), false);
  assert.equal(checkDue('reconciliation', '2026-12-03T04:00:00Z', new Date('2026-12-04T03:15:00Z')), true);
  assert.equal(checkDue('reconciliation', '2026-12-04T03:15:00Z', new Date('2026-12-04T15:00:00Z')), false);
  assert.equal(checkDue('restore', '2026-12-01T00:00:00Z', new Date('2026-12-29T00:00:00Z')), false);
  assert.equal(checkDue('restore', '2026-11-01T00:00:00Z', new Date('2026-12-04T00:00:00Z')), true);
});

test('background scheduler isolates evidence per database, reuses fresh reports and keeps unrelated or live workspaces', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'erp-schedule-'));
  const path = join(directory, 'test.sqlite'),
    { db } = collectionFixture(path);
  const checks = checkDirectory(path);
  const stop = startOperationalChecks(loadConfig({ databasePath: path }), { initialMs: 1, intervalMs: 10 });
  try {
    const deadline = Date.now() + 30000;
    while (!readCheck(checks, 'reconciliation', path) && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(readCheck<ReconciliationSummary>(checks, 'reconciliation', path)?.status, 'matched');
    assert.notEqual(checks, checkDirectory(join(directory, 'other.sqlite')));
    const previous = readFileSync(join(checks, 'reconciliation.json'), 'utf8');
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(readFileSync(join(checks, 'reconciliation.json'), 'utf8'), previous);
    const live = join(checks, `run-${process.pid}-ABC123`),
      unrelated = join(checks, 'keep-this');
    mkdirSync(live);
    mkdirSync(unrelated);
    cleanCheckRuns(checks);
    assert.ok(readdirSync(checks).includes(`run-${process.pid}-ABC123`));
    assert.ok(readdirSync(checks).includes('keep-this'));
  } finally {
    await stop();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
