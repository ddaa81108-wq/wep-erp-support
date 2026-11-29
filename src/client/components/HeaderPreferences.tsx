import { useEffect, useId, useRef, useState } from 'react';
import { Settings2 } from 'lucide-react';
import { ThemeToggle, type Theme } from './ThemeToggle.tsx';
import { ShellAppearanceToggle } from './ShellAppearanceToggle.tsx';
import { LanguageToggle } from '../i18n/LanguageToggle.tsx';
import { uiText } from '../i18n/language.ts';

/** One live set of controls: inline on desktop, disclosed on phones. */
export function HeaderPreferences({ theme, onThemeToggle }: { theme: Theme; onThemeToggle: () => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null),
    id = useId();
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        root.current?.querySelector<HTMLButtonElement>('.header-preferences-menu')?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return (
    <div ref={root} className="header-preferences" data-open={open}>
      <button
        type="button"
        className="header-preferences-menu"
        aria-label={uiText('إعدادات العرض')}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
      >
        <Settings2 size={18} />
      </button>
      <div id={id} className="header-preference-controls">
        <ThemeToggle theme={theme} onToggle={onThemeToggle} />
        <LanguageToggle />
        <ShellAppearanceToggle />
      </div>
    </div>
  );
}
