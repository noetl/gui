import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./gatewayBaseUrl", () => ({ resolveGatewayBaseUrl: () => "https://gw.example" }));
vi.mock("./runtimeEnv", () => ({ readAppEnv: () => "" }));

import {
  buildExecutionStreamUrl,
  openExecutionStream,
  startLiveExecutionUpdates,
  type EventSourceLike,
} from "./executionStream";

class FakeSource implements EventSourceLike {
  listeners = new Map<string, Array<(e: { data?: unknown }) => void>>();
  onerror: ((e: unknown) => void) | null = null;
  closed = 0;
  constructor(public url: string) {}
  addEventListener(type: string, fn: (e: { data?: unknown }) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  close() {
    this.closed += 1;
  }
  emit(type: string, params?: Record<string, unknown>) {
    const data = params === undefined ? undefined : JSON.stringify({ jsonrpc: "2.0", method: type, params });
    (this.listeners.get(type) ?? []).forEach((fn) => fn({ data }));
  }
  fail() {
    this.onerror?.({});
  }
}

const gw = { mode: "gateway" as const, gatewayBaseUrl: "https://gw.example/", token: "tok en", hasEventSource: true };

describe("buildExecutionStreamUrl", () => {
  it("builds the per-execution URL with an encoded session token", () => {
    expect(buildExecutionStreamUrl("42", gw)).toBe("https://gw.example/events/executions/42?session_token=tok%20en");
  });
  it("returns null without a usable gateway session", () => {
    expect(buildExecutionStreamUrl("42", { ...gw, mode: "direct" })).toBeNull();
    expect(buildExecutionStreamUrl("42", { ...gw, token: null })).toBeNull();
    expect(buildExecutionStreamUrl("42", { ...gw, token: " " })).toBeNull();
    expect(buildExecutionStreamUrl("42", { ...gw, token: "dev-skip-auth" })).toBeNull();
    expect(buildExecutionStreamUrl("42", { ...gw, hasEventSource: false })).toBeNull();
    expect(buildExecutionStreamUrl("abc", gw)).toBeNull();
    expect(buildExecutionStreamUrl("0", gw)).toBeNull();
  });
});

describe("openExecutionStream", () => {
  const setup = () => {
    let source!: FakeSource;
    const handlers = { onState: vi.fn(), onEnd: vi.fn(), onError: vi.fn(), onActivity: vi.fn() };
    const close = openExecutionStream("u", "42", handlers, (url) => (source = new FakeSource(url)));
    return { source, handlers, close };
  };

  it("passes matching playbook/state frames and ignores others", () => {
    const { source, handlers } = setup();
    source.emit("playbook/state", { execution_id: "42", event_type: "step.exit", result: null, result_truncated: true });
    source.emit("playbook/state", { execution_id: "7", event_type: "step.exit" });
    source.emit("playbook/state", { execution_id: "42" });
    (source.listeners.get("playbook/state") ?? []).forEach((fn) => fn({ data: "not json" }));
    expect(handlers.onState).toHaveBeenCalledTimes(1);
    expect(handlers.onState.mock.calls[0][0]).toMatchObject({ event_type: "step.exit", result_truncated: true });
  });

  it("closes on stream/end and reports its reason", () => {
    const { source, handlers } = setup();
    source.emit("stream/end", { execution_id: "42", reason: "expired" });
    expect(source.closed).toBe(1);
    expect(handlers.onEnd).toHaveBeenCalledWith("expired");
    source.emit("playbook/state", { execution_id: "42", event_type: "step.exit" });
    expect(handlers.onState).not.toHaveBeenCalled();
  });

  it("closes once on error, stopping EventSource auto-reconnect", () => {
    const { source, handlers, close } = setup();
    source.fail();
    source.fail();
    close();
    expect(source.closed).toBe(1);
    expect(handlers.onError).toHaveBeenCalledTimes(1);
  });

  it("reports ping activity and is silent after close()", () => {
    const { source, handlers, close } = setup();
    source.emit("ping", {});
    expect(handlers.onActivity).toHaveBeenCalledTimes(1);
    close();
    close();
    source.emit("ping", {});
    source.emit("stream/end", { execution_id: "42", reason: "terminal" });
    expect(source.closed).toBe(1);
    expect(handlers.onActivity).toHaveBeenCalledTimes(1);
    expect(handlers.onEnd).not.toHaveBeenCalled();
  });
});

describe("startLiveExecutionUpdates", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  type Exec = { status?: string; n?: number };
  const flush = async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  };

  const setup = (overrides: Partial<Parameters<typeof startLiveExecutionUpdates<Exec>>[0]> = {}) => {
    const sources: FakeSource[] = [];
    const responses: Exec[] = [];
    const getExecution = vi.fn(async () => responses.shift() ?? { status: "running" });
    const cb = { onData: vi.fn(), onTerminal: vi.fn(), onTimeout: vi.fn(), onFatal: vi.fn() };
    const stop = startLiveExecutionUpdates<Exec>({
      executionId: "42",
      streamUrl: "https://gw/events/executions/42?session_token=t",
      getExecution,
      isTerminal: (s) => s === "completed" || s === "failed",
      ...cb,
      deadline: Date.now() + 300_000,
      createEventSource: (url) => {
        const s = new FakeSource(url);
        sources.push(s);
        return s;
      },
      ...overrides,
    });
    return { sources, responses, getExecution, cb, stop };
  };

  it("refreshes once at start and on each state frame instead of polling every 2s", async () => {
    const { sources, getExecution } = setup();
    await flush();
    expect(sources).toHaveLength(1);
    expect(getExecution).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6000);
    expect(getExecution).toHaveBeenCalledTimes(1);
    sources[0].emit("playbook/state", { execution_id: "42", event_type: "step.exit", result: null, result_truncated: true });
    await flush();
    expect(getExecution).toHaveBeenCalledTimes(2);
  });

  it("fetches the full execution after a terminal frame and stops on a terminal status", async () => {
    const { sources, responses, getExecution, cb } = setup();
    await flush();
    responses.push({ status: "completed", n: 1 });
    sources[0].emit("playbook/state", { execution_id: "42", event_type: "playbook.completed" });
    sources[0].emit("stream/end", { execution_id: "42", reason: "terminal" });
    await flush();
    expect(sources[0].closed).toBe(1);
    expect(getExecution).toHaveBeenCalledTimes(2);
    expect(cb.onData).toHaveBeenLastCalledWith({ status: "completed", n: 1 });
    expect(cb.onTerminal).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(getExecution).toHaveBeenCalledTimes(2);
  });

  it("falls back to 2s polling once when the stream errors (old gateway, refusal, drop)", async () => {
    const { sources, getExecution } = setup();
    await flush();
    sources[0].fail();
    sources[0].emit("stream/end", { execution_id: "42", reason: "expired" });
    await flush();
    expect(getExecution).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(getExecution).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(2000);
    expect(getExecution).toHaveBeenCalledTimes(4);
  });

  it("switches to an immediate refresh plus 2s polling on stream/end alone", async () => {
    const { sources, getExecution } = setup();
    await flush();
    sources[0].emit("stream/end", { execution_id: "42", reason: "expired" });
    await flush();
    expect(sources[0].closed).toBe(1);
    expect(getExecution).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(getExecution).toHaveBeenCalledTimes(3);
  });

  it("falls back to polling when the stream stalls (no frames or pings)", async () => {
    const { sources, getExecution } = setup({ stallMs: 5000, streamRefreshMs: 60_000 });
    await flush();
    await vi.advanceTimersByTimeAsync(4000);
    sources[0].emit("ping", {});
    await vi.advanceTimersByTimeAsync(4000);
    expect(sources[0].closed).toBe(0);
    await vi.advanceTimersByTimeAsync(1500);
    expect(sources[0].closed).toBe(1);
    const calls = getExecution.mock.calls.length;
    await vi.advanceTimersByTimeAsync(2000);
    expect(getExecution.mock.calls.length).toBe(calls + 1);
  });

  it("polls only when there is no stream URL", async () => {
    const { sources, getExecution } = setup({ streamUrl: null });
    await flush();
    expect(sources).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(4000);
    expect(getExecution).toHaveBeenCalledTimes(3);
  });

  it("stops with a message on a permanent REST refusal", async () => {
    const getExecution = vi.fn(async () => {
      throw { response: { status: 403 } };
    });
    const { cb, sources } = setup({ getExecution });
    await flush();
    expect(cb.onFatal).toHaveBeenCalledTimes(1);
    expect(sources[0].closed).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(getExecution).toHaveBeenCalledTimes(1);
  });

  it("retries a 404 (execution not readable yet) instead of stopping", async () => {
    let calls = 0;
    const getExecution = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw { response: { status: 404 } };
      return { status: "completed" };
    });
    const { cb, sources } = setup({ getExecution, streamUrl: null });
    await flush();
    expect(cb.onFatal).not.toHaveBeenCalled();
    expect(sources).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(getExecution).toHaveBeenCalledTimes(2);
    expect(cb.onTerminal).toHaveBeenCalledTimes(1);
  });

  it("coalesces frames that arrive during a request into one follow-up fetch", async () => {
    const resolvers: Array<(v: Exec) => void> = [];
    const getExecution = vi.fn(() => new Promise<Exec>((r) => resolvers.push(r)));
    const { sources } = setup({ getExecution });
    expect(getExecution).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 3; i += 1) {
      sources[0].emit("playbook/state", { execution_id: "42", event_type: "step.exit" });
    }
    expect(getExecution).toHaveBeenCalledTimes(1);
    resolvers[0]({ status: "running" });
    await flush();
    expect(getExecution).toHaveBeenCalledTimes(2);
    resolvers[1]({ status: "running" });
    await flush();
    expect(getExecution).toHaveBeenCalledTimes(2);
  });

  it("keeps one deadline for the whole run", async () => {
    const { cb, sources } = setup({ deadline: Date.now() + 10_000, stallMs: 60_000 });
    await flush();
    sources[0].fail();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(cb.onTimeout).toHaveBeenCalledTimes(1);
  });

  it("stop() closes the stream and silences every callback", async () => {
    let resolve!: (v: Exec) => void;
    const getExecution = vi.fn(() => new Promise<Exec>((r) => (resolve = r)));
    const { cb, sources, stop } = setup({ getExecution });
    stop();
    stop();
    expect(sources[0].closed).toBe(1);
    resolve({ status: "completed" });
    await flush();
    await vi.advanceTimersByTimeAsync(400_000);
    expect(cb.onData).not.toHaveBeenCalled();
    expect(cb.onTerminal).not.toHaveBeenCalled();
    expect(cb.onTimeout).not.toHaveBeenCalled();
    expect(getExecution).toHaveBeenCalledTimes(1);
  });
});
