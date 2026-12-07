import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir, cpus, totalmem, freemem } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { performance } from 'node:perf_hooks';
import { loadClient, stats } from './load/vodafone-client.ts';
import { connectedPressure } from './load/vodafone-connected.ts';
import type { LoadSession } from './load/vodafone-fixture.ts';
type Ready = {
  type: 'ready';
  port: number;
  latest: number;
  clients: LoadSession[];
  admin: LoadSession;
  password: string;
  environment: unknown;
};
const count = Number(process.env.VF_LOAD_CLIENTS ?? 1000);
if (!Number.isSafeInteger(count) || count < 400 || count > 5000)
  throw new Error('VF_LOAD_CLIENTS must be 400..5000 synthetic clients.');
const directory = mkdtempSync(join(tmpdir(), 'abdo-vodafone-load-'));
function removeLoadDirectory(path: string) {
  if (dirname(path) !== resolve(tmpdir()) || !basename(path).startsWith('abdo-vodafone-load-'))
    throw new Error('Unsafe cleanup target');
  rmSync(path, { recursive: true, force: true });
}
const child = fork(
  resolve('scripts/load/vodafone-server.ts'),
  [join(directory, 'load.sqlite'), String(count)],
  { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true },
);
const output = resolve('artifacts/vodafone-load.json');
mkdirSync(dirname(output), { recursive: true });
let errors = '',
  sequence = 0;
child.stderr?.on('data', (data) => {
  errors += String(data).slice(0, 2000);
});
const rpc = (type: string) =>
  new Promise<any>((accept, reject) => {
    const id = ++sequence,
      timer = setTimeout(() => {
        child.off('message', listener);
        reject(new Error('Load worker timed out'));
      }, 30_000);
    const listener = (message: any) => {
      if (message.id === id) {
        clearTimeout(timer);
        child.off('message', listener);
        accept(message.result);
      }
    };
    child.on('message', listener);
    child.send({ id, type });
  });
const report: Record<string, any> = {
  status: 'running',
  startedAt: new Date().toISOString(),
  isolatedDatabase: true,
  clientsRegistered: count,
  initialPendingRequests: count * 5,
  environment: { cpuCount: cpus().length, totalMemoryGb: totalmem() / 1024 ** 3 },
  levels: [],
  limits:
    'Loopback synthetic WAL database in a separate child process. Sessions are pre-created; login is measured separately. No real wallet API, production URL, credentials or writes.',
};
type Stream = Awaited<ReturnType<ReturnType<typeof loadClient>['stream']>>;
const streams: Stream[] = [];
let adminStream: Stream | undefined;
const waitFor = async (predicate: () => boolean) => {
  const until = performance.now() + 15_000;
  while (!predicate()) {
    if (performance.now() > until) throw new Error('Realtime delivery timed out');
    await new Promise((r) => setTimeout(r, 15));
  }
};
try {
  console.log('Preparing ' + count + ' isolated synthetic accounts...');
  const ready = await new Promise<Ready>((accept, reject) => {
    const timer = setTimeout(() => reject(new Error('Fixture startup timed out')), 180_000);
    child.on('message', (message: Ready) => {
      if (message.type === 'ready') {
        clearTimeout(timer);
        accept(message);
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error('Load worker exited ' + code + ': ' + errors));
    });
  });
  report.serverEnvironment = ready.environment;
  const base = 'http://127.0.0.1:' + ready.port,
    { request, stream } = loadClient(base);
  adminStream = await stream(ready.admin, '/api/events?after=' + ready.latest);
  assert.equal(adminStream.status, 200);
  let phase = 0;
  for (const concurrency of [10, 25, 50, 100, 200, 240, 255]) {
    if (freemem() < Math.max(512 * 1024 ** 2, totalmem() * 0.1)) {
      report.stopReason = 'Host free-memory safeguard';
      break;
    }
    while (streams.length < concurrency) {
      const start = streams.length,
        end = Math.min(concurrency, start + 25);
      streams.push(
        ...(await Promise.all(
          ready.clients.slice(start, end).map((s) => stream(s, '/api/vodafone/events?after=' + ready.latest)),
        )),
      );
    }
    assert.ok(streams.every((s) => s.status === 200));
    const clients = ready.clients.slice(0, concurrency);
    await rpc('metrics');
    const readStart = performance.now();
    const reads = await Promise.all(
      clients.flatMap((s) =>
        ['/api/vodafone/me', '/api/vodafone/requests?kind=transfer'].map((path) => request(s, path)),
      ),
    );
    assert.ok(reads.every((r) => r.status === 200));
    const readsPerSecond = (reads.length * 1000) / (performance.now() - readStart);
    const adminReads = await Promise.all(
      Array.from({ length: 10 }, () => request(ready.admin, '/api/vodafone/requests?kind=transfer')),
    );
    assert.ok(adminReads.every((r) => r.status === 200));
    const before = streams.map((s) => s.events.length);
    const sentAt: number[] = [];
    const submissions = await Promise.all(
      clients.map((s, i) => {
        sentAt[i] = performance.now();
        return request(s, '/api/vodafone/requests', {
          requestId: `load-${phase}-${i}`,
          kind: i % 2 ? 'transfer' : 'payment',
          amountLyd: i % 2 ? 100 : 50,
          ...(i % 2 ? { phone: '010' + String(phase * 10000 + i).padStart(8, '0'), rateVersion: 1 } : {}),
          note: 'اختبار ضغط معزول',
        });
      }),
    );
    assert.ok(
      submissions.every((r) => r.status === 200),
      'Submission errors: ' +
        JSON.stringify(
          submissions.filter((r) => r.status !== 200).map((r) => ({ status: r.status, error: r.error })),
        ),
    );
    await waitFor(() => clients.every((_, i) => streams[i].events.length > before[i]));
    const delivery = submissions.map((_, i) =>
      Math.max(0, streams[i].events[before[i]].receivedAt - sentAt[i]),
    );
    const completionStarts: number[] = [],
      beforeCompletion = streams.map((s) => s.events.length);
    const decisions = submissions.map((r, i) => ({
      requestId: `decision-${phase}-${i}`,
      action: i % 2 ? 'complete' : 'approve',
      expectedVersion: r.data.version,
      ...(i % 2
        ? { senderPhone: '1234', confirmExecution: true }
        : { confirmCash: true, paymentSource: 'direct' }),
    }));
    const approvals = await Promise.all(
      submissions.map((r, i) => {
        completionStarts[i] = performance.now();
        return request(ready.admin, '/api/vodafone/admin/requests/' + r.data.id, decisions[i]);
      }),
    );
    assert.ok(
      approvals.every((r) => r.status === 200),
      'Approval errors',
    );
    await waitFor(() => clients.every((_, i) => streams[i].events.length > beforeCompletion[i]));
    const completionDelivery = clients.map((_, i) =>
      Math.max(0, streams[i].events[beforeCompletion[i]].receivedAt - completionStarts[i]),
    );
    const replays = await Promise.all(
      submissions
        .slice(0, Math.min(25, concurrency))
        .map((r, i) => request(ready.admin, '/api/vodafone/admin/requests/' + r.data.id, decisions[i])),
    );
    assert.ok(
      replays.every(
        (r, i) => r.status === 200 && r.data.ledgerTransactionId === approvals[i].data.ledgerTransactionId,
      ),
    );
    const metrics = await rpc('metrics');
    const level = {
      clientsConnected: concurrency,
      streamsIncludingAdmin: concurrency + 1,
      readRequests: stats(reads.map((r) => r.elapsedMs)),
      readRequestsPerSecond: Number(readsPerSecond.toFixed(2)),
      submissions: stats(submissions.map((r) => r.elapsedMs)),
      adminRegisters: stats(adminReads.map((r) => r.elapsedMs)),
      approvals: stats(approvals.map((r) => r.elapsedMs)),
      submitToCustomerEvent: stats(delivery),
      approvalToCustomerEvent: stats(completionDelivery),
      replayedDecisions: replays.length,
      unexpectedErrors: 0,
      server: metrics,
    };
    report.levels.push(level);
    console.log(JSON.stringify(level));
    phase++;
    if (
      metrics.rssMb > 768 ||
      Math.max(level.readRequests.p95Ms, level.approvals.p95Ms, level.submissions.p95Ms) > 5000
    ) {
      report.stopReason = 'Latency >5s or worker RSS >768MB safety threshold';
      break;
    }
  }
  assert.ok(phase > 0, 'No load level completed under the host safeguards');
  report.connectedPressure = await connectedPressure(
    { request, stream },
    ready.clients,
    ready.admin,
    streams,
    ready.latest,
    () => rpc('metrics'),
  );
  if (streams.length === 255) {
    const excess = await stream(ready.clients[255], '/api/vodafone/events?after=' + ready.latest);
    assert.equal(excess.status, 429);
    await excess.close();
    const fallback = await request(ready.clients[255], '/api/vodafone/changes?after=' + ready.latest);
    assert.equal(fallback.status, 200);
    report.streamBoundary = {
      acceptedTotalStreams: 256,
      additionalStreamStatus: 429,
      recoveryReadStatus: fallback.status,
    };
  }
  await Promise.all(streams.splice(0).map((s) => s.close()));
  const perUser: Stream[] = [];
  try {
    for (let i = 0; i < 9; i++)
      perUser.push(await stream(ready.clients[0], '/api/vodafone/events?after=' + ready.latest));
    assert.deepEqual(
      perUser.map((s) => s.status),
      [200, 200, 200, 200, 200, 200, 200, 200, 429],
    );
    report.perUserStreams = { accepted: 8, ninthStatus: 429 };
  } finally {
    await Promise.all(perUser.map((s) => s.close()));
  }
  const readPressure = [];
  for (const concurrency of [100, 200, 400]) {
    const started = performance.now();
    const reads = await Promise.all(
      ready.clients.slice(0, concurrency).map((s) => request(s, '/api/vodafone/me')),
    );
    assert.ok(reads.every((r) => r.status === 200));
    readPressure.push({
      concurrency,
      ...stats(reads.map((r) => r.elapsedMs)),
      requestsPerSecond: (concurrency * 1000) / (performance.now() - started),
    });
  }
  report.readPressure = readPressure;
  const loginTimes: number[] = [];
  for (let start = 0; start < 16; start += 4) {
    const results = await Promise.all(
      ready.clients.slice(start, start + 4).map(async (s) => {
        const then = performance.now();
        const response = await fetch(base + '/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Client-Api-Version': '1' },
          body: JSON.stringify({ username: s.username, password: ready.password }),
          signal: AbortSignal.timeout(15000),
        });
        await response.text();
        assert.equal(response.status, 200);
        return performance.now() - then;
      }),
    );
    loginTimes.push(...results);
  }
  report.passwordLogin = { concurrency: 4, ...stats(loginTimes) };
  if (phase) {
    const own = await request(ready.clients[0], '/api/vodafone/requests?kind=payment');
    const foreign = await request(ready.clients[1], '/api/vodafone/requests/' + own.data.items[0].id);
    assert.equal(foreign.status, 404);
    const denied = await request(ready.clients[0], '/api/vodafone/admin/accounts');
    assert.equal(denied.status, 403);
    report.isolation = { foreignRequestStatus: 404, customerAdminAccessStatus: 403 };
  }
  report.verification = await rpc('verify');
  assert.equal(report.verification.balanceMismatches, 0);
  assert.equal(report.verification.duplicatePostings.n, 0);
  assert.equal(report.verification.financial, 'matched');
  assert.deepEqual(report.verification.foreignKeys, []);
  assert.equal(Object.values(report.verification.integrity)[0], 'ok');
  report.finalServer = await rpc('metrics');
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  await Promise.all(streams.map((s) => s.close()));
  await adminStream?.close();
  if (child.connected) child.send({ type: 'stop' });
  await new Promise<void>((accept) => {
    if (child.exitCode !== null) return accept();
    const timer = setTimeout(() => {
      child.kill();
      accept();
    }, 10000);
    child.once('exit', () => {
      clearTimeout(timer);
      accept();
    });
  });
  report.completedAt = new Date().toISOString();
  try {
    removeLoadDirectory(directory);
    report.fixtureRemoved = true;
  } catch (error) {
    report.cleanupError = error instanceof Error ? error.message : String(error);
    process.exitCode = 1;
  }
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ status: report.status, report: output, error: report.error }));
}
