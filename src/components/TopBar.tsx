import { usePlayerStore } from '../state/playerStore';
import { isAndroid, isDesktop } from '../engine';
import { NamedIcon } from '../icons';
import { browseAndOpen } from '../state/openFile';

export function TopBar() {
  const hasMedia = usePlayerStore((s) => s.hasMedia);
  const fileName = usePlayerStore((s) => s.fileName);
  const filePath = usePlayerStore((s) => s.filePath);
  const visible = usePlayerStore((s) => s.controlsVisible);
  const mini = usePlayerStore((s) => s.mini);
  const downloading = usePlayerStore((s) => s.download.active);
  const isStream = /^https?:\/\//i.test(filePath);

  if (mini) return null;

  return (
    <header
      id="ankylo-topbar"
      style={{ paddingTop: 'max(0.625rem, env(safe-area-inset-top))' }}
      className={`absolute inset-x-0 top-0 z-30 flex items-center gap-2.5 px-4 pb-2.5 transition-all duration-300 ease-out ${
        hasMedia
          ? 'on-media bg-gradient-to-b from-black/80 via-black/40 to-transparent'
          : 'bg-transparent'
      } ${visible ? 'translate-y-0 opacity-100' : 'pointer-events-none -translate-y-2 opacity-0'}`}
    >
      <button
        onClick={() => usePlayerStore.getState().setAboutOpen(true)}
        title="About Ankylo"
        className="group flex items-center gap-2 rounded-lg px-2 py-1 transition-colors duration-150 hover:bg-hover"
      >
        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-accent-dim text-accent transition-transform duration-200 group-hover:scale-105">
          <NamedIcon name="brand" size={14} />
        </span>
        <span className="mono-time text-[10px] font-semibold tracking-[0.28em] text-ink">ANKYLO</span>
      </button>

      {hasMedia ? (
        <>
          <span className="text-line-strong">/</span>
          <span className="truncate text-[11px] font-medium text-muted">{fileName}</span>
        </>
      ) : null}

      <div className="flex-1" />

      <span className="mono-time hidden rounded-full border border-line bg-subtle px-2.5 py-0.5 text-[9px] uppercase tracking-[0.16em] text-faint md:inline-flex">
        {isDesktop ? 'libmpv · ffmpeg' : isAndroid ? 'ankylo mobile' : 'browser engine'}
      </span>

      {isStream && isDesktop ? (
        <button
          onClick={() => usePlayerStore.getState().startDownload()}
          title={downloading ? 'Download in progress' : 'Download this stream (Ctrl+Shift+S)'}
          disabled={downloading}
          className={`flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-medium transition-colors duration-150 ${
            downloading
              ? 'cursor-wait text-faint'
              : 'bg-accent-dim text-accent hover:brightness-110'
          }`}
        >
          <NamedIcon name="download" size={14} />
          Download
        </button>
      ) : null}

      <div className="flex items-center gap-0.5">
        <button
          onClick={() => void browseAndOpen(true)}
          title="Open files (Ctrl+O)"
          className="ui-btn-icon h-8 w-8"
        >
          <NamedIcon name="open" size={15} />
        </button>
        <button
          onClick={() => usePlayerStore.getState().setPaletteOpen(true)}
          title="Command palette (Ctrl+K)"
          className="ui-btn-icon h-8 w-8"
        >
          <NamedIcon name="search" size={15} />
        </button>
        <button
          onClick={() => usePlayerStore.getState().setSettingsOpen(true)}
          title="Settings (Ctrl+,)"
          className="ui-btn-icon group h-8 w-8"
        >
          <NamedIcon name="gear" size={15} className="transition-transform duration-300 group-hover:rotate-45" />
        </button>
        <button
          onClick={() => usePlayerStore.getState().setAboutOpen(true)}
          title="About Ankylo"
          className="ui-btn-icon h-8 w-8"
        >
          <NamedIcon name="info" size={15} />
        </button>
      </div>
    </header>
  );
}