// Locked notes. A passcode becomes a key (PBKDF2, 210,000 rounds of SHA-256) and each
// locked note is sealed with AES-GCM. Only the sealed form is stored; the key lives
// in memory until the app is closed, put away, left idle or "Lock now" is used.
// There is no recovery: nobody, including this app, can open a locked note without
// the passcode.

import { store } from './store.ts';

const enc = new TextEncoder();
const dec = new TextDecoder();
const CHECK = 'meridian-vault';
export const MIN_PASSCODE_LENGTH = 6;
let key: CryptoKey | null = null;
let failures = 0;
let blockedUntil = 0;

const toB64 = (buf) => {
  let s = '';
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s);
};
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** WebCrypto needs a secure page (https, localhost, or the installed app). */
export const vaultAvailable = () => !!globalThis.crypto?.subtle;
export const vaultExists = () => !!store.data.settings.vault;
export const vaultOpen = () => !!key;
/** Milliseconds before another unlock attempt is allowed after wrong passcodes. */
export const vaultWaitMs = () => Math.max(0, blockedUntil - Date.now());

async function derive(passcode, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(passcode), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: fromB64(salt), iterations: 210000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function seal(k: CryptoKey, text: string): Promise<{ iv: string; ct: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, enc.encode(text));
  return { iv: toB64(iv), ct: toB64(ct) };
}

async function open(k: CryptoKey, box: { iv: string; ct: string }): Promise<string> {
  return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(box.iv) }, k, fromB64(box.ct)));
}

function noteFailure(): void {
  failures = Math.min(failures + 1, 10);
  // 0.5s, 1s, 2s, 4s, 8s, 16s, 32s, then 60s between attempts.
  blockedUntil = Date.now() + Math.min(60000, 500 * 2 ** Math.min(failures - 1, 7));
}

/** Set the passcode for the first time. */
export async function createVault(passcode: string): Promise<void> {
  if (typeof passcode !== 'string' || passcode.length < MIN_PASSCODE_LENGTH) {
    throw new Error(`Use at least ${MIN_PASSCODE_LENGTH} characters.`);
  }
  const salt = toB64(crypto.getRandomValues(new Uint8Array(16)));
  const k = await derive(passcode, salt);
  store.data.settings.vault = { salt, check: await seal(k, CHECK) };
  key = k;
  failures = 0;
  blockedUntil = 0;
}

/** Try a passcode. Returns false when it is wrong or the backoff is still active. */
export async function unlockVault(passcode: string): Promise<boolean> {
  const v = store.data.settings.vault;
  if (!v) return false;
  if (Date.now() < blockedUntil) return false;
  try {
    const k = await derive(String(passcode ?? ''), v.salt);
    if ((await open(k, v.check)) !== CHECK) { noteFailure(); return false; }
    key = k;
    failures = 0;
    blockedUntil = 0;
    return true;
  } catch {
    noteFailure();
    return false;
  }
}

/** Drop the in-memory key (pause, hidden tab, idle, "Lock now"). */
export function lockVault(): void {
  key = null;
}

/** Drop the key and failed-attempt backoff (backup restore or erase). */
export function resetVault(): void {
  key = null;
  failures = 0;
  blockedUntil = 0;
}

/** The sealed form of a note's words, for saving edits to a note that is already locked. */
export async function sealContent(content) {
  if (!key) throw new Error('The vault is locked.');
  return seal(key, JSON.stringify({ title: content.title, body: content.body, items: content.items }));
}

/** Seal a note's words; what stays readable is its colour, dates and that it is locked. */
export async function lockNote(note, content = { title: note.title, body: note.body, items: note.items }) {
  if (!key) throw new Error('The vault is locked.');
  note.locked = await sealContent(content);
  note.title = '';
  note.body = '';
  note.items = null;
}

/** The words of a locked note. Throws if the vault is locked or the note was sealed with another passcode. */
export async function readNote(note) {
  if (!key) throw new Error('The vault is locked.');
  const c = JSON.parse(await open(key, note.locked));
  return { title: String(c.title || ''), body: String(c.body || ''), items: Array.isArray(c.items) ? c.items : null };
}
