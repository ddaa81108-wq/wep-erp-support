import { uiText, displayLocale } from '../../i18n/language.ts';
import { useLayoutEffect, useRef, useState } from 'react';
import type { TreasuryCashEntry } from '../../api.ts';
import { Pencil } from 'lucide-react';
import { treasuryNumberFormat,treasuryDesktopDate as desktopDate } from './treasuryViewModel.ts';
import { TreasuryCorrectionForm,type CashCorrectionValues } from './TreasuryCorrectionForm.tsx';

// A viewport is used by the original desktop layout and the new appearance on phones.
const usesViewport = () => window.matchMedia('(min-width: 901px)').matches || ['03', 'cockpit'].includes(document.documentElement.dataset.royalShell ?? '');

export function TreasuryCashLedger({
  entries,
  scrollRequest = 0,
  onCorrect,
  busy = false,
  editing,
}: {
  entries: readonly TreasuryCashEntry[];
  scrollRequest?: number;
  onCorrect?: (entry: TreasuryCashEntry) => void;
  busy?: boolean;
  editing?: {entry:TreasuryCashEntry;locked:boolean;onSave:(values:CashCorrectionValues)=>void;onCancel:()=>void};
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const position = useRef({ following: true, sequence: '', offset: 0, latest: 0, request: 0 });
  const geometry = useRef({ width: 0, height: 0, content: 0 });
  const [hasNew, setHasNew] = useState(false);

  function rememberPosition() {
    const element = viewport.current;
    if (!element || !usesViewport()) return;
    const next = { width: element.clientWidth, height: element.clientHeight, content: element.scrollHeight };
    const previous = geometry.current;
    const resized = next.width !== previous.width || next.height !== previous.height || next.content !== previous.content;
    // A responsive reflow can emit scroll before ResizeObserver. Keep followers
    // at the newest row, while readers of older entries retain their anchor.
    if (position.current.following && resized) { goToLatest(); return; }
    geometry.current = next;
    const top = element.getBoundingClientRect().top + (element.firstElementChild?.clientHeight ?? 0);
    const anchor = Array.from(element.querySelectorAll<HTMLElement>('[data-sequence]')).find(
      (row) => row.getBoundingClientRect().bottom > top,
    );
    position.current.following = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
    position.current.sequence = anchor?.dataset.sequence ?? '';
    position.current.offset = anchor ? anchor.getBoundingClientRect().top - top : 0;
    if (position.current.following) setHasNew(false);
  }

  function goToLatest() {
    const element = viewport.current;
    if (!element) return;
    element.scrollTop = element.scrollHeight;
    geometry.current = { width: element.clientWidth, height: element.clientHeight, content: element.scrollHeight };
    position.current.following = true;
    setHasNew(false);
  }

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || !usesViewport()) return;
    const saved = position.current;
    const latest = entries.at(-1)?.sequence ?? 0;
    if (saved.following || saved.request !== scrollRequest) {
      goToLatest();
    } else {
      const anchor = element.querySelector<HTMLElement>(`[data-sequence="${saved.sequence}"]`);
      if (anchor) {
        const top = element.getBoundingClientRect().top + (element.firstElementChild?.clientHeight ?? 0);
        element.scrollTop += anchor.getBoundingClientRect().top - top - saved.offset;
      }
      if (latest > saved.latest) setHasNew(true);
    }
    saved.latest = latest;
    saved.request = scrollRequest;
  }, [entries, scrollRequest]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      if (usesViewport() && position.current.following) goToLatest();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      {hasNew && (
        <button className="treasury-new-movements" onClick={goToLatest}>
          {uiText("حركات جديدة — انتقل لآخر السجل ↓")}</button>
      )}
      <div className={`treasury-ledger${onCorrect ? ' has-corrections' : ''}`} ref={viewport} onScroll={rememberPosition}>
        <div className="treasury-ledger-row head">
          <span><b>{uiText("التسلسل")}</b></span>
          <span><b>{uiText("التاريخ")}</b></span>
          <span><b>{uiText("الحركة")}</b></span>
          <span><b>{uiText("القيمة")}</b></span>
          <span><b>{uiText("البيان")}</b></span>
          <span><b>{uiText("بواسطة")}</b></span>
          <span><b>{uiText("الرصيد")}</b></span>
          {onCorrect && <span><b>{uiText('الإجراءات')}</b></span>}
        </div>
        {entries.length === 0 ? (
          <div className="empty">{uiText("لا توجد حركات فلوس نشطة حتى الآن.")}</div>
        ) : (
          entries.map((entry) => editing?.entry.id===entry.id ? (
            <TreasuryCorrectionForm key={entry.id} entry={editing.entry} busy={busy} locked={editing.locked}
              onSave={editing.onSave} onCancel={editing.onCancel}/>
          ) : (
            <div
              className={`treasury-ledger-row ${entry.direction}`}
              key={entry.id}
              data-sequence={entry.sequence}
            >
              <span data-label={uiText("التسلسل")}>{entry.sequence}</span>
              <span data-label={uiText("التاريخ")}>
                <time className="treasury-date-phone" dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString(displayLocale)}</time>
                <time className="treasury-date-desktop" dateTime={entry.createdAt}>{desktopDate.format(new Date(entry.createdAt))}</time>
              </span>
              <span data-label={uiText("الحركة")}><span className="treasury-movement-badge">{entry.direction === 'in' ? uiText("دخول") : uiText("خروج")}</span></span>
              <span data-label={uiText("القيمة")} dir="ltr">
                {treasuryNumberFormat.format(entry.amountUnits)}
              </span>
              <span data-label={uiText("البيان")} className="treasury-entry-description">
                {entry.description || '—'}
              </span>
              <span data-label={uiText("بواسطة")}>{entry.actorIsOwner ? '—' : entry.actorName}</span>
              <span data-label={uiText("الرصيد")} dir="ltr">
                {treasuryNumberFormat.format(entry.balanceAfterUnits)}
              </span>
              {onCorrect && <span className="treasury-row-actions" data-label={uiText('الإجراءات')}>
                {!entry.correctionOf && <button type="button" className="treasury-correct-button"
                  disabled={busy} title={uiText('تعديل')} aria-label={uiText('تعديل المعاملة {0}',[entry.sequence])} onClick={()=>onCorrect(entry)}>
                  <Pencil size={14} aria-hidden="true" />
                </button>}
              </span>}
            </div>
          ))
        )}
      </div>
    </>
  );
}
