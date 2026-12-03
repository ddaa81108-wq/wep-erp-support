import type { ReactNode, RefObject } from 'react';
import { CheckSquare, Square } from 'lucide-react';
import type { Customer } from '../../api.ts';
import { uiText } from '../../i18n/language.ts';
import type { DebtAccountsViewProps } from './DebtAccountsView.tsx';
import { cardLabel, canRouteDebtCard, money, movementTime } from './debtAccountPresentation.ts';
import { ZeroReviewButton } from './ZeroReviewButton.tsx';
import { currencyLabel, isDepositSection } from './debtSectionUtils.ts';
import { debtSectionText } from './sectionConfig.ts';
import './debt-accounts-register.css';

type Props = {
  view: DebtAccountsViewProps;
  containerRef: RefObject<HTMLDivElement | null>;
  highlightedId: string | null;
  renderAssignment: (customer: Customer) => ReactNode;
};

/** Same account objects and command callbacks; this component only changes their presentation. */
export function DebtAccountsRegister({ view, containerRef, highlightedId, renderAssignment }: Props) {
  const labels = debtSectionText[view.section];
  const assignments = !isDepositSection(view.section);
  const canReview = view.section === 'customers' ? view.isAdmin : view.canWrite;
  return <div className="customer-accounts-register" data-section={view.section} ref={containerRef}>
    <div className="customer-register-scroll" tabIndex={0} role="region" aria-label={labels.title}>
      <table>
        <caption className="customer-register-caption">{labels.title}</caption>
        <colgroup>
          <col className="register-col-index" /><col className="register-col-name" />
          <col className="register-col-state" /><col className="register-col-balance" />
          {assignments && <col className="register-col-assignment" />}<col className="register-col-date" />
          <col className="register-col-review" /><col className="register-col-actions" />
        </colgroup>
        <thead><tr>
          <th scope="col">#</th><th scope="col">{labels.singular}</th>
          <th scope="col" className="customer-register-state-heading">{uiText('الحالة')}</th><th scope="col">{uiText('الرصيد الحالي')}</th>
          {assignments && <th scope="col">{uiText('التوجيه للتحصيل')}</th>}<th scope="col">{uiText('آخر حركة')}</th>
          <th scope="col" className="customer-register-review-heading">{uiText('مراجعة الصفر')}</th><th scope="col">{uiText('الإجراءات')}</th>
        </tr></thead>
        <tbody>{view.visibleCustomers.map((customer, index) => {
          const selected = view.selectedCustomers.includes(customer.id);
          const canRoute = canRouteDebtCard(customer);
          const owner = customer.balanceUnits === 0 ? 'zero'
            : (view.section === 'libyan-deposits' ? customer.balanceUnits > 0 : customer.balanceUnits < 0) ? 'customer' : 'system';
          const open = () => view.routing
            ? canRoute && view.onCustomerSelection(customer.id, !selected)
            : view.onOpenLedger(customer.id);
          return <tr key={customer.id} data-customer-id={customer.id} data-balance-owner={owner}
            data-routing-selectable={view.routing && canRoute || undefined}
            data-selected={view.routing && selected || undefined}
            data-search-highlight={highlightedId === customer.id || undefined}
            className={view.routing && !canRoute ? 'routing-unavailable' : undefined}
            onClick={event => {
              if (event.target instanceof Element && event.target.closest('button,a,input,select,label,.customer-register-review')) return;
              open();
            }}>
            <td className="customer-register-index">{view.routing
              ? selected ? <CheckSquare size={19} aria-hidden="true" /> : <Square size={19} aria-hidden="true" />
              : money.format(index + 1)}</td>
            <td className="customer-register-name"><button className="customer-register-open"
              aria-label={uiText('فتح سجل {0}', [customer.name])}
              aria-pressed={view.routing ? selected : undefined} disabled={view.routing && !canRoute}
              title={customer.name} onClick={open}>{customer.name}</button></td>
            <td className="customer-register-state-cell"><span className="customer-register-state">{customer.systemManaged ? uiText('مرتبط تلقائيًا') : cardLabel(view.section, customer)}</span></td>
            <td className="customer-register-balance"><b dir="ltr">{money.format(Math.abs(customer.balanceUnits))}</b> <small>{currencyLabel(view.section)}</small></td>
            {assignments && <td className="customer-register-assignment" title={customer.activeAssigneeName ?? undefined}>{customer.activeAssigneeName
              ? renderAssignment(customer) : <span className="customer-register-unassigned">{uiText('غير موجّه')}</span>}</td>}
            <td className="customer-register-date"><time dateTime={customer.updatedAt ?? customer.createdAt}>
              {movementTime.format(new Date(customer.updatedAt ?? customer.createdAt))}
            </time></td>
            <td className="customer-register-review">
              {canReview && !view.routing && !customer.systemManaged && <ZeroReviewButton customer={customer} onReview={view.onReviewZero} />}
            </td>
            <td><div className="customer-register-actions">
              {!view.routing && <button className="customer-register-ledger" onClick={open}>{uiText('فتح السجل')}</button>}
            </div></td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </div>;
}
