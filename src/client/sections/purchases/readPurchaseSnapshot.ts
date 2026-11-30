import { api, type PurchaseEntry, type PurchaseMerchantKey } from '../../api.ts';

/** Fetch a complete displayed suffix, reusing unchanged rows only in this read. */
export async function readPurchaseSnapshot(
  merchant: PurchaseMerchantKey,
  cached: PurchaseEntry[],
  pages: number,
  background: boolean,
) {
  const byId = new Map(cached.map((entry) => [entry.id, entry]));
  const readPage = async (before: number | null, index: number) => {
    const known = background
      ? cached.slice(Math.max(0, cached.length - (index + 1) * 100), cached.length - index * 100)
      : [];
    const tags = known.map((entry) => entry.viewTag).filter((tag): tag is string => Boolean(tag));
    let result = await api.purchases(
      merchant,
      before,
      tags.length && tags.length === known.length ? tags : undefined,
    );
    if (result.orderedEntryIds) {
      for (const entry of result.entries) byId.set(entry.id, entry);
      if (result.orderedEntryIds.some((id) => !byId.has(id) || !result.entryDays?.[byId.get(id)!.dayId]))
        result = await api.purchases(merchant, before);
      else
        result = {
          ...result,
          entries: result.orderedEntryIds.map((id) => {
            const entry = byId.get(id)!;
            return { ...entry, ...result.entryDays![entry.dayId] };
          }),
        };
    }
    return result;
  };
  let snapshot = await readPage(null, 0);
  for (let index = 1; background && index < pages && snapshot.nextBefore; index++) {
    const older = await readPage(snapshot.nextBefore, index);
    snapshot = {
      ...snapshot,
      entries: [...older.entries, ...snapshot.entries],
      nextBefore: older.nextBefore,
    };
  }
  return snapshot;
}
