import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { patchSource } from './patch.mjs';
import { verifySource } from '../tests/verify.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const upstreamRepo = 'AIsouler/MyClash';
const apiBase = 'https://git.shenb.net/api/v1';
const targetRepo = 'shenbourne/MyClash-Script';
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

async function request(url, options = {}) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(45000) });
      if (response.ok || response.status === 404) return response;
      if (response.status < 500 && response.status !== 429) {
        throw Object.assign(new Error(`HTTP ${response.status}: ${new URL(url).pathname}`), { permanent: true });
      }
      throw new Error(`HTTP ${response.status}: ${new URL(url).pathname}`);
    } catch (error) {
      if (error.permanent || attempt === 3) throw error;
      await new Promise((done) => setTimeout(done, 1000 * 2 ** attempt));
    }
  }
}

async function getText(url) {
  const response = await request(url);
  assert.ok(response.ok, `Upstream unavailable: ${new URL(url).pathname}`);
  return response.text();
}

const commitsResponse = await request(
  `https://api.github.com/repos/${upstreamRepo}/commits?path=Script%2FScript.js&per_page=1`,
  { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'shenb-MyClash-Script' } },
);
assert.ok(commitsResponse.ok, 'Cannot resolve upstream commit');
const [upstreamCommit] = await commitsResponse.json();
assert.match(upstreamCommit.sha, /^[0-9a-f]{40}$/);
const commit = upstreamCommit.sha;
let sourceUrl = `https://cdn.jsdelivr.net/gh/${upstreamRepo}@${commit}/Script/Script.js`;
let upstream;
try {
  upstream = await getText(sourceUrl);
} catch {
  sourceUrl = `https://raw.githubusercontent.com/${upstreamRepo}/${commit}/Script/Script.js`;
  upstream = await getText(sourceUrl);
}
const patched = patchSource(upstream);
assert.equal(patchSource(patched), patched, 'Patch is not idempotent');
const verification = verifySource(patched, upstream);
const metadata = `${JSON.stringify({
  repository: upstreamRepo,
  commit,
  path: 'Script/Script.js',
  source_sha256: sha256(upstream),
  output_sha256: sha256(patched),
  patch: 'shenb-region-home-v1',
}, null, 2)}\n`;
const files = new Map([
  ['upstream/Script.js', upstream],
  ['Script/Script.js', patched],
  ['upstream/version.json', metadata],
]);
for (const [path, content] of files) {
  await mkdir(resolve(root, path, '..'), { recursive: true });
  await writeFile(resolve(root, path), content);
}
console.log(JSON.stringify({ upstream: commit, sourceUrl, verification }));
if (!process.argv.includes('--publish')) process.exit(0);

const token = process.env.GITEA_TOKEN;
assert.ok(token, 'GITEA_TOKEN is required to publish');
const headers = { Authorization: `token ${token}`, 'Content-Type': 'application/json' };
const operations = [];
const existingFiles = new Map();
for (const [path, content] of files) {
  const response = await request(`${apiBase}/repos/${targetRepo}/contents/${path}?ref=main`, { headers });
  if (response.status === 404) {
    operations.push({ operation: 'create', path, content: Buffer.from(content).toString('base64') });
    continue;
  }
  const existing = await response.json();
  assert.equal(existing.encoding, 'base64', `Unexpected encoding: ${path}`);
  const previous = Buffer.from(existing.content.replace(/\s/g, ''), 'base64').toString('utf8');
  existingFiles.set(path, previous);
  if (previous !== content) {
    operations.push({ operation: 'update', path, sha: existing.sha, content: Buffer.from(content).toString('base64') });
  }
}
if (existingFiles.size !== 0) {
  assert.equal(existingFiles.size, files.size, 'Incomplete managed files; refusing to overwrite');
  const previousMetadata = JSON.parse(existingFiles.get('upstream/version.json'));
  assert.equal(previousMetadata.patch, 'shenb-region-home-v1', 'Unmanaged metadata; refusing to overwrite');
  assert.equal(sha256(existingFiles.get('Script/Script.js')), previousMetadata.output_sha256,
    'Output was manually changed; refusing to overwrite');
  assert.equal(sha256(existingFiles.get('upstream/Script.js')), previousMetadata.source_sha256,
    'Stored upstream was manually changed; refusing to overwrite');
}
if (operations.length === 0) {
  console.log('NO_CHANGE: upstream and generated files are already current; no commit created');
  process.exit(0);
}
const published = await request(`${apiBase}/repos/${targetRepo}/contents`, {
  method: 'POST',
  headers,
  body: JSON.stringify({
    branch: 'main',
    message: `chore: sync MyClash ${commit.slice(0, 12)} [skip ci]`,
    files: operations,
  }),
});
assert.ok(published.ok, 'Publish rejected');
const result = await published.json();
for (const [path, content] of files) {
  const response = await request(`${apiBase}/repos/${targetRepo}/contents/${path}?ref=main`, { headers });
  assert.ok(response.ok, `Cannot verify published file: ${path}`);
  const remote = await response.json();
  assert.equal(Buffer.from(remote.content.replace(/\s/g, ''), 'base64').toString('utf8'), content, `Remote mismatch: ${path}`);
}
console.log(JSON.stringify({ published: result.commit?.sha, changed: operations.map((operation) => operation.path), verified: true }));
