// The one link to the public source repository. Meridian never fetches this URL;
// the device's browser opens it only when a person taps "Open repository".

import { openUrl } from './Native.ts';

export const REPOSITORY_URL = 'https://github.com/FriendlyUser/meridian';

/** Open the public repository in a new tab (web) or the OS browser (Android). */
export async function openRepository(): Promise<void> {
  if (await openUrl(REPOSITORY_URL)) return;
  window.open(REPOSITORY_URL, '_blank', 'noopener,noreferrer');
}
