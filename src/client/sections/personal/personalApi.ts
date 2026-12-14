import { ApiError } from '../../apiTransport.ts';
import { privateRequest as request } from './privateTransport.ts';
import type { PersonalSnapshot, PersonalExpenseInput } from '../../../shared/personalVault.ts';
export type PrivateUnlock = { token: string; idleMs: number; recoveryKey?: string };
export type PrivateStatus = { configured: boolean; mfaRequired: boolean; idleMs: number; sessionAccess?: boolean };
const root = '/api/personal-vault/';
export const privateApi = {
  quickStatus: (signal: AbortSignal) => request<{ ready: boolean }>(root + 'quick-status', { signal }),
  quickEntry: (body: Record<string, unknown>) =>
    request<{ backupReady: boolean }>(root + 'quick-entry', { method: 'POST', body: JSON.stringify(body) }),
  status: (signal: AbortSignal) => request<PrivateStatus>(root + 'status', { signal }),
  unlock: (action: string, body: Record<string, string>, signal: AbortSignal) =>
    request<PrivateUnlock>(root + action, { method: 'POST', body: JSON.stringify(body), signal }),
  snapshot: (token: string, signal: AbortSignal) =>
    request<PersonalSnapshot>(root + 'snapshot', { headers: { 'X-Personal-Vault-Token': token }, signal }),
  command: (
    token: string,
    path: string,
    body: PersonalExpenseInput | Record<string, unknown>,
    method = 'POST',
    signal?: AbortSignal,
  ) =>
    request<{ backupReady?: boolean }>(root + path, {
      method,
      body: JSON.stringify(body),
      headers: { 'X-Personal-Vault-Token': token },
      signal,
      keepalive: path === 'lock',
    }),
  async document(token: string, id: string, signal: AbortSignal) {
    const response = await fetch(root + 'documents/' + encodeURIComponent(id), {
      headers: { 'X-Personal-Vault-Token': token },
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    });
    if (!response.ok)
      throw new ApiError(
        response.status,
        response.status === 423 ? 'PRIVATE_LOCKED' : 'PRIVATE_DOWNLOAD_FAILED',
        'تعذر تحميل الملف.',
      );
    return response.blob();
  },
};
