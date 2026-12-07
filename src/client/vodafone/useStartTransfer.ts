import { useRef, useState } from 'react';
import type { VodafoneRequest } from '../../shared/vodafone.ts';
import { useSafeWrite } from './useSafeWrite.ts';
export function useStartTransfer(userId: string, onRefresh: () => Promise<void>) {
  const running = useRef(false);
  const write = useSafeWrite(userId),
    [activeId, setActiveId] = useState<string | null>(null),
    [refreshing, setRefreshing] = useState(false);
  return {
    activeId,
    busy: write.busy || refreshing,
    pendingId: write.pending?.path.match(/^admin\/requests\/([\w-]+)$/)?.[1] ?? null,
    error: write.error,
    async run(item: VodafoneRequest) {
      const pendingId = write.pending?.path.match(/^admin\/requests\/([\w-]+)$/)?.[1];
      if (running.current || write.busy || (pendingId && pendingId !== item.id)) return;
      running.current = true;
      setRefreshing(true);
      try {
        setActiveId(item.id);
        await write.run({
          path: 'admin/requests/' + item.id,
          body: { requestId: crypto.randomUUID(), action: 'start', expectedVersion: item.version },
        });
        await onRefresh();
      } finally {
        running.current = false;
        setRefreshing(false);
      }
    },
  };
}
export type StartTransferControl = ReturnType<typeof useStartTransfer>;
