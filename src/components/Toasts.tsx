import { useToastStore } from '../state/toastStore';
import { usePlayerStore } from '../state/playerStore';
import { NamedIcon } from '../icons';

export function Toasts() {
  const toasts = useToastStore((s) => s.toasts);
  const hasMedia = usePlayerStore((s) => s.hasMedia);
  if (toasts.length === 0) return null;
  return (
    <div
      style={{
        bottom: hasMedia
          ? 'calc(6.25rem + env(safe-area-inset-bottom))'
          : 'calc(1.25rem + env(safe-area-inset-bottom))',
      }}
      className="pointer-events-none fixed left-3 right-3 z-[70] flex flex-col items-start gap-1.5 sm:left-4 sm:right-auto sm:max-w-md"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className="anim-toast ui-glass-strong flex max-w-full items-center gap-2.5 rounded-xl border border-line py-2 pl-3 pr-3.5"
        >
          <NamedIcon name={t.icon} size={14} className="shrink-0 text-accent" />
          <span className="break-words text-[11px] text-ink">{t.text}</span>
        </div>
      ))}
    </div>
  );
}
