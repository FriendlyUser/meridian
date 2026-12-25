// Headless tests for locked-note crypto and passcode lifecycle.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

import { store, blank } from '../src/core/store.ts';
import {
  MIN_PASSCODE_LENGTH, vaultAvailable, vaultExists, vaultOpen, vaultWaitMs,
  createVault, unlockVault, lockVault, resetVault, sealContent, lockNote, readNote,
} from '../src/core/vault.ts';

const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => mem.has(k) ? mem.get(k)! : null,
  setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); },
  clear: () => mem.clear(),
};
if (!globalThis.crypto?.subtle) (globalThis as any).crypto = webcrypto;

const fresh = () => { mem.clear(); store.data = blank(); resetVault(); };
beforeEach(fresh);

test('createVault needs a long enough passcode and never stores it in the clear', async () => {
  assert.equal(vaultAvailable(), true);
  assert.equal(vaultExists(), false);
  assert.equal(vaultOpen(), false);
  await assert.rejects(() => createVault('short'), /at least 6 characters/i);
  assert.equal(vaultExists(), false);

  await createVault('long-passcode');
  assert.equal(vaultExists(), true);
  assert.equal(vaultOpen(), true);
  assert.equal(JSON.stringify(store.data.settings.vault).includes('long-passcode'), false);
  assert.ok(store.data.settings.vault?.salt);
  assert.ok(store.data.settings.vault?.check?.ct);
});

test('unlockVault rejects wrong passcodes, backs off, then accepts the right one', async () => {
  await createVault('correct-horse');
  lockVault();
  assert.equal(vaultOpen(), false);
  assert.equal(await unlockVault('wrong-pass'), false);
  assert.ok(vaultWaitMs() > 0);
  assert.equal(await unlockVault('correct-horse'), false); // backoff blocks the right answer too
  assert.equal(vaultOpen(), false);
  resetVault();
  assert.equal(vaultWaitMs(), 0);
  assert.equal(await unlockVault('correct-horse'), true);
  assert.equal(vaultOpen(), true);
});

test('lockNote and readNote round-trip; locked plaintext is not left on the note', async () => {
  await createVault('seven-char');
  const note: any = { id: 'n1', title: 'Private', body: 'Only for me', items: [{ id: 'i1', text: 'secret', done: false }], color: 'sand', locked: null };
  await lockNote(note);
  assert.ok(note.locked?.ct);
  assert.equal(note.title, '');
  assert.equal(note.body, '');
  assert.equal(note.items, null);
  assert.equal(JSON.stringify(note).includes('Only for me'), false);
  assert.deepEqual(await readNote(note), { title: 'Private', body: 'Only for me', items: [{ id: 'i1', text: 'secret', done: false }] });

  const sealed = await sealContent({ title: 'Edited', body: 'New text', items: null });
  note.locked = sealed;
  assert.deepEqual(await readNote(note), { title: 'Edited', body: 'New text', items: null });
});

test('tampered ciphertext cannot be read', async () => {
  await createVault('seven-char');
  const note: any = { id: 'n2', title: 'Secret', body: 'Do not tamper', items: null, locked: null };
  await lockNote(note);
  const bytes = Uint8Array.from(atob(note.locked.ct), (c) => c.charCodeAt(0));
  bytes[0] ^= 1;
  note.locked = { iv: note.locked.iv, ct: btoa(String.fromCharCode(...bytes)) };
  await assert.rejects(() => readNote(note));
});

test('lockVault drops the in-memory key so sealing and reading stop', async () => {
  await createVault('seven-char');
  const note: any = { id: 'n3', title: 'Hello', body: 'World', items: null, locked: null };
  await lockNote(note);
  lockVault();
  assert.equal(vaultOpen(), false);
  assert.equal(vaultExists(), true);
  await assert.rejects(() => sealContent({ title: 'x', body: 'y', items: null }), /locked/i);
  await assert.rejects(() => readNote(note), /locked/i);
  assert.equal(await unlockVault('seven-char'), true);
  assert.equal((await readNote(note)).body, 'World');
});
