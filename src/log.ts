// Minimal leveled logger (one line per event, no dependencies).
import { config } from './config.ts';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 } as const;
type Level = keyof typeof LEVELS;
const threshold = LEVELS[(config.logLevel as Level)] ?? LEVELS.info;

function write(level: Level, msg: string, extra?: unknown) {
  if (LEVELS[level] < threshold) return;
  const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${msg}`;
  const tail = extra instanceof Error ? ` (${extra.message})` : extra !== undefined ? ` ${JSON.stringify(extra)}` : '';
  (level === 'error' || level === 'warn' ? console.error : console.log)(line + tail);
}

export const log = {
  debug: (m: string, e?: unknown) => write('debug', m, e),
  info: (m: string, e?: unknown) => write('info', m, e),
  warn: (m: string, e?: unknown) => write('warn', m, e),
  error: (m: string, e?: unknown) => write('error', m, e),
};
