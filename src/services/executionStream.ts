import { resolveGatewayBaseUrl } from "./gatewayBaseUrl";
import { readAppEnv } from "./runtimeEnv";

/**
 * Client for the gateway's per-execution event stream,
 * `GET /events/executions/{execution_id}?session_token=…` (noetl/gateway#75).
 *
 * The stream sends `playbook/state` frames for `step.exit` and the terminal
 * `playbook.completed|failed|cancelled` event, then `stream/end` and closes.
 * Refusals (400/401/404/429/503, or an older gateway without the route) reach
 * an `EventSource` only as `onerror`, so every error is treated the same way:
 * close the stream and let the caller fall back to polling.
 */

const SESSION_TOKEN_KEY = "session_token";
const DEV_SKIP_AUTH_TOKEN = "dev-skip-auth";

export interface ExecutionStreamUrlInput {
  mode: "direct" | "gateway";
  gatewayBaseUrl: string;
  token: string | null | undefined;
  hasEventSource: boolean;
}

/** The stream URL, or null when there is no gateway session to stream with. */
export function buildExecutionStreamUrl(executionId: string, input: ExecutionStreamUrlInput): string | null {
  if (input.mode !== "gateway" || !input.hasEventSource) return null;
  const token = input.token?.trim();
  if (!token || token === DEV_SKIP_AUTH_TOKEN) return null;
  if (!/^[1-9]\d*$/.test(executionId)) return null;
  const base = input.gatewayBaseUrl.replace(/\/+$/, "");
  return `${base}/events/executions/${encodeURIComponent(executionId)}?session_token=${encodeURIComponent(token)}`;
}

/** {@link buildExecutionStreamUrl} for the running app (env, localStorage, browser). */
export function executionStreamUrl(executionId: string): string | null {
  let token: string | null = null;
  try {
    token = typeof localStorage === "undefined" ? null : localStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    token = null;
  }
  return buildExecutionStreamUrl(executionId, {
    mode: readAppEnv("VITE_API_MODE") === "direct" ? "direct" : "gateway",
    gatewayBaseUrl: resolveGatewayBaseUrl(),
    token,
    hasEventSource: typeof (globalThis as { EventSource?: unknown }).EventSource === "function",
  });
}

/** `params` of a `playbook/state` frame. */
export interface ExecutionStateFrame {
  execution_id: string;
  event_id?: string | number | null;
  event_type: string;
  step_name?: string | null;
  status?: string | null;
  at?: string | null;
  result?: unknown;
  result_truncated?: boolean;
  error?: string | null;
}

export const TERMINAL_EVENT_TYPES = new Set(["playbook.completed", "playbook.failed", "playbook.cancelled"]);

export function isTerminalFrame(frame: Pick<ExecutionStateFrame, "event_type">): boolean {
  return TERMINAL_EVENT_TYPES.has(frame.event_type);
}

/** The minimal `EventSource` surface used here (lets tests pass a fake). */
export interface EventSourceLike {
  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void;
  onerror: ((event: unknown) => void) | null;
  close(): void;
}

export interface ExecutionStreamHandlers {
  onState: (frame: ExecutionStateFrame) => void;
  /** `stream/end` arrived; `reason` is `terminal` or `expired`. */
  onEnd: (reason: string) => void;
  /** The connection failed or dropped (refusals included). Called at most once. */
  onError: () => void;
  /** Any frame arrived, `ping` included (for a stall watchdog). */
  onActivity?: () => void;
}

function parseNotification(data: unknown): Record<string, unknown> | null {
  if (typeof data !== "string") return null;
  try {
    const parsed = JSON.parse(data) as { params?: unknown };
    const params = parsed?.params;
    return params && typeof params === "object" && !Array.isArray(params)
      ? (params as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Open the stream for one execution. Returns an idempotent `close()`; after it
 * (or after `stream/end` / an error) no handler is called again.
 */
export function openExecutionStream(
  url: string,
  executionId: string,
  handlers: ExecutionStreamHandlers,
  createEventSource: (url: string) => EventSourceLike = (u) =>
    new EventSource(u) as unknown as EventSourceLike,
): () => void {
  let closed = false;
  const source = createEventSource(url);
  const close = () => {
    if (closed) return;
    closed = true;
    source.onerror = null;
    source.close();
  };

  source.addEventListener("playbook/state", (event) => {
    if (closed) return;
    const params = parseNotification(event.data);
    if (!params || String(params.execution_id ?? "") !== executionId) return;
    if (typeof params.event_type !== "string") return;
    handlers.onState(params as unknown as ExecutionStateFrame);
  });
  source.addEventListener("ping", () => {
    if (!closed) handlers.onActivity?.();
  });
  source.addEventListener("stream/end", (event) => {
    if (closed) return;
    const params = parseNotification(event.data);
    if (params && params.execution_id !== undefined && String(params.execution_id) !== executionId) return;
    close();
    handlers.onEnd(typeof params?.reason === "string" ? params.reason : "terminal");
  });
  // EventSource reconnects on its own after a drop; close instead so the
  // caller's polling fallback is the only retry path.
  source.onerror = () => {
    if (closed) return;
    close();
    handlers.onError();
  };
  return close;
}

export interface LiveExecutionOptions<T extends { status?: string }> {
  executionId: string;
  /** Stream URL, or null to poll only (direct mode, no session, old browser). */
  streamUrl: string | null;
  getExecution: (id: string) => Promise<T>;
  isTerminal: (status: string | undefined) => boolean;
  onData: (data: T) => void;
  /** The REST execution reached a terminal status. */
  onTerminal: () => void;
  /** The shared deadline passed before a terminal status. */
  onTimeout: () => void;
  /** A permanent REST refusal (401/403); updates stop. */
  onFatal: (message: string) => void;
  /** Absolute time (ms, same clock as `now`) after which updates stop. */
  deadline: number;
  pollIntervalMs?: number;
  /** Safety refresh while the stream is open. */
  streamRefreshMs?: number;
  /** No frame or ping for this long while streaming: give up on the stream. */
  stallMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  createEventSource?: (url: string) => EventSourceLike;
}

// A just-created execution can briefly 404 before its projection exists, so
// only an auth refusal is permanent; everything else retries until the deadline.
const FATAL_STATUSES = new Set([401, 403]);

/**
 * Keep the result panel's execution up to date. The stream is used only as a
 * signal: every `playbook/state` frame triggers one (coalesced) REST
 * `getExecution`, so the panel always renders the authoritative execution and
 * the #54/#58 rules (failed runs hide step output, size cap, step.exit
 * fallback) apply unchanged, whatever the stream carried (`result_truncated`
 * included). A terminal frame, `stream/end`, an error or a stall switches to
 * 2s polling once; polling also runs alone when there is no stream URL. One
 * deadline covers the whole run. Returns an idempotent `stop()`; nothing is
 * called after it.
 */
export function startLiveExecutionUpdates<T extends { status?: string }>(opts: LiveExecutionOptions<T>): () => void {
  const pollIntervalMs = opts.pollIntervalMs ?? 2000;
  const streamRefreshMs = opts.streamRefreshMs ?? 15000;
  // The gateway pings every 30s by default.
  const stallMs = opts.stallMs ?? 75000;
  const now = opts.now ?? (() => Date.now());
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));

  let stopped = false;
  let mode: "stream" | "poll" = "poll";
  let closeStream: (() => void) | null = null;
  let pollTimer: unknown = null;
  let stallTimer: unknown = null;
  let deadlineTimer: unknown = null;
  let inFlight = false;
  let refreshQueued = false;

  const clearPoll = () => {
    if (pollTimer !== null) clearTimer(pollTimer);
    pollTimer = null;
  };
  const clearStall = () => {
    if (stallTimer !== null) clearTimer(stallTimer);
    stallTimer = null;
  };
  const stopStream = () => {
    clearStall();
    const close = closeStream;
    closeStream = null;
    close?.();
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    stopStream();
    clearPoll();
    if (deadlineTimer !== null) clearTimer(deadlineTimer);
    deadlineTimer = null;
  };

  const refresh = async (): Promise<void> => {
    if (stopped) return;
    if (inFlight) {
      refreshQueued = true;
      return;
    }
    inFlight = true;
    try {
      const next = await opts.getExecution(opts.executionId);
      if (stopped) return;
      opts.onData(next);
      if (opts.isTerminal(next.status)) {
        stop();
        opts.onTerminal();
        return;
      }
    } catch (err) {
      if (stopped) return;
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (typeof status === "number" && FATAL_STATUSES.has(status)) {
        stop();
        opts.onFatal(`Execution status request failed (HTTP ${status}). Open the execution detail page for live status.`);
        return;
      }
      // 404 (not readable yet), network blip, 429 or 5xx: retry on the next
      // tick until the deadline.
    } finally {
      inFlight = false;
    }
    if (refreshQueued && !stopped) {
      refreshQueued = false;
      await refresh();
    }
  };

  const schedule = () => {
    clearPoll();
    if (stopped) return;
    const delay = mode === "stream" ? streamRefreshMs : pollIntervalMs;
    pollTimer = setTimer(() => {
      pollTimer = null;
      void refresh().then(schedule);
    }, delay);
  };

  const fallBackToPolling = () => {
    if (stopped || mode === "poll") return;
    mode = "poll";
    stopStream();
    clearPoll();
    void refresh().then(schedule);
  };

  const armStall = () => {
    clearStall();
    if (stopped || mode !== "stream") return;
    stallTimer = setTimer(() => {
      stallTimer = null;
      fallBackToPolling();
    }, stallMs);
  };

  const remaining = opts.deadline - now();
  deadlineTimer = setTimer(() => {
    deadlineTimer = null;
    if (stopped) return;
    stop();
    opts.onTimeout();
  }, Math.max(0, remaining));

  if (opts.streamUrl) {
    try {
      mode = "stream";
      closeStream = openExecutionStream(
        opts.streamUrl,
        opts.executionId,
        {
          onState: (frame) => {
            armStall();
            if (isTerminalFrame(frame)) fallBackToPolling();
            else void refresh();
          },
          onEnd: () => fallBackToPolling(),
          onError: () => fallBackToPolling(),
          onActivity: () => armStall(),
        },
        opts.createEventSource,
      );
      armStall();
    } catch {
      closeStream = null;
      mode = "poll";
    }
  }
  // First fetch right away in both modes (covers a run that finished before
  // the stream connected), then the mode's cadence.
  void refresh().then(schedule);
  return stop;
}
