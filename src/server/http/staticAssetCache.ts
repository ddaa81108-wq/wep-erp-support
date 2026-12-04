import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';

const compress = promisify(gzip);
const TEXT_ASSET = /\.(?:html|js|css|svg|json|webmanifest)$/i;
export type StaticAsset = { body: Buffer; gzip?: Buffer; etag: string };

/** Public build files only. No sessions, API responses or financial snapshots. */
export class StaticAssetCache {
  private entries = new Map<string, StaticAsset>();
  private pending = new Map<string, Promise<StaticAsset>>();
  private bytes = 0;
  private maxBytes: number;
  private maxEntries: number;
  constructor(maxBytes = 8 * 1024 * 1024, maxEntries = 128) {
    this.maxBytes = maxBytes;
    this.maxEntries = maxEntries;
  }

  async read(path: string, immutable: boolean): Promise<StaticAsset> {
    // HTML, worker scripts and named images must notice replacements immediately.
    const info = immutable ? null : await stat(path);
    const key = info ? `${path}:${info.mtimeMs}:${info.ctimeMs}:${info.size}` : path;
    const cached = this.entries.get(key);
    if (cached) {
      this.entries.delete(key);
      this.entries.set(key, cached);
      return cached;
    }
    const pending = this.pending.get(key);
    if (pending) return pending;
    const flight = this.load(path).then(asset => {
      const size = asset.body.length + (asset.gzip?.length ?? 0);
      if (size <= this.maxBytes) {
        this.entries.set(key, asset);
        this.bytes += size;
        while (this.bytes > this.maxBytes || this.entries.size > this.maxEntries) {
          const oldest = this.entries.keys().next().value!;
          const removed = this.entries.get(oldest)!;
          this.bytes -= removed.body.length + (removed.gzip?.length ?? 0);
          this.entries.delete(oldest);
        }
      }
      return asset;
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, flight);
    return flight;
  }

  private async load(path: string): Promise<StaticAsset> {
    const body = await readFile(path);
    const packed = body.length >= 1024 && TEXT_ASSET.test(path) ? await compress(body) : undefined;
    return {
      body,
      gzip: packed && packed.length < body.length ? packed : undefined,
      etag: createHash('sha256').update(body).digest('hex'),
    };
  }
}

export function acceptsGzip(header = '') {
  const choices = header.toLowerCase().split(',').map(part => {
    const [name, ...parameters] = part.trim().split(';');
    const weight = parameters.map(value => value.trim()).find(value => value.startsWith('q='));
    return { name, q: weight === undefined ? 1 : Number(weight.slice(2)) };
  });
  const gzip = choices.find(choice => choice.name === 'gzip') ?? choices.find(choice => choice.name === '*');
  return Boolean(gzip && gzip.q > 0 && gzip.q <= 1);
}

export function matchesAssetTag(header: string | undefined, etag: string) {
  return header?.split(',').some(value => value.trim() === '*' || value.trim().replace(/^W\//, '') === etag) ?? false;
}
