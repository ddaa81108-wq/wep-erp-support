import { InitialPassword } from './InitialPassword.tsx';
import type { Account } from './api.ts';
import { useSafeWrite } from './useSafeWrite.ts';
import { ClientAccountCreate } from './ClientAccountCreate.tsx';
import { useState } from 'react';
import './accounts.css';
export function AccountManagement({
  items,
  userId,
  onSaved,
}: {
  items: Account[];
  userId: string;
  onSaved: () => Promise<void>;
}) {
  const write = useSafeWrite(userId);
  const [query, setQuery] = useState('');
  const visible = items.filter((a) =>
    [a.displayName, a.username, a.customerName].some((value) =>
      value.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
    ),
  );
  return (
    <section className="vf-panel vf-accounts-workspace">
      <header className="vf-accounts-heading">
        <div>
          <h2>حسابات العملاء</h2>
          <small>كل حساب مرتبط بكارت واحد · السعر والصلاحية تحت إدارة النظام</small>
        </div>
        <b>{items.length} حساب</b>
      </header>
      <div className="vf-accounts-layout">
        <aside className="vf-account-create-panel">
          <ClientAccountCreate userId={userId} onSaved={onSaved} />
        </aside>
        <section className="vf-accounts-directory">
          <label>
            البحث في الحسابات
            <input
              aria-label="البحث في حسابات العملاء"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="الاسم أو اسم الدخول أو الكارت"
            />
          </label>
          <div className="vf-account-list">
            {visible.map((a) => (
              <article key={a.id} data-status={a.status}>
                <div className="vf-account-identity">
                  <b>{a.displayName}</b>
                  <span className="vf-account-status">
                    {a.status === 'pending' ? 'بانتظار الاعتماد' : a.status === 'active' ? 'نشط' : 'معطّل'}
                  </span>
                  <small>
                    اسم الدخول: <bdi>{a.username}</bdi>
                  </small>
                  <small>الكارت: {a.customerName}</small>
                </div>
                <div className="vf-account-controls">
                  <InitialPassword account={a} />
                  <label>
                    مستوى السعر
                    <select
                      aria-label={'مستوى سعر ' + a.displayName}
                      value={a.priceTier}
                      disabled={write.busy || !!write.pending || a.status === 'disabled'}
                      onChange={async (e) => {
                        if (
                          await write.run({
                            path: 'admin/accounts/' + a.id,
                            body: {
                              action: 'price-tier',
                              priceTier: Number(e.target.value),
                              expectedVersion: a.version,
                            },
                          })
                        )
                          await onSaved();
                      }}
                    >
                      {[1, 2, 3].map((t) => (
                        <option value={t} key={t}>
                          المستوى {t}
                        </option>
                      ))}
                    </select>
                  </label>
                  {a.status === 'pending' && (
                    <button
                      disabled={write.busy || !!write.pending}
                      onClick={async () => {
                        if (
                          await write.run({
                            path: 'admin/accounts/' + a.id,
                            body: { action: 'approve', expectedVersion: a.version },
                          })
                        )
                          await onSaved();
                      }}
                    >
                      اعتماد ربط الحساب
                    </button>
                  )}
                  {a.status !== 'disabled' && (
                    <button
                      disabled={write.busy || !!write.pending}
                      onClick={async () => {
                        if (
                          await write.run({
                            path: 'admin/accounts/' + a.id,
                            body: { action: 'disable', expectedVersion: a.version },
                          })
                        )
                          await onSaved();
                      }}
                    >
                      تعطيل الحساب
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
          {!visible.length && <p>لا توجد حسابات مطابقة.</p>}
        </section>
      </div>
      {write.error && <p role="alert">{write.error}</p>}
      {write.pending && (
        <button
          disabled={write.busy}
          onClick={async () => {
            if (await write.run()) await onSaved();
          }}
        >
          التحقق من الحفظ
        </button>
      )}
    </section>
  );
}
