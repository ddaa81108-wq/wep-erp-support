import type { VodafoneExecutorPayload } from '../../../shared/vodafone.ts';
export type ProviderResult = {
  invoice: string;
  status: 'pending' | 'processing' | 'accepted' | 'completed' | 'rejected' | 'cancelled_by_admin';
  amountEgp: number;
  senders: { phone: string; amountEgp: number }[];
  reason: string;
  // Decimal provider costs are evidence only; never used to recalculate the customer quote.
  costLyd: string | null;
  rate: string | null;
};
export interface AhramPayAdapter {
  submit(payload: VodafoneExecutorPayload): Promise<ProviderResult>;
  lookup(invoice: string): Promise<ProviderResult>;
}
const statuses = new Set([
  'pending',
  'processing',
  'accepted',
  'completed',
  'rejected',
  'cancelled_by_admin',
]);
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('PROVIDER_INVALID_RESPONSE');
  return value as Record<string, unknown>;
}
function decimal(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const text = String(value);
  if (!/^\d{1,15}(\.\d{1,9})?$/.test(text)) throw new Error('PROVIDER_INVALID_DECIMAL');
  return text;
}
export function parseProviderResult(body: unknown): ProviderResult {
  const root = record(body),
    data = record(root.data);
  if (root.status !== 'success' || !statuses.has(String(data.status)))
    throw new Error('PROVIDER_UNKNOWN_STATUS');
  const invoice = data.invoice_number ?? data.reference_id;
  if (typeof invoice !== 'string' || !/^[\w-]{1,100}$/.test(invoice))
    throw new Error('PROVIDER_INVALID_REFERENCE');
  if (
    !Number.isSafeInteger(data.amount_egp) ||
    Number(data.amount_egp) < 100 ||
    Number(data.amount_egp) > 50000
  )
    throw new Error('PROVIDER_INVALID_AMOUNT');
  const parts = data.executed_numbers ?? [];
  if (!Array.isArray(parts) || parts.length > 100) throw new Error('PROVIDER_INVALID_SENDERS');
  const senders = parts.map((part: unknown) => {
    const item = record(part);
    if (
      typeof item.phone_number !== 'string' ||
      !/^(?:01[0125]\d{8}|\d{4})$/.test(item.phone_number) ||
      !Number.isSafeInteger(item.amount_egp) ||
      Number(item.amount_egp) <= 0
    )
      throw new Error('PROVIDER_INVALID_SENDERS');
    return { phone: item.phone_number, amountEgp: Number(item.amount_egp) };
  });
  // AhramPay can wrap the executor number in left-to-right or right-to-left marks.
  const executor = typeof data.executor_number === 'string'
    ? data.executor_number.replace(/^[\u200e\u200f]+|[\u200e\u200f]+$/gu, '')
    : '';
  if (!senders.length && /^(?:01[0125]\d{8}|\d{4}|01[0125]\d\*{4}\d{3})$/.test(executor))
    senders.push({ phone: executor, amountEgp: Number(data.amount_egp) });
  if (
    data.status === 'completed' &&
    (!senders.length || senders.reduce((n, p) => n + p.amountEgp, 0) !== data.amount_egp)
  )
    throw new Error('PROVIDER_INCOMPLETE_EXECUTION');
  return {
    invoice,
    status: data.status as ProviderResult['status'],
    amountEgp: Number(data.amount_egp),
    senders,
    reason: typeof data.cancellation_reason === 'string' ? data.cancellation_reason.slice(0, 500) : '',
    costLyd: decimal(data.cost_lyd),
    rate: decimal(data.exchange_rate),
  };
}
export function createAhramPayAdapter(
  baseUrl: string,
  apiKey: string,
  transport: typeof fetch = fetch,
): AhramPayAdapter {
  const url = new URL(baseUrl);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.hostname.endsWith('.invalid')
  )
    throw new Error('PROVIDER_HTTPS_URL_REQUIRED');
  const base = url.href.replace(/\/$/, '');
  async function call(path: string, init: RequestInit = {}) {
    const response = await transport(base + path, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json', ...init.headers },
    });
    // Never include remote bodies, headers or secrets in errors/logs.
    if (!response.ok) throw new Error('PROVIDER_HTTP_' + response.status);
    const text = await response.text();
    if (text.length > 128000) throw new Error('PROVIDER_RESPONSE_TOO_LARGE');
    return parseProviderResult(JSON.parse(text));
  }
  return {
    submit(payload) {
      const amount = Number(payload.amountEgp);
      if (
        !Number.isSafeInteger(amount) ||
        amount < 100 ||
        amount > 50000 ||
        !/^01[0125]\d{8}$/.test(payload.recipientPhone)
      )
        throw new Error('PROVIDER_TRANSFER_RANGE');
      return call('/transfer', {
        method: 'POST',
        headers: { 'Idempotency-Key': payload.idempotencyKey },
        body: JSON.stringify({
          target_number: payload.recipientPhone,
          amount,
          transfer_type: 'vodafone',
        }),
      });
    },
    lookup(invoice) {
      return call('/status/' + encodeURIComponent(invoice));
    },
  };
}
