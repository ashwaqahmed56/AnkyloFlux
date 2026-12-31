import { create } from 'zustand';
import { isAndroid } from '../engine';
import { usePlayerStore } from './playerStore';
import { usePlaylistStore } from './playlistStore';
import { useToastStore } from './toastStore';
import { pickFolderAsync } from './picker';
import { isMediaFile } from '../utils/media';
import { fileNameOf } from '../utils/format';

export interface MediaFolder {
  id: string;
  name: string;
  count: number;
}

export interface LibraryVideo {
  id: string;
  title: string;
  folderId: string;
  folderName: string;
  durationSec: number;
  sizeBytes: number;
  width: number;
  height: number;
  url: string;
  /** Present on desktop/browser picked files when playing via File object. */
  file?: File;
}

declare global {
  interface Window {
    AnkyloAndroid?: {
      installApk: (path: string) => boolean | string;
      toggleOrientation?: () => string;
      hasMediaPermission?: () => boolean;
      requestMediaPermission?: () => void;
      listMediaFolders?: () => string;
      listFolderVideos?: (bucketId: string) => string;
      listAllVideos?: () => string;
    };
  }
}

interface LibraryState {
  open: boolean;
  view: 'folders' | 'videos';
  tab: 'folders' | 'all';
  selectedFolder: MediaFolder | null;
  folders: MediaFolder[];
  videos: LibraryVideo[];
  allVideos: LibraryVideo[];
  query: string;
  loading: boolean;
  permissionNeeded: boolean;
  openLibrary: () => Promise<void>;
  closeLibrary: () => void;
  setTab: (tab: 'folders' | 'all') => void;
  setQuery: (q: string) => void;
  refresh: () => Promise<void>;
  requestPermission: () => void;
  openFolder: (folder: MediaFolder) => void;
  backToFolders: () => void;
  playVideo: (video: LibraryVideo, list?: LibraryVideo[]) => void;
  pickAnotherFolder: () => Promise<void>;
}

function safeParse<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export const useLibraryStore = create<LibraryState>((set, get) => ({
  open: false,
  view: 'folders',
  tab: 'folders',
  selectedFolder: null,
  folders: [],
  videos: [],
  allVideos: [],
  query: '',
  loading: false,
  permissionNeeded: false,

  openLibrary: async () => {
    if (isAndroid && window.AnkyloAndroid?.listMediaFolders) {
      set({ open: true, view: 'folders', selectedFolder: null, query: '' });
      await get().refresh();
      return;
    }

    // Desktop & browser: open folder picker, then show picked videos in the VLC-style page.
    await get().pickAnotherFolder();
  },

  closeLibrary: () => set({ open: false, query: '' }),

  setTab: (tab) => {
    set({ tab, view: tab === 'folders' ? 'folders' : 'videos', selectedFolder: null, query: '' });
    if (tab === 'all' && isAndroid && window.AnkyloAndroid?.listAllVideos) {
      const all = safeParse<LibraryVideo[]>(window.AnkyloAndroid.listAllVideos(), []);
      set({ allVideos: all, videos: all });
    }
  },

  setQuery: (query) => set({ query }),

  refresh: async () => {
    const bridge = window.AnkyloAndroid;
    if (!isAndroid || !bridge?.listMediaFolders) return;

    set({ loading: true });
    const hasPerm = bridge.hasMediaPermission ? bridge.hasMediaPermission() : true;
    if (!hasPerm) {
      set({ loading: false, permissionNeeded: true, folders: [], videos: [], allVideos: [] });
      return;
    }

    const folders = safeParse<MediaFolder[]>(bridge.listMediaFolders(), []);
    const allVideos = bridge.listAllVideos
      ? safeParse<LibraryVideo[]>(bridge.listAllVideos(), [])
      : [];

    const curFolder = get().selectedFolder;
    let videos = get().tab === 'all' ? allVideos : get().videos;
    if (curFolder && bridge.listFolderVideos) {
      videos = safeParse<LibraryVideo[]>(bridge.listFolderVideos(curFolder.id), []);
    }

    set({
      loading: false,
      permissionNeeded: false,
      folders,
      allVideos,
      videos,
    });
  },

  requestPermission: () => {
    window.AnkyloAndroid?.requestMediaPermission?.();
    // Re-check shortly after user interacts with Android permission dialog.
    window.setTimeout(() => void get().refresh(), 1500);
  },

  openFolder: (folder) => {
    const bridge = window.AnkyloAndroid;
    if (isAndroid && bridge?.listFolderVideos) {
      const list = safeParse<LibraryVideo[]>(bridge.listFolderVideos(folder.id), []);
      set({
        view: 'videos',
        selectedFolder: folder,
        videos: list,
        query: '',
      });
      return;
    }
    const matching = get().allVideos.filter((v) => v.folderId === folder.id);
    set({
      view: 'videos',
      selectedFolder: folder,
      videos: matching,
      query: '',
    });
  },

  backToFolders: () => {
    set({ view: 'folders', tab: 'folders', selectedFolder: null, query: '' });
  },

  playVideo: (video, list) => {
    const queue = list && list.length > 0 ? list : get().videos;
    const pl = usePlaylistStore.getState();
    pl.clear();

    if (video.file) {
      // Browser/File-object playback
      import('./openFile').then(({ openFileObjects }) => {
        const files = queue.map((v) => v.file).filter((f): f is File => Boolean(f));
        const ordered = [video.file!, ...files.filter((f) => f !== video.file)];
        void openFileObjects(ordered);
      });
    } else {
      // Desktop paths or Android MediaStore localhost HTTP stream URLs
      const paths = queue.map((v) => v.url);
      pl.addMany(paths);
      const idx = queue.findIndex((v) => v.id === video.id);
      usePlayerStore.getState().openPath(video.url, {
        title: video.title,
        playlistIndex: idx >= 0 ? idx : undefined,
      });
    }

    set({ open: false });
  },

  pickAnotherFolder: async () => {
    const picked = await pickFolderAsync();
    if (!picked) return;

    let vids: LibraryVideo[] = [];
    if (picked.kind === 'paths') {
      vids = picked.paths.map((p, i) => {
        const parts = p.split(/[\\/]/);
        const folderName = parts.length >= 2 ? parts[parts.length - 2] : 'Selected Folder';
        return {
          id: `desk-${i}-${p}`,
          title: fileNameOf(p),
          folderId: folderName,
          folderName,
          durationSec: 0,
          sizeBytes: 0,
          width: 0,
          height: 0,
          url: p,
        };
      });
    } else {
      vids = picked.files
        .filter((f) => isMediaFile(f.name) || /^video\/|^audio\//.test(f.type))
        .map((f, i) => {
          const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || '';
          const parts = rel.split('/').filter(Boolean);
          const folderName = parts.length >= 2 ? parts[parts.length - 2] : 'Selected Folder';
          return {
            id: `file-${i}-${f.name}`,
            title: f.name,
            folderId: folderName,
            folderName,
            durationSec: 0,
            sizeBytes: f.size,
            width: 0,
            height: 0,
            url: f.name,
            file: f,
          };
        });
    }

    if (vids.length === 0) {
      useToastStore.getState().push('No videos found in that folder', 'close');
      return;
    }

    const folderMap = new Map<string, MediaFolder>();
    for (const v of vids) {
      const existing = folderMap.get(v.folderId);
      if (existing) existing.count++;
      else folderMap.set(v.folderId, { id: v.folderId, name: v.folderName, count: 1 });
    }
    const folders = Array.from(folderMap.values()).sort((a, b) => a.name.localeCompare(b.name));

    if (folders.length === 1) {
      set({
        open: true,
        view: 'videos',
        tab: 'folders',
        selectedFolder: folders[0],
        folders,
        allVideos: vids,
        videos: vids,
        query: '',
        permissionNeeded: false,
      });
    } else {
      set({
        open: true,
        view: 'folders',
        tab: 'folders',
        selectedFolder: null,
        folders,
        allVideos: vids,
        videos: vids,
        query: '',
        permissionNeeded: false,
      });
    }
  },
}));
