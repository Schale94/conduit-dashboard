/** Logs go to stdout only, one JSON line per event. Callers pass names and counts, never tokens or record content. */
export interface Logger {
  event(name: string, fields?: Record<string, string | number | boolean | null>): void;
}

export function createLogger(write: (line: string) => void, now: () => number = Date.now): Logger {
  return {
    event(name, fields = {}) {
      write(`${JSON.stringify({ t: new Date(now()).toISOString(), event: name, ...fields })}\n`);
    },
  };
}
