// Test setup: fake keys, in-memory database, fetch stub.
process.env.TMDB_TOKEN ||= 'test-token';
process.env.LOG_LEVEL = 'error';
// Files written by the code under test (collection covers) go to a temporary directory.
const { mkdtempSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
process.env.DATA_DIR = mkdtempSync(`${tmpdir()}/myshelf-test-`);

const { resetDb } = await import('../src/db.ts');
resetDb(':memory:');

export type Handler = (url: URL, init?: RequestInit) => unknown | Promise<unknown>;

/** Replace global fetch: `handler` returns a JSON body, or throws to simulate an outage. */
export function stubFetch(handler: Handler): { calls: string[]; restore: () => void } {
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    calls.push(url.pathname + url.search);
    const body = await handler(url, init);
    if (body instanceof Response) return body;
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}
