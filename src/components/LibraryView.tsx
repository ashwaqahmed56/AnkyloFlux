import { useMemo } from 'react';
import { useLibraryStore } from '../state/libraryStore';
import { isAndroid } from '../engine';
import { NamedIcon } from '../icons';
import { formatSize, formatTime } from '../utils/format';

export function LibraryView() {
  const open = useLibraryStore((s) => s.open);
  const view = useLibraryStore((s) => s.view);
  const tab = useLibraryStore((s) => s.tab);
  const selectedFolder = useLibraryStore((s) => s.selectedFolder);
  const folders = useLibraryStore((s) => s.folders);
  const videos = useLibraryStore((s) => s.videos);
  const allVideos = useLibraryStore((s) => s.allVideos);
  const query = useLibraryStore((s) => s.query);
  const loading = useLibraryStore((s) => s.loading);
  const permissionNeeded = useLibraryStore((s) => s.permissionNeeded);

  const closeLibrary = useLibraryStore((s) => s.closeLibrary);
  const setTab = useLibraryStore((s) => s.setTab);
  const setQuery = useLibraryStore((s) => s.setQuery);
  const refresh = useLibraryStore((s) => s.refresh);
  const requestPermission = useLibraryStore((s) => s.requestPermission);
  const openFolder = useLibraryStore((s) => s.openFolder);
  const backToFolders = useLibraryStore((s) => s.backToFolders);
  const playVideo = useLibraryStore((s) => s.playVideo);
  const pickAnotherFolder = useLibraryStore((s) => s.pickAnotherFolder);

  const q = query.trim().toLowerCase();

  const filteredFolders = useMemo(
    () => (q ? folders.filter((f) => f.name.toLowerCase().includes(q)) : folders),
    [folders, q],
  );

  const activeVideos = tab === 'all' ? allVideos : videos;
  const filteredVideos = useMemo(
    () => (q ? activeVideos.filter((v) => v.title.toLowerCase().includes(q)) : activeVideos),
    [activeVideos, q],
  );

  if (!open) return null;

  const isFolderVideos = view === 'videos' && tab === 'folders' && selectedFolder !== null;
  const headerTitle = isFolderVideos ? selectedFolder.name : 'Video Library';

  return (
    <div
      className="ambient-canvas anim-fade-in fixed inset-0 z-40 flex flex-col"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      {/* Header */}
      <header className="flex items-center gap-2.5 border-b border-line bg-glass px-3 py-2.5 backdrop-blur-xl sm:px-5">
        <button
          onClick={() => (isFolderVideos ? backToFolders() : closeLibrary())}
          aria-label="Back"
          className="ui-btn-icon h-9 w-9 shrink-0"
        >
          <NamedIcon name="chevronLeft" size={20} />
        </button>

        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold text-ink sm:text-base">{headerTitle}</h2>
          <p className="text-[10px] text-faint">
            {isFolderVideos
              ? `${filteredVideos.length} video${filteredVideos.length === 1 ? '' : 's'}`
              : `${folders.length} folder${folders.length === 1 ? '' : 's'} · ${allVideos.length} video${allVideos.length === 1 ? '' : 's'}`}
          </p>
        </div>

        {isAndroid ? (
          <button
            onClick={() => void refresh()}
            title="Refresh folders"
            className="ui-btn-icon h-9 w-9 shrink-0"
          >
            <NamedIcon name="rotate" size={16} />
          </button>
        ) : (
          <button
            onClick={() => void pickAnotherFolder()}
            className="ui-segment ui-segment-idle shrink-0"
          >
            Change folder
          </button>
        )}
      </header>

      {/* Tabs & Search */}
      <div className="flex flex-col gap-2.5 px-3 py-3 sm:flex-row sm:items-center sm:px-5">
        {!isFolderVideos ? (
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              onClick={() => setTab('folders')}
              className={`ui-segment ${tab === 'folders' ? 'ui-segment-active' : 'ui-segment-idle'}`}
            >
              Folders
            </button>
            <button
              onClick={() => setTab('all')}
              className={`ui-segment ${tab === 'all' ? 'ui-segment-active' : 'ui-segment-idle'}`}
            >
              All videos
            </button>
          </div>
        ) : null}

        <div className="relative flex-1">
          <NamedIcon
            name="search"
            size={14}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint"
          />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isFolderVideos || tab === 'all' ? 'Search videos…' : 'Search folders…'}
            className="w-full rounded-xl border border-line bg-surface py-2 pl-9 pr-8 text-xs text-ink outline-none placeholder:text-faint focus:border-accent"
          />
          {query ? (
            <button
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="ui-btn-icon absolute right-1.5 top-1/2 h-6 w-6 -translate-y-1/2"
            >
              <NamedIcon name="close" size={12} />
            </button>
          ) : null}
        </div>

        {(isFolderVideos || tab === 'all') && filteredVideos.length > 0 ? (
          <button
            onClick={() => playVideo(filteredVideos[0], filteredVideos)}
            className="ui-btn-primary shrink-0 py-2 text-[11px]"
          >
            <NamedIcon name="play" size={13} />
            Play all
          </button>
        ) : null}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-3 pb-6 sm:px-5">
        {loading ? (
          <div className="flex h-48 items-center justify-center">
            <span className="h-8 w-8 rounded-full border-2 border-line border-t-accent anim-spin" />
          </div>
        ) : permissionNeeded ? (
          <div className="mx-auto mt-12 flex max-w-sm flex-col items-center rounded-2xl border border-line bg-surface p-6 text-center">
            <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-dim text-accent">
              <NamedIcon name="folder" size={26} />
            </div>
            <h3 className="text-sm font-semibold text-ink">Allow media access</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">
              Ankylo needs permission to list the video folders on your phone so you can browse and play them like VLC.
            </p>
            <button
              onClick={requestPermission}
              className="ui-btn-primary mt-5"
            >
              Grant permission
            </button>
          </div>
        ) : view === 'folders' && tab === 'folders' ? (
          filteredFolders.length === 0 ? (
            <div className="mt-16 text-center text-xs text-faint">
              No video folders found.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {filteredFolders.map((folder) => (
                <button
                  key={folder.id}
                  onClick={() => openFolder(folder)}
                  className="anim-fade-up ui-glass group flex flex-col items-start gap-3 rounded-2xl border border-line p-3.5 text-left transition-all duration-150 hover:border-accent-border hover:bg-hover active:scale-[0.98]"
                >
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent-dim text-accent transition-transform duration-150 group-hover:scale-105">
                    <NamedIcon name="folder" size={22} />
                  </div>
                  <div className="w-full min-w-0">
                    <div className="truncate text-xs font-semibold text-ink">{folder.name}</div>
                    <div className="mt-0.5 text-[10px] text-faint">
                      {folder.count} video{folder.count === 1 ? '' : 's'}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )
        ) : filteredVideos.length === 0 ? (
          <div className="mt-16 text-center text-xs text-faint">
            No videos found.
          </div>
        ) : (
          <div className="ui-glass overflow-hidden rounded-2xl border border-line">
            {filteredVideos.map((v) => {
              const resLabel =
                v.height >= 2160
                  ? '4K'
                  : v.height >= 1440
                  ? 'QHD'
                  : v.height >= 1080
                  ? '1080p'
                  : v.height >= 720
                  ? '720p'
                  : v.height > 0
                  ? `${v.height}p`
                  : '';
              return (
                <button
                  key={v.id}
                  onClick={() => playVideo(v, filteredVideos)}
                  className="group flex w-full items-center gap-3 border-b border-line px-3.5 py-3 text-left transition-colors duration-150 last:border-0 hover:bg-hover active:bg-hover-strong"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-subtle text-accent transition-colors duration-150 group-hover:bg-accent-dim">
                    <NamedIcon name="play" size={16} className="translate-x-[1px]" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-ink">{v.title}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-faint">
                      {v.durationSec > 0 ? (
                        <span className="mono-time">{formatTime(v.durationSec)}</span>
                      ) : null}
                      {resLabel ? (
                        <span className="mono-time rounded border border-line bg-subtle px-1 py-px text-[9px] text-muted">
                          {resLabel}
                        </span>
                      ) : null}
                      {v.sizeBytes > 0 ? (
                        <span className="mono-time">{formatSize(v.sizeBytes)}</span>
                      ) : null}
                      {tab === 'all' ? (
                        <span className="truncate">{v.folderName}</span>
                      ) : null}
                    </div>
                  </div>
                  <NamedIcon
                    name="chevronRight"
                    size={14}
                    className="shrink-0 text-faint transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-accent"
                  />
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
