import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { collectionFixture } from './helpers/collectionFixture.ts';
import { checkDirectory, readCheck } from '../src/server/operations/checkFiles.ts';
import type { ReconciliationSummary } from '../src/shared/systemStatus.ts';

const root = mkdtempSync(join(tmpdir(), 'erp-built-worker-'));
const path = join(root, 'synthetic.sqlite'),
  { db } = collectionFixture(path);
try {
  const before = JSON.stringify(db.prepare('SELECT * FROM debt_transactions ORDER BY id').all());
  const worker = new Worker(new URL('../dist/server/operationalWorker.mjs', import.meta.url), {
    workerData: { databasePath: path, directory: checkDirectory(path), action: 'reconciliation' },
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error('Built worker timed out'));
    }, 30000);
    worker.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    worker.once('exit', (code) => {
      clearTimeout(timer);
      if (code) reject(new Error('Built worker failed'));
      else resolve();
    });
  });
  assert.equal(
    readCheck<ReconciliationSummary>(checkDirectory(path), 'reconciliation', path)?.status,
    'matched',
  );
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM debt_transactions ORDER BY id').all()), before);
  console.log(
    'PASS built worker: deployable module, read-only isolated financial reconciliation, no data changes.',
  );
} finally {
  db.close();
  rmSync(root, { recursive: true, force: true });
}
