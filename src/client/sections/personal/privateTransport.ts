import { ApiError, API_VERSION, currentCsrfToken } from '../../apiTransport.ts';
import { isApiFailure, isApiSuccess } from '../../../shared/httpContracts.ts';
import { uiText } from '../../i18n/language.ts';

/** Never invalidates ERP reads or emits financial saving / connection indicators. */
export async function privateRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers),
    method = init.method ?? 'GET';
  headers.set('Accept', 'application/json');
  headers.set('X-Client-Api-Version', API_VERSION);
  if (init.body) headers.set('Content-Type', 'application/json');
  if (method !== 'GET' && method !== 'HEAD') headers.set('X-CSRF-Token', currentCsrfToken());
  let response: Response;
  try {
    response = await fetch(path, { ...init, headers, credentials: 'same-origin', cache: 'no-store' });
  } catch {
    throw new ApiError(0, 'NETWORK_UNAVAILABLE', uiText('تعذر تنفيذ الطلب.'));
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ApiError(
      response.ok ? 0 : response.status,
      'INVALID_SERVER_RESPONSE',
      uiText('تعذر تنفيذ الطلب.'),
    );
  }
  if (!response.ok || isApiFailure(payload)) {
    const failure = isApiFailure(payload) ? payload.error : null;
    throw new ApiError(
      response.status,
      failure?.code ?? 'REQUEST_FAILED',
      failure?.message ?? uiText('تعذر تنفيذ الطلب.'),
    );
  }
  if (!isApiSuccess<T>(payload))
    throw new ApiError(0, 'INVALID_SERVER_RESPONSE', uiText('تعذر تنفيذ الطلب.'));
  return payload.data;
}
