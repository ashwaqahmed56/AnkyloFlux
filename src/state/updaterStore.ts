import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { isTauriApp } from '../engine';
import { useToastStore } from './toastStore';
import './libraryStore';

export interface UpdateInfo {
  available: boolean;
  platform: 'windows' | 'android' | 'desktop';
  currentVersion: string;
  currentVersionCode: number;
  latestVersion: string;
  latestVersionCode: number;
  downloadUrl: string;
  assetName: string;
  sha256: string;
  notes: string;
}

interface UpdateProgressPayload {
  phase: 'downloading' | 'installing';
  received: number;
  total: number;
  percent: number;
  path: string | null;
  error: string | null;
  done: boolean;
}

interface UpdaterState {
  checking: boolean;
  installing: boolean;
  dismissed: boolean;
  downloadedPath: string | null;
  info: UpdateInfo | null;
  percent: number;
  received: number;
  total: number;
  statusText: string | null;
  error: string | null;
  check: (silent?: boolean) => Promise<void>;
  install: () => Promise<void>;
  triggerInstall: () => void;
  dismiss: () => void;
}

let listenerBound = false;

function runAndroidInstall(path: string): void {
  const res = window.AnkyloAndroid?.installApk(path);
  if (res === true || res === 'OK') return;
  if (res === undefined) {
    useToastStore
      .getState()
      .push('This APK lacks the installer bridge — install latest APK from GitHub once', 'close');
    return;
  }
  if (res === 'PERMISSION_REQUIRED' || res === false) {
    useToastStore
      .getState()
      .push('Enable "Install unknown apps" for Ankylo, then reopen & tap Install now', 'download');
    return;
  }
  if (res.startsWith('FILE_NOT_FOUND:')) {
    useToastStore.getState().push(`APK file missing: ${res.slice(15)}`, 'close');
    return;
  }
  useToastStore.getState().push(`Installer error: ${res.replace(/^ERROR:/, '')}`, 'close');
}

export const useUpdaterStore = create<UpdaterState>((set, get) => ({
  checking: false,
  installing: false,
  dismissed: false,
  downloadedPath: null,
  info: null,
  percent: 0,
  received: 0,
  total: 0,
  statusText: null,
  error: null,

  check: async (silent = false) => {
    if (!isTauriApp || get().checking || get().installing) return;
    set({ checking: true, error: null, statusText: null });
    try {
      const info = await invoke<UpdateInfo>('check_for_update');
      set({
        checking: false,
        info,
        dismissed: silent ? get().dismissed : false,
        statusText: info.available
          ? `Update available: v${info.latestVersion}`
          : `Up to date (v${info.currentVersion})`,
      });
      if (!silent && !info.available) {
        useToastStore.getState().push(`You're on the latest version (v${info.currentVersion})`, 'check');
      }
    } catch (e) {
      const msg = typeof e === 'string' ? e : String(e);
      set({ checking: false, error: silent ? null : msg, statusText: null });
      if (!silent) {
        useToastStore.getState().push('Could not check for updates', 'close');
      }
    }
  },

  install: async () => {
    const info = get().info;
    if (!isTauriApp || !info || !info.available || get().installing) return;

    if (!listenerBound) {
      listenerBound = true;
      await listen<UpdateProgressPayload>('update-progress', (e) => {
        const p = e.payload;
        set({
          percent: p.percent,
          received: p.received,
          total: p.total,
          statusText:
            p.phase === 'installing'
              ? info.platform === 'android'
                ? 'APK downloaded — tap Install now'
                : 'Restarting to finish update…'
              : `Downloading v${info.latestVersion}…`,
        });
      });
    }

    set({
      installing: true,
      dismissed: false,
      downloadedPath: null,
      percent: 0,
      received: 0,
      total: 0,
      error: null,
    });
    try {
      const path = await invoke<string>('install_update', {
        url: info.downloadUrl,
        assetName: info.assetName,
        sha256: info.sha256,
      });

      if (info.platform === 'android') {
        set({
          installing: false,
          downloadedPath: path,
          percent: 100,
          statusText: 'APK downloaded — tap Install now',
        });
        runAndroidInstall(path);
      } else {
        useToastStore.getState().push('Restarting to install update…', 'check');
      }
    } catch (e) {
      const msg = typeof e === 'string' ? e : String(e);
      set({ installing: false, error: msg, statusText: null });
      useToastStore.getState().push(`Update failed: ${msg}`, 'close');
    }
  },

  triggerInstall: () => {
    const path = get().downloadedPath;
    if (!path) return;
    runAndroidInstall(path);
  },

  dismiss: () => set({ dismissed: true }),
}));
