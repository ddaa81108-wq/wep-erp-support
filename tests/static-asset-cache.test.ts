import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { StaticAssetCache, acceptsGzip, matchesAssetTag } from '../src/server/http/staticAssetCache.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { openDatabase } from '../src/server/db/database.ts';

test('static cache shares reads, bounds retained bytes, detects mutable replacements and retries missing files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'erp-static-cache-'));
  try {
    const file = join(root, 'section-hash.js'), other = join(root, 'other-hash.js');
    await writeFile(file, 'const label="واجهة عربية";\n'.repeat(500));
    const cache = new StaticAssetCache();
    const [a, b] = await Promise.all([cache.read(file, true), cache.read(file, true)]);
    assert.strictEqual(a, b, 'Concurrent requests share one representation');
    assert.strictEqual(await cache.read(file, true), a, 'Repeat immutable reads reuse memory');
    assert.ok(a.gzip && a.gzip.length < a.body.length / 2);
    assert.deepEqual(gunzipSync(a.gzip!), a.body, 'Compressed UTF-8 is byte-for-byte identical');
    const mutable = await cache.read(file, false);
    await writeFile(file, 'new release');
    assert.equal((await cache.read(file, false)).body.toString(), 'new release');
    assert.notEqual((await cache.read(file, false)).etag, mutable.etag);
    const missing = join(root, 'missing.js');
    await assert.rejects(cache.read(missing, true), { code: 'ENOENT' });
    await writeFile(missing, 'recovered');
    assert.equal((await cache.read(missing, true)).body.toString(), 'recovered');
    const small = new StaticAssetCache(32, 1);
    const first = await small.read(file, true);
    await writeFile(other, 'second');
    await small.read(other, true);
    assert.notStrictEqual(await small.read(file, true), first, 'LRU entry limit evicts older files');
    const oversized = new StaticAssetCache(2);
    assert.notStrictEqual(await oversized.read(file, true), await oversized.read(file, true), 'Oversized files are served without retention');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('encoding opt-out and conditional tag lists follow the selected representation', () => {
  assert.equal(acceptsGzip('br, gzip;q=0.8'), true);
  assert.equal(acceptsGzip('gzip;q=0, *;q=1'), false);
  assert.equal(acceptsGzip('gzip;q=invalid'), false);
  assert.equal(acceptsGzip('identity'), false);
  assert.equal(acceptsGzip(), false);
  assert.equal(matchesAssetTag('"other", W/"build"', '"build"'), true);
  assert.equal(matchesAssetTag('"build"', '"build-gzip"'), false);
});

test('HTTP assets compress and revalidate; HTML stays fresh, HEAD is empty and API remains no-store', async () => {
  const db = openDatabase(':memory:');
  const server = createApp(db, loadConfig({ databasePath: ':memory:', publicOrigin: '', secureCookie: false, internetRequired: false }));
  await listen(server, '127.0.0.1', 0);
  const port = (server.address() as AddressInfo).port;
  const read = (path: string, headers = {}, method = 'GET') => new Promise<{ status: number; headers: import('node:http').IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    httpRequest({ hostname: '127.0.0.1', port, path, headers, method }, res => {
      const parts: Buffer[] = [];
      res.on('data', part => parts.push(part));
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(parts) }));
    }).on('error', reject).end();
  });
  try {
    const html = await read('/erp');
    assert.equal(html.status, 200);
    assert.equal(html.headers['cache-control'], 'no-cache');
    const assetPath = html.body.toString().match(/src="(\/assets\/[^"\s]+\.js)"/)![1];
    const plain = await read(assetPath, { 'accept-encoding': 'identity' });
    const compressed = await read(assetPath, { 'accept-encoding': 'gzip' });
    assert.equal(compressed.headers['content-encoding'], 'gzip');
    assert.match(compressed.headers['cache-control']!, /immutable/);
    assert.equal(compressed.headers.vary, 'Accept-Encoding');
    assert.deepEqual(gunzipSync(compressed.body), plain.body);
    assert.ok(compressed.body.length < plain.body.length / 2);
    const unchanged = await read(assetPath, { 'accept-encoding': 'gzip', 'if-none-match': compressed.headers.etag });
    assert.equal(unchanged.status, 304);
    assert.equal(unchanged.body.length, 0);
    assert.equal((await read(assetPath, {}, 'HEAD')).body.length, 0);
    assert.equal((await read('/erp', { 'if-none-match': html.headers.etag })).status, 304);
    const unauthenticated = await read('/api/me');
    assert.equal(unauthenticated.status, 401);
    assert.equal(unauthenticated.headers['cache-control'], 'no-store');
    assert.equal(unauthenticated.headers.etag, undefined);
    console.log(`Static entry transfer: ${plain.body.length} -> ${compressed.body.length} bytes; unchanged -> ${unchanged.body.length} bytes.`);
  } finally {
    server.closeRealtimeConnections(); server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve())); db.close();
  }
});
