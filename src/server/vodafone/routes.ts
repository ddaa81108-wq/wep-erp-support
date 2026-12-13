import { approveAhramPayAmount, queueAhramPay, recheckAhramPay } from './ahrampay/queue.ts';
import { loadAhramPay, providerSettings, saveProviderSettings } from './ahrampay/config.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AppDatabase } from '../db/database.ts';
import type { AuthenticatedUser } from '../security/sessions.ts';
import type { EventHub } from '../events.ts';
import { assertSameOrigin, readJson, sendJson } from '../http/io.ts';
import { badRequest, forbidden, HttpError, notFound, unauthorized } from '../http/errors.ts';
import {
  remoteAddress,
  loginRateLimited,
  recordLoginFailure,
  reserveLoginCheck,
} from '../security/loginProtection.ts';
import { inviteClient, registerClient, decideAccount } from './accounts.ts';
import { decideRequest, setRate, submitRequest } from './commands.ts';
import { admin, binding, requestRow } from './support.ts';
import { listRequests, profile, projectRequest } from './reads.ts';
import { eventCursor } from '../http/fields.ts';
import { resultReceipt } from './receipts.ts';
import { prepareDispatch } from './executors.ts';
import { adminRates } from './pricing.ts';
import { amendTransfer } from './amendTransfer.ts';
import { revealInitialCredential } from './initialCredential.ts';
import { createClientAccount } from './createAccount.ts';
import { depositCollections } from './depositCollections.ts';
import { accountStatement } from './statement.ts';

export function guardVodafoneAccess(user: AuthenticatedUser, path: string) {
  if (
    user.accountType === 'vodafone_customer' &&
    !path.startsWith('/api/vodafone/') &&
    !['/api/me', '/api/auth/csrf', '/api/auth/logout', '/api/auth/change-password'].includes(path)
  )
    throw forbidden('vodafone.only');
}
export async function publicVodafone(
  db: AppDatabase,
  events: EventHub,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  correlation: string,
) {
  if (url.pathname !== '/api/vodafone/register' || request.method !== 'POST') return false;
  assertSameOrigin(request);
  if (request.headers['x-client-api-version'] !== '1')
    throw badRequest('CLIENT_VERSION_MISMATCH', 'حدّث الواجهة.');
  const address = remoteAddress(request),
    identity = 'vf-register:' + address;
  if (loginRateLimited(db, identity, address))
    throw new HttpError(429, 'LOGIN_RATE_LIMITED', 'محاولات كثيرة؛ حاول لاحقًا.');
  const release = reserveLoginCheck(db, identity, address);
  if (!release) throw new HttpError(429, 'LOGIN_BUSY', 'أعد المحاولة بعد قليل.');
  try {
    const result = await registerClient(db, await readJson(request, 8192), correlation);
    events.publishMany(result.events);
    sendJson(response, 201, { ok: true, data: { registered: true } });
  } catch (error) {
    recordLoginFailure(db, identity, address);
    throw error;
  } finally {
    release();
  }
  return true;
}
export async function routeVodafone(
  db: AppDatabase,
  events: EventHub,
  user: AuthenticatedUser,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  correlation: string,
) {
  const path = url.pathname,
    method = request.method ?? 'GET';
  if (!path.startsWith('/api/vodafone/')) return false;
  const reply = (data: unknown) => {
    sendJson(response, 200, { ok: true, data });
    return true;
  };
  if (method === 'GET' && (path === '/api/vodafone/events' || path === '/api/vodafone/changes')) {
    if (user.accountType === 'vodafone_customer') binding(db, user, false);
    else admin(user);
    const cursor = eventCursor(
      typeof request.headers['last-event-id'] === 'string'
        ? request.headers['last-event-id']
        : url.searchParams.get('after'),
    );
    const viewer = { userId: user.id, sessionTokenHash: user.sessionTokenHash };
    if (path.endsWith('/events')) {
      if (!events.attach(response, cursor, viewer)) throw unauthorized();
      return true;
    }
    return reply(events.changesAfter(cursor, viewer));
  }
  if (method === 'GET' && path === '/api/vodafone/me') return reply(profile(db, user));
  if (method === 'GET' && path === '/api/vodafone/statement') return reply(accountStatement(db, user, url));
  if (method === 'GET' && path === '/api/vodafone/requests') return reply(listRequests(db, user, url));
  if (method === 'POST' && path === '/api/vodafone/requests') {
    const input = await readJson(request, 8192);
    // Old pending commands may replay their saved identity; no new customer deposit claims.
    if (
      input.kind === 'payment' &&
      !db
        .prepare('SELECT 1 FROM vf_requests WHERE user_id=? AND request_key=?')
        .get(user.id, typeof input.requestId === 'string' ? input.requestId : '')
    )
      throw badRequest(
        'VF_PAYMENTS_READ_ONLY',
        'التسديدات تسجلها الإدارة أو موظف التحصيل، وتظهر تلقائيًا في كشف حسابك.',
      );
    const result = submitRequest(db, user, input, correlation);
    events.publishMany(result.events);
    return reply(result.item);
  }
  const detail = path.match(/^\/api\/vodafone\/requests\/([\w-]+)$/);
  if (detail && method === 'GET')
    return reply(
      projectRequest(db, requestRow(db, user, detail[1]), user.accountType !== 'vodafone_customer'),
    );
  const amendment = path.match(/^\/api\/vodafone\/requests\/([\w-]+)\/edit$/);
  if (amendment && method === 'POST') {
    const result = amendTransfer(db, user, amendment[1], await readJson(request, 8192), correlation);
    events.publishMany(result.events);
    return reply(result.item);
  }
  const proof = path.match(/^\/api\/vodafone\/requests\/([\w-]+)\/proof$/);
  const receipt = path.match(/^\/api\/vodafone\/requests\/([\w-]+)\/receipt$/);
  if (receipt && method === 'GET') return reply(resultReceipt(db, user, receipt[1]));
  if (proof && method === 'GET') {
    requestRow(db, user, proof[1]);
    const image = db.prepare('SELECT mime,contents FROM vf_proofs WHERE request_id=?').get(proof[1]);
    if (!image) throw notFound('vf-proof');
    const bytes = image.contents as Uint8Array;
    response.writeHead(200, {
      'Content-Type': String(image.mime),
      'Content-Length': bytes.length,
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
    });
    response.end(bytes);
    return true;
  }
  if (!path.startsWith('/api/vodafone/admin/')) throw notFound('vf-route');
  admin(user);
  if (path === '/api/vodafone/admin/ahrampay' && method === 'GET')
    return reply({ available: !!loadAhramPay(db, user.organizationId) });
  if (path === '/api/vodafone/admin/ahrampay/settings') {
    if (method === 'GET') return reply(providerSettings(db, user));
    if (method === 'POST')
      return reply(saveProviderSettings(db, user, await readJson(request, 8192), correlation));
  }
  const providerCheck = path.match(/^\/api\/vodafone\/admin\/requests\/([\w-]+)\/ahrampay-check$/);
  const providerApproval = path.match(/^\/api\/vodafone\/admin\/requests\/([\w-]+)\/ahrampay-approve-amount$/);
  if (providerApproval && method === 'POST') {
    const id = providerApproval[1];
    events.publishMany(approveAhramPayAmount(db, user, id, await readJson(request, 8192)));
    return reply(projectRequest(db, requestRow(db, user, id), true));
  }
  if (providerCheck && method === 'POST') {
    if (!loadAhramPay(db, user.organizationId))
      throw badRequest('VF_PROVIDER_DISABLED', 'ربط الأهرام غير مفعّل.');
    const result = recheckAhramPay(db, user, providerCheck[1], await readJson(request, 8192), correlation);
    events.publishMany(result.events);
    return reply({ queued: true });
  }
  const providerDispatch = path.match(/^\/api\/vodafone\/admin\/requests\/([\w-]+)\/ahrampay$/);
  if (providerDispatch && method === 'POST') {
    if (!loadAhramPay(db, user.organizationId))
      throw badRequest(
        'VF_PROVIDER_DISABLED',
        'ربط الأهرام غير مفعّل؛ يلزم إعداد بيانات المزوّد على الخادم.',
      );
    const result = queueAhramPay(db, user, providerDispatch[1], await readJson(request, 8192), correlation);
    events.publishMany(result.events);
    return reply({ queued: true });
  }
  const depositMatches = path.match(/^\/api\/vodafone\/admin\/requests\/([\w-]+)\/collections$/);
  if (depositMatches && method === 'GET') return reply(depositCollections(db, user, depositMatches[1]));
  if (method === 'GET' && path === '/api/vodafone/admin/rate') {
    const row = db
      .prepare('SELECT rate_micros,version FROM vf_settings WHERE organization_id=?')
      .get(user.organizationId);
    return reply({
      rateMicros: row?.rate_micros ?? null,
      version: row?.version ?? 0,
      tiers: adminRates(db, user.organizationId),
    });
  }
  if (method === 'POST' && path === '/api/vodafone/admin/rate') {
    const result = setRate(db, user, await readJson(request), correlation);
    events.publishMany(result.events);
    return reply({ saved: true });
  }
  if (method === 'GET' && path === '/api/vodafone/admin/cards') {
    const q = String(url.searchParams.get('q') ?? '')
      .trim()
      .slice(0, 100);
    return reply({
      items: db
        .prepare(
          "SELECT id,name,current_balance_units AS balanceUnits FROM customers WHERE organization_id=? AND section_key='customer_debts' AND deleted_at IS NULL AND system_link_key IS NULL AND instr(name,?)>0 ORDER BY name LIMIT 50",
        )
        .all(user.organizationId, q),
    });
  }
  if (method === 'POST' && path === '/api/vodafone/admin/invites')
    return reply(inviteClient(db, user, await readJson(request), correlation));
  if (method === 'GET' && path === '/api/vodafone/admin/accounts')
    return reply({
      items: db
        .prepare(
          'SELECT a.user_id AS id,a.customer_id AS customerId,a.status,a.version,a.price_tier AS priceTier,u.must_change_password AS mustChangePassword,EXISTS(SELECT 1 FROM vf_initial_credentials ic WHERE ic.user_id=u.id) AS hasInitialPassword,u.username,u.display_name AS displayName,c.name AS customerName FROM vf_accounts a JOIN users u ON u.id=a.user_id JOIN customers c ON c.id=a.customer_id WHERE a.organization_id=? ORDER BY a.created_at DESC LIMIT 100',
        )
        .all(user.organizationId),
    });
  if (method === 'POST' && path === '/api/vodafone/admin/accounts') {
    const result = await createClientAccount(db, user, await readJson(request, 8192), correlation);
    events.publishMany(result.events);
    return reply(result.account);
  }
  const initial = path.match(/^\/api\/vodafone\/admin\/accounts\/([\w-]+)\/initial-password$/);
  if (initial && method === 'POST') return reply(revealInitialCredential(db, user, initial[1], correlation));
  const account = path.match(/^\/api\/vodafone\/admin\/accounts\/([\w-]+)$/);
  if (account && method === 'POST') {
    const result = decideAccount(db, user, account[1], await readJson(request), correlation);
    events.publishMany(result.events);
    return reply({ status: result.status });
  }
  const decision = path.match(/^\/api\/vodafone\/admin\/requests\/([\w-]+)$/);
  const dispatch = path.match(/^\/api\/vodafone\/admin\/requests\/([\w-]+)\/prepare-dispatch$/);
  if (dispatch && method === 'POST') {
    const result = prepareDispatch(db, user, dispatch[1], await readJson(request, 8192), correlation);
    events.publishMany(result.events);
    return reply({ payload: result.payload, state: result.state, sent: result.sent });
  }
  if (decision && method === 'POST') {
    const result = decideRequest(
      db,
      user,
      decision[1],
      await readJson(request, 7 * 1024 * 1024),
      correlation,
    );
    events.publishMany(result.events);
    return reply(result.item);
  }
  throw notFound('vf-route');
}
