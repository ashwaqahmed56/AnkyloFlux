import { usePlayerStore } from '../state/playerStore';
import { NamedIcon } from '../icons';
import { formatBitrate, formatSize } from '../utils/format';

export function DownloadBar() {
  const download = usePlayerStore((s) => s.download);
  const cancelDownload = usePlayerStore((s) => s.cancelDownload);

  if (!download.active) return null;

  const pct = download.percent;
  const width = pct > 0 ? `${Math.min(100, pct)}%` : '100%';

  return (
    <div className="on-media pointer-events-none absolute left-1/2 top-4 z-40 w-[min(420px,82vw)] -translate-x-1/2">
      <div className="anim-pop-in ui-glass-strong rounded-2xl border border-line px-3.5 py-2.5">
        <div className="mb-1.5 flex items-center gap-2">
          <NamedIcon name="download" size={14} className="shrink-0 text-accent" />
          <span className="flex-1 truncate text-[11px] font-medium text-ink">{download.name}</span>
          <span className="mono-time text-[10px] text-muted">
            {pct > 0 ? `${pct.toFixed(0)}%` : formatSize(download.received)}
          </span>
          <button
            onClick={() => cancelDownload()}
            className="pointer-events-auto ui-btn-icon h-5 w-5"
            title="Cancel download"
          >
            <NamedIcon name="close" size={11} />
          </button>
        </div>
        <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-track">
          {pct > 0 ? (
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-200"
              style={{ width }}
            />
          ) : (
            <div className="anim-shimmer absolute inset-y-0 left-0 w-2/5 rounded-full bg-accent" />
          )}
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[10px] text-faint">
          <span className="mono-time">
            {formatSize(download.received)}
            {download.total > 0 ? ` / ${formatSize(download.total)}` : ''}
          </span>
          <span className="mono-time">{formatBitrate(download.speedBps)}</span>
        </div>
      </div>
    </div>
  );
}