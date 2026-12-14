import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import type { AppDatabase } from '../db/database.ts';
import type { ServerConfig } from '../config.ts';
import type { AuthenticatedUser } from '../security/sessions.ts';
import { verifyPassword } from '../security/password.ts';
import { hasMfa, verifyMfa } from '../security/mfa.ts';
import { readJson, sendJson } from '../http/io.ts';
import { badRequest, conflict, notFound } from '../http/errors.ts';
import { PersonalVaultStore } from './store.ts';
import { credentialKey } from '../vodafone/initialCredential.ts';
import { PersonalVaultAccess, requirePersonalOwner, privatePassword, personalScope } from './access.ts';
import { privateEntries, personalTotals, savePrivateExpense, deletePrivateExpense } from './ledger.ts';
import {
  privateDocuments,
  uploadPrivateDocument,
  downloadPrivateDocument,
  PRIVATE_FILE_LIMIT,
} from './documents.ts';

type Context = { user: AuthenticatedUser; request: IncomingMessage; response: ServerResponse; url: URL };
export type PersonalVaultRouter = ReturnType<typeof createPersonalVaultRouter>;
export function createPersonalVaultRouter(main: AppDatabase, config: ServerConfig) {
  let store: PersonalVaultStore | undefined, access: PersonalVaultAccess | undefined;
  function services() {
    if (!store || !access) {
      if (!config.personalVaultDirectory && config.databasePath === ':memory:')
        throw conflict('PRIVATE_STORAGE_REQUIRED', 'لم تتم تهيئة تخزين المساحة الخاصة.');
      const directory = config.personalVaultDirectory
        ? resolve(config.personalVaultDirectory)
        : join(dirname(config.databasePath), 'personal-vault');
      store = new PersonalVaultStore(directory);
      access = new PersonalVaultAccess(store, Date.now, (session) =>
        Boolean(
          main
            .prepare(
              `
        SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id
        JOIN organizations o ON o.id=u.organization_id
        JOIN branches b ON b.id=u.home_branch_id AND b.organization_id=o.id
        WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>?
          AND u.is_active=1 AND u.is_owner=1 AND u.role='admin'
          AND o.status='active' AND b.is_active=1
      `,
            )
            .get(session, new Date().toISOString()),
        ),
      );
    }
    return { store, access };
  }
  return {
    async route({ user, request, response, url }: Context) {
      if (!url.pathname.startsWith('/api/personal-vault/')) return false;
      requirePersonalOwner(user);
      const { store, access } = services(),
        method = request.method ?? 'GET',
        action = url.pathname.slice('/api/personal-vault/'.length);
      const reply = (data: unknown) => {
        sendJson(response, 200, { ok: true, data });
        return true;
      };
      const token = request.headers['x-personal-vault-token'];
      if (method === 'GET' && action === 'quick-status')
        return reply({ ready: access.quick.ready(user, personalScope(user)) });
      if (method === 'POST' && action === 'quick-entry') {
        const input = await readJson(request, 8192);
        const grant = access.quick.require(user, personalScope(user));
        // Create only: no client-supplied entry id or historical data in the reply.
        const result = await savePrivateExpense(store, grant, input);
        return reply({ ...result, backupReady: store.backupReady });
      }
      if (method === 'GET' && action === 'status')
        return reply({
          configured: Boolean(access.owner(user)),
          sessionAccess: access.hasSessionAccess(user),
          mfaRequired: hasMfa(main, user.id),
          idleMs: 120_000,
        });
      if (method === 'POST' && action === 'session-open') {
        const key = credentialKey(main);
        try { return reply(access.openSession(user, key)); }
        finally { key.fill(0); }
      }
      if (method === 'POST' && ['setup', 'unlock', 'recover'].includes(action)) {
        const input = await readJson(request, 4096);
        const password = action === 'unlock' ? String(input.password ?? '') : privatePassword(input.password);
        if (password.length > 256) throw badRequest('PRIVATE_PASSWORD_POLICY', 'كلمة المرور طويلة جدًا.');
        if (action !== 'unlock' && password !== input.confirmPassword)
          throw badRequest('PRIVATE_PASSWORD_CONFIRM', 'كلمتا المرور غير متطابقتين.');
        const result = await access.check(user, async () => {
          if (action === 'setup') {
            const row = main
              .prepare('SELECT password_hash FROM users WHERE id=? AND organization_id=?')
              .get(user.id, user.organizationId)!;
            const accountPassword = typeof input.accountPassword === 'string' ? input.accountPassword : '';
            const mfa = hasMfa(main, user.id);
            if (
              accountPassword.length > 256 ||
              (row.password_hash ? !(await verifyPassword(accountPassword, String(row.password_hash))) : !mfa)
            )
              return access.failure(user);
            if (mfa && !verifyMfa(main, user.id, String(input.code ?? '').trim()))
              return access.failure(user);
            if (password === accountPassword)
              throw badRequest('PRIVATE_PASSWORD_DISTINCT', 'اختر كلمة خاصة مختلفة عن كلمة دخول المنظومة.');
            return access.setup(user, password);
          }
          if (action === 'recover')
            return access.recover(user, String(input.recoveryKey ?? '').slice(0, 100), password);
          return access.unlock(user, password);
        });
        if (input.sessionAccess === 'true') {
          const key = credentialKey(main);
          try { await access.enableSessionAccess(user, result.token, key); }
          finally { key.fill(0); }
        }
        return reply(result);
      }
      const grant = access.require(user, token);
      if (method === 'POST' && action === 'change-password') {
        const input = await readJson(request, 4096);
        const password = privatePassword(input.password);
        if (password !== input.confirmPassword)
          throw badRequest('PRIVATE_PASSWORD_CONFIRM', 'كلمتا المرور غير متطابقتين.');
        const current = typeof input.currentPassword === 'string' ? input.currentPassword : '';
        if (!current || current.length > 256)
          throw badRequest('PRIVATE_PASSWORD_POLICY', 'أدخل كلمة المرور الخاصة الحالية.');
        const account = main
          .prepare('SELECT password_hash FROM users WHERE id=? AND organization_id=?')
          .get(user.id, user.organizationId);
        if (account?.password_hash && (await verifyPassword(password, String(account.password_hash))))
          throw badRequest('PRIVATE_PASSWORD_DISTINCT', 'اختر كلمة خاصة مختلفة عن كلمة دخول المنظومة.');
        return reply(await access.check(user, () => access.changePassword(user, token, current, password)));
      }
      if (method === 'POST' && action === 'lock') {
        access.lock(String(token));
        return reply({ locked: true });
      }
      if (method === 'POST' && action === 'touch') return reply({ idleMs: 120_000 });
      if (method === 'GET' && action === 'snapshot')
        return reply({
          ...personalTotals(privateEntries(store, grant)),
          documents: privateDocuments(store, grant),
          backupReady: store.backupReady,
        });
      if (method === 'POST' && action === 'entries') {
        const input = await readJson(request, 8192);
        const result = await savePrivateExpense(store, access.require(user, token), input);
        return reply({ ...result, backupReady: store.backupReady });
      }
      const entry = /^entries\/([a-f0-9-]{36})$/.exec(action);
      if (entry && (method === 'PATCH' || method === 'DELETE')) {
        const input = await readJson(request, 8192);
        const result =
          method === 'PATCH'
            ? await savePrivateExpense(store, access.require(user, token), input, entry[1])
            : await deletePrivateExpense(store, access.require(user, token), entry[1], input);
        return reply({ ...result, backupReady: store.backupReady });
      }
      if (method === 'POST' && action === 'documents') {
        const input = await readJson(request, Math.ceil(PRIVATE_FILE_LIMIT / 3) * 4 + 8192);
        const result = await uploadPrivateDocument(store, access.require(user, token), input);
        return reply({ ...result, backupReady: store.backupReady });
      }
      const document = /^documents\/([a-f0-9-]{36})$/.exec(action);
      if (method === 'GET' && document) {
        const file = downloadPrivateDocument(store, grant, document[1]);
        response.writeHead(200, {
          'Content-Type': file.mime,
          'Content-Length': file.bytes.length,
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
          'Cache-Control': 'no-store, private',
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
        });
        response.end(file.bytes, () => file.bytes.fill(0));
        return true;
      }
      throw notFound('private-route');
    },
    close() {
      access?.close();
      store?.close();
      store = undefined;
      access = undefined;
    },
  };
}
