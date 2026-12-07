import { performance } from 'node:perf_hooks';
import type { LoadSession } from './vodafone-fixture.ts';
export const stats = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b),
    at = (q: number) =>
      Number((sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * q) - 1)] ?? 0).toFixed(2));
  return { count: values.length, p50Ms: at(0.5), p95Ms: at(0.95), p99Ms: at(0.99), maxMs: at(1) };
};
export function loadClient(base: string) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error('Loopback-only load traffic.');
  async function request(session: LoadSession, path: string, body?: unknown) {
    const start = performance.now(),
      response = await fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          Cookie: 'abdo_session=' + session.token,
          'X-CSRF-Token': session.csrfToken,
          'X-Client-Api-Version': '1',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
    const data = (await response.json()) as { ok: boolean; data: any; error?: unknown };
    return {
      status: response.status,
      elapsedMs: performance.now() - start,
      data: data.data,
      error: data.error,
    };
  }
  async function stream(session: LoadSession, path: string) {
    const controller = new AbortController();
    const response = await fetch(base + path, {
      headers: { Cookie: 'abdo_session=' + session.token },
      signal: controller.signal,
    });
    if (response.status !== 200) {
      const status = response.status;
      await response.text();
      return {
        status,
        close: () => controller.abort(),
        events: [] as { sequence: number; receivedAt: number }[],
      };
    }
    const events: { sequence: number; receivedAt: number }[] = [],
      reader = response.body!.getReader(),
      decoder = new TextDecoder();
    let checkpoint = 0,
      buffer = '',
      closed = false;
    const consume = (async () => {
      try {
        for (;;) {
          const read = await reader.read();
          if (read.done) break;
          buffer += decoder.decode(read.value, { stream: true });
          let end: number;
          while ((end = buffer.indexOf('\n\n')) >= 0) {
            const frame = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            const id = Number(frame.match(/^id: (\d+)$/m)?.[1] ?? 0);
            checkpoint = Math.max(checkpoint, id);
            if (frame.includes('event: vodafone.changed'))
              events.push({ sequence: id, receivedAt: performance.now() });
          }
        }
      } catch (error) {
        if (!closed) throw error;
      }
    })();
    return {
      status: 200,
      events,
      get checkpoint() {
        return checkpoint;
      },
      async close() {
        closed = true;
        controller.abort();
        await consume;
      },
    };
  }
  return { request, stream };
}
