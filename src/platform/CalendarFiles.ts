// Local file handoff for calendar export and reimport. Web uses a download;
// the Android app writes to its cache and opens the share sheet. No network.

import { isNative } from './Device.ts';
import { download } from '../core/util.ts';
import { shareFile } from './Native.ts';

/**
 * Save a calendar file. Returns how it was handed to the person:
 * 'downloaded' | 'shared' | 'copied' | 'failed'.
 */
export async function saveCalendarFile(filename: string, text: string, mime = 'text/calendar'): Promise<'downloaded' | 'shared' | 'copied' | 'failed'> {
  if (isNative()) {
    if (await shareFile(filename, text)) return 'shared';
    try {
      await navigator.clipboard.writeText(text);
      return 'copied';
    } catch {
      return 'failed';
    }
  }
  return download(filename, text, mime) ? 'downloaded' : 'failed';
}

/** Ask for one file from the device and return { name, text }, or null on cancel. */
export function pickCalendarFile(accept = '.ics,.json,text/calendar,application/json'): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.cssText = 'position:fixed;left:-10px;top:-10px;width:1px;height:1px;opacity:0;pointer-events:none';
    input.setAttribute('aria-label', 'Choose a calendar file');
    input.dataset.calendarImport = '1';
    document.body.append(input);
    const done = () => input.remove();
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      done();
      if (!file) { resolve(null); return; }
      resolve({ name: file.name, text: await file.text() });
    });
    input.click();
  });
}