import { ArrowDownToLine, ArrowUpFromLine } from 'lucide-react';
import { uiText } from '../../i18n/language.ts';
import type { TreasuryEntryMode } from './TreasuryCashEntryForm.tsx';

export function TreasuryCashActions({ onOpen }: { onOpen: (mode: TreasuryEntryMode) => void }) {
  return (
    <div className="treasury-cash-actions">
      <button className="cash-in" onClick={() => onOpen('in')}>
        <ArrowDownToLine size={15} />
        {uiText('دخول')}
      </button>
      <button className="cash-out" onClick={() => onOpen('out')}>
        <ArrowUpFromLine size={15} />
        {uiText('خروج')}
      </button>
    </div>
  );
}
