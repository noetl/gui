import type { ExecutionData } from "../types";

/**
 * Helpers for surfacing the result of an agent / playbook execution.
 *
 * Originally lived inline in both NoetlPrompt.tsx and
 * PlaybookRunDialog.tsx. Centralised here so the two UI surfaces can't
 * diverge — the terminal prompt and the catalog Run dialog need to
 * agree on what an agent's output is and how to format it as plain
 * text for the user.
 */

/**
 * Stringify ``value`` for display, capping at ``maxLength`` characters.
 * Mirrors the prior NoetlPrompt behaviour: empty / null / undefined
 * collapse to ``"-"``; strings pass through; everything else gets
 * JSON-stringified; truncation appends ``"..."``.
 */
export function compactJson(value: unknown, maxLength = 240): string {
  if (value === undefined || value === null || value === "") return "-";
  if (typeof value === "string") {
    return value.length > maxLength ? `${value.slice(0, maxLength - 3)}...` : value;
  }
  try {
    const serialized = JSON.stringify(value);
    return serialized.length > maxLength
      ? `${serialized.slice(0, maxLength - 3)}...`
      : serialized;
  } catch {
    return String(value);
  }
}

/**
 * Narrow ``value`` to a plain record. Returns ``undefined`` for
 * arrays, primitives, and ``null``.
 */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * Walk an ExecutionData looking for the agent-style payload —
 * ``{text, raw, method, tool, server, arguments}`` — that the
 * kubernetes runtime agent and friends emit. Falls back through
 * ``execution.result`` first, then each event's ``result`` and
 * ``context`` in reverse chronological order.
 */
export function extractAgentPayload(execution: ExecutionData): Record<string, unknown> {
  const unwrap = (candidate: unknown): Record<string, unknown> | undefined => {
    const item = asRecord(candidate);
    if (!item) return undefined;
    if (
      typeof item.text === "string"
      || item.raw
      || item.method
      || item.tool
      || item.server
      || item.arguments
    ) {
      return item;
    }
    for (const key of ["context", "data", "result"]) {
      const nested = unwrap(item[key]);
      if (nested) return nested;
    }
    return undefined;
  };

  const candidates: unknown[] = [
    (execution as { result?: unknown }).result,
    ...((execution.events || []).map((event: any) => event.result).reverse()),
    ...((execution.events || []).map((event: any) => event.context).reverse()),
  ];
  for (const candidate of candidates) {
    const payload = unwrap(candidate);
    if (payload) return payload;
  }
  return {};
}

/**
 * Best-effort plain-text extraction for an agent execution. Falls
 * back to a compact JSON of the entire result (capped at 2400 chars)
 * when no ``text`` field is found.
 */
export function extractAgentText(execution: ExecutionData): string {
  const payload = extractAgentPayload(execution);
  const text = payload.text;
  if (typeof text === "string" && text.trim()) return text.trim();
  const fallbackSource =
    Object.keys(payload).length > 0
      ? payload
      : (execution as { result?: unknown }).result;
  return compactJson(fallbackSource, 2400);
}

/**
 * Walk an ExecutionData looking for a ``render`` widget descriptor —
 * the round-2 contract for "smart message" output (see
 * sync/issues/2026-05-08-noetl-as-ai-os-token-architecture.md and
 * components/widgets/types.ts). A playbook step opts in by emitting
 * ``result.render = { type: "app:markdown" | ..., args: {...} }``.
 *
 * Returns the first ``render`` object found in execution.result, then
 * each event's result/context in reverse chronological order. Returns
 * undefined if no widget descriptor is present.
 */
export function extractAgentRender(execution: ExecutionData): Record<string, unknown> | undefined {
  const findRender = (candidate: unknown, depth = 0): Record<string, unknown> | undefined => {
    if (depth > 4) return undefined;
    const item = asRecord(candidate);
    if (!item) return undefined;
    const direct = asRecord(item.render);
    if (direct && typeof direct.type === "string") return direct;
    for (const key of ["context", "data", "result", "args"]) {
      const nested = findRender(item[key], depth + 1);
      if (nested) return nested;
    }
    return undefined;
  };

  const candidates: unknown[] = [
    (execution as { result?: unknown }).result,
    ...((execution.events || []).map((event: any) => event.result).reverse()),
    ...((execution.events || []).map((event: any) => event.context).reverse()),
  ];
  for (const candidate of candidates) {
    const render = findRender(candidate);
    if (render) return render;
  }
  return undefined;
}

/**
 * Output of the step that finished a playbook run, as shown by the
 * catalog Run dialog's result panel.
 *
 * ``text`` is set when the step's data is a string; ``data`` is set for
 * any other JSON value. ``step`` is the step's ``node_name``; ``source``
 * says whether it came from the terminal step itself or from the
 * step.exit fallback.
 */
export interface TerminalStepOutput {
  text?: string;
  data?: unknown;
  step?: string;
  source: "terminal" | "fallback";
}

const PLAYBOOK_COMPLETED_TYPES = new Set(["playbook.completed", "playbook_completed"]);

function isEmptyOutput(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.keys(value as object).length === 0;
  return false;
}

/**
 * The ``data`` a step.exit event carries, or undefined.
 *
 * Verified wire shapes (noetl/server, noetl/cli):
 *  - server event log: the worker's step.exit payload is stored as
 *    ``result.context`` inside the ``{status, context?, reference?}``
 *    envelope (``build_result_object``), so the data is
 *    ``result.context.data``;
 *  - CLI local event buffer: ``result = {data: <step result>}``, so the
 *    data is ``result.data``.
 */
export function stepExitData(event: unknown): unknown {
  const result = asRecord(asRecord(event)?.result);
  if (!result) return undefined;
  const context = asRecord(result.context);
  if (context && "data" in context) return context.data;
  if ("data" in result) return result.data;
  return undefined;
}

/**
 * Events in log order. Sorted by ``event_id`` when every event carries a
 * positive numeric id (stable, so snowflake ids that collide after the
 * JS number conversion keep the server's order); otherwise the array
 * order the server returned is kept.
 */
function eventsInOrder(events: unknown[]): Array<Record<string, unknown>> {
  const records = events
    .map((event) => asRecord(event))
    .filter((event): event is Record<string, unknown> => Boolean(event));
  const sortable = records.every(
    (event) => typeof event.event_id === "number" && Number.isFinite(event.event_id) && event.event_id > 0,
  );
  if (!sortable) return records;
  return records
    .map((event, index) => ({ event, index }))
    .sort((a, b) => (a.event.event_id as number) - (b.event.event_id as number) || a.index - b.index)
    .map(({ event }) => event);
}

/**
 * Output of the run's terminal step, once the playbook has completed.
 *
 * Returns undefined unless a ``playbook.completed`` event is present.
 * The terminal step is the last ``step.exit`` event before the first
 * ``playbook.completed`` event, in log order. Its ``data`` (see
 * {@link stepExitData}) is returned when non-empty. When it is empty
 * (a noop step such as ``end``), the latest earlier ``step.exit`` with
 * non-empty data is returned instead. Returns undefined when no
 * step.exit has data, so callers keep their existing rendering.
 */
export function extractTerminalStepOutput(
  execution: ExecutionData | null | undefined,
): TerminalStepOutput | undefined {
  const rawEvents = (execution as { events?: unknown } | null | undefined)?.events;
  if (!Array.isArray(rawEvents) || rawEvents.length === 0) return undefined;
  const events = eventsInOrder(rawEvents);
  const completedIndex = events.findIndex(
    (event) => typeof event.event_type === "string" && PLAYBOOK_COMPLETED_TYPES.has(event.event_type),
  );
  if (completedIndex < 0) return undefined;

  const exits = events.slice(0, completedIndex).filter((event) => event.event_type === "step.exit");
  for (let i = exits.length - 1; i >= 0; i -= 1) {
    const data = stepExitData(exits[i]);
    if (isEmptyOutput(data)) continue;
    const step = typeof exits[i].node_name === "string" ? (exits[i].node_name as string) : undefined;
    const source = i === exits.length - 1 ? "terminal" : "fallback";
    return typeof data === "string" ? { text: data, step, source } : { data, step, source };
  }
  return undefined;
}

const UNSUCCESSFUL_STATUSES = new Set(["failed", "cancelled", "canceled"]);

/**
 * True when an execution status (case-insensitive) says the run did not
 * succeed: ``failed`` or ``cancelled``. Missing / unknown statuses are
 * not treated as unsuccessful.
 */
export function isUnsuccessfulStatus(status: unknown): boolean {
  return typeof status === "string" && UNSUCCESSFUL_STATUSES.has(status.trim().toLowerCase());
}

/**
 * The terminal-step output the Run dialog should show, or undefined.
 *
 * The server can still emit ``playbook.completed`` for a failing run, so
 * the terminal-step output is ignored when the execution status is
 * failed or cancelled; the caller then falls back to
 * {@link extractAgentText}, as before. Completed, running and unknown
 * statuses keep {@link extractTerminalStepOutput}'s behaviour.
 */
export function selectTerminalStepOutput(
  execution: ExecutionData | null | undefined,
): TerminalStepOutput | undefined {
  if (!execution || isUnsuccessfulStatus(execution.status)) return undefined;
  return extractTerminalStepOutput(execution);
}

/** Maximum characters of terminal-step output shown in the Run dialog. */
export const RESULT_TEXT_MAX_CHARS = 20_000;

export interface TruncatedText {
  text: string;
  truncated: boolean;
  /** Length of the full text, in UTF-16 code units (``String.length``). */
  totalLength: number;
}

/**
 * Cap ``text`` at ``maxChars`` UTF-16 code units for display. Never
 * splits a surrogate pair: when the cut would land between the two
 * halves, the cut moves one unit earlier so the pair is dropped whole.
 */
export function truncateForDisplay(text: string, maxChars: number = RESULT_TEXT_MAX_CHARS): TruncatedText {
  const totalLength = text.length;
  if (totalLength <= maxChars) return { text, truncated: false, totalLength };
  let end = Math.max(0, maxChars);
  if (end > 0) {
    const last = text.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  }
  return { text: text.slice(0, end), truncated: true, totalLength };
}
