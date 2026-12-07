import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { freemem, totalmem } from 'node:os';
import { loadClient, stats } from './vodafone-client.ts';
import type { LoadSession } from './vodafone-fixture.ts';
type Client = ReturnType<typeof loadClient>;
type Stream = Awaited<ReturnType<Client['stream']>>;
/** Many open clients with five concurrent writers is separate from an all-at-once burst. */
export async function connectedPressure(
  client: Client,
  sessions: LoadSession[],
  admin: LoadSession,
  streams: Stream[],
  cursor: number,
  metrics: () => Promise<any>,
) {
  const levels = [];
  for (const target of [100, 200, 255]) {
    if (target < streams.length) continue;
    if (freemem() < Math.max(512 * 1024 ** 2, totalmem() * 0.1)) break;
    while (streams.length < target) {
      const start = streams.length,
        end = Math.min(target, start + 25);
      streams.push(
        ...(await Promise.all(
          sessions.slice(start, end).map((s) => client.stream(s, '/api/vodafone/events?after=' + cursor)),
        )),
      );
    }
    assert.ok(streams.every((s) => s.status === 200));
    await metrics();
    const reads = await Promise.all(
      sessions.slice(0, target).map((s) => client.request(s, '/api/vodafone/me')),
    );
    assert.ok(reads.every((r) => r.status === 200));
    const rounds = [];
    for (let round = 0; round < 3; round++) {
      const users = sessions.slice(0, 5),
        counts = streams.slice(0, 5).map((s) => s.events.length);
      const operations = await Promise.all(
        users.map((s, i) =>
          client.request(s, '/api/vodafone/requests', {
            requestId: `connected-${target}-${round}-${i}`,
            kind: 'transfer',
            amountLyd: 100,
            phone: '015' + String(target * 1000 + round * 10 + i).padStart(8, '0'),
            rateVersion: 1,
          }),
        ),
      );
      assert.ok(operations.every((r) => r.status === 200));
      const started = performance.now();
      const approvals = await Promise.all(
        operations.map((r, i) =>
          client.request(admin, '/api/vodafone/admin/requests/' + r.data.id, {
            requestId: `connected-decision-${target}-${round}-${i}`,
            action: 'complete',
            expectedVersion: 1,
            senderPhone: '5678',
            confirmExecution: true,
          }),
        ),
      );
      assert.ok(approvals.every((r) => r.status === 200));
      const until = performance.now() + 15000;
      while (!users.every((_, i) => streams[i].events.length >= counts[i] + 2)) {
        assert.ok(performance.now() < until, 'Realtime delivery timeout under connected load');
        await new Promise((r) => setTimeout(r, 15));
      }
      rounds.push({
        writes: stats(operations.map((r) => r.elapsedMs)),
        approvals: stats(approvals.map((r) => r.elapsedMs)),
        allCustomerEventsWithinMs: Number((performance.now() - started).toFixed(2)),
      });
    }
    const measured = await metrics();
    const level = {
      clientsConnected: target,
      streamsIncludingAdmin: target + 1,
      concurrentWriters: 5,
      readRequests: stats(reads.map((r) => r.elapsedMs)),
      rounds,
      unexpectedErrors: 0,
      server: measured,
    };
    levels.push(level);
    console.log(JSON.stringify({ connectedPressure: level }));
    if (measured.rssMb > 768) break;
  }
  return levels;
}
