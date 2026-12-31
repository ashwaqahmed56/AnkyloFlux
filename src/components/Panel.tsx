import type { ReactNode } from 'react';
import { NamedIcon } from '../icons';

export function Panel({
  title,
  icon,
  onClose,
  children,
  width = 300,
  name = 'panel',
}: {
  title: string;
  icon: string;
  onClose: () => void;
  children: ReactNode;
  width?: number;
  name?: string;
}) {
  return (
    <aside
      data-side-panel={name}
      className="anim-slide-left ui-glass-strong absolute right-3 z-30 flex flex-col overflow-hidden rounded-2xl border border-line max-w-[calc(100vw-1.5rem)]"
      style={{
        width,
        top: 'calc(3.5rem + env(safe-area-inset-top))',
        bottom: 'calc(0.75rem + env(safe-area-inset-bottom))',
      }}
    >
      <header className="flex items-center justify-between border-b border-line px-4 py-3">
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
          <NamedIcon name={icon} size={14} className="text-accent" />
          {title}
        </div>
        <button
          onClick={onClose}
          aria-label="Close panel"
          className="ui-btn-icon h-7 w-7"
        >
          <NamedIcon name="close" size={14} />
        </button>
      </header>
      <div className="flex-1 overflow-y-auto px-4 pb-6 pt-4">{children}</div>
    </aside>
  );
}