// JSON over HTTP with timeout, a retry on 429/5xx and a stale-tolerant cache.
import { cached } from './cache.ts';
import { recordRequest } from './status.ts';
import type { Limiter } from './util/async.ts';

/** Sent with every request: some APIs (Trakt) refuse requests without an application name. */
export const USER_AGENT = 'MyShelf (+https://github.com/RickyTr99/myshelf-stremio)';

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface FetchOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  /** Text label used in errors instead of the URL (URLs may carry API keys). */
  label?: string;
  /** Shared limiter for an API with a rate limit. */
  limiter?: Limiter;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Largest response body read (JSON from APIs and other addons, images): a bigger one is an error, not a memory spike. */
export const MAX_BODY = 20 * 1024 * 1024;

/** The body of a response, refused past `max` bytes (by Content-Length, or while reading). */
export async function readBody(res: Response, max = MAX_BODY): Promise<Buffer> {
  if (Number(res.headers.get('content-length')) > max) {
    await res.body?.cancel();
    throw new Error(`response larger than ${max} bytes`);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.byteLength;
    if (size > max) throw new Error(`response larger than ${max} bytes`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function fetchJson<T>(url: string, opts: FetchOptions = {}): Promise<T> {
  const label = opts.label ?? new URL(url).host;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    const doFetch = () => fetch(url, {
        method: opts.method ?? 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
          ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...opts.headers,
        },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: AbortSignal.timeout(opts.timeoutMs ?? 15000),
      });
    try {
      res = await (opts.limiter ? opts.limiter.run(doFetch) : doFetch());
    } catch (e) {
      if (attempt < 1) { await sleep(500); continue; }
      recordRequest(url, false, (e as Error).message);
      throw new HttpError(0, `${label}: ${(e as Error).message}`);
    }
    if (res.ok) {
      recordRequest(url, true, undefined, res.headers);
      return JSON.parse((await readBody(res)).toString('utf8')) as T;
    }
    if ((res.status === 429 && attempt < 4) || (res.status >= 500 && attempt < 2)) {
      const wait = Number(res.headers.get('retry-after')) * 1000 || 1000 * (attempt + 1);
      await sleep(Math.min(wait, 10000));
      continue;
    }
    recordRequest(url, false, `HTTP ${res.status}`, res.headers);
    throw new HttpError(res.status, `${label}: HTTP ${res.status}`);
  }
}

/** fetchJson with a cache; on failure the last good response is returned. */
export function fetchJsonCached<T>(cacheKey: string, ttl: number, url: string, opts: FetchOptions = {}): Promise<T> {
  return cached<T>(`http:${cacheKey}`, { ttl }, () => fetchJson<T>(url, opts));
}
