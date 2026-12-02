import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { uiText } from '../../i18n/language.ts';
import type { PurchaseTypeOption } from './purchaseTypeOptions.ts';
import './purchase-type-picker.css';

export function PurchaseTypePicker({
  value,
  code,
  options,
  choose,
  autoFocus = false,
}: {
  value: string;
  code: string;
  options: readonly PurchaseTypeOption[];
  choose: (code: string, label: string) => void;
  autoFocus?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null),
    panel = useRef<HTMLDivElement>(null),
    id = useId();
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(''),
    [active, setActive] = useState(0);
  const [position, setPosition] = useState({ top: 0, left: 0, width: 280, maxHeight: 280 });
  const filtered = options.filter((option) =>
    option.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  const select = (option: PurchaseTypeOption) => {
    choose(option.code, option.label);
    setOpen(false);
    setQuery('');
  };
  useLayoutEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus]);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const box = input.current?.getBoundingClientRect();
      if (!box) return;
      const width = Math.min(Math.max(270, box.width), window.innerWidth - 16);
      const below = window.innerHeight - box.bottom - 12,
        above = box.top - 12;
      const down = below >= 260 || below >= above,
        maxHeight = Math.min(280, Math.max(100, down ? below : above));
      const height = Math.min(panel.current?.scrollHeight ?? 280, maxHeight);
      setPosition({
        left: Math.max(8, Math.min(box.right - width, window.innerWidth - width - 8)),
        top: down ? box.bottom + 4 : Math.max(8, box.top - height - 4),
        width,
        maxHeight,
      });
    };
    const outside = (event: PointerEvent) => {
      if (
        !input.current?.parentElement?.contains(event.target as Node) &&
        !panel.current?.contains(event.target as Node)
      )
        setOpen(false);
    };
    place();
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', outside);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', outside);
    };
  }, [open, query]);
  return (
    <>
      <span className="purchase-type-picker">
        <input
          ref={input}
          role="combobox"
          aria-label={uiText('اختيار نوع المعاملة')}
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          aria-autocomplete="list"
          aria-activedescendant={open && filtered[active] ? `${id}-${active}` : undefined}
          className="purchase-type-text"
          data-kind={code}
          value={value}
          maxLength={80}
          autoComplete="off"
          placeholder={uiText('اختر النوع أو اكتب للبحث')}
          onFocus={() => {
            setQuery('');
            setOpen(true);
            setActive(0);
          }}
          onClick={() => {
            setQuery('');
            setOpen(true);
            setActive(0);
          }}
          onChange={(event) => {
            choose('custom', event.target.value);
            setQuery(event.target.value);
            setOpen(true);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && open) {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
            }
            if (event.key === 'Tab') setOpen(false);
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setOpen(true);
              setActive((index) =>
                Math.max(0, Math.min(filtered.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))),
              );
            }
            if (event.key === 'Enter') {
              event.preventDefault();
              if (open && filtered[active]) select(filtered[active]);
              else setOpen(false);
            }
          }}
        />
        <ChevronDown size={13} aria-hidden="true" />
      </span>
      {open &&
        createPortal(
          <div
            ref={panel}
            className="purchase-type-suggestions"
            role="listbox"
            id={id}
            aria-label={uiText('اقتراحات نوع المعاملة')}
            style={position}
            onPointerDown={(event) => event.preventDefault()}
          >
            <small>{uiText('اختر اقتراحًا أو اكتب نوعًا جديدًا')}</small>
            {filtered.map((option, index) => (
              <button
                type="button"
                role="option"
                key={option.code + option.label}
                id={`${id}-${index}`}
                aria-selected={index === active}
                data-kind={option.code}
                className="purchase-type-text"
                onClick={() => select(option)}
              >
                {option.code === 'custom' ? option.label : uiText(option.label)}
              </button>
            ))}
            {!filtered.length && <p>{uiText('نوع جديد؛ أكمل الكتابة ثم انتقل للقيمة.')}</p>}
          </div>,
          document.body,
        )}
    </>
  );
}
