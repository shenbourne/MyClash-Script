import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { publishFiles } from '../scripts/github-publish.mjs';

const baseSha = '1'.repeat(40);
const nextSha = '2'.repeat(40);
const hash = (text) => createHash('sha256').update(text).digest('hex');

function filesFor(suffix = '') {
  const source = `upstream${suffix}\n`;
  const output = `patched${suffix}\n`;
  return new Map([
    ['upstream/Script.js', source],
    ['Script/Script.js', output],
    ['upstream/version.json', JSON.stringify({
      commit: 'a'.repeat(40),
      source_sha256: hash(source),
      output_sha256: hash(output),
      patch: 'shenb-region-home-v1',
    })],
  ]);
}

function mockApi(existing, options = {}) {
  const calls = [];
  let head = baseSha;
  let stagedFiles = new Map(existing);
  let committedFiles;
  const result = (status, body = {}) => new Response(JSON.stringify(body), { status });
  const fetchImpl = async (url, request) => {
    const location = new URL(url);
    const path = location.pathname.replace('/repos/shenbourne/MyClash-Script', '');
    const method = request.method ?? 'GET';
    const body = request.body ? JSON.parse(request.body) : null;
    calls.push({ method, path, body });
    if (method === 'GET' && path === '/git/ref/heads/main') {
      return result(200, { object: { sha: head } });
    }
    if (method === 'GET' && path.startsWith('/contents/')) {
      const name = path.slice('/contents/'.length);
      const content = location.searchParams.get('ref') === baseSha
        ? existing.get(name)
        : committedFiles?.get(name);
      if (content === undefined) return result(404);
      return result(200, {
        encoding: 'base64',
        content: Buffer.from(options.corruptReadback && head === nextSha ? 'corrupt' : content).toString('base64'),
      });
    }
    if (method === 'GET' && path === `/git/commits/${baseSha}`) {
      return result(200, { tree: { sha: 'base-tree' } });
    }
    if (method === 'POST' && path === '/git/trees') {
      for (const entry of body.tree) stagedFiles.set(entry.path, entry.content);
      return result(201, { sha: 'next-tree' });
    }
    if (method === 'POST' && path === '/git/commits') {
      return result(201, { sha: nextSha });
    }
    if (method === 'PATCH' && path === '/git/refs/heads/main') {
      if (options.conflict) return result(422, { message: 'Update is not a fast forward' });
      head = body.sha;
      committedFiles = new Map(stagedFiles);
      return result(200, { object: { sha: head } });
    }
    throw new Error(`Unexpected request: ${method} ${path}`);
  };
  return {
    calls,
    fetchImpl,
    get head() { return head; },
  };
}

test('unchanged managed files create no Git objects or commit', async () => {
  const files = filesFor();
  const api = mockApi(files);
  const result = await publishFiles(files, { token: 'test-token', fetchImpl: api.fetchImpl });
  assert.deepEqual(result, { noChange: true, commit: baseSha, verified: true });
  assert.ok(api.calls.every((call) => call.method === 'GET'));
});

test('changed files publish atomically, preserve base tree and verify immutable contents', async () => {
  const api = mockApi(filesFor());
  const files = filesFor('-new');
  const result = await publishFiles(files, {
    token: 'test-token',
    expectedHead: baseSha,
    fetchImpl: api.fetchImpl,
  });
  assert.equal(result.published, nextSha);
  assert.equal(result.verified, true);
  const tree = api.calls.find((call) => call.path === '/git/trees').body;
  assert.equal(tree.base_tree, 'base-tree');
  assert.deepEqual(tree.tree.map((entry) => entry.path).sort(), [...files.keys()].sort());
  assert.ok(tree.tree.every((entry) => entry.mode === '100644' && entry.type === 'blob'));
  assert.deepEqual(
    api.calls.find((call) => call.method === 'POST' && call.path === '/git/commits').body.parents,
    [baseSha],
  );
  assert.deepEqual(api.calls.find((call) => call.method === 'PATCH').body, { sha: nextSha, force: false });
  assert.equal(api.head, nextSha);
});

for (const path of ['Script/Script.js', 'upstream/Script.js']) {
  test(`manual modification of ${path} stops before any write`, async () => {
    const existing = filesFor();
    existing.set(path, 'manually changed');
    const api = mockApi(existing);
    await assert.rejects(
      publishFiles(filesFor('-new'), { token: 'test-token', fetchImpl: api.fetchImpl }),
      /manually changed/,
    );
    assert.ok(api.calls.every((call) => call.method === 'GET'));
  });
}

test('incomplete managed state stops before any write', async () => {
  const existing = filesFor();
  existing.delete('upstream/version.json');
  const api = mockApi(existing);
  await assert.rejects(
    publishFiles(filesFor('-new'), { token: 'test-token', fetchImpl: api.fetchImpl }),
    /Incomplete managed files/,
  );
  assert.ok(api.calls.every((call) => call.method === 'GET'));
});

test('stale checkout stops before any write', async () => {
  const api = mockApi(filesFor());
  await assert.rejects(
    publishFiles(filesFor('-new'), {
      token: 'test-token',
      expectedHead: nextSha,
      fetchImpl: api.fetchImpl,
    }),
    /main advanced/,
  );
  assert.equal(api.calls.length, 1);
});

test('a concurrent branch update is never forced', async () => {
  const api = mockApi(filesFor(), { conflict: true });
  await assert.rejects(
    publishFiles(filesFor('-new'), { token: 'test-token', fetchImpl: api.fetchImpl }),
    /GitHub HTTP 422/,
  );
  assert.equal(api.head, baseSha);
  assert.equal(api.calls.find((call) => call.method === 'PATCH').body.force, false);
});

test('remote readback mismatch fails verification', async () => {
  const api = mockApi(filesFor(), { corruptReadback: true });
  await assert.rejects(
    publishFiles(filesFor('-new'), { token: 'test-token', fetchImpl: api.fetchImpl }),
    /Remote mismatch/,
  );
});

test('missing token and unexpected file paths are rejected without network calls', async () => {
  const api = mockApi(filesFor());
  await assert.rejects(
    publishFiles(filesFor(), { fetchImpl: api.fetchImpl }),
    /GITHUB_TOKEN/,
  );
  const unexpected = filesFor();
  unexpected.set('README.md', 'unrelated');
  await assert.rejects(
    publishFiles(unexpected, { token: 'test-token', fetchImpl: api.fetchImpl }),
    /Unexpected managed files/,
  );
  assert.equal(api.calls.length, 0);
});
