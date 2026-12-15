import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { basename } from 'node:path';
import { useEffect, useRef, useState } from 'react';
import { Box, type Key, Text, useApp, useInput, useWindowSize } from 'ink';
import { errorMessage } from 'k2ools-commons';
import type { Fs } from '../fs/fs.ts';
import { type Progress, copy, localCopy, move } from '../transfer.ts';
import { Dialog, type DialogState, dialogHeight } from './Dialog.tsx';
import { useNamedKeys } from './keys.ts';
import { type PanelState, type Place, UP, emptyPanel, fitPath, formatSize, isDir, sortRows, targets } from './model.ts';
import { PANEL_CHROME, Panel } from './Panel.tsx';

interface Props {
  context: string;
  /** Left and right panels, as they open first. */
  places: [Place, Place];
  /** What the open dialog (F9) offers for a panel: other containers of its pod, local files, a pod search. */
  choices: (fs: Fs | undefined, query: string) => Promise<Place[]>;
  /** Told about every Fs opened, so each is closed however file2pod exits. */
  onFs: (fs: Fs) => void;
}

/** A copy, move or delete running, shown in the status line. */
interface Job {
  text: string;
  progress?: Progress;
  started: number;
  abort: AbortController;
}

type Side = 0 | 1;
const HOME = homedir();
const quote = (s: string) => (process.platform === 'win32' ? `"${s}"` : `'${s.replace(/'/g, `'\\''`)}'`);
const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** The two-panel screen. */
export function Commander({ context, places, choices, onFs }: Props) {
  const { exit, suspendTerminal } = useApp();
  const { columns, rows } = useWindowSize();
  const [panels, setPanels] = useState<[PanelState, PanelState]>([emptyPanel(), emptyPanel()]);
  const [active, setActive] = useState<Side>(0);
  const [hidden, setHidden] = useState(true);
  const [dialog, setDialog] = useState<DialogState>();
  const [job, setJob] = useState<Job>();
  const [notice, setNotice] = useState<{ text: string; color: string }>();
  const latest = useRef(panels);
  latest.current = panels;

  const patch = (side: Side, change: Partial<PanelState> | ((p: PanelState) => Partial<PanelState>)) =>
    setPanels((prev) => {
      const next: [PanelState, PanelState] = [...prev];
      next[side] = { ...prev[side], ...(typeof change === 'function' ? change(prev[side]) : change) };
      return next;
    });

  /** Show a directory in a panel; the cursor goes to `focus` (the directory we came up from) if it is there. */
  async function load(side: Side, fs: Fs, dir: string, focus?: string, keepSelection = false) {
    patch(side, { loading: true });
    try {
      const entries = await fs.list(dir);
      patch(side, (p) => {
        const sorted = sortRows(entries, fs.parent(dir) === dir, hidden);
        const at = focus ?? (p.dir === dir ? p.rows[p.cursor]?.name : undefined);
        const cursor = Math.max(0, sorted.findIndex((r) => r.name === at));
        const selected = keepSelection && p.dir === dir ? new Set([...p.selected].filter((n) => sorted.some((r) => r.name === n))) : new Set<string>();
        return { fs, dir, rows: sorted, cursor, selected, loading: false, error: undefined, status: undefined };
      });
    } catch (err) {
      patch(side, (p) => ({ loading: false, ...(p.fs === fs && p.rows.length ? {} : { fs, dir }), error: errorMessage(err) }));
      if (latest.current[side].rows.length) setNotice({ text: errorMessage(err), color: 'red' });
    }
  }

  /** Open a place in a panel; the place it showed is closed unless the other panel still shows it. */
  async function show(side: Side, place: Place) {
    const before = latest.current[side].fs;
    patch(side, { status: { text: `opening ${place.label}…` }, rows: [], error: undefined });
    try {
      const fs = await place.open((text) => patch(side, { status: { text } }));
      onFs(fs);
      await load(side, fs, fs.home);
      if (before && before !== fs && latest.current[side === 0 ? 1 : 0].fs !== before) void before.close();
    } catch (err) {
      patch(side, { status: { text: errorMessage(err), error: true }, loading: false });
    }
  }

  useEffect(() => {
    void show(0, places[0]);
    void show(1, places[1]);
  }, []);

  // Hidden files on or off: reload what is shown.
  useEffect(() => {
    for (const side of [0, 1] as const) {
      const p = latest.current[side];
      if (p.fs) void load(side, p.fs, p.dir, undefined, true);
    }
  }, [hidden]);

  const other: Side = active === 0 ? 1 : 0;
  const here = panels[active];
  const there = panels[other];

  const refresh = (sides: Side[] = [0, 1]) => {
    for (const side of sides) {
      const p = latest.current[side];
      if (p.fs) void load(side, p.fs, p.dir, undefined, false);
    }
  };

  /** Run a long operation with progress in the status line; esc aborts it. */
  async function run(text: string, work: (onProgress: (p: Progress) => void, signal: AbortSignal) => Promise<void>, done: string) {
    const abort = new AbortController();
    const started = Date.now();
    setJob({ text, started, abort });
    try {
      await work((progress) => setJob((j) => j && { ...j, progress }), abort.signal);
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      setNotice({ text: `${done} in ${seconds}s`, color: 'green' });
    } catch (err) {
      setNotice({ text: abort.signal.aborted ? `${text.split(' ')[0]} cancelled: what was already written stays` : `${text}: ${errorMessage(err)}`, color: 'red' });
    }
    setJob(undefined);
    refresh();
  }

  const describe = (p: PanelState) => (p.fs?.label === 'local' ? `local ${fitPath(p.dir, 200, HOME)}` : `${p.fs?.label}:${p.dir}`);

  /** Ask, then copy or move the selection to the other panel's directory. */
  function transfer(kind: 'copy' | 'move') {
    const names = targets(here);
    if (!names.length || !here.fs || !there.fs) return;
    if (here.fs.id === there.fs.id && here.dir === there.dir) return setNotice({ text: 'both panels show the same directory: open another one on the other side', color: 'yellow' });
    const [from, to] = [here, there];
    const conflicts = names.filter((n) => to.rows.some((r) => r.name === n && r !== UP));
    const what = names.length === 1 ? names[0]! : plural(names.length, 'item');
    setDialog({
      kind: 'confirm',
      title: kind === 'copy' ? 'Copy' : 'Move',
      lines: [
        `${kind === 'copy' ? 'Copy' : 'Move'} ${what}`,
        `from ${describe(from)}`,
        `to   ${describe(to)}`,
        ...(conflicts.length ? [`${plural(conflicts.length, 'item')} already there will be overwritten: ${conflicts.slice(0, 3).join(', ')}${conflicts.length > 3 ? ', …' : ''}`] : []),
      ],
      warn: conflicts.length > 0,
      yes: kind === 'copy' ? 'copy' : 'move',
      run: () =>
        void run(
          `${kind === 'copy' ? 'copying' : 'moving'} ${what} to ${describe(to)}`,
          (onProgress, signal) => (kind === 'copy' ? copy : move)(from.fs!, from.dir, names, to.fs!, to.dir, onProgress, signal),
          `${kind === 'copy' ? 'copied' : 'moved'} ${what}`,
        ),
    });
  }

  function remove() {
    const names = targets(here);
    if (!names.length || !here.fs) return;
    const what = names.length === 1 ? names[0]! : plural(names.length, 'item');
    const { fs, dir } = here;
    setDialog({
      kind: 'confirm',
      title: 'Delete',
      lines: [`Delete ${what} from ${describe(here)}?`, "Directories are deleted with everything in them. This can't be undone."],
      warn: true,
      yes: 'delete',
      run: () => void run(`deleting ${what}`, () => fs.remove(dir, names), `deleted ${what}`),
    });
  }

  function mkdir() {
    if (!here.fs) return;
    const { fs, dir } = here;
    const side = active;
    setDialog({
      kind: 'input',
      title: 'Make directory',
      label: `New directory in ${describe(here)}:`,
      value: '',
      run: (name) =>
        void fs.mkdir(fs.join(dir, name)).then(
          () => load(side, fs, dir, name.split('/')[0]),
          (err) => setNotice({ text: `can't make ${name}: ${errorMessage(err)}`, color: 'red' }),
        ),
    });
  }

  function rename() {
    const row = here.rows[here.cursor];
    if (!row || row === UP || !here.fs) return;
    const { fs, dir } = here;
    const side = active;
    setDialog({
      kind: 'input',
      title: 'Rename',
      label: `Rename ${row.name} to:`,
      value: row.name,
      run: (name) =>
        void fs.rename(fs.join(dir, row.name), fs.join(dir, name)).then(
          () => load(side, fs, dir, name),
          (err) => setNotice({ text: `can't rename ${row.name}: ${errorMessage(err)}`, color: 'red' }),
        ),
    });
  }

  /** View (F3) or edit (F4) the file under the cursor with the pager or editor, on a local copy for a pod's file. */
  async function openFile(mode: 'view' | 'edit') {
    const row = here.rows[here.cursor];
    if (!row || row === UP || isDir(row) || !here.fs) return;
    const { fs, dir } = here;
    const command =
      mode === 'view'
        ? (process.env.PAGER ?? (process.platform === 'win32' ? 'more' : 'less'))
        : (process.env.VISUAL ?? process.env.EDITOR ?? (process.platform === 'win32' ? 'notepad' : 'vi'));
    setNotice({ text: `fetching ${row.name}…`, color: 'yellow' });
    try {
      const file = await localCopy(fs, dir, row.name);
      let status: number | null = 0;
      await suspendTerminal(async () => {
        status = spawnSync(`${command} ${quote(file.path)}`, { shell: true, stdio: 'inherit' }).status;
      });
      if (status) setNotice({ text: `${command} exited with status ${status}`, color: 'red' });
      else setNotice(undefined);
      if (mode === 'edit' && 'save' in file && (await file.changed())) {
        await run(`saving ${row.name} to ${describe(here)}`, (_p, signal) => (signal.aborted ? Promise.resolve() : file.save!()), `saved ${row.name}`);
      } else if (mode === 'edit') refresh([active]);
      await file.done();
    } catch (err) {
      setNotice({ text: `can't ${mode} ${row.name}: ${errorMessage(err)}`, color: 'red' });
    }
  }

  /** F9: open local files, another container of the pod, or another pod in the active panel. */
  function openOther() {
    const side = active;
    setDialog({ kind: 'open', title: 'Open in this panel', query: '', items: [], sel: 0, searching: true });
    const search = (query: string) =>
      choices(latest.current[side].fs, query).then(
        (items) => setDialog((d) => d?.kind === 'open' && d.query === query ? { ...d, items, sel: 0, searching: false, error: undefined } : d),
        (err) => setDialog((d) => d?.kind === 'open' ? { ...d, items: [], searching: false, error: errorMessage(err) } : d),
      );
    void search('');
    // Searching every namespace on each key would be slow: wait until typing pauses.
    let timer: NodeJS.Timeout | undefined;
    const later = (query: string) => {
      clearTimeout(timer);
      timer = setTimeout(() => void search(query), 300);
    };
    return { side, search: later };
  }
  const opener = useRef<ReturnType<typeof openOther>>(undefined);

  function enter() {
    const row = here.rows[here.cursor];
    if (!row || !here.fs) return;
    if (row === UP) return void load(active, here.fs, here.fs.parent(here.dir), basename(here.dir));
    if (isDir(row)) return void load(active, here.fs, here.fs.join(here.dir, row.name));
    void openFile('view');
  }

  const moveCursor = (to: number) => patch(active, (p) => ({ cursor: Math.max(0, Math.min(p.rows.length - 1, to)) }));
  const toggle = () =>
    patch(active, (p) => {
      const row = p.rows[p.cursor];
      if (!row || row === UP) return { cursor: Math.min(p.rows.length - 1, p.cursor + 1) };
      const selected = new Set(p.selected);
      if (!selected.delete(row.name)) selected.add(row.name);
      return { selected, cursor: Math.min(p.rows.length - 1, p.cursor + 1) };
    });
  const invert = () => patch(active, (p) => ({ selected: new Set(p.rows.filter((r) => r !== UP && !p.selected.has(r.name)).map((r) => r.name)) }));

  const listHeight = Math.max(1, rows - 3 - dialogHeight(dialog) - PANEL_CHROME);
  const page = Math.max(1, listHeight - 1);

  /** Every action, by the name of its key: function keys like mc, letters for terminals that eat them. */
  const actions: Record<string, () => void> = {
    f1: () => setDialog({ kind: 'help' }),
    f3: () => void openFile('view'),
    f4: () => void openFile('edit'),
    f5: () => transfer('copy'),
    f6: () => transfer('move'),
    'shift-f6': rename,
    f7: mkdir,
    f8: remove,
    f9: () => (opener.current = openOther()),
    f10: exit,
    insert: toggle,
  };
  const letters: Record<string, string> = { '?': 'f1', v: 'f3', e: 'f4', c: 'f5', m: 'f6', r: 'shift-f6', n: 'f7', d: 'f8', o: 'f9', q: 'f10', ' ': 'insert' };

  const onKey = (name: string) => {
    if (dialog || job) return;
    setNotice(undefined);
    actions[name]?.();
  };
  useNamedKeys(onKey);

  useInput((input: string, key: Key) => {
    if (key.ctrl && input === 'c') {
      if (job) return job.abort.abort();
      return exit();
    }
    if (job) {
      if (key.escape) job.abort.abort();
      return;
    }
    if (dialog) return;
    if (!input && !key.upArrow && !key.downArrow && !key.pageUp && !key.pageDown && !key.home && !key.end && !key.return && !key.tab && !key.escape && !key.backspace && !key.delete) return;
    setNotice(undefined);
    if (key.tab) return setActive(other);
    if (key.upArrow) return moveCursor(here.cursor - 1);
    if (key.downArrow) return moveCursor(here.cursor + 1);
    if (key.pageUp) return moveCursor(here.cursor - page);
    if (key.pageDown) return moveCursor(here.cursor + page);
    if (key.home) return moveCursor(0);
    if (key.end) return moveCursor(here.rows.length - 1);
    if (key.return) return enter();
    if (key.backspace && here.fs) return void load(active, here.fs, here.fs.parent(here.dir), basename(here.dir));
    if (key.delete) return remove();
    if (key.escape) return patch(active, { selected: new Set() });
    if (key.ctrl && input === 'r') return refresh();
    if (input === '*') return invert();
    if (input === '.') return setHidden(!hidden);
    const named = letters[input];
    if (named) actions[named]?.();
  });

  const half = Math.floor(columns / 2);
  const panelHeight = listHeight + PANEL_CHROME;
  const rate = job?.progress && Date.now() > job.started ? job.progress.bytes / ((Date.now() - job.started) / 1000) : 0;
  const bar = (p: Progress, width: number) => {
    const done = p.total ? Math.min(width, Math.round((p.bytes / p.total) * width)) : 0;
    return `${'█'.repeat(done)}${'░'.repeat(width - done)}`;
  };

  return (
    <Box flexDirection="column" height={rows}>
      <Text wrap="truncate">
        <Text bold inverse color="cyanBright"> file2pod </Text>
        <Text> ctx {context}</Text>
        <Text dimColor>{'   '}tab other panel · enter open · space select · F5 copy · F9 open a pod or local files · F1 help</Text>
      </Text>
      {dialog?.kind === 'help' ? (
        <Help height={rows - 2} onClose={() => setDialog(undefined)} />
      ) : (
        <Box>
          <Box flexDirection="column" width={half}>
            <Panel state={panels[0]} active={active === 0} width={half} height={panelHeight} home={HOME} />
          </Box>
          <Box flexDirection="column" width={columns - half}>
            <Panel state={panels[1]} active={active === 1} width={columns - half} height={panelHeight} home={HOME} />
          </Box>
        </Box>
      )}
      {dialog && dialog.kind !== 'help' ? (
        <Dialog
          state={dialog}
          width={columns}
          onChange={setDialog}
          onClose={() => setDialog(undefined)}
          onSearch={(query) => opener.current?.search(query)}
          onOpen={(item) => {
            setDialog(undefined);
            if (opener.current) void show(opener.current.side, item);
          }}
        />
      ) : null}
      <Text wrap="truncate">
        {job ? (
          <Text color="yellow">
            {` ${job.text} `}
            {job.progress ? `${job.progress.total ? `${bar(job.progress, 20)} ` : ''}${formatSize(job.progress.bytes)}${job.progress.total ? ` of ${formatSize(job.progress.total)}` : ''}${rate ? ` · ${formatSize(rate)}/s` : ''}` : '…'}
            <Text dimColor>{'  esc cancels'}</Text>
          </Text>
        ) : notice ? (
          <Text color={notice.color}> {notice.text}</Text>
        ) : (
          ' '
        )}
      </Text>
      <KeyBar width={columns} />
    </Box>
  );
}

const KEYS: [string, string][] = [['1', 'Help'], ['3', 'View'], ['4', 'Edit'], ['5', 'Copy'], ['6', 'Move'], ['7', 'Mkdir'], ['8', 'Delete'], ['9', 'Open'], ['10', 'Quit']];

/** Midnight Commander's function key bar: the key, then what it does on a coloured field. */
function KeyBar({ width }: { width: number }) {
  const cell = Math.max(4, Math.floor(width / KEYS.length));
  return (
    <Text wrap="truncate">
      {KEYS.map(([key, what]) => (
        <Text key={key}>
          <Text bold>{key}</Text>
          <Text color="black" backgroundColor="cyan">{what.padEnd(cell - key.length).slice(0, cell - key.length)}</Text>
        </Text>
      ))}
    </Text>
  );
}

const HELP: [string, string][] = [
  ['tab', 'the other panel'],
  ['↑ ↓ pgup pgdn home end', 'move'],
  ['enter', 'open a directory; view a file'],
  ['backspace', 'up a directory'],
  ['space, insert', 'select or unselect, and move down'],
  ['*', 'invert the selection'],
  ['esc', 'clear the selection'],
  ['F3, v', 'view the file with $PAGER (less)'],
  ['F4, e', "edit the file with $VISUAL or $EDITOR (vi); a pod's file is saved back when you save it"],
  ['F5, c', "copy to the other panel's directory"],
  ['F6, m', "move to the other panel's directory"],
  ['shift+F6, r', 'rename'],
  ['F7, n', 'make a directory'],
  ['F8, d, delete', 'delete (asks first)'],
  ['F9, o', "open in this panel: local files, another container of the pod, or another pod (pod to pod)"],
  ['.', 'show or hide hidden files'],
  ['ctrl+r', 'reload both panels'],
  ['F10, q', 'quit'],
];

function Help({ height, onClose }: { height: number; onClose: () => void }) {
  useInput(() => onClose());
  useNamedKeys(() => onClose());
  return (
    <Box flexDirection="column" height={height} borderStyle="round" borderColor="cyanBright" paddingX={1} overflow="hidden">
      <Text bold color="cyanBright">Keys</Text>
      {HELP.map(([keys, what]) => (
        <Box key={keys}>
          <Box width={26} flexShrink={0}>
            <Text bold color="yellowBright">{keys}</Text>
          </Box>
          <Text>{what}</Text>
        </Box>
      ))}
      <Text>{' '}</Text>
      <Text>Copies between any two places go through a tar stream: pod to pod, nothing is written on this computer.</Text>
      <Text>Containers without a shell or tar get a helper container (ephemeral), which exits when file2pod quits.</Text>
      <Text>{'\n'}Press any key to close.</Text>
    </Box>
  );
}
