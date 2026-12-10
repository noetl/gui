import { describe, expect, it } from "vitest";
import type { ExecutionData, ExecutionEvent } from "../types";
import {
  RESULT_TEXT_MAX_CHARS,
  extractAgentText,
  extractTerminalStepOutput,
  isUnsuccessfulStatus,
  selectTerminalStepOutput,
  stepExitData,
  truncateForDisplay,
} from "./agentResult";

// Fixtures follow the verified GET /api/executions/{id} event shape
// (noetl/server services/execution.rs ExecutionEvent: event_id,
// event_type, node_name, status, created_at, result, error), with the
// worker payload stored as result.context (handlers/events.rs
// build_result_object) and the terminal event written as
// {node_name: "playbook", result: {status: "COMPLETED"}}.

const ev = (
  event_id: number,
  event_type: string,
  node_name?: string,
  result?: unknown,
): ExecutionEvent => ({
  execution_id: "1",
  event_id,
  event_type,
  node_name,
  status: "COMPLETED",
  result: result as ExecutionEvent["result"],
});

const exec = (events: unknown[]): ExecutionData => ({
  execution_id: "1",
  path: "demo/playbook",
  version: "1",
  status: "completed",
  start_time: "2026-12-07T00:00:00Z",
  progress: 100,
  events: events as ExecutionEvent[],
});

const completed = (id: number) => ev(id, "playbook.completed", "playbook", { status: "COMPLETED" });
const exit = (id: number, step: string, data?: unknown) =>
  ev(id, "step.exit", step, data === undefined ? { status: "COMPLETED" } : { status: "COMPLETED", context: { data } });

describe("extractTerminalStepOutput", () => {
  it("returns the terminal step's data once playbook.completed fires", () => {
    const execution = exec([
      ev(1, "playbook.started", "playbook", { status: "STARTED" }),
      ev(2, "step.enter", "start", { status: "STARTED" }),
      exit(3, "start", { rows: 1 }),
      ev(4, "step.enter", "summarize", { status: "STARTED" }),
      exit(5, "summarize", { answer: 42, items: ["a", "b"] }),
      completed(6),
    ]);
    expect(extractTerminalStepOutput(execution)).toEqual({
      data: { answer: 42, items: ["a", "b"] },
      step: "summarize",
      source: "terminal",
    });
  });

  it("returns string data as text", () => {
    const execution = exec([exit(1, "reply", "hello world"), completed(2)]);
    expect(extractTerminalStepOutput(execution)).toEqual({ text: "hello world", step: "reply", source: "terminal" });
  });

  it("orders by event_id, not array position", () => {
    const execution = exec([completed(9), exit(5, "last", { v: "last" }), exit(3, "first", { v: "first" })]);
    expect(extractTerminalStepOutput(execution)?.step).toBe("last");
  });

  it("ignores step.exit events after playbook.completed", () => {
    const execution = exec([exit(1, "real", { v: 1 }), completed(2), exit(3, "late", { v: 2 })]);
    expect(extractTerminalStepOutput(execution)?.step).toBe("real");
  });

  it("falls back to the latest step.exit with data when the terminal step is a noop", () => {
    const execution = exec([
      exit(1, "fetch", { rows: [1] }),
      exit(2, "transform", { rows: [1, 2] }),
      exit(3, "end"),
      completed(4),
    ]);
    expect(extractTerminalStepOutput(execution)).toEqual({
      data: { rows: [1, 2] },
      step: "transform",
      source: "fallback",
    });
  });

  it("treats empty object / array / string / null data as noop", () => {
    for (const empty of [{}, [], "  ", null]) {
      const execution = exec([exit(1, "work", { ok: true }), exit(2, "end", empty), completed(3)]);
      expect(extractTerminalStepOutput(execution)).toMatchObject({ step: "work", source: "fallback" });
    }
  });

  it("reads the CLI local-buffer shape result.data", () => {
    const execution = exec([ev(1, "step.exit", "s", { data: { ok: 1 } }), completed(2)]);
    expect(extractTerminalStepOutput(execution)).toEqual({ data: { ok: 1 }, step: "s", source: "terminal" });
  });

  it("returns undefined when there is no playbook.completed event", () => {
    const execution = exec([exit(1, "start", { rows: 1 }), exit(2, "end", { done: true })]);
    expect(extractTerminalStepOutput(execution)).toBeUndefined();
  });

  it("returns undefined for playbook.failed", () => {
    const execution = exec([exit(1, "start", { rows: 1 }), ev(2, "playbook.failed", "playbook", { status: "FAILED" })]);
    expect(extractTerminalStepOutput(execution)).toBeUndefined();
  });

  it("returns undefined when completed but no step.exit has data", () => {
    const execution = exec([exit(1, "start"), exit(2, "end", {}), completed(3)]);
    expect(extractTerminalStepOutput(execution)).toBeUndefined();
  });

  it("survives malformed events and executions", () => {
    expect(extractTerminalStepOutput(null)).toBeUndefined();
    expect(extractTerminalStepOutput(undefined)).toBeUndefined();
    expect(extractTerminalStepOutput(exec([]))).toBeUndefined();
    expect(extractTerminalStepOutput({ ...exec([]), events: "nope" as unknown as ExecutionEvent[] })).toBeUndefined();

    const execution = exec([
      null,
      42,
      "step.exit",
      [],
      { event_type: 7 },
      { event_type: "step.exit", node_name: 5, result: "not-an-object" },
      { event_type: "step.exit", result: { status: "COMPLETED", context: "x" } },
      { event_type: "step.exit", node_name: 5, result: { context: { data: { kept: true } } } },
      { event_type: "playbook.completed" },
    ]);
    // Missing ids fall back to array order; a non-string node_name is dropped.
    expect(extractTerminalStepOutput(execution)).toEqual({ data: { kept: true }, step: undefined, source: "terminal" });
  });
});

describe("stepExitData", () => {
  it("prefers result.context.data and tolerates junk", () => {
    expect(stepExitData({ result: { context: { data: 1 }, data: 2 } })).toBe(1);
    expect(stepExitData({ result: { data: 2 } })).toBe(2);
    expect(stepExitData({ result: { status: "COMPLETED" } })).toBeUndefined();
    expect(stepExitData(undefined)).toBeUndefined();
    expect(stepExitData({ result: [1] })).toBeUndefined();
  });
});

describe("extractAgentText (unchanged fallback)", () => {
  it("still returns agent text when present", () => {
    const execution = exec([ev(1, "call.done", "agent", { context: { text: " hi " } })]);
    expect(extractAgentText(execution)).toBe("hi");
  });
});

describe("selectTerminalStepOutput", () => {
  // A run whose server log still carries playbook.completed.
  const events = [exit(1, "reply", "hello world"), completed(2)];
  // The server's wire status is not limited to the lowercase ExecutionStatus union.
  const withStatus = (status: string): ExecutionData => ({
    ...exec(events),
    status: status as ExecutionData["status"],
  });

  it("returns the terminal output for completed runs (any case)", () => {
    for (const status of ["completed", "COMPLETED", "Completed"]) {
      expect(selectTerminalStepOutput(withStatus(status))).toEqual({
        text: "hello world",
        step: "reply",
        source: "terminal",
      });
    }
  });

  it("returns undefined for failed runs (any case), even with playbook.completed", () => {
    for (const status of ["failed", "FAILED", " Failed "]) {
      expect(selectTerminalStepOutput(withStatus(status))).toBeUndefined();
    }
  });

  it("returns undefined for cancelled runs", () => {
    for (const status of ["cancelled", "CANCELLED", "canceled"]) {
      expect(selectTerminalStepOutput(withStatus(status))).toBeUndefined();
    }
  });

  it("behaves like extractTerminalStepOutput for running / unknown / missing statuses", () => {
    for (const status of ["running", "RUNNING", "mystery", ""]) {
      const execution = withStatus(status);
      expect(selectTerminalStepOutput(execution)).toEqual(extractTerminalStepOutput(execution));
      expect(selectTerminalStepOutput(execution)?.text).toBe("hello world");
    }
    const noStatus = { ...exec(events), status: undefined as unknown as ExecutionData["status"] };
    expect(selectTerminalStepOutput(noStatus)?.text).toBe("hello world");
    expect(selectTerminalStepOutput(null)).toBeUndefined();
    expect(selectTerminalStepOutput(undefined)).toBeUndefined();
  });

  it("isUnsuccessfulStatus only flags failed / cancelled strings", () => {
    expect(isUnsuccessfulStatus("FAILED")).toBe(true);
    expect(isUnsuccessfulStatus("Cancelled")).toBe(true);
    expect(isUnsuccessfulStatus("completed")).toBe(false);
    expect(isUnsuccessfulStatus("running")).toBe(false);
    expect(isUnsuccessfulStatus(undefined)).toBe(false);
    expect(isUnsuccessfulStatus(42)).toBe(false);
  });
});

describe("truncateForDisplay", () => {
  it("uses a 20,000 character default cap", () => {
    expect(RESULT_TEXT_MAX_CHARS).toBe(20_000);
  });

  it("leaves text below the limit untouched", () => {
    expect(truncateForDisplay("abc", 5)).toEqual({ text: "abc", truncated: false, totalLength: 3 });
    expect(truncateForDisplay("", 5)).toEqual({ text: "", truncated: false, totalLength: 0 });
  });

  it("leaves text exactly at the limit untouched", () => {
    expect(truncateForDisplay("abcde", 5)).toEqual({ text: "abcde", truncated: false, totalLength: 5 });
    const atCap = "x".repeat(RESULT_TEXT_MAX_CHARS);
    expect(truncateForDisplay(atCap)).toEqual({ text: atCap, truncated: false, totalLength: RESULT_TEXT_MAX_CHARS });
  });

  it("cuts text above the limit to the first N characters", () => {
    expect(truncateForDisplay("abcdef", 5)).toEqual({ text: "abcde", truncated: true, totalLength: 6 });
    const big = "y".repeat(RESULT_TEXT_MAX_CHARS + 123);
    const result = truncateForDisplay(big);
    expect(result.truncated).toBe(true);
    expect(result.text.length).toBe(RESULT_TEXT_MAX_CHARS);
    expect(result.totalLength).toBe(RESULT_TEXT_MAX_CHARS + 123);
  });

  it("does not split a surrogate pair at the cut", () => {
    // "ab" + U+1F600 (two UTF-16 units) + "cd": a cut at 3 lands mid-pair.
    const text = "ab\u{1F600}cd";
    expect(text.length).toBe(6);
    const result = truncateForDisplay(text, 3);
    expect(result).toEqual({ text: "ab", truncated: true, totalLength: 6 });
    // A cut right after the pair keeps it whole.
    expect(truncateForDisplay(text, 4).text).toBe("ab\u{1F600}");
    // No lone surrogate in the output.
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(result.text)).toBe(false);
  });
});
