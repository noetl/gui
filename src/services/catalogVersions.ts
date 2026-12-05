import type { PlaybookData } from "../types";

/**
 * Parse a catalog version for comparison. The server sends a number, but the
 * field has been typed (and sometimes sent) as a string, so a plain `>` on the
 * raw value would order "10" before "9".
 */
export function versionNumber(version: number | string | null | undefined): number {
  if (typeof version === "number") {
    return Number.isFinite(version) ? version : Number.NEGATIVE_INFINITY;
  }
  const parsed = Number.parseFloat(String(version ?? "").trim());
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

/**
 * Keep one entry per catalog path: the one with the highest version. Output
 * order follows the first appearance of each path in the input. When two
 * entries share the highest version, the first one seen wins (stable).
 *
 * The server can already filter with `latest_only`; this is a safety net for
 * servers that ignore the flag.
 */
export function collapseLatest<T extends Pick<PlaybookData, "path" | "version">>(entries: T[]): T[] {
  const best = new Map<string, T>();
  for (const entry of entries) {
    const current = best.get(entry.path);
    if (!current || versionNumber(entry.version) > versionNumber(current.version)) {
      best.set(entry.path, entry);
    }
  }
  return Array.from(best.values());
}

/**
 * True when the entry is a playbook, or carries no kind at all (older servers
 * omit it on `/catalog/list` responses already filtered by resource_type).
 */
export function isPlaybookEntry(entry: Pick<PlaybookData, "kind">): boolean {
  return !entry.kind || entry.kind.toLowerCase() === "playbook";
}

/**
 * Case-insensitive in-memory search over path and payload metadata
 * name/description. An empty query returns the input unchanged.
 */
export function filterCatalogEntries<T extends Pick<PlaybookData, "path" | "payload">>(
  entries: T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return entries;
  }
  const text = (value: unknown) => (typeof value === "string" ? value.toLowerCase() : "");
  return entries.filter(
    (entry) =>
      text(entry.path).includes(q) ||
      text(entry.payload?.metadata?.name).includes(q) ||
      text(entry.payload?.metadata?.description).includes(q),
  );
}
