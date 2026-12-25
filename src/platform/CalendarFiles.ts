// Local file handoff for calendar export and reimport. Web uses a download;
// the Android app writes to its cache and opens the share sheet. No network.

import { isNative } from './Device.ts';
import { download } from '../core/util.ts';
import { shareFile } from './Native.ts';
import { toast } from '../ui/overlay.ts';

const MAX_FILE_BYTES = 10 * 1024 * 1024;

/**
 * Save a calendar file. Returns how it was handed to the person:
 * 'downloaded' | 'shared' | 'failed'. Cancelling the share sheet is a failure,
 * never a silent clipboard copy of private calendar data. 'copied' remains in the
 * return type only for callers that still branch on it; it is never produced.
 */
export async function saveCalendarFile(filename: string, text: string, mime = 'text/calendar'): Promise<'downloaded' | 'shared' | 'copied' | 'failed'> {
  if (isNative()) {
    const how = await shareFile(filename, text);
    return how === 'shared' ? 'shared' : 'failed';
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
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      input.remove();
    };
    input.addEventListener('cancel', () => { done(); resolve(null); });
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      done();
      if (!file) { resolve(null); return; }
      if (file.size > MAX_FILE_BYTES) {
        toast('That file is too large (maximum 10 MB).');
        resolve(null);
        return;
      }
      try {
        resolve({ name: file.name, text: await file.text() });
      } catch {
        toast('That file could not be read.');
        resolve(null);
      }
    });
    input.click();
  });
}
