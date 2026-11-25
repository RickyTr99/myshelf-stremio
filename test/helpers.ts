// Test setup: in-memory database, fetch stub. The environment is set by test/env.ts (--import).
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
