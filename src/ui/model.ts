import type { Entry, Fs } from '../fs/fs.ts';

/** A place a panel can show: how to open it, and what to call it meanwhile. */
export interface Place {
  label: string;
  /** More about it, for the open dialog: a pod's status. */
  detail?: string;
  open: (progress: (text: string) => void) => Promise<Fs>;
}

/** One side of the screen: a directory of a place (local or a pod), and where the cursor is. */
export interface PanelState {
  fs?: Fs;
  /** Shown while the place opens (e.g. "adding a helper container"), or why it failed. */
  status?: { text: string; error?: boolean };
  dir: string;
  /** The directory's entries, sorted; ".." first unless at the root. */
  rows: Entry[];
  cursor: number;
  /** Names of the selected entries. */
  selected: Set<string>;
  loading: boolean;
  error?: string;
}

export const UP: Entry = { name: '..', kind: 'dir', size: 0, mtime: 0, mode: 0 };

export const emptyPanel = (): PanelState => ({ dir: '', rows: [], cursor: 0, selected: new Set(), loading: true });

export const isDir = (e: Entry) => e.kind === 'dir' || !!e.dirLink;

/** Directories first, then files, each by name; hidden entries (".name") only when asked. */
export function sortRows(entries: Entry[], atRoot: boolean, hidden: boolean): Entry[] {
  const shown = hidden ? entries : entries.filter((e) => !e.name.startsWith('.'));
  const sorted = [...shown].sort((a, b) => Number(isDir(b)) - Number(isDir(a)) || a.name.localeCompare(b.name));
  return atRoot ? sorted : [UP, ...sorted];
}

/** The entries an operation applies to: the selected ones, else the one under the cursor (never ".."). */
export function targets(p: PanelState): string[] {
  if (p.selected.size) return p.rows.filter((r) => p.selected.has(r.name)).map((r) => r.name);
  const row = p.rows[p.cursor];
  return row && row !== UP ? [row.name] : [];
}

/** The first row shown so the cursor stays in view, kept near the middle once the list scrolls. */
export function scrollTop(cursor: number, count: number, height: number): number {
  if (count <= height) return 0;
  return Math.max(0, Math.min(cursor - Math.floor(height / 2), count - height));
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}`;
  const units = ['K', 'M', 'G', 'T'];
  let n = bytes / 1024;
  let unit = 0;
  while (n >= 1024 && unit < units.length - 1) {
    n /= 1024;
    unit++;
  }
  return `${n < 10 ? n.toFixed(1) : Math.round(n)}${units[unit]}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Like ls: "Dec 14 10:02" this year, "Dec 14  2025" before. */
export function formatTime(ms: number, now = new Date()): string {
  if (!ms) return '';
  const d = new Date(ms);
  const day = `${MONTHS[d.getMonth()]} ${String(d.getDate()).padStart(2)}`;
  if (d.getFullYear() !== now.getFullYear()) return `${day}  ${d.getFullYear()}`;
  return `${day} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Midnight Commander's marks before a name: / directory, ~ link to a directory, @ link, * executable. */
export function mark(e: Entry): string {
  if (e === UP) return '/';
  if (e.kind === 'dir') return '/';
  if (e.dirLink) return '~';
  if (e.kind === 'link') return '@';
  if (e.kind === 'file' && e.mode & 0o111) return '*';
  if (e.kind === 'other') return '=';
  return ' ';
}

export function permissions(e: Entry): string {
  const type = e.kind === 'dir' ? 'd' : e.kind === 'link' ? 'l' : e.kind === 'other' ? '?' : '-';
  const bits = 'rwxrwxrwx'.split('').map((c, i) => (e.mode & (1 << (8 - i)) ? c : '-'));
  return type + bits.join('');
}

/** A name in a column of `width`: cut in the middle with ~ (keeping the extension) when too long. */
export function fitName(name: string, width: number): string {
  if (name.length <= width) return name.padEnd(width);
  if (width < 4) return name.slice(0, width);
  const tail = Math.floor((width - 1) / 2);
  return `${name.slice(0, width - 1 - tail)}~${name.slice(name.length - tail)}`;
}

/** A path for a title, with the home directory as ~ for local paths, cut from the left to fit. */
export function fitPath(path: string, width: number, home?: string): string {
  const short = home && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path;
  return short.length <= width ? short : `…${short.slice(short.length - width + 1)}`;
}
