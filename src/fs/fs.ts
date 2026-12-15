import type { Readable } from 'node:stream';

/** One entry of a directory listing. */
export interface Entry {
  name: string;
  kind: 'dir' | 'file' | 'link' | 'other';
  size: number;
  /** Last modified, in milliseconds since the epoch. */
  mtime: number;
  /** Permission bits, e.g. 0o644. */
  mode: number;
  /** A symbolic link to a directory: enter opens it. */
  dirLink?: boolean;
}

/**
 * A place files live in: the local disk, or a container of a pod. Copies between any two go through a
 * tar stream: `pack` on one side, `unpack` on the other, so pod-to-pod copies never touch the disk.
 */
export interface Fs {
  /** For titles and messages: "local", "pod shop/api-7d9f · app". */
  readonly label: string;
  /** The same files as another Fs (same pod and container, or both local): moves can rename instead of copying. */
  readonly id: string;
  /** The directory a panel opens first. */
  readonly home: string;
  join(dir: string, name: string): string;
  /** The parent of a directory; itself for the root. */
  parent(dir: string): string;
  list(dir: string): Promise<Entry[]>;
  /** Bytes in the entries, directories counted in full (for progress). */
  size(dir: string, names: string[]): Promise<number>;
  /** A tar stream of the entries; it errors if they can't be read. */
  pack(dir: string, names: string[]): Readable;
  /** Unpack a tar stream into the directory; resolves when every file is written. */
  unpack(dir: string, tar: Readable): Promise<void>;
  mkdir(path: string): Promise<void>;
  remove(dir: string, names: string[]): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  /** Leave nothing behind (a pod's helper container exits). */
  close(): Promise<void>;
}
