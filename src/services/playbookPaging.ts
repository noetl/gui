/**
 * Argument parsing and client-side paging for the `playbooks` / `catalog`
 * terminal command in NoetlPrompt. Pure: no React, no API access.
 */

export const PLAYBOOKS_DEFAULT_LIMIT = 8;
export const PLAYBOOKS_MAX_LIMIT = 50;

export const PLAYBOOKS_USAGE = "usage: playbooks [query] [--page N] [--limit N]";

export interface PlaybooksArgs {
  /** Free-text query words, in input order (empty => list everything). */
  queryWords: string[];
  /** Query string as passed to the search API (words joined by one space). */
  query: string;
  page: number;
  limit: number;
}

export interface PageResult<T> {
  items: T[];
  /** 1-based page actually shown (clamped into 1..pageCount). */
  page: number;
  /** Total number of pages; at least 1, even when there are no items. */
  pageCount: number;
  total: number;
  /** 1-based index of the first shown item (0 when nothing is shown). */
  start: number;
  /** 1-based index of the last shown item (0 when nothing is shown). */
  end: number;
}

const LONG_FLAGS = ["--page", "--limit"] as const;
const SHORT_FLAGS = ["-p", "-n"] as const;

/**
 * True when `word` is one of the recognized paging flags: `--page` / `--limit`
 * (bare or with an inline `=value`) or exactly `-p` / `-n` (short flags take
 * a separate value only). Any other dash-prefixed word, including `-p=2` and
 * `-n=5`, is ordinary query text.
 */
export function isPlaybooksFlag(word: string): boolean {
  if ((SHORT_FLAGS as readonly string[]).includes(word)) return true;
  return LONG_FLAGS.some((name) => word === name || word.startsWith(`${name}=`));
}

function parsePositiveInt(flag: string, raw: string | undefined): number {
  if (raw === undefined || raw === "") {
    throw new Error(`${flag} requires a number :: ${PLAYBOOKS_USAGE}`);
  }
  if (!/^\d+$/.test(raw)) {
    throw new Error(`invalid ${flag} value "${raw}": expected a positive integer :: ${PLAYBOOKS_USAGE}`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`invalid ${flag} value "${raw}": expected a positive integer :: ${PLAYBOOKS_USAGE}`);
  }
  return value;
}

/**
 * Parse the words after the `playbooks` verb.
 *
 * Supported flags: `--page N`, `--page=N`, `-p N`, `--limit N`, `--limit=N`, `-n N`.
 * Everything else is a query word, including other dash-prefixed words such as
 * `-debug`, `--sort`, `-p=2` or `-n=5` (so older searches for that literal text
 * keep working).
 * A bare `--` ends flag parsing (the rest is query text). Recognized flags with
 * a missing or invalid value throw with the usage text. The limit is clamped
 * to 1..50.
 */
export function parsePlaybooksArgs(words: string[]): PlaybooksArgs {
  const queryWords: string[] = [];
  let page = 1;
  let limit = PLAYBOOKS_DEFAULT_LIMIT;

  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (word === "") continue;
    if (word === "--") {
      queryWords.push(...words.slice(index + 1).filter((rest) => rest !== ""));
      break;
    }
    if (!isPlaybooksFlag(word)) {
      queryWords.push(word);
      continue;
    }

    const eq = word.indexOf("=");
    const name = eq >= 0 ? word.slice(0, eq) : word;
    const inline = eq >= 0 ? word.slice(eq + 1) : undefined;
    const kind: "page" | "limit" = name === "--page" || name === "-p" ? "page" : "limit";

    let raw: string | undefined;
    if (inline !== undefined) {
      // Only long flags reach here with an inline value (see isPlaybooksFlag).
      raw = inline;
    } else {
      raw = words[index + 1];
      index += 1;
    }

    if (kind === "page") {
      page = parsePositiveInt(name, raw);
    } else {
      limit = Math.min(PLAYBOOKS_MAX_LIMIT, parsePositiveInt(name, raw));
    }
  }

  return { queryWords, query: queryWords.join(" "), page, limit };
}

/**
 * Build a command string that re-runs the same query for another page.
 * Flags come first; a `--` separator is inserted before the query words only
 * when one of them is `--` or a recognized flag, so the result always parses
 * back (via parsePlaybooksArgs) to the same query, page and limit.
 */
export function playbooksPageCommand(args: Pick<PlaybooksArgs, "queryWords" | "limit">, page: number, verb = "playbooks"): string {
  const parts = [verb];
  if (args.limit !== PLAYBOOKS_DEFAULT_LIMIT) parts.push("--limit", String(args.limit));
  parts.push("--page", String(page));
  const queryWords = args.queryWords.filter((word) => word !== "");
  if (queryWords.some((word) => word === "--" || isPlaybooksFlag(word))) parts.push("--");
  parts.push(...queryWords);
  return parts.join(" ");
}

/** Slice one page out of `items`. Out-of-range pages clamp to the nearest valid page. */
export function paginate<T>(items: readonly T[], page: number, limit: number): PageResult<T> {
  const safeLimit = Math.max(1, Math.floor(Number.isFinite(limit) ? limit : PLAYBOOKS_DEFAULT_LIMIT));
  const total = items.length;
  const pageCount = Math.max(1, Math.ceil(total / safeLimit));
  const requested = Number.isFinite(page) ? Math.floor(page) : 1;
  const current = Math.min(pageCount, Math.max(1, requested));
  const offset = (current - 1) * safeLimit;
  const slice = items.slice(offset, offset + safeLimit);
  return {
    items: slice,
    page: current,
    pageCount,
    total,
    start: slice.length ? offset + 1 : 0,
    end: slice.length ? offset + slice.length : 0,
  };
}
