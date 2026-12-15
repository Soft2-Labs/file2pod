import { lstat, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { create, extract } from 'tar';
import type { Entry, Fs } from './fs.ts';

/** The files of this computer. */
export class LocalFs implements Fs {
  readonly label = 'local';
  readonly id = 'local';
  readonly home: string;

  constructor(home = process.cwd()) {
    this.home = resolve(home);
  }

  join(dir: string, name: string): string {
    return join(dir, name);
  }

  parent(dir: string): string {
    return dirname(dir);
  }

  async list(dir: string): Promise<Entry[]> {
    const names = await readdir(dir);
    const entries = await Promise.all(
      names.map(async (name): Promise<Entry | undefined> => {
        const path = join(dir, name);
        const st = await lstat(path).catch(() => undefined);
        if (!st) return undefined;
        const kind = st.isDirectory() ? 'dir' : st.isFile() ? 'file' : st.isSymbolicLink() ? 'link' : 'other';
        const dirLink = kind === 'link' && (await stat(path).then((t) => t.isDirectory(), () => false));
        return { name, kind, size: st.size, mtime: st.mtimeMs, mode: st.mode & 0o7777, ...(dirLink ? { dirLink } : {}) };
      }),
    );
    return entries.filter((e) => e !== undefined);
  }

  async size(dir: string, names: string[]): Promise<number> {
    const walk = async (path: string): Promise<number> => {
      const st = await lstat(path).catch(() => undefined);
      if (!st?.isDirectory()) return st?.size ?? 0;
      const children = await readdir(path).catch(() => []);
      return (await Promise.all(children.map((c) => walk(join(path, c))))).reduce((a, b) => a + b, 0);
    };
    return (await Promise.all(names.map((n) => walk(join(dir, n))))).reduce((a, b) => a + b, 0);
  }

  pack(dir: string, names: string[]): Readable {
    // portable: no local user and group names or other host details in the archive.
    return Readable.fromWeb(create({ cwd: dir, portable: true }, names) as WebReadableStream<Uint8Array>);
  }

  async unpack(dir: string, tar: Readable): Promise<void> {
    await extract({ cwd: dir, input: tar, preserveOwner: false });
  }

  async mkdir(path: string): Promise<void> {
    await mkdir(path, { recursive: true });
  }

  async remove(dir: string, names: string[]): Promise<void> {
    for (const name of names) await rm(join(dir, name), { recursive: true, force: true });
  }

  rename(from: string, to: string): Promise<void> {
    return rename(from, to);
  }

  async close(): Promise<void> {}
}
