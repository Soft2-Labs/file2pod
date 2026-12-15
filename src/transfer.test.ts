import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalFs } from './fs/local.ts';
import { copy, move } from './transfer.ts';

async function tree() {
  const root = await mkdtemp(join(tmpdir(), 'file2pod-test-'));
  await mkdir(join(root, 'src', 'deep'), { recursive: true });
  await writeFile(join(root, 'src', 'a.txt'), 'hello');
  await writeFile(join(root, 'src', 'deep', 'b.bin'), Buffer.alloc(100_000, 7));
  await symlink('a.txt', join(root, 'src', 'link'));
  await mkdir(join(root, 'dst'));
  return root;
}

test('copy: a directory tree through a tar stream, with progress', async () => {
  const root = await tree();
  const fs = new LocalFs(root);
  let last = { bytes: 0, total: 0 };
  await copy(fs, root, ['src'], fs, join(root, 'dst'), (p) => (last = p));
  assert.equal(await readFile(join(root, 'dst', 'src', 'a.txt'), 'utf8'), 'hello');
  assert.equal((await readFile(join(root, 'dst', 'src', 'deep', 'b.bin'))).length, 100_000);
  const listed = await fs.list(join(root, 'dst', 'src'));
  assert.deepEqual(listed.map((e) => [e.name, e.kind]).sort(), [['a.txt', 'file'], ['deep', 'dir'], ['link', 'link']]);
  assert.ok(last.bytes >= 100_005);
});

test('copy: aborting stops it with "cancelled"', async () => {
  const root = await tree();
  const fs = new LocalFs(root);
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(copy(fs, root, ['src'], fs, join(root, 'dst'), undefined, abort.signal), /cancelled/);
});

test('move: on the same Fs, a rename', async () => {
  const root = await tree();
  const fs = new LocalFs(root);
  await move(fs, join(root, 'src'), ['a.txt'], fs, join(root, 'dst'));
  assert.deepEqual((await fs.list(join(root, 'dst'))).map((e) => e.name), ['a.txt']);
  assert.ok(!(await fs.list(join(root, 'src'))).some((e) => e.name === 'a.txt'));
});
