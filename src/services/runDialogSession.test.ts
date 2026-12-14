import { describe, expect, it, vi } from "vitest";
import { createRunDialogSession } from "./runDialogSession";

/**
 * The run dialog's late-response and cleanup paths, exercised through the
 * session helper it delegates to. `submit` mirrors `handleSubmit`: it captures
 * the epoch before the execute request and only applies the response (and
 * starts live updates) if that epoch is still current.
 */
function harness() {
  const session = createRunDialogSession();
  const calls: string[] = [];
  const state = { phase: "form", executionId: null as string | null, submitting: false, error: null as string | null };
  const startLive = (id: string) => {
    const stop = vi.fn(() => calls.push(`stop:${id}`));
    session.startLive(() => {
      calls.push(`start:${id}`);
      return stop;
    });
    return stop;
  };
  const submit = async (execute: Promise<{ execution_id: string | number }>) => {
    const submitEpoch = session.epoch();
    state.submitting = true;
    try {
      const response = await execute;
      if (!session.isCurrent(submitEpoch)) return;
      state.executionId = String(response.execution_id);
      state.phase = "running";
      state.submitting = false;
      startLive(state.executionId);
    } catch (err) {
      if (!session.isCurrent(submitEpoch)) return;
      state.error = String((err as Error).message);
    } finally {
      if (session.isCurrent(submitEpoch)) state.submitting = false;
    }
  };
  // The open/path effect: close, re-open and playbook switch all stop first.
  const close = () => session.stop();
  const reopen = () => {
    session.stop();
    Object.assign(state, { phase: "form", executionId: null, error: null, submitting: false });
  };
  return { session, calls, state, submit, close, reopen, startLive };
}

const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe("run dialog session: late execute response", () => {
  it("applies the response and starts live updates when the dialog stays open", async () => {
    const h = harness();
    await h.submit(Promise.resolve({ execution_id: 42 }));
    expect(h.state).toMatchObject({ phase: "running", executionId: "42", submitting: false });
    expect(h.calls).toEqual(["start:42"]);
  });

  it("drops a response that arrives after the dialog closed", async () => {
    const h = harness();
    const d = deferred<{ execution_id: string }>();
    const pending = h.submit(d.promise);
    h.close();
    d.resolve({ execution_id: "7" });
    await pending;
    expect(h.state).toMatchObject({ phase: "form", executionId: null });
    expect(h.calls).toEqual([]);
  });

  it("drops a response that arrives after close and re-open, and leaves submitting to the new open", async () => {
    const h = harness();
    const d = deferred<{ execution_id: string }>();
    const pending = h.submit(d.promise);
    h.close();
    h.reopen();
    d.resolve({ execution_id: "7" });
    await pending;
    expect(h.state).toMatchObject({ phase: "form", executionId: null, submitting: false });
    expect(h.calls).toEqual([]);
  });

  it("drops a late execute failure after close instead of showing its error", async () => {
    const h = harness();
    const d = deferred<{ execution_id: string }>();
    const pending = h.submit(d.promise);
    h.close();
    h.reopen();
    d.reject(new Error("execute failed"));
    await pending;
    expect(h.state.error).toBeNull();
  });
});

describe("run dialog session: reopen, switch and new-run cleanup", () => {
  it("close stops the live-update session of the current run", () => {
    const h = harness();
    const stop = h.startLive("1");
    h.close();
    expect(stop).toHaveBeenCalledTimes(1);
    h.close();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("re-opening stops the previous run's live updates and invalidates its callbacks", () => {
    const h = harness();
    const stop = h.startLive("1");
    const runEpoch = h.session.epoch();
    h.close();
    h.reopen();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(h.session.isCurrent(runEpoch)).toBe(false);
  });

  it("switching playbook stops the previous live updates", () => {
    const h = harness();
    const stop = h.startLive("1");
    h.reopen();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(h.calls).toEqual(["start:1", "stop:1"]);
  });

  it("a new run stops the previous live updates and starts its own, bumping the epoch once", async () => {
    const h = harness();
    const first = h.startLive("1");
    const before = h.session.epoch();
    await h.submit(Promise.resolve({ execution_id: "2" }));
    expect(first).toHaveBeenCalledTimes(1);
    expect(h.calls).toEqual(["start:1", "stop:1", "start:2"]);
    expect(h.session.epoch()).toBe(before + 1);
  });

  it("an old run's callback is stale after a new run starts, the new run's is not", () => {
    const h = harness();
    h.startLive("1");
    const oldEpoch = h.session.epoch();
    h.startLive("2");
    expect(h.session.isCurrent(oldEpoch)).toBe(false);
    expect(h.session.isCurrent(h.session.epoch())).toBe(true);
  });

  it("a late response from an earlier submit cannot replace a newer run", async () => {
    const h = harness();
    const d = deferred<{ execution_id: string }>();
    const pending = h.submit(d.promise);
    h.close();
    h.reopen();
    await h.submit(Promise.resolve({ execution_id: "9" }));
    d.resolve({ execution_id: "7" });
    await pending;
    expect(h.state.executionId).toBe("9");
    expect(h.calls).toEqual(["start:9"]);
  });
});
