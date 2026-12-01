// What AI clients did over MCP, for the status page: the last tool calls (tool, profile, outcome). In memory only, so
// it starts empty after a restart.

export interface AiAction { at: number; client: string; tool: string; profile?: string; ok: boolean; error?: string }

const MAX = 50;
const actions: AiAction[] = [];

export function recordAiAction(a: AiAction): void {
  actions.unshift({ ...a, ...(a.error ? { error: a.error.slice(0, 200) } : {}) });
  if (actions.length > MAX) actions.length = MAX;
}

/** Newest first. */
export const aiActions = (): AiAction[] => [...actions];

/** For tests. */
export function clearAiActions(): void {
  actions.length = 0;
}
