import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const managedPaths = ['upstream/Script.js', 'Script/Script.js', 'upstream/version.json'];
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

export async function publishFiles(files, {
  token,
  repository = 'shenbourne/MyClash-Script',
  expectedHead,
  fetchImpl = fetch,
}) {
  assert.ok(token, 'GITHUB_TOKEN is required to publish');
  assert.match(repository, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
  assert.deepEqual([...files.keys()].sort(), [...managedPaths].sort(), 'Unexpected managed files');
  const endpoint = `https://api.github.com/repos/${repository}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2026-03-10',
    'User-Agent': 'shenb-MyClash-Script',
  };
  async function api(path, options = {}) {
    const response = await fetchImpl(`${endpoint}${path}`, {
      ...options,
      headers,
      signal: AbortSignal.timeout(45000),
    });
    if (response.status === 404 && options.method === undefined) return null;
    assert.ok(response.ok, `GitHub HTTP ${response.status}: ${path.split('?')[0]}`);
    return response.json();
  }
  async function readContent(path, commit) {
    const file = await api(`/contents/${path}?ref=${commit}`);
    if (file === null) return null;
    assert.equal(file.encoding, 'base64', `Unexpected encoding: ${path}`);
    return Buffer.from(file.content.replace(/\s/g, ''), 'base64').toString('utf8');
  }

  const reference = await api('/git/ref/heads/main');
  assert.ok(reference, 'Target main branch does not exist');
  const baseSha = reference.object.sha;
  if (expectedHead) {
    assert.equal(baseSha, expectedHead, 'main advanced after checkout; refusing stale publication');
  }
  const existingFiles = new Map();
  for (const path of managedPaths) {
    const previous = await readContent(path, baseSha);
    if (previous !== null) existingFiles.set(path, previous);
  }
  assert.equal(existingFiles.size, files.size, 'Incomplete managed files; refusing to overwrite');
  const previousMetadata = JSON.parse(existingFiles.get('upstream/version.json'));
  assert.equal(previousMetadata.patch, 'shenb-region-home-v1', 'Unmanaged metadata; refusing to overwrite');
  assert.equal(sha256(existingFiles.get('Script/Script.js')), previousMetadata.output_sha256,
    'Output was manually changed; refusing to overwrite');
  assert.equal(sha256(existingFiles.get('upstream/Script.js')), previousMetadata.source_sha256,
    'Stored upstream was manually changed; refusing to overwrite');
  const changedPaths = managedPaths.filter((path) => existingFiles.get(path) !== files.get(path));
  if (changedPaths.length === 0) return { noChange: true, commit: baseSha, verified: true };

  const baseCommit = await api(`/git/commits/${baseSha}`);
  const tree = await api('/git/trees', {
    method: 'POST',
    body: JSON.stringify({
      base_tree: baseCommit.tree.sha,
      tree: changedPaths.map((path) => ({
        path,
        mode: '100644',
        type: 'blob',
        content: files.get(path),
      })),
    }),
  });
  const metadata = JSON.parse(files.get('upstream/version.json'));
  const commit = await api('/git/commits', {
    method: 'POST',
    body: JSON.stringify({
      message: `chore: sync MyClash ${metadata.commit.slice(0, 12)} [skip ci]`,
      tree: tree.sha,
      parents: [baseSha],
    }),
  });
  await api('/git/refs/heads/main', {
    method: 'PATCH',
    body: JSON.stringify({ sha: commit.sha, force: false }),
  });
  for (const [path, content] of files) {
    assert.equal(await readContent(path, commit.sha), content, `Remote mismatch: ${path}`);
  }
  const publishedRef = await api('/git/ref/heads/main');
  assert.equal(publishedRef.object.sha, commit.sha, 'main changed during publication verification');
  return { published: commit.sha, changed: changedPaths, verified: true };
}
