/**
 * Process-local operational counters for the hosted MCP server (per tool: calls, errors, latency, error codes; plus onboarding / OAuth / session events).
 * Purely additive: nothing here changes a tool's input, output or error shape. Counters live in memory of ONE instance and restart at zero with it,
 * so read them as "since this process started" (the response says when). No user data, no arguments and no organization ids are ever recorded.
 * Exposed by http.ts as GET /metrics ONLY when GAMBOT_METRICS_TOKEN is set (Bearer), so it is off unless the owner turns it on.
 */

interface ToolStat {
  calls: number;
  errors: number;
  totalMs: number;
  maxMs: number;
  lastErrorAt?: string;
  errorCodes: Record<string, number>;
}

const startedAt = Date.now();
const tools = new Map<string, ToolStat>();
const events = new Map<string, number>();

/** Record one tool call. `errorCode` is the agent-facing error_code of a failed call (e.g. RATE_LIMITED); omit it on success. */
export function recordToolCall(tool: string, ok: boolean, ms: number, errorCode?: string): void {
  let s = tools.get(tool);
  if (!s) {
    s = { calls: 0, errors: 0, totalMs: 0, maxMs: 0, errorCodes: {} };
    tools.set(tool, s);
  }
  s.calls++;
  s.totalMs += Math.max(0, ms);
  if (ms > s.maxMs) s.maxMs = ms;
  if (!ok) {
    s.errors++;
    s.lastErrorAt = new Date().toISOString();
    const code = (errorCode || "UNKNOWN").slice(0, 60);
    s.errorCodes[code] = (s.errorCodes[code] ?? 0) + 1;
  }
}

/** Count a named event: mcp_initialize, onboarding_initialize, oauth_consent_ok, oauth_consent_failed, session_not_found. */
export function recordEvent(name: string): void {
  events.set(name, (events.get(name) ?? 0) + 1);
}

export function metricsSnapshot(): Record<string, unknown> {
  let calls = 0;
  let errors = 0;
  const perTool = [...tools.entries()]
    .map(([name, s]) => {
      calls += s.calls;
      errors += s.errors;
      return {
        tool: name,
        calls: s.calls,
        errors: s.errors,
        errorRate: s.calls ? Math.round((s.errors / s.calls) * 1000) / 1000 : 0,
        avgMs: s.calls ? Math.round(s.totalMs / s.calls) : 0,
        maxMs: Math.round(s.maxMs),
        lastErrorAt: s.lastErrorAt ?? null,
        errorCodes: s.errorCodes,
      };
    })
    .sort((a, b) => b.calls - a.calls);
  return {
    since: new Date(startedAt).toISOString(),
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    note: "Per instance, since this process started. Not shared between instances.",
    totals: { calls, errors, errorRate: calls ? Math.round((errors / calls) * 1000) / 1000 : 0 },
    events: Object.fromEntries([...events.entries()].sort()),
    tools: perTool,
  };
}

/** Test helper. */
export function resetMetrics(): void {
  tools.clear();
  events.clear();
}
