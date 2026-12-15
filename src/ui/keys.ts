import type { EventEmitter } from 'node:events';
import { useEffect, useRef } from 'react';
import { useStdin } from 'ink';

/** Keys Ink's useInput reports without saying which: the function keys and Insert, by their escape sequences. */
const SEQUENCES: Record<string, string> = {
  '\x1bOP': 'f1', '\x1b[11~': 'f1', '\x1b[[A': 'f1',
  '\x1bOQ': 'f2', '\x1b[12~': 'f2', '\x1b[[B': 'f2',
  '\x1bOR': 'f3', '\x1b[13~': 'f3', '\x1b[[C': 'f3',
  '\x1bOS': 'f4', '\x1b[14~': 'f4', '\x1b[[D': 'f4',
  '\x1b[15~': 'f5', '\x1b[[E': 'f5',
  '\x1b[17~': 'f6', '\x1b[17;2~': 'shift-f6',
  '\x1b[18~': 'f7',
  '\x1b[19~': 'f8',
  '\x1b[20~': 'f9',
  '\x1b[21~': 'f10',
  '\x1b[2~': 'insert',
};

export const keyName = (sequence: string): string | undefined => SEQUENCES[sequence];

/**
 * Call `handler` with "f1"…"f10", "shift-f6" or "insert" when one is pressed. Ink's public hooks don't
 * tell these keys apart, so this listens to the raw input Ink reads (its stdin event emitter).
 */
export function useNamedKeys(handler: (name: string) => void): void {
  const { internal_eventEmitter: emitter } = useStdin() as ReturnType<typeof useStdin> & { internal_eventEmitter?: EventEmitter };
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    if (!emitter) return;
    const onInput = (data: string | Buffer) => {
      const name = keyName(String(data));
      if (name) latest.current(name);
    };
    emitter.on('input', onInput);
    return () => void emitter.off('input', onInput);
  }, [emitter]);
}
