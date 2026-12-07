import { basename, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import type { AddressInfo } from 'node:net';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { openDatabase } from '../../src/server/db/database.ts';
import { createApp, listen } from '../../src/server/app.ts';
import { loadConfig } from '../../src/server/config.ts';
import { reconcileFinancials } from '../../src/server/domain/financialReconciliation.ts';
import { seedVodafoneLoad } from './vodafone-fixture.ts';
const databasePath = resolve(process.argv[2] ?? ''),
  directory = dirname(databasePath),
  count = Number(process.argv[3]);
if (
  !process.send ||
  dirname(directory) !== resolve(tmpdir()) ||
  !basename(directory).startsWith('abdo-vodafone-load-') ||
  basename(databasePath) !== 'load.sqlite' ||
  !Number.isSafeInteger(count) ||
  count < 300 ||
  count > 5000
)
  throw new Error('Only a parent-owned temporary synthetic load database is allowed.');
const db = openDatabase(databasePath),
  sessions = await seedVodafoneLoad(db, count);
const app = createApp(
  db,
  loadConfig({ databasePath, internetRequired: false, publicOrigin: '', secureCookie: false }),
);
await listen(app, '127.0.0.1', 0);
const loop = monitorEventLoopDelay({ resolution: 20 });
loop.enable();
process.send({
  type: 'ready',
  port: (app.address() as AddressInfo).port,
  ...sessions,
  latest: Number(db.prepare('SELECT COALESCE(MAX(sequence),0) n FROM event_log').get()!.n),
  environment: {
    node: process.version,
    pid: process.pid,
    journalMode: db.prepare('PRAGMA journal_mode').get(),
    synchronous: db.prepare('PRAGMA synchronous').get(),
  },
});
let previousCpu = process.cpuUsage();
process.on('message', (message: { id: number; type: string }) => {
  if (message.type === 'metrics') {
    const currentCpu = process.cpuUsage(),
      memory = process.memoryUsage();
    process.send?.({
      id: message.id,
      result: {
        rssMb: memory.rss / 1024 ** 2,
        heapMb: memory.heapUsed / 1024 ** 2,
        cpuMs: (currentCpu.user + currentCpu.system - previousCpu.user - previousCpu.system) / 1000,
        eventLoopP95Ms: loop.percentile(95) / 1e6,
        eventLoopMaxMs: loop.max / 1e6,
      },
    });
    previousCpu = currentCpu;
    loop.reset();
  } else if (message.type === 'verify') {
    const mismatches = db
      .prepare(
        `SELECT c.id FROM customers c WHERE c.id IN (SELECT customer_id FROM vf_accounts)
      AND c.current_balance_units<>10000+COALESCE((SELECT SUM(CASE WHEN r.kind='transfer' THEN r.lyd_units ELSE -r.lyd_units END)
        FROM vf_requests r WHERE r.customer_id=c.id AND r.status='completed'),0)`,
      )
      .all();
    process.send?.({
      id: message.id,
      result: {
        integrity: db.prepare('PRAGMA integrity_check').get(),
        foreignKeys: db.prepare('PRAGMA foreign_key_check').all(),
        financial: reconcileFinancials(db).status,
        balanceMismatches: mismatches.length,
        requests: db.prepare('SELECT kind,status,count(*) n FROM vf_requests GROUP BY kind,status').all(),
        duplicatePostings: db
          .prepare(
            "SELECT count(*) n FROM (SELECT ledger_transaction_id FROM vf_requests WHERE status='completed' GROUP BY ledger_transaction_id HAVING count(*)>1)",
          )
          .get(),
      },
    });
  } else if (message.type === 'stop') {
    loop.disable();
    app.closeRealtimeConnections();
    app.closeAllConnections();
    app.close(() => {
      db.close();
      process.exit(0);
    });
  }
});
