import { uiText } from '../../i18n/language.ts';
import { useOperationMessage } from '../../components/useSuccessFeedback.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type PurchaseEntry, type PurchaseMerchantKey, type PurchasesPage } from '../../api.ts';
import { useRealtimeRefresh } from '../../realtime/useRealtimeRefresh.ts';
import { usePurchaseRefreshRecovery } from './usePurchaseRefreshRecovery.ts';
import { readPurchaseSnapshot } from './readPurchaseSnapshot.ts';
import { purchaseErrorText } from './purchaseEditorModel.ts';
import { flushBeforeNavigation } from '../../dashboard/navigationGuards.ts';
import { usePurchasePeriodRefresh } from './usePurchasePeriodRefresh.ts';

export function usePurchasesPage() {
  const [merchant, setMerchant] = useState<PurchaseMerchantKey>('al_bayan');
  const [page, setPage] = useState<PurchasesPage | null>(null);
  const [entries, setEntries] = useState<PurchaseEntry[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusyState] = useState(false);
  const [loading, setLoading] = useState(false);
  const [olderLoading, setOlderLoading] = useState(false);
  const olderRequest = useRef(0);
  const activeMerchant = useRef(merchant);
  const setBusy = useCallback(
    (value: boolean) => {
      if (activeMerchant.current === merchant) setBusyState(value);
    },
    [merchant],
  );
  const [message, setMessage] = useOperationMessage();
  const dirty = useRef(false);
  const currentDayId = useRef<string | null>(null);
  const entryCache = useRef<PurchaseEntry[]>([]);
  const loadedPages = useRef(1);
  useEffect(() => {
    entryCache.current = entries;
  }, [entries]);
  const dirtyEntryIds = useRef(new Set<string>());
  const deleteRequestIds = useRef(new Map<string, string>());
  const finalizeRequestId = useRef<string | null>(null);

  const latestLoad = useRef(0);
  const invalidateReads = useCallback(() => {
    latestLoad.current++;
  }, []);
  const load = useCallback(
    async (key: PurchaseMerchantKey, quiet = false, background = false) => {
      if (key !== activeMerchant.current) {
        if (quiet) throw new Error('Stale purchase read');
        return;
      }
      const request = ++latestLoad.current;
      if (!quiet) setLoading(true);
      try {
        const next = await readPurchaseSnapshot(key, entryCache.current, loadedPages.current, background);
        if (request !== latestLoad.current || key !== activeMerchant.current) {
          if (quiet) throw new Error('Stale purchase read');
          return;
        }
        // Same-day saved rows and totals can update independently of editor state.
        // A remote day rollover must not remount and discard an unsaved draft.
        if (background && dirty.current && currentDayId.current !== next.day.id)
          throw new Error('Day rollover deferred while a purchase draft is being edited');
        if (
          background &&
          [...dirtyEntryIds.current].some((id) => {
            const entry = next.entries.find((item) => item.id === id);
            return !entry || (!next.continuous && entry.dayStatus === 'finalized' && !entry.correctionOpen);
          })
        )
          throw new Error('An edited purchase row was removed or locked remotely');
        setPage(next);
        setEntries(next.entries);
        loadedPages.current = Math.max(1, Math.ceil(next.entries.length / 100));
        currentDayId.current = next.day.id;
        if (!background) {
          dirty.current = false;
          dirtyEntryIds.current.clear();
        }
      } catch (error) {
        if (request !== latestLoad.current || key !== activeMerchant.current) {
          if (quiet) throw error;
          return;
        }
        if (quiet) throw error;
        setMessage(purchaseErrorText(error));
      } finally {
        if (request === latestLoad.current && key === activeMerchant.current) setLoading(false);
      }
    },
    [setMessage],
  );

  useEffect(() => {
    setEditingId(null);
    void load(merchant);
    return invalidateReads;
  }, [merchant, load, invalidateReads]);
  const { refreshAfterCommit, refreshPending } = usePurchaseRefreshRecovery(merchant, load, setMessage);
  const refreshPeriod = useCallback(() => load(merchant, true, true), [merchant, load]);
  usePurchasePeriodRefresh(page?.continuous?.date, refreshPeriod);
  useRealtimeRefresh({
    enabled: Boolean(page),
    initialSnapshotProvided: true,
    topics: ['purchases.changed'],
    cursorKey: 'abdo:purchases-last-event',
    onChange: () => load(merchant, true, true),
  });

  function markDirty(entryId?: string) {
    dirty.current = true;
    if (entryId) dirtyEntryIds.current.add(entryId);
  }

  function cancelEditing() {
    setEditingId(null);
    dirty.current = false;
    dirtyEntryIds.current.clear();
  }

  async function remove(entry: PurchaseEntry) {
    if (!confirm(uiText('حذف المعاملة رقم {0}؟', [entry.sequence]))) return;
    const requestId = deleteRequestIds.current.get(entry.id) ?? crypto.randomUUID();
    deleteRequestIds.current.set(entry.id, requestId);
    setBusy(true);
    try {
      await api.deletePurchase(merchant, entry.id, {
        requestId,
        expectedVersion: entry.version,
        expectedDayVersion: entry.dayVersion,
      });
      deleteRequestIds.current.delete(entry.id);
      await refreshAfterCommit(uiText('تم حذف المعاملة وإعادة حساب الأيام التالية.'));
    } catch (error) {
      setMessage(purchaseErrorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function finalize() {
    if (!(await flushBeforeNavigation())) return;
    if (!page || !confirm(uiText('ترحيل اليوم سيحوّل معاملاته إلى قراءة فقط. هل تريد المتابعة؟'))) return;
    const requestId = finalizeRequestId.current ?? crypto.randomUUID();
    finalizeRequestId.current = requestId;
    setBusy(true);
    try {
      await api.finalizePurchaseDay(merchant, { requestId, expectedDayVersion: page.day.version });
      finalizeRequestId.current = null;
      await refreshAfterCommit(uiText('تم ترحيل اليوم وفتح يوم جديد.'));
    } catch (error) {
      setMessage(purchaseErrorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function toggleCorrection(entry: PurchaseEntry, open: boolean) {
    setBusy(true);
    try {
      await api.setPurchaseDayCorrection(merchant, entry.dayId, { open, expectedVersion: entry.dayVersion });
      setEditingId(null);
      await refreshAfterCommit(
        open ? uiText('فُتح اليوم كاملًا للتعديل.') : uiText('تم إنهاء تعديل اليوم وإغلاقه.'),
      );
    } catch (error) {
      setMessage(purchaseErrorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function older() {
    if (!page?.nextBefore || busy || loading || olderLoading || refreshPending) return;
    const request = latestLoad.current;
    const pagination = ++olderRequest.current;
    setOlderLoading(true);
    try {
      const old = await api.purchases(merchant, page.nextBefore);
      if (request !== latestLoad.current || merchant !== activeMerchant.current) return;
      setEntries((current) => [...old.entries, ...current]);
      loadedPages.current++;
      setPage((current) => (current ? { ...current, nextBefore: old.nextBefore } : current));
    } catch (error) {
      if (request === latestLoad.current && merchant === activeMerchant.current)
        setMessage(purchaseErrorText(error));
    } finally {
      if (pagination === olderRequest.current && merchant === activeMerchant.current) setOlderLoading(false);
    }
  }

  return {
    merchant,
    setMerchant: async (next: PurchaseMerchantKey) => {
      if (next === activeMerchant.current || !(await flushBeforeNavigation())) return;
      latestLoad.current++;
      activeMerchant.current = next;
      entryCache.current = [];
      loadedPages.current = 1;
      dirty.current = false;
      dirtyEntryIds.current.clear();
      currentDayId.current = null;
      finalizeRequestId.current = null;
      setPage(null);
      setEntries([]);
      setMessage('');
      setBusyState(false);
      setOlderLoading(false);
      olderRequest.current++;
      setLoading(true);
      setMerchant(next);
    },
    page,
    entries,
    editingId,
    setEditingId,
    busy: busy || loading || olderLoading || refreshPending,
    setBusy,
    refreshAfterCommit,
    message,
    setMessage,
    load,
    markDirty,
    cancelEditing,
    remove,
    finalize,
    toggleCorrection,
    older,
  };
}
