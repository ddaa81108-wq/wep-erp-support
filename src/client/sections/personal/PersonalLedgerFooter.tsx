import type { PersonalSnapshot } from '../../../shared/personalVault.ts';
import { uiText } from '../../i18n/language.ts';
import { privateAmount } from './personalFormat.ts';

export function PersonalLedgerFooter({ data, onAdd }: { data: PersonalSnapshot; onAdd: () => void }) {
  return (
    <tfoot className="pv-totals">
      <tr>
        <td colSpan={2} className="pv-footer-label">
          {uiText('إجمالي المصروفات')}
        </td>
        <td className="pv-total-cell pv-total-egp">
          <strong>
            <bdi>{privateAmount(data.totalEgpMinor, 2)}</bdi>
          </strong>
          <small>{uiText('جنيه مصري')} · EGP</small>
        </td>
        <td className="pv-rate-total">—</td>
        <td className="pv-total-cell pv-total-lyd">
          <strong>
            <bdi>{privateAmount(data.totalLydMinor, 3)}</bdi>
          </strong>
          <small>{uiText('دينار ليبي')} · LYD</small>
        </td>
        <td className="pv-total-cell pv-total-egp">
          <strong>
            <bdi>{privateAmount(data.totalEgpMinor, 2)}</bdi>
          </strong>
          <small>{uiText('آخر تراكمي')} · EGP</small>
        </td>
        <td className="pv-total-cell pv-total-lyd">
          <strong>
            <bdi>{privateAmount(data.totalLydMinor, 3)}</bdi>
          </strong>
          <small>{uiText('آخر تراكمي')} · LYD</small>
        </td>
        <td className="pv-footer-action">
          <button type="button" onClick={onAdd}>
            {uiText('إضافة مصروف')}
          </button>
        </td>
      </tr>
    </tfoot>
  );
}
