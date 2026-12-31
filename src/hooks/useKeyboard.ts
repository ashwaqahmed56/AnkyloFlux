import { useEffect } from 'react';
import { usePlayerStore } from '../state/playerStore';
import { useLibraryStore } from '../state/libraryStore';
import { useToastStore } from '../state/toastStore';
import { getActions, keyEventToString } from '../state/actions';

declare global {
  interface Window {
    __ankyloHandleBack?: () => boolean;
  }
}

let lastBackAt = 0;

/**
 * Handles back navigation for both Escape key and Android system back gesture.
 * Returns true if the app consumed the back action (so Android stays open).
 */
function handleBackNavigation(): boolean {
  const s = usePlayerStore.getState();
  if (s.paletteOpen) { s.setPaletteOpen(false); return true; }
  if (s.settingsOpen) { s.setSettingsOpen(false); return true; }
  if (s.aboutOpen) { s.setAboutOpen(false); return true; }
  if (s.urlOpen) { s.setUrlOpen(false); return true; }
  if (s.contextMenu) { s.closeContextMenu(); return true; }
  if (s.menu) { s.setMenu(null); return true; }
  if (s.adjustmentsOpen) { s.setAdjustmentsOpen(false); return true; }
  if (s.infoOpen) { s.setInfoOpen(false); return true; }
  if (s.playlistOpen) { s.setPlaylistOpen(false); return true; }
  const lib = useLibraryStore.getState();
  if (lib.open) {
    if (lib.view === 'videos' && lib.selectedFolder) {
      lib.backToFolders();
    } else {
      lib.closeLibrary();
    }
    return true;
  }
  if (document.fullscreenElement) { s.toggleFullscreen(); return true; }
  if (s.mini) { s.toggleMini(); return true; }
  if (s.hasMedia) { s.closeMedia(); return true; }

  // Require a double-back press within 2s on the home screen before exiting.
  const now = Date.now();
  if (now - lastBackAt < 2000) {
    lastBackAt = 0;
    return false;
  }
  lastBackAt = now;
  useToastStore.getState().push('Press back again to exit', 'info');
  return true;
}

export function useKeyboard(): void {
  useEffect(() => {
    window.__ankyloHandleBack = handleBackNavigation;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target !== null &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      const s = usePlayerStore.getState();

      if (typing) {
        if (e.key === 'Escape') target?.blur();
        return;
      }

      if (e.key === 'Escape') {
        if (handleBackNavigation()) {
          e.preventDefault();
        }
        return;
      }

      const combo = keyEventToString(e);
      const actions = getActions();
      const match = actions.find((a) => a.keys.includes(combo));
      if (match) {
        e.preventDefault();
        s.setControlsVisible(true);
        match.run();
      }
    };

    const onBackEvent = () => {
      handleBackNavigation();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('ankylo-back', onBackEvent);
    return () => {
      delete window.__ankyloHandleBack;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('ankylo-back', onBackEvent);
    };
  }, []);
}
