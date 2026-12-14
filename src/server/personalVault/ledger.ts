import { createHash, randomUUID } from 'node:crypto';
import type { PersonalExpense, PersonalMonth, PersonalSnapshot } from '../../shared/personalVault.ts';
import { badRequest, conflict, notFound } from '../http/errors.ts';
import { sealPrivate, openPrivate } from './crypto.ts';
import { decimalUnits, personalConversion, personalMonth, safeAmount } from './money.ts';
import { lydToEgpMinor } from '../../shared/personalConversion.ts';
import type { PersonalVaultStore } from './store.ts';

export type PrivateContext = { scope: string; key: Buffer };
type ExpenseValues = {
  reason: string;
  egpMinor: number;
  lydMinor: number;
  rateMicros: number;
  sourceCurrency?: 'LYD';
};
export function sealJson(value: unknown, context: PrivateContext, id: string) {
  return sealPrivate(Buffer.from(JSON.stringify(value)), context.key, context.scope + ':' + id);
}
export function readJson<T>(bytes: unknown, context: PrivateContext, id: string): T {
  const plain = openPrivate(bytes as Uint8Array, context.key, context.scope + ':' + id);
  try {
    return JSON.parse(plain.toString('utf8')) as T;
  } finally {
    plain.fill(0);
  }
}
export function privateRequestId(value: unknown) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{8,120}$/.test(value))
    throw badRequest('PRIVATE_REQUEST_INVALID', 'معرّف الطلب غير صالح.');
  return value;
}
export function expenseValues(input: Record<string, unknown>) {
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!reason || reason.length > 600)
    throw badRequest('PRIVATE_REASON_INVALID', 'اكتب السبب في حدود 600 حرف.');
  const timestamp = input.occurredAt;
  if (timestamp !== undefined && (typeof timestamp !== 'string' || !/(Z|[+-]\d{2}:\d{2})$/.test(timestamp)))
    throw badRequest('PRIVATE_DATE_INVALID', 'التاريخ والوقت غير صالحين.');
  const date = typeof timestamp === 'string' ? new Date(timestamp) : null;
  if (date && (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 2000 || date.getUTCFullYear() > 2100))
    throw badRequest('PRIVATE_DATE_INVALID', 'التاريخ والوقت غير صالحين.');
  if ((input.egp !== undefined) === (input.lyd !== undefined))
    throw badRequest('PRIVATE_CURRENCY_INVALID', 'أدخل المبلغ بعملة واحدة فقط.');
  const rateMicros = decimalUnits(input.rate, 6, 'سعر التحويل');
  const lydInput = input.lyd !== undefined;
  const lydMinor = lydInput ? decimalUnits(input.lyd, 3, 'المبلغ بالدينار') : undefined;
  const egpMinor = lydInput
    ? safeAmount(lydToEgpMinor(lydMinor!, rateMicros))
    : decimalUnits(input.egp, 2, 'المبلغ بالجنيه');
  if (egpMinor <= 0) throw badRequest('PRIVATE_VALUE_INVALID', 'المقابل بالجنيه أقل من قرش واحد.');
  return {
    ...(date ? { occurredAt: date.toISOString() } : {}),
    reason,
    egpMinor,
    rateMicros,
    lydMinor: lydMinor ?? personalConversion(egpMinor, rateMicros),
    ...(lydInput ? { sourceCurrency: 'LYD' as const } : {}),
  };
}
export function replayPrivate<T>(
  store: PersonalVaultStore,
  context: PrivateContext,
  requestId: string,
  action: string,
  value: unknown,
  work: () => T,
): T {
  const signature = createHash('sha256')
    .update(JSON.stringify([action, value]))
    .digest('hex');
  const previous = store.db
    .prepare('SELECT signature,result FROM vault_requests WHERE scope=? AND request_id=?')
    .get(context.scope, requestId);
  if (previous) {
    if (previous.signature !== signature)
      throw conflict('PRIVATE_REQUEST_REUSED', 'استُخدم معرّف الطلب لعملية مختلفة.');
    return readJson<T>(previous.result, context, 'request:' + requestId);
  }
  const result = work();
  store.db
    .prepare('INSERT INTO vault_requests(scope,request_id,signature,result) VALUES(?,?,?,?)')
    .run(context.scope, requestId, signature, sealJson(result, context, 'request:' + requestId));
  return result;
}
export function privateEntries(store: PersonalVaultStore, context: PrivateContext): PersonalExpense[] {
  let egp = 0n,
    lyd = 0n;
  return store.db
    .prepare(
      'SELECT id,occurred_at,version,payload FROM vault_entries WHERE scope=? AND deleted=0 ORDER BY occurred_at,rowid',
    )
    .all(context.scope)
    .map((row) => {
      const value = readJson<ExpenseValues>(row.payload, context, 'entry:' + row.id);
      egp += BigInt(value.egpMinor);
      lyd += BigInt(value.lydMinor);
      return {
        ...value,
        id: String(row.id),
        occurredAt: String(row.occurred_at),
        version: Number(row.version),
        runningEgpMinor: safeAmount(egp),
        runningLydMinor: safeAmount(lyd),
      };
    });
}
export function monthComparison(entries: PersonalExpense[], now = new Date()): PersonalMonth[] {
  const current = personalMonth(now.toISOString()),
    months = new Map<string, PersonalMonth>();
  for (const entry of entries) {
    const month = personalMonth(entry.occurredAt);
    if (month >= current) continue;
    const row = months.get(month) ?? {
      month,
      egpMinor: 0,
      lydMinor: 0,
      closingEgpMinor: 0,
      closingLydMinor: 0,
      differenceEgpMinor: null,
      differenceLydMinor: null,
    };
    row.egpMinor = safeAmount(BigInt(row.egpMinor) + BigInt(entry.egpMinor));
    row.lydMinor = safeAmount(BigInt(row.lydMinor) + BigInt(entry.lydMinor));
    row.closingEgpMinor = entry.runningEgpMinor;
    row.closingLydMinor = entry.runningLydMinor;
    months.set(month, row);
  }
  const first = months.keys().next().value;
  if (!first) return [];
  let previous: PersonalMonth | null = null;
  const result: PersonalMonth[] = [];
  for (let month = first; month < current;) {
    const row: PersonalMonth = months.get(month) ?? {
      month,
      egpMinor: 0,
      lydMinor: 0,
      closingEgpMinor: previous?.closingEgpMinor ?? 0,
      closingLydMinor: previous?.closingLydMinor ?? 0,
      differenceEgpMinor: null,
      differenceLydMinor: null,
    };
    row.differenceEgpMinor = previous ? row.egpMinor - previous.egpMinor : null;
    row.differenceLydMinor = previous ? row.lydMinor - previous.lydMinor : null;
    previous = row;
    result.push(row);
    const [year, number] = month.split('-').map(Number);
    month = number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, '0')}`;
  }
  return result;
}
export async function savePrivateExpense(
  store: PersonalVaultStore,
  context: PrivateContext,
  input: Record<string, unknown>,
  id?: string,
) {
  const value = expenseValues(input),
    requestId = privateRequestId(input.requestId);
  const version = input.expectedVersion;
  return store.write(() =>
    replayPrivate(store, context, requestId, id ? 'edit' : 'create', { id, version, ...value }, () => {
      const existing = id
        ? store.db
            .prepare('SELECT version FROM vault_entries WHERE id=? AND scope=? AND deleted=0')
            .get(id, context.scope)
        : null;
      if (id && !existing) throw notFound('private-entry');
      if (existing && existing.version !== version)
        throw conflict('PRIVATE_VERSION_CONFLICT', 'تغيرت المعاملة. حدّث السجل قبل التعديل.');
      const entries = privateEntries(store, context),
        old = entries.find((entry) => entry.id === id);
      safeAmount(
        BigInt(entries.at(-1)?.runningEgpMinor ?? 0) - BigInt(old?.egpMinor ?? 0) + BigInt(value.egpMinor),
      );
      safeAmount(
        BigInt(entries.at(-1)?.runningLydMinor ?? 0) - BigInt(old?.lydMinor ?? 0) + BigInt(value.lydMinor),
      );
      if (!id && entries.length >= 20_000)
        throw conflict('PRIVATE_ENTRY_LIMIT', 'وصل السجل إلى حد السعة المسموح.');
      const entryId = id ?? randomUUID(),
        nextVersion = existing ? Number(existing.version) + 1 : 1;
      const { occurredAt = old?.occurredAt ?? new Date().toISOString(), ...amounts } = value;
      if (id)
        store.db
          .prepare('UPDATE vault_entries SET occurred_at=?,version=?,payload=? WHERE id=? AND scope=?')
          .run(
            occurredAt,
            nextVersion,
            sealJson(amounts, context, 'entry:' + entryId),
            entryId,
            context.scope,
          );
      else
        store.db
          .prepare('INSERT INTO vault_entries(id,scope,occurred_at,version,payload) VALUES(?,?,?,?,?)')
          .run(
            entryId,
            context.scope,
            occurredAt,
            nextVersion,
            sealJson(amounts, context, 'entry:' + entryId),
          );
      return { id: entryId, version: nextVersion };
    }),
  );
}
export async function deletePrivateExpense(
  store: PersonalVaultStore,
  context: PrivateContext,
  id: string,
  input: Record<string, unknown>,
) {
  return store.write(() =>
    replayPrivate(
      store,
      context,
      privateRequestId(input.requestId),
      'delete',
      { id, version: input.expectedVersion },
      () => {
        const row = store.db
          .prepare('SELECT version FROM vault_entries WHERE id=? AND scope=? AND deleted=0')
          .get(id, context.scope);
        if (!row) throw notFound('private-entry');
        if (row.version !== input.expectedVersion)
          throw conflict('PRIVATE_VERSION_CONFLICT', 'تغيرت المعاملة. حدّث السجل.');
        store.db
          .prepare('UPDATE vault_entries SET deleted=1,version=version+1 WHERE id=? AND scope=?')
          .run(id, context.scope);
        return { deleted: true };
      },
    ),
  );
}
export function personalTotals(
  entries: PersonalExpense[],
): Pick<PersonalSnapshot, 'entries' | 'months' | 'totalEgpMinor' | 'totalLydMinor'> {
  return {
    entries,
    months: monthComparison(entries),
    totalEgpMinor: entries.at(-1)?.runningEgpMinor ?? 0,
    totalLydMinor: entries.at(-1)?.runningLydMinor ?? 0,
  };
}
