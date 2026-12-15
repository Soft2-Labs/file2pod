import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import type { Fs } from './fs/fs.ts';
import { LocalFs } from './fs/local.ts';

/** How far a copy is: bytes of the archive sent so far, of about `total` (0 while unknown). */
export interface Progress {
  bytes: number;
  total: number;
}

/**
 * Copy entries of one directory into another, on the same or any other Fs: a tar stream from one
 * side to the other, counted on the way. Aborting `signal` stops it.
 */
export async function copy(from: Fs, fromDir: string, names: string[], to: Fs, toDir: string, onProgress: (p: Progress) => void = () => {}, signal?: AbortSignal): Promise<void> {
  const progress: Progress = { bytes: 0, total: 0 };
  void from.size(fromDir, names).then(
    (total) => ((progress.total = total), onProgress({ ...progress })),
    () => {},
  );
  const tar = from.pack(fromDir, names);
  const counter = new Transform({
    transform(chunk: Buffer, _enc, done) {
      progress.bytes += chunk.length;
      onProgress({ ...progress });
      done(null, chunk);
    },
  });
  const fail = (err: Error) => counter.destroy(err);
  tar.on('error', fail);
  const abort = () => {
    const err = new Error('cancelled');
    tar.destroy(err);
    counter.destroy(err);
  };
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    await to.unpack(toDir, tar.pipe(counter));
  } catch (err) {
    throw signal?.aborted ? new Error('cancelled') : err;
  } finally {
    signal?.removeEventListener('abort', abort);
  }
}

/** Move entries: a rename when both sides are the same files, otherwise a copy and then a delete. */
export async function move(from: Fs, fromDir: string, names: string[], to: Fs, toDir: string, onProgress?: (p: Progress) => void, signal?: AbortSignal): Promise<void> {
  if (from.id === to.id) {
    for (const name of names) await from.rename(from.join(fromDir, name), to.join(toDir, name));
    return;
  }
  await copy(from, fromDir, names, to, toDir, onProgress, signal);
  await from.remove(fromDir, names);
}

/** A file as a local path, for a viewer or an editor; `done` cleans up (and uploads it back with `save`). */
export async function localCopy(fs: Fs, dir: string, name: string, signal?: AbortSignal) {
  if (fs instanceof LocalFs) {
    const path = join(dir, name);
    return { path, changed: async () => false, done: async () => {} };
  }
  const tmp = await mkdtemp(join(tmpdir(), 'file2pod-'));
  const local = new LocalFs(tmp);
  await copy(fs, dir, [name], local, tmp, undefined, signal);
  const path = join(tmp, name);
  const before = (await stat(path)).mtimeMs;
  return {
    path,
    /** The file was saved since it was fetched. */
    changed: async () => (await stat(path).catch(() => undefined))?.mtimeMs !== before,
    /** Upload the file back where it came from. */
    save: () => copy(local, tmp, [name], fs, dir),
    done: () => rm(tmp, { recursive: true, force: true }),
  };
}
