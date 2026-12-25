// Headless tests for tools/lint.ts: clean source passes, forbidden offline
// vectors are reported with the file and line number. CLI execution is guarded
// so importing lintSource here does not run the repository-wide lint.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { lintSource } from '../tools/lint.ts';

test('lintSource: clean source passes', () => {
  assert.deepEqual(lintSource(`export const greet = (name: string) => 'Hello ' + name;
// A comment mentioning fetch, https://example.com and RTCPeerConnection is fine.
/* console.log('also ignored in a block comment') */
export async function load() { return await import('./local.ts'); }
`, 'src/core/example.ts'), []);
});

test('lintSource: forbidden network APIs fail', () => {
  const apis = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts',
    'sendBeacon', 'RTCPeerConnection', 'WebTransport', 'RTCDataChannel'];
  for (const api of apis) {
    const problems = lintSource(`export function bad() { return ${api}; }`, 'src/core/bad.ts');
    assert.equal(problems.length, 1, api + ' should be rejected');
    assert.match(problems[0], /^src\/core\/bad\.ts:1: /);
    assert.match(problems[0], /network|telemetry/);
  }
});

test('lintSource: external URLs and remote dynamic imports fail', () => {
  for (const line of [
    "const url = 'https://example.com/data.json';",
    "const url = 'http://example.com';",
    "await import('https://example.com/remote.js');",
    "await import('http://example.com/remote.js');",
    "await import('//example.com/remote.js');",
  ]) {
    const problems = lintSource(line, 'src/core/bad.ts');
    assert.ok(problems.length > 0, line + ' should be rejected');
  }
});

test('lintSource: debug statements fail and line numbers are reported', () => {
  const problems = lintSource(`const x = 1;
console.log(x);
debugger;
`, 'src/core/debug.ts');
  assert.equal(problems.length, 2);
  assert.match(problems[0], /^src\/core\/debug\.ts:2: /);
  assert.match(problems[1], /^src\/core\/debug\.ts:3: /);
});
