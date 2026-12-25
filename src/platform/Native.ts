// The Android app (Capacitor): what the web app needs from the shell around it.
// Nothing here runs in a browser tab, and the Capacitor packages are only imported
// inside the app, so the web build never loads them.

import { isNative } from './Device.ts';
import { store } from '../core/store.ts';
import { timer } from '../core/timer.ts';
import { lockVault } from '../core/vault.ts';
import { closeTop } from '../ui/overlay.ts';

/**
 * Open the one allowlisted repository URL in the device's browser, outside the
 * WebView: server.allowNavigation is empty on Android, so window.open there is
 * blocked. The native plugin rejects any URL other than that exact constant.
 * @returns true on native, false on web (where the caller uses window.open).
 */
export async function openUrl(url: string): Promise<boolean> {
  if (!isNative()) return false;
  try {
    const { registerPlugin } = await import('@capacitor/core');
    const About = registerPlugin<{ openUrl(options: { url: string }): Promise<void> }>('About');
    await About.openUrl({ url });
  } catch (e: any) {
    console.warn(`About: ${e?.message || e}`);
  }
  return true;
}

/** Wire the device's back button and the app coming back from the background. */
export async function initNative() {
  if (!isNative()) return;
  document.documentElement.classList.add('native');
  try {
    const { App } = await import('@capacitor/app');
    // Back closes whatever is open, then walks back to Today, then leaves the app.
    App.addListener('backButton', () => {
      if (closeTop()) return;
      if (location.hash && location.hash !== '#/today') location.hash = '#/today';
      else App.minimizeApp();
    });
    App.addListener('pause', () => { store.flush(); lockVault(); });
    // Timers sleep with the app; on return, let the focus timer catch up at once.
    App.addListener('resume', () => timer.tick());
  } catch (e: any) {
    console.warn(`Native shell: ${e?.message || e}`);
  }
}

/**
 * Hand a file to the system share sheet (Drive, Files, mail…): a WebView has no
 * downloads of its own. The cached copy is always removed afterwards.
 */
export async function shareFile(filename: string, text: string): Promise<'shared' | 'cancelled' | 'failed'> {
  if (!isNative()) return 'failed';
  let cleanup: (() => Promise<void>) | null = null;
  try {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');
    const { uri } = await Filesystem.writeFile({ path: filename, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
    cleanup = () => Filesystem.deleteFile({ path: filename, directory: Directory.Cache }).then(() => {});
    const result = await Share.share({ title: filename, files: [uri] });
    // Android rejects with "Share canceled"; a resolved call with no chosen
    // component means the chooser was dismissed without sharing anything.
    return result && 'activityType' in result ? 'shared' : 'cancelled';
  } catch (e: any) {
    if (/cancel/i.test(String(e?.message || e))) return 'cancelled';
    console.warn(`Share: ${e?.message || e}`);
    return 'failed';
  } finally {
    if (cleanup) {
      try { await cleanup(); } catch (e: any) { console.warn(`Share cleanup: ${e?.message || e}`); }
    }
  }
}
