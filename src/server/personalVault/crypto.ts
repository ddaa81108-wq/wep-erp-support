import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';

export function sealPrivate(bytes: Uint8Array, key: Buffer, context: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}
export function openPrivate(bytes: Uint8Array, key: Buffer, context: string) {
  const value = Buffer.from(bytes),
    decipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(value.subarray(12, 28));
  return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]);
}
async function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  );
}
export async function wrapPrivateKey(key: Buffer, password: string, context: string) {
  const salt = randomBytes(32),
    derived = await derive(password, salt);
  try {
    return JSON.stringify({
      salt: salt.toString('base64'),
      box: sealPrivate(key, derived, context).toString('base64'),
    });
  } finally {
    derived.fill(0);
  }
}
export async function unwrapPrivateKey(encoded: string, password: string, context: string) {
  const value = JSON.parse(encoded) as { salt: string; box: string };
  const derived = await derive(password, Buffer.from(value.salt, 'base64'));
  try {
    return openPrivate(Buffer.from(value.box, 'base64'), derived, context);
  } finally {
    derived.fill(0);
  }
}
