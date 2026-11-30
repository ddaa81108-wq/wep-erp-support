import assert from 'node:assert/strict';
import { test } from 'node:test';
import { request } from '../src/client/apiTransport.ts';

test('cancelled reads preserve cancellation; timeouts and uncertain writes still report network failures', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const events: string[] = [];
  const target = new EventTarget();
  for (const name of ['abdo:internet-unavailable', 'abdo:request-error'])
    target.addEventListener(name, () => events.push(name));
  Object.defineProperty(globalThis, 'window', { configurable: true, value: target });
  try {
    const controller = new AbortController();
    controller.abort();
    globalThis.fetch = async () => {
      throw controller.signal.reason;
    };
    await assert.rejects(request('/api/collections/workspace', { signal: controller.signal }), {
      name: 'AbortError',
    });
    assert.deepEqual(events, []);

    // Cancellation after receiving headers must not become an invalid JSON warning.
    globalThis.fetch = async () => {
      const response = new Response('{}');
      response.json = async () => {
        throw controller.signal.reason;
      };
      return response;
    };
    await assert.rejects(request('/api/collections/workspace', { signal: controller.signal }), {
      name: 'AbortError',
    });
    assert.deepEqual(events, []);

    const timeout = new AbortController();
    timeout.abort(new DOMException('Timed out', 'TimeoutError'));
    globalThis.fetch = async () => {
      throw timeout.signal.reason;
    };
    await assert.rejects(request('/api/collections/workspace', { signal: timeout.signal }), {
      code: 'NETWORK_UNAVAILABLE',
    });
    assert.deepEqual(events, ['abdo:internet-unavailable']);
    events.length = 0;

    globalThis.fetch = async () => {
      throw controller.signal.reason;
    };
    await assert.rejects(
      request('/api/purchases/al_bayan', {
        method: 'POST',
        body: '{}',
        signal: controller.signal,
      }),
      { code: 'NETWORK_UNAVAILABLE' },
    );
    assert.deepEqual(events, ['abdo:internet-unavailable', 'abdo:request-error']);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
