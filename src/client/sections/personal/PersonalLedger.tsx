import { useLayoutEffect, useRef, useState } from 'react';
import { PencilLine, Trash2 } from 'lucide-react';
import type { PersonalExpense } from '../../../shared/personalVault.ts';
import { uiText } from '../../i18n/language.ts';
import type { PersonalVaultController } from './usePersonalVault.ts';
import { PersonalExpenseDialog } from './PersonalExpenseDialog.tsx';
import { PersonalLedgerFooter } from './PersonalLedgerFooter.tsx';
import { privateAmount } from './personalFormat.ts';

export function PersonalLedger({ vault }: { vault: PersonalVaultController }) {
  const [editing, setEditing] = useState<PersonalExpense>();
  const [adding, setAdding] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const deletions = useRef(new Map<string, string>());
  const data = vault.data!;
  const amount = privateAmount;
  useLayoutEffect(() => {
    const element = viewport.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [data.entries]);
  return (
    <>
      <section className="pv-panel pv-ledger-panel">
        <header className="pv-ledger-toolbar">
          <div className="pv-ledger-heading">
            <h3>{uiText('السجل التراكمي')}</h3>
            <small>{uiText('{0} معاملة', [data.entries.length])}</small>
          </div>
        </header>
        <div className="pv-table-wrap" ref={viewport}>
          <table>
            <thead>
              <tr>
                {[
                  'التاريخ والوقت',
                  'السبب',
                  'المصروف EGP',
                  'سعر التحويل',
                  'المقابل LYD',
                  'التراكمي EGP',
                  'التراكمي LYD',
                  'إجراءات',
                ].map((label) => (
                  <th key={label}>{uiText(label)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.entries.map((entry) => (
                <tr key={entry.id}>
                  <td>
                    {new Date(entry.occurredAt).toLocaleString('ar-LY', { timeZone: 'Africa/Tripoli' })}
                  </td>
                  <td className="pv-text">{entry.reason}</td>
                  <td>{amount(entry.egpMinor, 2)}</td>
                  <td>{amount(entry.rateMicros, 6)}</td>
                  <td>{amount(entry.lydMinor, 3)}</td>
                  <td>{amount(entry.runningEgpMinor, 2)}</td>
                  <td>{amount(entry.runningLydMinor, 3)}</td>
                  <td>
                    <div className="pv-actions">
                      <button
                        className="pv-row-action"
                        title={uiText('تعديل')}
                        aria-label={uiText('تعديل')}
                        disabled={vault.busy}
                        onClick={() => setEditing(entry)}
                      >
                        <PencilLine size={15} aria-hidden="true" />
                      </button>
                      <button
                        className="pv-row-action pv-row-delete"
                        title={uiText('حذف')}
                        aria-label={uiText('حذف')}
                        disabled={vault.busy}
                        onClick={() => {
                          if (!window.confirm(uiText('حذف المصروف وإعادة حساب إجماليات هذا السجل الخاص؟')))
                            return;
                          const key = entry.id + ':' + entry.version,
                            id = deletions.current.get(key) ?? crypto.randomUUID();
                          deletions.current.set(key, id);
                          void vault
                            .command(
                              `entries/${entry.id}`,
                              { requestId: id, expectedVersion: entry.version },
                              'DELETE',
                            )
                            .then((ok) => {
                              if (ok && editing?.id === entry.id) setEditing(undefined);
                            });
                        }}
                      >
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!data.entries.length && (
                <tr>
                  <td colSpan={8}>{uiText('لا توجد مصروفات بعد.')}</td>
                </tr>
              )}
            </tbody>
            <PersonalLedgerFooter
              data={data}
              onAdd={() => {
                setEditing(undefined);
                setAdding(true);
              }}
            />
          </table>
        </div>
        {(adding || editing) && (
          <PersonalExpenseDialog
            vault={vault}
            entry={editing}
            onClose={() => {
              setEditing(undefined);
              setAdding(false);
            }}
          />
        )}
      </section>
      <section className="pv-panel pv-months">
        <h3>{uiText('مقارنة الأشهر المكتملة')}</h3>
        <p>{uiText('تجميع تلقائي من السجل؛ لا ترحيلات ولا إغلاق يدوي. الأشهر بتوقيت ليبيا.')}</p>
        <div className="pv-table-wrap">
          <table>
            <thead>
              <tr>
                {['الشهر', 'مصروف الشهر EGP', 'مصروف الشهر LYD'].map((label) => (
                  <th key={label}>{uiText(label)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.months.map((month) => (
                <tr key={month.month}>
                  <td>{month.month}</td>
                  <td>{amount(month.egpMinor, 2)}</td>
                  <td>{amount(month.lydMinor, 3)}</td>
                </tr>
              ))}
              {!data.months.length && (
                <tr>
                  <td colSpan={3}>{uiText('تظهر المقارنة بعد اكتمال أول شهر مسجل.')}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
