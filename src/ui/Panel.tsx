import { Text } from 'ink';
import type { Entry } from '../fs/fs.ts';
import { type PanelState, UP, fitName, fitPath, formatSize, formatTime, isDir, mark, permissions, scrollTop } from './model.ts';

interface Props {
  state: PanelState;
  active: boolean;
  width: number;
  /** Rows for the whole panel, borders included. */
  height: number;
  /** The local home directory, shown as ~ in local paths. */
  home?: string;
}

/** Borders, a column header and a line about the cursor or the selection take this many rows. */
export const PANEL_CHROME = 5;
const SIZE = 7;
const TIME = 12;

/** One panel, drawn like Midnight Commander's: title in the top border, Name/Size/Modified columns, a line about the selection. */
export function Panel({ state, active, width, height, home }: Props) {
  const inner = width - 4;
  const withTime = inner >= 40;
  const nameWidth = Math.max(4, inner - 1 - 1 - SIZE - (withTime ? 1 + TIME : 0));
  const listHeight = Math.max(1, height - PANEL_CHROME);
  const color = active ? 'cyanBright' : 'gray';
  const where = state.fs ? `${state.fs.label} ` : '';
  const title = ` ${where}${fitPath(state.dir, Math.max(8, width - 8 - where.length), state.fs?.label === 'local' ? home : undefined)} `;
  const top = `╭─${title.slice(0, width - 4)}${'─'.repeat(Math.max(0, width - 3 - Math.min(title.length, width - 4)))}╮`;
  const line = (text: string) => text.padEnd(inner).slice(0, inner);
  const start = scrollTop(state.cursor, state.rows.length, listHeight);
  const shown = state.rows.slice(start, start + listHeight);

  const sizeOf = (e: Entry) => (e === UP ? 'UP' : e.kind === 'dir' ? 'DIR' : e.dirLink ? 'LINK' : formatSize(e.size));
  const row = (e: Entry) => `${mark(e)}${fitName(e.name, nameWidth)} ${sizeOf(e).padStart(SIZE)}${withTime ? ` ${formatTime(e.mtime).padStart(TIME)}` : ''}`;
  const rowColor = (e: Entry) => (state.selected.has(e.name) ? 'yellowBright' : e.kind === 'link' ? 'cyan' : e.kind === 'file' && e.mode & 0o111 ? 'green' : undefined);

  const selectedBytes = state.rows.filter((r) => state.selected.has(r.name)).reduce((n, r) => n + (isDir(r) ? 0 : r.size), 0);
  const current = state.rows[state.cursor];
  const info = state.selected.size
    ? `${state.selected.size} selected${selectedBytes ? ` · ${formatSize(selectedBytes)} in files` : ''}`
    : current && current !== UP
      ? `${permissions(current)} ${current.name}`
      : '';
  const filler = Math.max(0, listHeight - shown.length);
  const message = state.status ?? (state.error ? { text: state.error, error: true } : state.loading && !state.rows.length ? { text: 'loading…' } : undefined);

  return (
    <>
      <Text color={color} bold={active} wrap="truncate">{top}</Text>
      <Text wrap="truncate">
        <Text color={color}>│ </Text>
        <Text color="yellow" bold>{line(` ${'Name'.padEnd(nameWidth)} ${'Size'.padStart(SIZE)}${withTime ? ` ${'Modified'.padStart(TIME)}` : ''}`)}</Text>
        <Text color={color}> │</Text>
      </Text>
      {message && !state.rows.length ? (
        <Text wrap="truncate">
          <Text color={color}>│ </Text>
          <Text color={message.error ? 'red' : 'yellow'}>{line(message.text)}</Text>
          <Text color={color}> │</Text>
        </Text>
      ) : null}
      {shown.map((e, i) => {
        const here = start + i === state.cursor;
        return (
          <Text key={e.name} wrap="truncate">
            <Text color={color}>│ </Text>
            <Text color={rowColor(e)} bold={isDir(e) || state.selected.has(e.name)} inverse={here && active} underline={here && !active}>
              {line(row(e))}
            </Text>
            <Text color={color}> │</Text>
          </Text>
        );
      })}
      {Array.from({ length: filler - (message && !state.rows.length ? 1 : 0) }, (_, i) => (
        <Text key={`f${i}`} color={color}>{`│${' '.repeat(inner + 2)}│`}</Text>
      ))}
      <Text color={color}>{`├${'─'.repeat(width - 2)}┤`}</Text>
      <Text wrap="truncate">
        <Text color={color}>│ </Text>
        <Text color={state.selected.size ? 'yellowBright' : message?.error ? 'red' : undefined}>{line(message && state.rows.length ? message.text : info)}</Text>
        <Text color={color}> │</Text>
      </Text>
      <Text color={color}>{`╰${'─'.repeat(width - 2)}╯`}</Text>
    </>
  );
}
