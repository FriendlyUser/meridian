#!/usr/bin/env node
// Upload a signed Android App Bundle to Google Play through the Play Developer API.
// No dependencies: RS256 service-account JWT + OAuth2 + the edits API using Node's
// built-in crypto and fetch. Nothing here runs in the app itself.
//
// Usage:
//   PLAY_SERVICE_ACCOUNT_JSON='{...}' node tools/android/publish-play.ts \
//     release/android/meridian-1.1.0-26122422.aab 26122422 internal [--rollout 0.1]
//
// Or use --service-account-file <path> instead of the env var (works locally with
// the JSON key kept outside the repository). --dry-run validates inputs offline.

import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';

const PACKAGE = 'io.github.friendlyuser.meridian';
const API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE}`;
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const TRACKS = new Set(['internal', 'alpha', 'beta', 'production']);

function usage(): never {
  console.error('Usage: publish-play.ts <signed.aab> <versionCode> [track] [--service-account-file <json>] [--rollout <0..1>] [--dry-run]');
  process.exit(2);
}

const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) usage();
const dryRun = argv.includes('--dry-run');
const args = argv.filter((a) => a !== '--dry-run');
let serviceFile = process.env.PLAY_SERVICE_ACCOUNT_FILE || process.env.GOOGLE_APPLICATION_CREDENTIALS || '';
let rollout = 1;
const positional: string[] = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--service-account-file') serviceFile = args[++i] || usage();
  else if (args[i] === '--rollout') rollout = Number(args[++i] || usage());
  else positional.push(args[i]);
}
const [aabPath, codeText, track = 'internal'] = positional;
if (!aabPath || !codeText || !/^\d+$/.test(codeText)) usage();
if (!TRACKS.has(track)) { console.error(`Unknown track "${track}". Use one of ${[...TRACKS].join(', ')}.`); process.exit(2); }
if (!Number.isFinite(rollout) || rollout <= 0 || rollout > 1) { console.error('--rollout must be between 0 and 1.'); process.exit(2); }
const versionCode = Number(codeText);

let key: { client_email?: string; private_key?: string; token_uri?: string };
if (serviceFile) key = JSON.parse(readFileSync(serviceFile, 'utf8'));
else if (process.env.PLAY_SERVICE_ACCOUNT_JSON) key = JSON.parse(process.env.PLAY_SERVICE_ACCOUNT_JSON);
else {
  console.error('Set PLAY_SERVICE_ACCOUNT_JSON, --service-account-file <json>, or GOOGLE_APPLICATION_CREDENTIALS.');
  process.exit(2);
}
if (!key.client_email || !key.private_key) {
  console.error('The service account JSON needs client_email and private_key.');
  process.exit(2);
}

if (dryRun) {
  console.log(`Dry run: would upload ${aabPath} (versionCode ${versionCode}) to ${PACKAGE} on the "${track}" track${rollout < 1 ? ` at ${Math.round(rollout * 100)}% rollout` : ''} as ${key.client_email}.`);
  process.exit(0);
}

const aab = readFileSync(aabPath);
if (aab.length < 1024) { console.error(`${aabPath} is too small to be an App Bundle.`); process.exit(1); }

const b64url = (v: string | Buffer): string => Buffer.from(v).toString('base64url');
function jwt(): string {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: key.client_email,
    scope: SCOPE,
    aud: key.token_uri || TOKEN_URL,
    iat: now,
    exp: now + 3600,
  }));
  const sig = createSign('RSA-SHA256').update(`${header}.${claims}`).sign(key.private_key as string);
  return `${header}.${claims}.${b64url(sig)}`;
}

async function request(url: string, init: RequestInit, token?: string): Promise<any> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers || {}),
    },
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${body.slice(0, 800)}`);
  return body ? JSON.parse(body) : {};
}

async function main(): Promise<void> {
  const tokenRes = await request(key.token_uri || TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt() }),
  });
  const token = tokenRes.access_token;
  if (!token) throw new Error('Google did not return an access token. Check the service account key and Play API access.');

  const edit = await request(`${API}/edits`, { method: 'POST' }, token);
  const editId = edit.id as string;
  try {
    // Simple media upload uses the /upload/... path with raw AAB bytes (per the
    // androidpublisher v3 discovery document), not the JSON/REST path.
    const bundle = await request(`https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${PACKAGE}/edits/${editId}/bundles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: new Uint8Array(aab),
    }, token);
    const uploadedCode = Number(bundle.versionCode || versionCode);
    const release: Record<string, any> = { versionCodes: [String(uploadedCode)], status: rollout < 1 ? 'inProgress' : 'completed' };
    if (rollout < 1) release.userFraction = rollout;
    await request(`${API}/edits/${editId}/tracks/${track}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ releases: [release] }),
    }, token);
    await request(`${API}/edits/${editId}:commit`, { method: 'POST' }, token);
    console.log(`Published ${aabPath} (versionCode ${uploadedCode}) to ${PACKAGE} on "${track}"${rollout < 1 ? ` at ${Math.round(rollout * 100)}%` : ''}.`);
    console.log(`Play Console: https://play.google.com/console/u/0/developers/app/${PACKAGE}/app-bundles`);
  } catch (e) {
    // Abandon the edit so no partial state is left in Play Console.
    await request(`${API}/edits/${editId}`, { method: 'DELETE' }, token).catch(() => {});
    throw e;
  }
}

main().catch((e) => {
  console.error(`Play upload failed: ${e?.message || e}`);
  process.exit(1);
});