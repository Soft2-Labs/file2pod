import { posix } from 'node:path';
import { PassThrough, type Readable, Writable } from 'node:stream';
import { Exec, type V1Status } from '@kubernetes/client-node';
import type { Kube } from 'k2ools-commons';
import type { Entry, Fs } from './fs.ts';

/** A container of a pod. */
export interface PodRef {
  namespace: string;
  pod: string;
  container: string;
}

/** The exit code in an exec's final status: 0 on success, the command's code, or -1 if there is none. */
export function exitCode(status: V1Status): number {
  if (status.status === 'Success') return 0;
  const code = status.details?.causes?.find((c) => c.reason === 'ExitCode')?.message;
  return code === undefined ? -1 : Number(code);
}

export interface Exited {
  code: number;
  /** The command's error output, or the server's message when it couldn't run. */
  stderr: string;
}

/**
 * Run `argv` in a container. stdout goes to `stdout` (which is never ended here); `stdin` is sent and
 * then closed if the server can close it (stream protocol v5), otherwise left open: tar stops reading at
 * the end of its archive anyway.
 */
export function exec(kube: Kube, ref: PodRef, argv: string[], io: { stdin?: Readable; stdout?: Writable } = {}): Promise<Exited> {
  let stderr = '';
  const sink = (write: (chunk: Buffer) => void) =>
    new Writable({
      write(chunk: Buffer, _enc, done) {
        write(chunk);
        done();
      },
      final: (done) => done(),
    });
  const out = sink((chunk) => io.stdout?.write(chunk));
  const err = sink((chunk) => (stderr = (stderr + chunk.toString('utf8')).slice(-4000)));
  // Ends only if the protocol can say so; see above.
  const stdin = io.stdin ? new PassThrough() : null;
  return new Promise<Exited>((resolve, reject) => {
    let status: V1Status | undefined;
    new Exec(kube.kc)
      .exec(ref.namespace, ref.pod, ref.container, argv, out, err, stdin, false, (s) => (status = s))
      .then((ws) => {
        if (io.stdin && stdin) {
          io.stdin.on('data', (chunk: Buffer) => stdin.write(chunk));
          io.stdin.on('end', () => ws.protocol === 'v5.channel.k8s.io' && stdin.end());
          io.stdin.on('error', (e) => ws.close(1000, String(e).slice(0, 100)));
        }
        ws.on('close', () => {
          stdin?.destroy();
          if (!status) return resolve({ code: -1, stderr: stderr || 'the connection to the pod closed' });
          const code = exitCode(status);
          resolve({ code, stderr: stderr || (code === -1 ? (status.message ?? '') : '') });
        });
      })
      .catch(reject);
  });
}

/**
 * Shell scripts run with `sh -c <script> file2pod <root> <args…>`: arguments never need quoting. `root`
 * is prepended to every path: empty in the container itself, /proc/1/root from the helper container.
 */
const SCRIPTS = {
  // One line per entry: "<d if a link to a directory, else -> <mode in hex> <size> <mtime> <name>".
  list: `cd -- "$1$2" || exit 3
for f in .* *; do
  case $f in .|..) continue ;; esac
  [ -e "$f" ] || [ -L "$f" ] || continue
  d=-; [ -L "$f" ] && [ -d "$f" ] && d=d
  stat -c "$d %f %s %Y %n" -- "$f" || true
done`,
  size: `cd -- "$1$2" || exit 3; shift 2; du -sk -- "$@" | { s=0; while read -r n _; do s=$((s + n)); done; echo "$s"; }`,
  pack: `cd -- "$1$2" || exit 3; shift 2; exec tar -cf - -- "$@"`,
  // -o: files belong to whoever runs tar, not to the user who owned them where they came from.
  unpack: `cd -- "$1$2" || exit 3; exec tar -xof -`,
  mkdir: `mkdir -p -- "$1$2"`,
  remove: `cd -- "$1$2" || exit 3; shift 2; rm -rf -- "$@"`,
  rename: `mv -- "$1$2" "$1$3"`,
  // The commands the scripts need, for telling whether the container can run them; prints what is missing.
  probe: `for c in tar stat du mkdir rm mv; do command -v "$c" >/dev/null 2>&1 || echo "$c"; done; pwd`,
};

const S_IFMT = 0o170000;
const KINDS: Record<number, Entry['kind']> = { 0o040000: 'dir', 0o100000: 'file', 0o120000: 'link' };

/** Entries from the list script's output. */
export function parseList(text: string): Entry[] {
  return text.split('\n').flatMap((line) => {
    const m = /^([d-]) ([0-9a-f]+) (\d+) (\d+) (.+)$/.exec(line);
    if (!m) return [];
    const raw = parseInt(m[2]!, 16);
    const entry: Entry = { name: m[5]!, kind: KINDS[raw & S_IFMT] ?? 'other', size: Number(m[3]), mtime: Number(m[4]) * 1000, mode: raw & 0o7777 };
    return [m[1] === 'd' ? { ...entry, dirLink: true } : entry];
  });
}

/** The files of a container, through commands run in it (or in a helper container next to it, at `root`). */
export class PodFs implements Fs {
  readonly label: string;
  readonly id: string;
  readonly home: string;
  /** The container whose files these are. */
  readonly target: PodRef;
  private kube: Kube;
  /** Where the commands run: the container itself, or the helper container. */
  private runner: PodRef;
  private root: string;
  private onClose: () => Promise<void>;

  constructor(kube: Kube, target: PodRef, opts: { runner?: PodRef; root?: string; home?: string; onClose?: () => Promise<void> } = {}) {
    this.kube = kube;
    this.target = target;
    this.label = `pod ${target.namespace}/${target.pod} · ${target.container}`;
    this.id = `${target.namespace}/${target.pod}/${target.container}`;
    this.runner = opts.runner ?? target;
    this.root = opts.root ?? '';
    this.home = opts.home ?? '/';
    this.onClose = opts.onClose ?? (async () => {});
  }

  join(dir: string, name: string): string {
    return posix.join(dir, name);
  }

  parent(dir: string): string {
    return posix.dirname(dir);
  }

  /** Run a script, collecting its output; it fails with the script's error output. */
  private async run(script: keyof typeof SCRIPTS, args: string[], io: { stdin?: Readable; stdout?: Writable } = {}): Promise<string> {
    let text = '';
    const stdout = io.stdout ?? new Writable({ write: (chunk: Buffer, _e, done) => ((text += chunk.toString('utf8')), done()) });
    const { code, stderr } = await exec(this.kube, this.runner, ['sh', '-c', SCRIPTS[script], 'file2pod', this.root, ...args], { stdin: io.stdin, stdout });
    if (code !== 0) throw new Error(cleanError(stderr, this.root) || `${script} failed (exit ${code})`);
    return text;
  }

  async list(dir: string): Promise<Entry[]> {
    return parseList(await this.run('list', [dir]));
  }

  async size(dir: string, names: string[]): Promise<number> {
    return Number(await this.run('size', [dir, ...names]).catch(() => '0')) * 1024;
  }

  pack(dir: string, names: string[]): Readable {
    const out = new PassThrough();
    this.run('pack', [dir, ...names], { stdout: out }).then(
      () => out.end(),
      (err) => out.destroy(err),
    );
    return out;
  }

  async unpack(dir: string, tar: Readable): Promise<void> {
    let failed: Error | undefined;
    tar.on('error', (err) => (failed = err));
    await this.run('unpack', [dir], { stdin: tar });
    if (failed) throw failed;
  }

  async mkdir(path: string): Promise<void> {
    await this.run('mkdir', [path]);
  }

  async remove(dir: string, names: string[]): Promise<void> {
    await this.run('remove', [dir, ...names]);
  }

  async rename(from: string, to: string): Promise<void> {
    await this.run('rename', [from, to]);
  }

  close(): Promise<void> {
    return this.onClose();
  }

  /** What the container lacks to run the scripts (empty: it has it all), and its working directory. */
  static async probe(kube: Kube, ref: PodRef): Promise<{ missing: string[]; cwd: string }> {
    let text = '';
    const stdout = new Writable({ write: (chunk: Buffer, _e, done) => ((text += chunk.toString('utf8')), done()) });
    const { code, stderr } = await exec(kube, ref, ['sh', '-c', SCRIPTS.probe], { stdout });
    if (code !== 0) return { missing: [/not found|no such file/i.test(stderr) ? 'sh' : `sh (${stderr.trim() || `exit ${code}`})`], cwd: '/' };
    const lines = text.trim().split('\n');
    return { missing: lines.slice(0, -1), cwd: lines.at(-1) || '/' };
  }
}

/** A script's last error line, without the helper's /proc/1/root prefix and the shell's "sh: line 1: cd:" noise. */
export function cleanError(stderr: string, root: string): string {
  const line = stderr.split(root || '\0').join('').split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? '';
  const plain = line.replace(/^((sh|file2pod|cd|line \d+|\d+): *)+/, '');
  // busybox: "can't cd to /x: No such file or directory"; dash: "can't cd to /x".
  const cd = /^can't cd to (.+?)(?:: (.+))?$/.exec(plain);
  return cd ? `${cd[2] ?? "can't open the directory"}: ${cd[1]}` : plain;
}
