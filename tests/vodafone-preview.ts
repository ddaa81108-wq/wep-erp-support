// Local synthetic preview only. Never imported into or deployed with the server.
import { testProof } from './helpers/vodafoneFixture.ts';
import { vodafoneCollectionFixture } from './helpers/vodafoneCollectionFixture.ts';
import { createApp, listen } from '../src/server/app.ts';
import { loadConfig } from '../src/server/config.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { submitRequest, decideRequest, setRate } from '../src/server/vodafone/commands.ts';
import { hashPassword } from '../src/server/security/password.ts';
import { createCustomer } from '../src/server/domain/customers.ts';
import { createClientAccount } from '../src/server/vodafone/createAccount.ts';
const { db, admin, clients } = await vodafoneCollectionFixture();
setRate(db, admin, { tier: 2, rate: '5.3', expectedVersion: 0 }, 'preview');
setRate(db, admin, { tier: 3, rate: '5.4', expectedVersion: 0 }, 'preview');
db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(
  await hashPassword('SyntheticAdmin123!'),
  admin.id,
);
for (const [i, kind] of ['transfer', 'transfer', 'payment', 'payment', 'transfer', 'transfer'].entries()) {
  const item = submitRequest(
    db,
    clients[i === 1 ? 0 : i === 2 ? 1 : i % 2],
    {
      requestId: 'preview-request-' + i,
      kind,
      amountLyd: [150, 75, 30, 50, 25, 200][i],
      phone: '010' + String(i + 1).padStart(8, '0'),
      rateVersion: 1,
      note: 'طلب تجريبي للمعاينة المحلية فقط',
    },
    'preview',
  ).item;
  if (i === 1)
    decideRequest(
      db,
      admin,
      item.id,
      {
        requestId: 'preview-completed',
        action: 'complete',
        expectedVersion: 1,
        proof: testProof,
        senderPhone: '1234',
        confirmExecution: true,
      },
      'preview',
    );
  if (i === 4)
    decideRequest(
      db,
      admin,
      item.id,
      { requestId: 'preview-cancelled', action: 'cancel', expectedVersion: 1, reason: 'الرقم غير صحيح' },
      'preview',
    );
  if (i === 5)
    decideRequest(
      db,
      admin,
      item.id,
      { requestId: 'preview-executing', action: 'start', expectedVersion: 1 },
      'preview',
    );
}
const app = createApp(
  db,
  loadConfig({ databasePath: ':memory:', internetRequired: false, publicOrigin: '', secureCookie: false }),
);
const demoCard = String(
  (
    createCustomer(
      db,
      admin,
      { name: 'عميل دخول تجريبي', openingBalance: 75, requestId: 'preview-email-card' },
      'preview',
    ).body.customer as { id: string }
  ).id,
);
await createClientAccount(
  db,
  admin,
  {
    requestId: 'preview-email-account',
    customerId: demoCard,
    email: 'client.demo@example.test',
    displayName: 'عميل دخول تجريبي',
    temporaryPassword: 'SyntheticTemp123!',
  },
  'preview',
);
createCustomer(
  db,
  admin,
  { name: 'عميل تجربة إنشاء حساب', openingBalance: 0, requestId: 'preview-free-email-card' },
  'preview',
);
// Separate hostnames isolate the admin/client cookies in the same browser.
const handler = app.listeners('request')[0] as (...args: any[]) => void;
app.removeAllListeners('request');
app.on('request', (req, res) => {
  if (req.url === '/__vf-preview/customer-login') {
    res.writeHead(302, {
      'Set-Cookie': 'abdo_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0',
      Location: '/vodafone',
      'Cache-Control': 'no-store',
    });
    res.end();
    return;
  }
  if (
    req.url === '/__vf-preview/admin' ||
    req.url === '/__vf-preview/customer' ||
    req.url === '/__vf-preview/customer-collection'
  ) {
    const staff = req.url.endsWith('/admin'),
      session = createSession(
        db,
        staff ? admin.id : clients[req.url.endsWith('customer-collection') ? 1 : 0].id,
        '1',
        12,
      );
    res.writeHead(302, {
      'Set-Cookie': `abdo_session=${session.token}; Path=/; HttpOnly; SameSite=Strict`,
      Location: staff ? '/erp' : '/vodafone',
      'Cache-Control': 'no-store',
    });
    res.end();
    return;
  }
  handler(req, res);
});
const previewPort = Number(process.env.VF_PREVIEW_PORT ?? '5195');
if (!Number.isInteger(previewPort) || previewPort < 1024 || previewPort > 65535)
  throw new Error('Invalid local preview port.');
await listen(app, '127.0.0.1', previewPort);
console.log(
  `Synthetic preview: admin http://127.0.0.1:${previewPort}/__vf-preview/admin ; customer http://localhost:${previewPort}/__vf-preview/customer`,
);
