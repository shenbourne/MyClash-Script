import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { patchSource } from './patch.mjs';
import { verifySource } from '../tests/verify.mjs';
import { publishFiles } from './github-publish.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const upstreamRepo = 'AIsouler/MyClash';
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
  {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'shenb-MyClash-Script',
      ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
    },
  },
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
  publisher: 'github-actions',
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

const result = await publishFiles(files, {
  token: process.env.GITHUB_TOKEN,
  repository: process.env.GITHUB_REPOSITORY ?? 'shenbourne/MyClash-Script',
  expectedHead: process.env.GITHUB_SHA,
});
if (result.noChange) {
  console.log('NO_CHANGE: upstream and generated files are already current; no commit created');
}
console.log(JSON.stringify(result));
