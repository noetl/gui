import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { ExecutionData, ExecutionEvent } from "../types";
import { RESULT_TEXT_MAX_CHARS, extractAgentText } from "../services/agentResult";

// api.ts reads window-backed runtime config at import; nothing here calls it.
vi.mock("../services/api", () => ({ apiService: {} }));

import { ExecutionResultPanel } from "./PlaybookRunDialog";

// Server-side render with react-dom/server, like the blocked-form test.
// MemoryRouter is needed because the truncation note can contain a <Link>.

const ev = (
  event_id: number,
  event_type: string,
  node_name?: string,
  result?: unknown,
): ExecutionEvent => ({
  execution_id: "exec-1",
  event_id,
  event_type,
  node_name,
  status: "COMPLETED",
  result: result as ExecutionEvent["result"],
});

const completed = (id: number) => ev(id, "playbook.completed", "playbook", { status: "COMPLETED" });
const exit = (id: number, step: string, data?: unknown) =>
  ev(id, "step.exit", step, data === undefined ? { status: "COMPLETED" } : { status: "COMPLETED", context: { data } });

const exec = (events: ExecutionEvent[], status: string): ExecutionData => ({
  execution_id: "exec-1",
  path: "demo/playbook",
  version: "1",
  status: status as ExecutionData["status"],
  start_time: "2026-12-07T00:00:00Z",
  progress: 100,
  events,
  result: { text: "agent fallback text" } as ExecutionData["result"],
});

const render = (execution: ExecutionData | null, executionId: string | null = "exec-1") =>
  renderToStaticMarkup(
    <MemoryRouter>
      <ExecutionResultPanel
        executionId={executionId}
        execution={execution}
        phase="terminal"
        error={null}
        onClose={() => {}}
      />
    </MemoryRouter>,
  );

describe("result panel render: completed vs failed/cancelled runs", () => {
  const events = [exit(1, "reply", "terminal step says hi"), completed(2)];

  it("shows the terminal step output with the step label for a completed run", () => {
    const html = render(exec(events, "completed"));
    // the step name is tied to the label: "Output of step <span class="ant-typography css-dev-only-do-not-override-pjilya"><code>reply</code></span>"
    expect(html).toMatch(/Output of step (?:<span[^>]*>)?<code>reply<\/code>/);
    expect(html).toContain("terminal step says hi");
    // and the old fallback text is not shown alongside it
    expect(html).not.toContain("agent fallback text");
  });

  it("falls back to the pre-#54 output with no step label for failed and cancelled runs", () => {
    for (const status of ["failed", "cancelled", "canceled"]) {
      const execution = exec(events, status);
      const html = render(execution);
      expect(html, status).not.toContain("Output of step");
      // the old fallback text, which is distinct from the terminal step output
      expect(extractAgentText(execution), status).toBe("agent fallback text");
      expect(html, status).toContain("agent fallback text");
      expect(html, status).not.toContain("terminal step says hi");
    }
  });
});

describe("result panel render: truncation", () => {
  it("shows the truncated note and a link to the execution detail above the cap", () => {
    const big = "x".repeat(RESULT_TEXT_MAX_CHARS + 500);
    const html = render(exec([exit(1, "reply", big), completed(2)], "completed"));
    expect(html).toContain("Output truncated: showing the first 20,000 of 20,500 characters.");
    expect(html).toContain('href="/execution/exec-1"');
    // the shown output is the capped prefix, not the whole text
    expect(html).toContain("x".repeat(RESULT_TEXT_MAX_CHARS));
    expect(html).not.toContain("x".repeat(RESULT_TEXT_MAX_CHARS + 1));
  });

  it("shows no truncated note at or below the cap", () => {
    const exact = "y".repeat(RESULT_TEXT_MAX_CHARS);
    const html = render(exec([exit(1, "reply", exact), completed(2)], "completed"));
    expect(html).not.toContain("Output truncated");
    // and the terminal output really rendered, in full
    expect(html).toMatch(/Output of step (?:<span[^>]*>)?<code>reply<\/code>/);
    expect(html).toContain("y".repeat(RESULT_TEXT_MAX_CHARS));
  });
});
