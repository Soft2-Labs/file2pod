import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanError, parseList } from './pod.ts';

test('parseList: kinds from the mode bits, links to directories, names with spaces', () => {
  const out = ['- 41ed 4096 1765790000 logs', '- 81a4 6 1765790001 hello world.txt', 'd a1ff 4 1765790002 current', '- a1ff 5 1765790003 dangling', 'garbage'].join('\n');
  assert.deepEqual(parseList(out), [
    { name: 'logs', kind: 'dir', size: 4096, mtime: 1765790000000, mode: 0o755 },
    { name: 'hello world.txt', kind: 'file', size: 6, mtime: 1765790001000, mode: 0o644 },
    { name: 'current', kind: 'link', size: 4, mtime: 1765790002000, mode: 0o777, dirLink: true },
    { name: 'dangling', kind: 'link', size: 5, mtime: 1765790003000, mode: 0o777 },
  ]);
});

test('cleanError: the last line, without shell noise or the helper root', () => {
  assert.equal(cleanError("sh: cd: line 0: can't cd to /nope: No such file or directory\n", ''), 'No such file or directory: /nope');
  assert.equal(cleanError('file2pod: 1: cd: can\'t cd to /nope\n', ''), "can't open the directory: /nope");
  assert.equal(cleanError("rm: can't remove '/proc/1/root/etc/x': Permission denied", '/proc/1/root'), "rm: can't remove '/etc/x': Permission denied");
});
