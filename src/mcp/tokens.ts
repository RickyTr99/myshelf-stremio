// Tokens of the AI access (MCP): personal ones (made in Settings → AI, never expire) and, with OAuth, short access
// tokens, rotating refresh tokens and one-time codes. Only a hash is stored. A grant is one consent or one personal
// token: revoking it revokes every token it issued.
import crypto from 'node:crypto';
import { getDb } from '../db.ts';

/** spent: a refresh token already exchanged, kept until it would have expired so that a replay is noticed. */
export type TokenKind = 'access' | 'refresh' | 'personal' | 'code' | 'spent';

const PREFIX: Record<TokenKind, string> = { access: 'msa_', refresh: 'msr_', personal: 'msp_', code: 'msc_', spent: 'msr_' };

export const ACCESS_TTL = 3600_000;
export const REFRESH_TTL = 60 * 86_400_000;
export const CODE_TTL = 60_000;
/** last_used_at is written at most this often per token. */
const TOUCH_MS = 60_000;

interface TokenRow {
  hash: string;
  kind: TokenKind;
  grant_id: string;
  client_id: string | null;
  name: string | null;
  data: string | null;
  created_at: number;
  expires_at: number | null;
  last_used_at: number | null;
}

export interface Token {
  kind: TokenKind;
  grantId: string;
  clientId?: string;
  name?: string;
  data?: unknown;
  createdAt: number;
  expiresAt?: number;
}

const hashOf = (raw: string) => crypto.createHash('sha256').update(raw).digest('base64url');

const fromRow = (r: TokenRow): Token => ({
  kind: r.kind,
  grantId: r.grant_id,
  ...(r.client_id ? { clientId: r.client_id } : {}),
  ...(r.name ? { name: r.name } : {}),
  ...(r.data ? { data: JSON.parse(r.data) as unknown } : {}),
  createdAt: r.created_at,
  ...(r.expires_at != null ? { expiresAt: r.expires_at } : {}),
});

export function newGrantId(): string {
  return crypto.randomBytes(12).toString('base64url');
}

/** Store a new token and return it (the only time it exists in clear). */
export function issueToken(kind: TokenKind, grantId: string, opts: { clientId?: string; name?: string; data?: unknown; ttl?: number } = {}): string {
  const raw = PREFIX[kind] + crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  getDb().prepare(
    'INSERT INTO mcp_tokens (hash, kind, grant_id, client_id, name, data, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(hashOf(raw), kind, grantId, opts.clientId ?? null, opts.name ?? null, opts.data === undefined ? null : JSON.stringify(opts.data), now, opts.ttl ? now + opts.ttl : null);
  return raw;
}

/** The token if it exists, has this kind and has not expired. Looked up by hash: no comparison of secrets. */
export function findToken(raw: string, kinds: TokenKind[]): Token | undefined {
  if (!kinds.some((k) => raw.startsWith(PREFIX[k]))) return undefined;
  const r = getDb().prepare('SELECT * FROM mcp_tokens WHERE hash = ?').get(hashOf(raw)) as TokenRow | undefined;
  if (!r || !kinds.includes(r.kind) || (r.expires_at != null && r.expires_at <= Date.now())) return undefined;
  return fromRow(r);
}

/** A bearer token for /mcp (access or personal): the token, its last use recorded. */
export function verifyBearer(raw: string): Token | undefined {
  const t = findToken(raw, ['access', 'personal']);
  if (!t) return undefined;
  const now = Date.now();
  getDb().prepare('UPDATE mcp_tokens SET last_used_at = ? WHERE hash = ? AND (last_used_at IS NULL OR last_used_at < ?)').run(now, hashOf(raw), now - TOUCH_MS);
  return t;
}

/** Delete a token (one-time codes, rotated refresh tokens). True when it existed. */
export function consumeToken(raw: string): boolean {
  return getDb().prepare('DELETE FROM mcp_tokens WHERE hash = ?').run(hashOf(raw)).changes > 0;
}

/** A refresh token was exchanged: it stays as "spent" (with the time) until it would have expired. */
export function spendToken(raw: string, now = Date.now()): boolean {
  return getDb().prepare("UPDATE mcp_tokens SET kind = 'spent', data = ? WHERE hash = ? AND kind = 'refresh'").run(JSON.stringify({ spentAt: now }), hashOf(raw)).changes > 0;
}

export function revokeGrant(grantId: string): boolean {
  return getDb().prepare('DELETE FROM mcp_tokens WHERE grant_id = ?').run(grantId).changes > 0;
}

/** Every MCP token (password changed, other sessions logged out, login reset). */
export function revokeAllTokens(): void {
  getDb().prepare('DELETE FROM mcp_tokens').run();
}

export interface PersonalToken { id: string; name: string; createdAt: number; lastUsedAt?: number }

export function newPersonalToken(name: string): { id: string; token: string } {
  const id = newGrantId();
  return { id, token: issueToken('personal', id, { name }) };
}

export function listPersonalTokens(): PersonalToken[] {
  return (getDb().prepare("SELECT * FROM mcp_tokens WHERE kind = 'personal' ORDER BY created_at DESC").all() as TokenRow[]).map((r) => ({
    id: r.grant_id,
    name: r.name ?? '',
    createdAt: r.created_at,
    ...(r.last_used_at ? { lastUsedAt: r.last_used_at } : {}),
  }));
}

export interface Grant { id: string; name: string; since: number; lastUsedAt?: number }

/** Clients connected with OAuth (one consent each): name, when, last use. */
export function listGrants(): Grant[] {
  const rows = getDb().prepare("SELECT * FROM mcp_tokens WHERE kind IN ('access', 'refresh') ORDER BY created_at").all() as TokenRow[];
  const out = new Map<string, Grant>();
  for (const r of rows) {
    const g = out.get(r.grant_id) ?? { id: r.grant_id, name: r.name ?? '', since: r.created_at };
    const since = r.kind === 'refresh' && r.data ? (JSON.parse(r.data) as { since?: number }).since : undefined;
    if (since && since < g.since) g.since = since;
    // A refresh token newer than the consent was made by a refresh: the client was there.
    const used = Math.max(r.last_used_at ?? 0, r.kind === 'refresh' && since && r.created_at > since ? r.created_at : 0);
    if (used && used > (g.lastUsedAt ?? 0)) g.lastUsedAt = used;
    out.set(r.grant_id, g);
  }
  return [...out.values()].sort((a, b) => (b.lastUsedAt ?? b.since) - (a.lastUsedAt ?? a.since));
}

/** Drop expired tokens (daily cleanup). */
export function pruneTokens(now = Date.now()): number {
  return getDb().prepare('DELETE FROM mcp_tokens WHERE expires_at IS NOT NULL AND expires_at <= ?').run(now).changes;
}
