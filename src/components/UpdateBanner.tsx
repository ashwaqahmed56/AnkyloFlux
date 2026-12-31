import { useUpdaterStore } from '../state/updaterStore';
import { NamedIcon } from '../icons';
import { formatSize } from '../utils/format';

export function UpdateBanner() {
  const info = useUpdaterStore((s) => s.info);
  const dismissed = useUpdaterStore((s) => s.dismissed);
  const installing = useUpdaterStore((s) => s.installing);
  const downloadedPath = useUpdaterStore((s) => s.downloadedPath);
  const percent = useUpdaterStore((s) => s.percent);
  const received = useUpdaterStore((s) => s.received);
  const total = useUpdaterStore((s) => s.total);
  const statusText = useUpdaterStore((s) => s.statusText);
  const error = useUpdaterStore((s) => s.error);
  const install = useUpdaterStore((s) => s.install);
  const triggerInstall = useUpdaterStore((s) => s.triggerInstall);
  const dismiss = useUpdaterStore((s) => s.dismiss);

  if (!info || !info.available || (dismissed && !installing && !downloadedPath)) return null;

  const readyToInstall = Boolean(downloadedPath) && info.platform === 'android';

  return (
    <div
      style={{ bottom: 'calc(1rem + env(safe-area-inset-bottom))' }}
      className="anim-pop-in ui-glass-strong fixed right-4 z-[65] w-[min(360px,calc(100vw-2rem))] rounded-2xl border border-accent-border p-3.5"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-dim text-accent">
          <NamedIcon name="download" size={17} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink">
              {readyToInstall
                ? `Ankylo v${info.latestVersion} ready`
                : `Ankylo v${info.latestVersion} available`}
            </span>
            {!installing ? (
              <button
                onClick={dismiss}
                aria-label="Dismiss update"
                className="ui-btn-icon h-6 w-6"
              >
                <NamedIcon name="close" size={12} />
              </button>
            ) : null}
          </div>
          <p className="mt-0.5 text-[11px] text-muted">
            {readyToInstall
              ? 'APK downloaded and verified — tap Install now to update.'
              : installing
              ? statusText || 'Downloading update…'
              : `Current: v${info.currentVersion} · Ready to download & install`}
          </p>
          {error ? (
            <p className="mt-1 text-[10px] text-danger">{error}</p>
          ) : null}
        </div>
      </div>

      {installing ? (
        <div className="mt-3">
          <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-track">
            {percent > 0 ? (
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-150"
                style={{ width: `${Math.min(100, percent)}%` }}
              />
            ) : (
              <div className="anim-shimmer absolute inset-y-0 left-0 w-2/5 rounded-full bg-accent" />
            )}
          </div>
          <div className="mono-time mt-1.5 flex items-center justify-between text-[10px] text-faint">
            <span>
              {formatSize(received)}
              {total > 0 ? ` / ${formatSize(total)}` : ''}
            </span>
            <span>{percent > 0 ? `${Math.round(percent)}%` : '…'}</span>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex items-center justify-end gap-2">
          <button onClick={dismiss} className="ui-segment ui-segment-idle">
            Later
          </button>
          <button
            onClick={() => (readyToInstall ? triggerInstall() : void install())}
            className="ui-btn-primary py-1.5 text-[11px]"
          >
            <NamedIcon name="download" size={13} />
            {readyToInstall ? 'Install now' : 'Update now'}
          </button>
        </div>
      )}
    </div>
  );
}
