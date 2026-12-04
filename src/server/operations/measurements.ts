import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AuthenticatedUser } from '../security/sessions.ts';
import type { ClientRelease } from '../../shared/systemStatus.ts';
import type { AppDatabase } from '../db/database.ts';

// Bounded process memory only: no payloads, account names, amounts or network probes.
type Sample = { at: number; ms: number; failed: boolean; write: boolean };
type Client = { organizationId: string; userId: string; release: ClientRelease };
const stores = new WeakMap<AppDatabase, { samples: Map<string, Sample[]>; clients: Map<string, Client> }>();
function state(database: AppDatabase) {
  let value = stores.get(database);
  if (!value) {
    value = { samples: new Map(), clients: new Map() };
    stores.set(database, value);
  }
  return value;
}
const LIMIT = 200,
  WINDOW = 60 * 60_000;
export function observeClient(
  database: AppDatabase,
  request: IncomingMessage,
  response: ServerResponse,
  user: AuthenticatedUser,
) {
  const { samples, clients } = state(database);
  const header = request.headers['x-client-build'];
  if (typeof header === 'string' && /^(web|android):[a-zA-Z0-9.+_-]{1,80}$/.test(header)) {
    const [kind, version] = header.split(':');
    if (clients.size >= 500 && !clients.has(user.sessionTokenHash))
      clients.delete(clients.keys().next().value!);
    clients.set(user.sessionTokenHash, {
      organizationId: user.organizationId,
      userId: user.id,
      release: { kind: kind as ClientRelease['kind'], version, observedAt: new Date().toISOString() },
    });
  }
  const path = (request.url ?? '').split('?')[0];
  if (!path.startsWith('/api/') || /\/(?:events|event-changes|operations|personal-vault)(?:\/|$)/.test(path))
    return;
  const start = performance.now();
  response.once('finish', () => {
    if (samples.size >= 100 && !samples.has(user.organizationId))
      samples.delete(samples.keys().next().value!);
    const list = samples.get(user.organizationId) ?? [];
    list.push({
      at: Date.now(),
      ms: performance.now() - start,
      failed: response.statusCode >= 500,
      write: !['GET', 'HEAD'].includes(request.method ?? 'GET'),
    });
    samples.set(user.organizationId, list.filter((item) => item.at > Date.now() - WINDOW).slice(-LIMIT));
  });
}
export function clientRelease(
  database: AppDatabase,
  session: string,
  organizationId: string,
  userId: string,
) {
  const { clients } = state(database);
  const value = clients.get(session);
  return value?.organizationId === organizationId &&
    value.userId === userId &&
    Date.parse(value.release.observedAt) > Date.now() - 12 * WINDOW
    ? value.release
    : null;
}
export function requestMeasurements(database: AppDatabase, organizationId: string) {
  const { samples } = state(database);
  const list = (samples.get(organizationId) ?? []).filter((item) => item.at > Date.now() - WINDOW);
  const p95 = (values: Sample[]) =>
    values.length
      ? Math.round(values.map((item) => item.ms).sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1])
      : null;
  const writes = list.filter((item) => item.write);
  return {
    count: list.length,
    failed: list.filter((item) => item.failed).length,
    p95Ms: p95(list),
    writes: writes.length,
    writeP95Ms: p95(writes),
  };
}
