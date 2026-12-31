import type { PlayerEngine } from './types';
import { MseEngine } from './MseEngine';
import { MpvEngine } from './MpvEngine';

function isTauri(): boolean {
  return (
    typeof window !== 'undefined' &&
    '__TAURI_INTERNALS__' in window
  );
}

export const isAndroid =
  typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent);

/** True when running inside any Tauri shell (Windows desktop or Android APK). */
export const isTauriApp = isTauri();

/** True when running on desktop Tauri where Win32/native libmpv HWND rendering is active. */
export const isDesktop = isTauri() && !isAndroid;

export const engine: PlayerEngine = isDesktop
  ? new MpvEngine()
  : new MseEngine();

export function mpvEngine(): MpvEngine | null {
  return isDesktop ? (engine as MpvEngine) : null;
}
