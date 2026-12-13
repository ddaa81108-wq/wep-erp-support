import { request } from '../apiTransport.ts';
import type { VodafoneProfile, VodafoneRequest, VodafoneReceipt } from '../../shared/vodafone.ts';
import type { StatementPage } from '../../shared/vodafoneStatement.ts';
export type CompletionNotice = Pick<VodafoneRequest, 'id' | 'kind' | 'status' | 'updatedAt'>;
export type RequestPage = { items: VodafoneRequest[]; nextCursor: string | null; recentCompletions?: CompletionNotice[] };
export type DepositCollection = {
  id: string;
  kind: 'linked' | 'unlinked';
  status: string;
  amountUnits: number;
  submittedAt: string;
  collectorName: string;
};
export type Account = {
  id: string;
  customerId: string;
  status: string;
  version: number;
  username: string;
  displayName: string;
  customerName: string;
  priceTier: number;
  mustChangePassword: number;
  hasInitialPassword: number;
};
export const vfApi = {
  statement: (customerId?: string, before?: string) =>
    request<StatementPage>(
      '/api/vodafone/statement?' +
        new URLSearchParams({ ...(customerId ? { customerId } : {}), ...(before ? { before } : {}) }),
      { signal: AbortSignal.timeout(15_000) },
    ),
  profile: () => request<VodafoneProfile>('/api/vodafone/me'),
  list: (before?: string, kind?: 'transfer' | 'payment', from?: string, to?: string) =>
    request<RequestPage>(
      '/api/vodafone/requests?' +
        new URLSearchParams({ ...(before ? { before } : {}), ...(kind ? { kind } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString(),
    ),
  detail: (id: string) => request<VodafoneRequest>('/api/vodafone/requests/' + encodeURIComponent(id)),
  depositCollections: (id: string) =>
    request<{ items: DepositCollection[] }>(
      '/api/vodafone/admin/requests/' + encodeURIComponent(id) + '/collections',
    ),
  receipt: (id: string) =>
    request<VodafoneReceipt>('/api/vodafone/requests/' + encodeURIComponent(id) + '/receipt'),
  write: <T = unknown>(path: string, body: Record<string, unknown>) =>
    // A committed request can lose its reply. End the wait, retaining its replay key
    // in useSafeWrite; a timeout must never be treated as proof of failed saving.
    request<T>('/api/vodafone/' + path, {
      method: 'POST',
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    }),
  accounts: () => request<{ items: Account[] }>('/api/vodafone/admin/accounts'),
  rate: () =>
    request<{
      rateMicros: number | null;
      version: number;
      tiers: { tier: number; rateMicros: number | null; version: number }[];
    }>('/api/vodafone/admin/rate'),
  cards: (q: string) =>
    request<{ items: { id: string; name: string; balanceUnits: number }[] }>(
      '/api/vodafone/admin/cards?q=' + encodeURIComponent(q),
    ),
};
export const vfMoney = (value: number | null) =>
  value === null ? '—' : new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(value);
export const vfStatus: Record<VodafoneRequest['status'], string> = {
  pending: 'بانتظار الإدارة',
  executing: 'جارٍ التنفيذ',
  completed: 'تمت العملية',
  cancelled: 'ملغاة',
  rejected: 'مرفوضة',
};
