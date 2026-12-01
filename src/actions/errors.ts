// Errors of the shared actions (editor API and MCP). Routes turn the code into an HTTP status, MCP into a tool error.

export type ActionErrorCode = 'not_found' | 'conflict' | 'invalid' | 'busy' | 'unavailable';

export class ActionError extends Error {
  readonly code: ActionErrorCode;
  /** Extra fields for the HTTP answer (e.g. the slug of an existing profile). */
  readonly data: Record<string, unknown>;

  constructor(code: ActionErrorCode, message: string, data: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

export const HTTP_STATUS: Record<ActionErrorCode, number> = { not_found: 404, conflict: 409, invalid: 400, busy: 409, unavailable: 422 };

export const notFound = (what = 'not found') => new ActionError('not_found', what);
