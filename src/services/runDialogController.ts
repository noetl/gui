import type { ExecutionData, UiSchema } from "../types";
import { resolveExposedInUi } from "./exposedInUi";

/**
 * Run / live-update lifecycle of the playbook run dialog, without React.
 *
 * Owns the epoch counter and the current live-update session. Every dialog
 * close, re-open or playbook switch (and every new run) bumps the epoch and
 * stops the current live-update session; asynchronous work captures the epoch
 * it started under and drops its result once the epoch has moved on.
 *
 * Moved out of `PlaybookRunDialog` without behaviour changes so the late
 * execute response and the close / re-open / new-run cleanup paths can be
 * unit-tested with the same code the dialog runs.
 */

/** True only when the ui_schema explicitly says `exposed_in_ui === false`. */
export function isRunBlockedByUiSchema(schema: Pick<UiSchema, "exposed_in_ui"> | null | undefined): boolean {
  return schema?.exposed_in_ui === false;
}

export type RunPhase = "form" | "loading-schema" | "schema-error" | "running" | "terminal";

const TERMINAL_STATUSES = new Set(["completed", "failed", "cancelled"]);

export function isTerminalStatus(status?: string): boolean {
  if (!status) return false;
  return TERMINAL_STATUSES.has(status.toLowerCase());
}

export interface RunDialogStateSetters {
  setPhase: (phase: RunPhase) => void;
  setError: (error: string | null) => void;
  setExecutionId: (id: string | null) => void;
  setExecutionData: (data: ExecutionData | null) => void;
  setSubmitting: (submitting: boolean) => void;
}

/** Arguments of the live-update starter (`startLiveExecutionUpdates`). */
export interface LiveUpdatesArgs {
  executionId: string;
  streamUrl: string | null;
  isTerminal: (status: string | undefined) => boolean;
  onData: (data: ExecutionData) => void;
  onTerminal: () => void;
  onTimeout: () => void;
  onFatal: (message: string) => void;
  deadline: number;
  pollIntervalMs: number;
}

export interface RunDialogControllerDeps extends RunDialogStateSetters {
  startLiveUpdates: (args: LiveUpdatesArgs) => () => void;
  streamUrl: (executionId: string) => string | null;
  execute: (request: {
    path: string;
    version: string | number;
    workload: Record<string, unknown>;
  }) => Promise<{ execution_id: string | number }>;
  validateFields: () => Promise<Record<string, unknown>>;
  buildWorkload: (values: Record<string, unknown>, fields: UiSchema["fields"]) => Record<string, unknown>;
  loadSchema: (path: string) => Promise<UiSchema>;
  /** Resource YAML for the schema's version, used to read `exposed_in_ui` as a tri-state. */
  loadResource?: (path: string, version: string | number) => Promise<{ content?: string | null; version?: number | string | null }>;
  resetFields: () => void;
  setSchema: (schema: UiSchema | null) => void;
  setFieldsValue: (values: Record<string, unknown>) => void;
  pollTimeoutMs: number;
  pollIntervalMs: number;
  now?: () => number;
}

export interface SubmitInput {
  path?: string;
  schema: UiSchema | null;
}

export interface RunDialogController {
  /** Stop live updates and invalidate pending async work (close, unmount). */
  stop(): void;
  epoch(): number;
  /**
   * The dialog's open/path effect. Returns its cleanup. `isOpen` is `open &&
   * path`; when false the dialog only stops live updates.
   */
  openEffect(isOpen: boolean, path: string | undefined): () => void;
  submit(input: SubmitInput): Promise<void>;
}

export function createRunDialogController(getDeps: () => RunDialogControllerDeps): RunDialogController {
  const deps: RunDialogControllerDeps = new Proxy({} as RunDialogControllerDeps, {
    get: (_target, key) => {
      const current = getDeps() as unknown as Record<string | symbol, unknown>;
      const value = current[key];
      return typeof value === "function"
        ? (...args: unknown[]) => (value as (...a: unknown[]) => unknown)(...args)
        : value;
    },
  });
  let epoch = 0;
  let liveStop: (() => void) | null = null;

  const stop = () => {
    epoch += 1;
    const s = liveStop;
    liveStop = null;
    s?.();
  };

  const startLive = (id: string) => {
    stop();
    const runEpoch = epoch;
    const current = () => runEpoch === epoch;
    const live = (fn: () => void) => () => {
      if (current()) fn();
    };
    liveStop = deps.startLiveUpdates({
      executionId: id,
      streamUrl: deps.streamUrl(id),
      isTerminal: isTerminalStatus,
      onData: (next) => {
        if (current()) deps.setExecutionData(next);
      },
      onTerminal: live(() => deps.setPhase("terminal")),
      onTimeout: live(() => {
        deps.setPhase("terminal");
        deps.setError("Timed out waiting for the run to finish. Open the execution detail page for live status.");
      }),
      onFatal: (message) => {
        if (!current()) return;
        deps.setPhase("terminal");
        deps.setError(message);
      },
      deadline: (deps.now ?? Date.now)() + deps.pollTimeoutMs,
      pollIntervalMs: deps.pollIntervalMs,
    });
  };

  const submit = async ({ path, schema }: SubmitInput) => {
    if (!path || !schema || isRunBlockedByUiSchema(schema)) return;
    // The dialog may close or switch playbook while the execute request is
    // in flight; every close bumps the epoch, so a late response is dropped.
    const submitEpoch = epoch;
    deps.setSubmitting(true);
    // Clear any error / stale execution data from a previous attempt so
    // a successful resubmit doesn't keep showing a leftover warning in
    // the result panel.
    deps.setError(null);
    deps.setExecutionData(null);
    try {
      const values = await deps.validateFields();
      const workload = deps.buildWorkload(values, schema.fields);
      const response = await deps.execute({
        path,
        // Pin to the same version the ui_schema came from. Without this
        // an upstream catalog re-register between schema fetch and run
        // could route the click to a different version than the form
        // shape expects.
        version: schema.version || "latest",
        workload,
      });
      if (submitEpoch !== epoch) return;
      const runId = String(response.execution_id);
      deps.setExecutionId(runId);
      deps.setPhase("running");
      // startLive bumps the epoch, so release `submitting` first.
      deps.setSubmitting(false);
      startLive(runId);
    } catch (err: any) {
      // Form validation failures from validateFields() carry
      // .errorFields; surface them above the form rather than as a
      // toast/inline panel by leaving the form open.
      if (err?.errorFields) {
        deps.setSubmitting(false);
        return;
      }
      if (submitEpoch !== epoch) return;
      const detail = err?.response?.data?.detail || err?.message || "execute failed";
      deps.setError(String(detail));
    } finally {
      // A newer open/run owns `submitting` once the epoch has moved on.
      if (submitEpoch === epoch) deps.setSubmitting(false);
    }
  };

  const openEffect = (isOpen: boolean, path: string | undefined): (() => void) => {
    if (!isOpen || !path) {
      stop();
      return () => {};
    }
    stop();
    deps.setSubmitting(false);
    deps.setPhase("loading-schema");
    deps.setSchema(null);
    deps.setError(null);
    deps.setExecutionId(null);
    deps.setExecutionData(null);
    deps.resetFields();

    let cancelled = false;
    deps
      .loadSchema(path)
      .then(async (loaded) => {
        if (cancelled) return;
        let resource: { content?: string | null; version?: number | string | null } | null = null;
        if (deps.loadResource) {
          try {
            resource = await deps.loadResource(path, loaded.version);
          } catch {
            resource = null;
          }
        }
        if (cancelled) return;
        const next: UiSchema = deps.loadResource
          ? { ...loaded, exposed_in_ui: resolveExposedInUi(loaded, resource) }
          : loaded;
        deps.setSchema(next);
        deps.setPhase("form");
        // Pre-populate defaults so simple "click run" cases work without
        // the user typing anything.
        const initial: Record<string, unknown> = {};
        for (const field of next.fields) {
          if (field.default !== undefined && field.default !== null) {
            initial[field.name] = field.default as unknown;
          }
        }
        deps.setFieldsValue(initial);
      })
      .catch((err) => {
        if (cancelled) return;
        const detail = err?.response?.data?.detail || err?.message || "ui_schema unavailable";
        deps.setError(String(detail));
        deps.setPhase("schema-error");
      });

    return () => {
      cancelled = true;
      stop();
    };
  };

  return { stop, epoch: () => epoch, openEffect, submit };
}
