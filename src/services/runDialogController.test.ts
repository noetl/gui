import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createRunDialogController,
  type LiveUpdatesArgs,
  type RunDialogControllerDeps,
} from "./runDialogController";
import type { UiSchema } from "../types";

const schema = { path: "p", version: 1, kind: "Playbook", fields: [] } as unknown as UiSchema;
let schemaFlag: boolean | undefined;
let resourceResult: { content?: string | null; version?: number } | Error = { content: null };

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let validationFailure = false;
let schemaFailure: unknown = null;
let schemaPending: Promise<UiSchema> | null = null;
const resourceCalls: Array<[string, string | number]> = [];
let resourceLoader: (() => Promise<{ content?: string | null; version?: number }>) | null = null;

beforeEach(() => {
  schemaFlag = undefined;
  resourceResult = { content: null };
  resourceLoader = null;
  resourceCalls.length = 0;
});

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

/** Real controller with recorded state setters and controllable async deps. */
function setup(options: { withoutResourceLoader?: boolean } = {}) {
  const state: Record<string, unknown> = {};
  const record = (key: string) => (value: unknown) => {
    state[key] = value;
  };
  const executes: Array<ReturnType<typeof deferred<{ execution_id: string | number }>>> = [];
  const live: Array<{ args: LiveUpdatesArgs; stop: ReturnType<typeof vi.fn> }> = [];
  const deps: RunDialogControllerDeps = {
    setPhase: record("phase"),
    setError: record("error"),
    setExecutionId: record("executionId"),
    setExecutionData: record("executionData"),
    setSubmitting: record("submitting"),
    setSchema: record("schema"),
    setFieldsValue: () => {},
    resetFields: () => {},
    validateFields: async () => {
      if (validationFailure) throw { errorFields: [{ name: "x" }] };
      return {};
    },
    buildWorkload: () => ({}),
    loadSchema: async () => {
      if (schemaFailure) throw schemaFailure;
      if (schemaPending) return schemaPending;
      return schemaFlag === undefined ? schema : ({ ...schema, exposed_in_ui: schemaFlag } as UiSchema);
    },
    loadResource: options.withoutResourceLoader
      ? undefined
      : async (path, version) => {
          resourceCalls.push([path, version]);
          if (resourceLoader) return resourceLoader();
          if (resourceResult instanceof Error) throw resourceResult;
          return resourceResult;
        },
    execute: () => {
      const d = deferred<{ execution_id: string | number }>();
      executes.push(d);
      return d.promise;
    },
    startLiveUpdates: (args) => {
      const stop = vi.fn();
      live.push({ args, stop });
      return stop;
    },
    streamUrl: () => null,
    pollTimeoutMs: 300_000,
    pollIntervalMs: 2000,
  };
  const controller = createRunDialogController(() => deps);
  // React runs the effect: first for the initial render, cleanup on change/unmount.
  let cleanup: () => void = () => {};
  const render = (open: boolean, path: string | undefined = "p") => {
    cleanup();
    cleanup = controller.openEffect(Boolean(open && path), path);
  };
  const unmount = () => cleanup();
  return {
    controller,
    state,
    executes,
    live,
    render,
    unmount,
    resourceCalls,
    setSchemaFlag: (flag: boolean) => {
      schemaFlag = flag;
    },
    setResource: (r: typeof resourceResult) => {
      resourceResult = r;
    },
    setResourceLoader: (fn: typeof resourceLoader) => {
      resourceLoader = fn;
    },
  };
}

async function startRun(h: ReturnType<typeof setup>, id: string) {
  const pending = h.controller.submit({ path: "p", schema });
  await flush();
  h.executes[h.executes.length - 1].resolve({ execution_id: id });
  await pending;
}

describe("run dialog controller: late execute response", () => {
  it("applies the response and starts live updates while the dialog stays open", async () => {
    const h = setup();
    h.render(true);
    await startRun(h, "42");
    expect(h.state).toMatchObject({ phase: "running", executionId: "42", submitting: false });
    expect(h.live.map((l) => l.args.executionId)).toEqual(["42"]);
  });

  it("drops a response that arrives after the dialog closed", async () => {
    const h = setup();
    h.render(true);
    const pending = h.controller.submit({ path: "p", schema });
    await flush();
    h.render(false);
    h.executes[0].resolve({ execution_id: "7" });
    await pending;
    expect(h.state.phase).not.toBe("running");
    expect(h.state.executionId).not.toBe("7");
    expect(h.live).toHaveLength(0);
  });

  it("drops a response that arrives after close and re-open, and a newer submit still works", async () => {
    const h = setup();
    h.render(true);
    const pending = h.controller.submit({ path: "p", schema });
    await flush();
    h.render(false);
    h.render(true);
    expect(h.state.submitting).toBe(false);
    h.executes[0].resolve({ execution_id: "7" });
    await pending;
    expect(h.state.executionId).not.toBe("7");
    expect(h.live).toHaveLength(0);
    await startRun(h, "8");
    expect(h.state).toMatchObject({ phase: "running", executionId: "8" });
    expect(h.live.map((l) => l.args.executionId)).toEqual(["8"]);
  });

  it("drops a late execute failure after close instead of showing its error", async () => {
    const h = setup();
    h.render(true);
    const pending = h.controller.submit({ path: "p", schema });
    await flush();
    h.render(false);
    h.render(true);
    h.state.error = null;
    h.executes[0].reject(new Error("execute failed"));
    await pending;
    expect(h.state.error).toBeNull();
  });

  it("drops a response that arrives after switching to another playbook", async () => {
    const h = setup();
    h.render(true, "a");
    const pending = h.controller.submit({ path: "a", schema });
    await flush();
    h.render(true, "b");
    h.executes[0].resolve({ execution_id: "7" });
    await pending;
    expect(h.state.executionId).not.toBe("7");
    expect(h.live).toHaveLength(0);
  });
});

describe("run dialog controller: close, reopen, switch and new-run cleanup", () => {
  it("closing the dialog stops the live updates of the running execution once", async () => {
    const h = setup();
    h.render(true);
    await startRun(h, "1");
    h.render(false);
    expect(h.live[0].stop).toHaveBeenCalledTimes(1);
  });

  it("unmounting stops live updates", async () => {
    const h = setup();
    h.render(true);
    await startRun(h, "1");
    h.unmount();
    expect(h.live[0].stop).toHaveBeenCalledTimes(1);
  });

  it("re-opening after close starts a fresh form with no live session left over", async () => {
    const h = setup();
    h.render(true);
    await startRun(h, "1");
    h.render(false);
    h.render(true);
    await flush();
    expect(h.live[0].stop).toHaveBeenCalledTimes(1);
    expect(h.live).toHaveLength(1);
    expect(h.state).toMatchObject({ phase: "form", executionId: null, executionData: null, error: null });
  });

  it("switching playbook stops the previous run's live updates", async () => {
    const h = setup();
    h.render(true, "a");
    await startRun(h, "1");
    h.render(true, "b");
    expect(h.live[0].stop).toHaveBeenCalledTimes(1);
  });

  it("callbacks of a stopped run are ignored after close, re-open or a new run", async () => {
    const h = setup();
    h.render(true);
    await startRun(h, "1");
    const first = h.live[0].args;
    h.render(false);
    h.render(true);
    await flush();
    h.state.executionData = null;
    first.onData({ status: "completed" } as never);
    first.onTerminal();
    first.onTimeout();
    first.onFatal("nope");
    expect(h.state.executionData).toBeNull();
    expect(h.state.phase).toBe("form");
    expect(h.state.error).toBeNull();

    await startRun(h, "2");
    const second = h.live[1].args;
    await startRun(h, "3");
    expect(h.live[1].stop).toHaveBeenCalledTimes(1);
    h.state.executionData = null;
    second.onData({ status: "running" } as never);
    second.onTerminal();
    expect(h.state.executionData).toBeNull();
    expect(h.state.phase).toBe("running");
    h.live[2].args.onData({ status: "running" } as never);
    expect(h.state.executionData).toEqual({ status: "running" });
  });

  it("current-run callbacks still update the dialog", async () => {
    const h = setup();
    h.render(true);
    await startRun(h, "1");
    h.live[0].args.onTerminal();
    expect(h.state.phase).toBe("terminal");
  });
});

describe("run dialog controller: validation and schema loading", () => {
  it("a form validation failure leaves the form open without an error or a run", async () => {
    const h = setup();
    h.render(true);
    validationFailure = true;
    await h.controller.submit({ path: "p", schema });
    validationFailure = false;
    expect(h.executes).toHaveLength(0);
    expect(h.state.submitting).toBe(false);
    expect(h.state.error ?? null).toBeNull();
    expect(h.live).toHaveLength(0);
  });

  it("does nothing when the schema blocks the run or is missing", async () => {
    const h = setup();
    h.render(true);
    await h.controller.submit({ path: "p", schema: null });
    await h.controller.submit({ path: "p", schema: { ...schema, exposed_in_ui: false } as UiSchema });
    expect(h.executes).toHaveLength(0);
    expect(h.state.submitting).toBe(false);
  });

  it("loads the schema on open, pre-fills defaults and reaches the form phase", async () => {
    const h = setup();
    h.render(true);
    expect(h.state.phase).toBe("loading-schema");
    await flush();
    expect(h.state.phase).toBe("form");
    // This harness supplies loadResource, so the loaded schema is copied with
    // the resolved flag (here unknown: the resource has no content).
    expect(h.resourceCalls).toEqual([["p", 1]]);
    // Strict, so a copy that dropped the exposed_in_ui key would fail.
    expect(h.state.schema).toStrictEqual({ ...schema, exposed_in_ui: undefined });
    expect(h.state.schema).not.toBe(schema);
  });

  it("passes the loaded schema through unchanged when there is no resource loader", async () => {
    const h = setup({ withoutResourceLoader: true });
    h.render(true);
    await flush();
    expect(h.state.phase).toBe("form");
    // Same object, so nothing was copied or rewritten (the pre-#65 behaviour).
    expect(h.state.schema).toBe(schema);
    expect(h.resourceCalls).toEqual([]);
  });

  it("keeps a ui_schema exposed_in_ui: false as is when there is no resource loader", async () => {
    const h = setup({ withoutResourceLoader: true });
    h.setSchemaFlag(false);
    h.render(true);
    await flush();
    expect(h.state.phase).toBe("form");
    // loadSchema returns its own object carrying the flag here; it must be stored as is.
    expect(h.state.schema).toStrictEqual({ ...schema, exposed_in_ui: false });
    expect((h.state.schema as UiSchema).exposed_in_ui).toBe(false);
  });

  it("shows schema-error with the server detail when the schema fails to load", async () => {
    const h = setup();
    schemaFailure = { response: { data: { detail: "no ui_schema" } } };
    h.render(true);
    await flush();
    schemaFailure = null;
    expect(h.state.phase).toBe("schema-error");
    expect(h.state.error).toBe("no ui_schema");
  });

  it("drops a schema response that resolves after the dialog closed", async () => {
    const h = setup();
    const d = deferred<UiSchema>();
    schemaPending = d.promise;
    h.render(true);
    h.render(false);
    d.resolve(schema);
    await flush();
    schemaPending = null;
    expect(h.state.schema).not.toBe(schema);
    expect(h.state.phase).not.toBe("form");
  });
});

describe("run dialog controller: exposed_in_ui tri-state from the resource YAML", () => {
  const yamlDoc = (flag: string) => `kind: Playbook\nmetadata:\n  name: demo\n${flag}`;
  const withResource = async (
    schemaFlag: boolean,
    resource: { content?: string | null; version?: number } | Error,
  ) => {
    const h = setup();
    h.setSchemaFlag(schemaFlag);
    h.setResource(resource);
    h.render(true);
    await flush();
    return h;
  };

  it("does not block when ui_schema says false but the YAML has no flag", async () => {
    const h = await withResource(false, { version: 1, content: yamlDoc("") });
    expect((h.state.schema as UiSchema).exposed_in_ui).toBeUndefined();
  });
  it("blocks when the YAML explicitly says false", async () => {
    const h = await withResource(false, { version: 1, content: yamlDoc("  exposed_in_ui: false\n") });
    expect((h.state.schema as UiSchema).exposed_in_ui).toBe(false);
  });
  it("treats a failed resource fetch as unknown", async () => {
    const h = await withResource(false, new Error("boom"));
    expect((h.state.schema as UiSchema).exposed_in_ui).toBeUndefined();
    expect(h.state.phase).toBe("form");
  });
  it("blocks when ui_schema says true but the YAML at the same version says false", async () => {
    const h = await withResource(true, { version: 1, content: yamlDoc("  exposed_in_ui: false\n") });
    expect((h.state.schema as UiSchema).exposed_in_ui).toBe(false);
  });

  it("drops a resource response that arrives after the dialog closed", async () => {
    const h = setup();
    h.setSchemaFlag(false);
    let release!: (v: { content?: string | null; version?: number }) => void;
    h.setResourceLoader(() => new Promise((r) => (release = r)));
    h.render(true);
    await flush();
    h.render(false);
    const before = { ...h.state };
    release({ version: 1, content: yamlDoc("  exposed_in_ui: false\n") });
    await flush();
    expect(h.state.schema).toBe(before.schema);
    expect(h.state.phase).not.toBe("form");
  });

  it("requests the resource for the schema's version", async () => {
    const h = await withResource(false, { version: 1, content: yamlDoc("") });
    expect(h.resourceCalls).toEqual([["p", 1]]);
  });
});
