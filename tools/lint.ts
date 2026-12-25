// Lightweight lint for Meridian: the offline and cleanliness rules that tsc cannot
// check. No dependencies; run with `npm run lint` (syntax and types: npm run typecheck).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SKIP = new Set(['node_modules', 'dist', '.git', 'release', 'out']);

/** Walk a directory and return file paths relative to the repository root. */
function filesIn(dir) {
  const found = [];
  const walk = (abs) => {
    for (const name of readdirSync(abs)) {
      if (SKIP.has(name)) continue;
      const path = join(abs, name);
      if (statSync(path).isDirectory()) walk(path);
      else found.push(relative(ROOT, path).split('\\').join('/'));
    }
  };
  const abs = join(ROOT, dir);
  if (statSync(abs, { throwIfNoEntry: false })?.isDirectory()) walk(abs);
  return found;
}

/** Blank out comments while leaving string literals intact, so comment prose never trips a rule. */
function stripComments(code) {
  let out = '';
  let i = 0;
  let state = 'code';
  while (i < code.length) {
    const c = code[i];
    const next = code[i + 1] || '';
    if (state === 'code') {
      if (c === '/' && next === '/') { state = 'line'; out += '  '; i += 2; continue; }
      if (c === '/' && next === '*') { state = 'block'; out += '  '; i += 2; continue; }
      if (c === "'" || c === '"' || c === '`') { state = c; out += c; i++; continue; }
      out += c; i++; continue;
    }
    if (state === 'line') {
      if (c === '\n') { state = 'code'; out += '\n'; } else out += ' ';
      i++; continue;
    }
    if (state === 'block') {
      if (c === '*' && next === '/') { state = 'code'; out += '  '; i += 2; }
      else { out += c === '\n' ? '\n' : ' '; i++; }
      continue;
    }
    out += c;
    if (c === '\\') { out += next; i += 2; continue; }
    if (c === state) state = 'code';
    i++;
  }
  return out;
}

/** The single allowlisted user-initiated URL, permitted only in this one file. */
const ALLOWED_URL = 'https://github.com/FriendlyUser/meridian';
const ALLOWED_URL_FILE = 'src/platform/RepositoryLink.ts';
const REMOTE_IMPORT = /\bimport\s*\(\s*['"`]\s*(?:https?:)?\/\//i;

// Offline invariants: the app must never reach the network or log debug output.
const RULES: Array<[RegExp, string]> = [
  [/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|importScripts|RTCPeerConnection|WebTransport|RTCDataChannel)\b/, 'no network API (Meridian is 100% offline)'],
  [/\bsendBeacon\b/, 'no network telemetry'],
  [REMOTE_IMPORT, 'no remote dynamic import'],
  [/https?:\/\//, 'no external URL in app code'],
  [/\bconsole\.log\s*\(/, 'use console.warn/error, not console.log'],
  [/\bdebugger\b/, 'no debugger statement'],
];

/** Check one source file's code against the offline rules; returns "file:line: why" problems. */
export function lintSource(code: string, file: string): string[] {
  const problems: string[] = [];
  const clean = stripComments(code);
  const allowed = file === ALLOWED_URL_FILE;
  // Strip only that exact quoted literal in RepositoryLink.ts before applying
  // the rules; any other URL (including this one in any other file) still fails.
  const stripped = allowed
    ? clean.split(`'${ALLOWED_URL}'`).join("''").split(`"${ALLOWED_URL}"`).join('""')
    : clean;
  const lines = clean.split('\n');
  for (const [lineNo, line] of stripped.split('\n').entries()) {
    for (const [re, why] of RULES) if (re.test(line)) problems.push(`${file}:${lineNo + 1}: ${why}`);
    if (allowed && REMOTE_IMPORT.test(lines[lineNo])) problems.push(`${file}:${lineNo + 1}: no remote dynamic import`);
  }
  return problems;
}

/** Run the full repository lint; call only when this script is executed directly. */
export function lintRepo(): string[] {
  const problems: string[] = [];
  const tsFiles = ['src', 'tests', 'tools'].flatMap(filesIn).filter((f) => f.endsWith('.ts'));
  const srcFiles = filesIn('src').filter((f) => f.endsWith('.ts'));
  for (const file of srcFiles) {
    problems.push(...lintSource(readFileSync(join(ROOT, file), 'utf8'), file));
  }

  // The web entry must not load anything from outside the app either.
  for (const file of ['index.html', 'css/style.css']) {
    const code = readFileSync(join(ROOT, file), 'utf8');
    for (const [lineNo, line] of code.split('\n').entries()) {
      // SVG's XML namespace inside the inline favicon is an identifier, not a request.
      const cleaned = line.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '');
      if (/https?:\/\/|\bsrc\s*=\s*['"]\/\//.test(cleaned)) problems.push(`${file}:${lineNo + 1}: no external asset`);
    }
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = lintRepo();
  const tsFiles = ['src', 'tests', 'tools'].flatMap(filesIn).filter((f) => f.endsWith('.ts'));
  if (problems.length) {
    console.error(`Lint failed (${problems.length} issue${problems.length === 1 ? '' : 's'}):`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`Lint ok: ${tsFiles.length} TypeScript files checked, offline rules clean.`);
}
