import { Box, Text, useInput } from 'ink';
import type { Place } from './model.ts';

export type DialogState =
  | { kind: 'help' }
  | { kind: 'confirm'; title: string; lines: string[]; warn?: boolean; yes: string; run: () => void }
  | { kind: 'input'; title: string; label: string; value: string; run: (value: string) => void }
  | { kind: 'open'; title: string; query: string; items: Place[]; sel: number; searching: boolean; error?: string };

/** Items the open dialog lists at most. */
const MAX_ITEMS = 8;

/** Rows a dialog takes below the panels. */
export function dialogHeight(d?: DialogState): number {
  if (!d || d.kind === 'help') return 0;
  if (d.kind === 'confirm') return d.lines.length + 3;
  if (d.kind === 'input') return 4;
  return 4 + Math.max(1, Math.min(MAX_ITEMS, d.items.length));
}

interface Props {
  state: DialogState;
  width: number;
  onChange: (state: DialogState) => void;
  onClose: () => void;
  /** The open dialog's query was submitted. */
  onSearch: (query: string) => void;
  onOpen: (place: Place) => void;
}

/** Edit a one-line text with a key; undefined when the key isn't for the text. */
function edit(value: string, input: string, key: { backspace: boolean; delete: boolean; ctrl: boolean; meta: boolean; return: boolean; escape: boolean; tab: boolean }): string | undefined {
  if (key.backspace || key.delete) return value.slice(0, -1);
  if (key.ctrl && input === 'u') return '';
  if (input && !key.ctrl && !key.meta && !key.return && !key.escape && !key.tab) return value + input.replace(/[\r\n]/g, '');
  return undefined;
}

/** The dialog under the panels: a question to confirm, a name to type, or a place to open. */
export function Dialog({ state, width, onChange, onClose, onSearch, onOpen }: Props) {
  useInput((input, key) => {
    if (key.escape || (key.ctrl && input === 'c')) return onClose();
    if (state.kind === 'confirm') {
      if (key.return || input === 'y') {
        onClose();
        state.run();
      } else if (input === 'n') onClose();
    } else if (state.kind === 'input') {
      if (key.return) {
        const value = state.value.trim();
        onClose();
        if (value) state.run(value);
        return;
      }
      const value = edit(state.value, input, key);
      if (value !== undefined) onChange({ ...state, value });
    } else if (state.kind === 'open') {
      if (key.upArrow) return onChange({ ...state, sel: Math.max(0, state.sel - 1) });
      if (key.downArrow) return onChange({ ...state, sel: Math.min(state.items.length - 1, state.sel + 1) });
      if (key.return) {
        // A query not searched yet is searched first; then enter opens the item chosen.
        if (state.searching) return;
        const item = state.items[state.sel];
        if (item) return onOpen(item);
        return;
      }
      const query = edit(state.query, input, key);
      if (query !== undefined && query !== state.query) {
        onChange({ ...state, query, searching: true });
        onSearch(query);
      }
    }
  });

  const color = state.kind === 'confirm' && state.warn ? 'yellow' : 'cyanBright';
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={color} paddingX={1} width={width}>
      {state.kind === 'confirm' && (
        <>
          {state.lines.map((line, i) => (
            <Text key={i} wrap="truncate" bold={i === 0} color={i > 2 && state.warn ? 'yellow' : undefined}>
              {line}
            </Text>
          ))}
          <Text>
            <Text bold color="yellowBright">enter</Text> {state.yes}   <Text bold color="yellowBright">esc</Text> cancel
          </Text>
        </>
      )}
      {state.kind === 'input' && (
        <>
          <Text bold>{state.label}</Text>
          <Text>
            <Text color="yellow">{state.value}</Text>
            <Text inverse> </Text>
            <Text dimColor>{'   enter ok · esc cancel'}</Text>
          </Text>
        </>
      )}
      {state.kind === 'open' && (
        <>
          <Text>
            <Text bold>{state.title}: </Text>
            <Text dimColor>type part of a pod name (deploy/… sts/… too) </Text>
            <Text color="yellow">{state.query}</Text>
            <Text inverse> </Text>
          </Text>
          {state.searching && !state.items.length ? (
            <Text color="yellow">searching…</Text>
          ) : state.error ? (
            <Text color="red" wrap="truncate">{state.error}</Text>
          ) : !state.items.length ? (
            <Text dimColor>{state.query ? `nothing matches "${state.query}"` : 'type to find a pod'}</Text>
          ) : (
            state.items.slice(Math.max(0, Math.min(state.sel - MAX_ITEMS + 1, state.items.length - MAX_ITEMS)), Math.max(MAX_ITEMS, state.sel + 1)).map((item) => {
              const at = state.items.indexOf(item) === state.sel;
              return (
                <Text key={item.label} wrap="truncate" inverse={at}>
                  {at ? '▸ ' : '  '}
                  {item.label}
                  <Text dimColor={!at}>{item.detail ? `  ${item.detail}` : ''}</Text>
                </Text>
              );
            })
          )}
          <Text dimColor>↑ ↓ choose · enter open · esc cancel</Text>
        </>
      )}
    </Box>
  );
}
