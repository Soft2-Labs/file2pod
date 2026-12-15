import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Entry } from '../fs/fs.ts';
import { type PanelState, UP, fitName, fitPath, formatSize, formatTime, mark, permissions, scrollTop, sortRows, targets } from './model.ts';

const e = (name: string, kind: Entry['kind'] = 'file', extra: Partial<Entry> = {}): Entry => ({ name, kind, size: 1, mtime: 0, mode: 0o644, ...extra });

test('sortRows: .. first, directories before files, hidden ones on request', () => {
  const rows = sortRows([e('b.txt'), e('.env'), e('src', 'dir'), e('a.txt'), e('cur', 'link', { dirLink: true })], false, false);
  assert.deepEqual(rows.map((r) => r.name), ['..', 'cur', 'src', 'a.txt', 'b.txt']);
  assert.deepEqual(sortRows([e('.env')], true, true).map((r) => r.name), ['.env']);
});

test('targets: the selection, else the row under the cursor, never ..', () => {
  const p: PanelState = { dir: '/', rows: [UP, e('a'), e('b')], cursor: 0, selected: new Set(), loading: false };
  assert.deepEqual(targets(p), []);
  assert.deepEqual(targets({ ...p, cursor: 2 }), ['b']);
  assert.deepEqual(targets({ ...p, selected: new Set(['b', 'a']) }), ['a', 'b']);
});

test('scrollTop keeps the cursor in view, near the middle', () => {
  assert.equal(scrollTop(3, 5, 10), 0);
  assert.equal(scrollTop(50, 100, 10), 45);
  assert.equal(scrollTop(99, 100, 10), 90);
});

test('formatting: sizes, times, marks, permissions, names and paths', () => {
  assert.deepEqual([0, 1023, 1536, 10 * 1024, 5 * 1024 ** 3].map(formatSize), ['0', '1023', '1.5K', '10K', '5.0G']);
  const now = new Date(2026, 11, 15, 12, 0);
  assert.equal(formatTime(new Date(2026, 11, 14, 9, 5).getTime(), now), 'Dec 14 09:05');
  assert.equal(formatTime(new Date(2025, 0, 2).getTime(), now), 'Jan  2  2025');
  assert.deepEqual([UP, e('d', 'dir'), e('l', 'link', { dirLink: true }), e('l', 'link'), e('x', 'file', { mode: 0o755 }), e('f')].map(mark), ['/', '/', '~', '@', '*', ' ']);
  assert.equal(permissions(e('x', 'file', { mode: 0o754 })), '-rwxr-xr--');
  assert.equal(fitName('a-very-long-name.yaml', 12), 'a-very~.yaml');
  assert.equal(fitName('ok', 4), 'ok  ');
  assert.equal(fitPath('/home/me/src/app', 40, '/home/me'), '~/src/app');
  assert.equal(fitPath('/var/lib/data/deep', 10), '…data/deep');
});
