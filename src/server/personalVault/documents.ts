import { randomUUID, createHash } from 'node:crypto';
import type { PersonalDocument } from '../../shared/personalVault.ts';
import { badRequest, conflict, notFound } from '../http/errors.ts';
import { sealPrivate, openPrivate } from './crypto.ts';
import { readJson, sealJson, replayPrivate, privateRequestId, type PrivateContext } from './ledger.ts';
import type { PersonalVaultStore } from './store.ts';

export const PRIVATE_FILE_LIMIT = 5 * 1024 * 1024;
const TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
};
export function privateDocuments(store: PersonalVaultStore, context: PrivateContext): PersonalDocument[] {
  return store.db
    .prepare(
      'SELECT id,entry_id,size,created_at,metadata FROM vault_documents WHERE scope=? AND deleted=0 ORDER BY created_at DESC,id',
    )
    .all(context.scope)
    .map((row) => ({
      ...readJson<{ name: string; mime: string }>(row.metadata, context, 'meta:' + row.id),
      id: String(row.id),
      entryId: row.entry_id === null ? null : String(row.entry_id),
      size: Number(row.size),
      createdAt: String(row.created_at),
    }));
}
export async function uploadPrivateDocument(
  store: PersonalVaultStore,
  context: PrivateContext,
  input: Record<string, unknown>,
) {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const ext = name.split('.').at(-1)?.toLowerCase() ?? '',
    mime = TYPES[ext];
  if (
    !name ||
    name.length > 180 ||
    /[/\\]/.test(name) ||
    [...name].some((char) => char.charCodeAt(0) < 32) ||
    !mime
  )
    throw badRequest('PRIVATE_FILE_TYPE', 'المسموح: صور JPG وPNG وWEBP ومستندات PDF وDOCX وTXT.');
  if (typeof input.base64 !== 'string' || input.base64.length > Math.ceil(PRIVATE_FILE_LIMIT / 3) * 4)
    throw badRequest('PRIVATE_FILE_SIZE', 'الحد الأقصى للملف 5 ميجابايت.');
  const bytes = Buffer.from(input.base64, 'base64');
  try {
    if (!bytes.length || bytes.length > PRIVATE_FILE_LIMIT || bytes.toString('base64') !== input.base64)
      throw badRequest('PRIVATE_FILE_INVALID', 'ملف غير صالح.');
    const valid =
      ext === 'txt'
        ? !bytes.includes(0)
        : ext === 'pdf'
          ? bytes.subarray(0, 5).toString() === '%PDF-'
          : ext === 'png'
            ? bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
            : ['jpg', 'jpeg'].includes(ext)
              ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
              : ext === 'webp'
                ? bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP'
                : bytes[0] === 80 && bytes[1] === 75;
    if (!valid) throw badRequest('PRIVATE_FILE_INVALID', 'محتوى الملف لا يطابق نوعه.');
    const entryId = typeof input.entryId === 'string' && input.entryId ? input.entryId : null;
    const signature = { name, entryId, hash: createHash('sha256').update(bytes).digest('hex') };
    return await store.write(() =>
      replayPrivate(store, context, privateRequestId(input.requestId), 'upload', signature, () => {
        if (
          entryId &&
          !store.db
            .prepare('SELECT 1 FROM vault_entries WHERE id=? AND scope=? AND deleted=0')
            .get(entryId, context.scope)
        )
          throw notFound('private-entry');
        const used = store.db
          .prepare('SELECT COUNT(*) n,COALESCE(SUM(size),0) bytes FROM vault_documents WHERE scope=?')
          .get(context.scope)!;
        if (Number(used.n) >= 1000 || Number(used.bytes) + bytes.length > 250 * 1024 * 1024)
          throw conflict('PRIVATE_STORAGE_LIMIT', 'وصلت المرفقات إلى حد السعة الخاصة.');
        const id = randomUUID();
        store.db
          .prepare(
            'INSERT INTO vault_documents(id,scope,entry_id,size,created_at,metadata,contents) VALUES(?,?,?,?,?,?,?)',
          )
          .run(
            id,
            context.scope,
            entryId,
            bytes.length,
            new Date().toISOString(),
            sealJson({ name, mime }, context, 'meta:' + id),
            sealPrivate(bytes, context.key, context.scope + ':file:' + id),
          );
        return { id };
      }),
    );
  } finally {
    bytes.fill(0);
  }
}
export function downloadPrivateDocument(store: PersonalVaultStore, context: PrivateContext, id: string) {
  const row = store.db
    .prepare('SELECT metadata,contents FROM vault_documents WHERE id=? AND scope=? AND deleted=0')
    .get(id, context.scope);
  if (!row) throw notFound('private-document');
  return {
    ...readJson<{ name: string; mime: string }>(row.metadata, context, 'meta:' + id),
    bytes: openPrivate(row.contents as Uint8Array, context.key, context.scope + ':file:' + id),
  };
}
