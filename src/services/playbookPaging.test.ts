import { describe, expect, it } from "vitest";
import {
  PLAYBOOKS_DEFAULT_LIMIT,
  paginate,
  parsePlaybooksArgs,
  playbooksPageCommand,
} from "./playbookPaging";

const words = (input: string) => input.split(/\s+/).filter(Boolean);

describe("parsePlaybooksArgs", () => {
  it("defaults to page 1 and the default limit with no arguments", () => {
    expect(parsePlaybooksArgs([])).toEqual({ queryWords: [], query: "", page: 1, limit: PLAYBOOKS_DEFAULT_LIMIT });
  });

  it("keeps the whole multi-word query unchanged when no flags are used", () => {
    const args = parsePlaybooksArgs(words("tests fixtures http"));
    expect(args.query).toBe("tests fixtures http");
    expect(args.queryWords).toEqual(["tests", "fixtures", "http"]);
    expect(args.page).toBe(1);
  });

  it("parses --page N, --page=N and -p N", () => {
    expect(parsePlaybooksArgs(words("--page 3")).page).toBe(3);
    expect(parsePlaybooksArgs(words("--page=4")).page).toBe(4);
    expect(parsePlaybooksArgs(words("-p 5")).page).toBe(5);
  });

  it("parses --limit N, --limit=N and -n N, clamping to 50", () => {
    expect(parsePlaybooksArgs(words("--limit 20")).limit).toBe(20);
    expect(parsePlaybooksArgs(words("--limit=1")).limit).toBe(1);
    expect(parsePlaybooksArgs(words("-n 12")).limit).toBe(12);
    expect(parsePlaybooksArgs(words("--limit 500")).limit).toBe(50);
  });

  it("separates query words from flags placed anywhere", () => {
    const args = parsePlaybooksArgs(words("weather --page 2 api -n 10 demo"));
    expect(args).toEqual({ queryWords: ["weather", "api", "demo"], query: "weather api demo", page: 2, limit: 10 });
  });

  it("rejects invalid numbers with the usage text", () => {
    for (const input of ["--page 0", "--page abc", "--page=-1", "-p 1.5", "--limit 0", "-n x", "--limit="]) {
      expect(() => parsePlaybooksArgs(words(input)), input).toThrow(/usage: playbooks/);
    }
  });

  it("rejects a flag with a missing value", () => {
    expect(() => parsePlaybooksArgs(words("demo --page"))).toThrow(/--page requires a number/);
    expect(() => parsePlaybooksArgs(words("-n"))).toThrow(/-n requires a number/);
  });

  it("rejects unknown flags listing the usage", () => {
    expect(() => parsePlaybooksArgs(words("demo --sort name"))).toThrow(/unknown option --sort :: usage: playbooks \[query\] \[--page N\] \[--limit N\]/);
    expect(() => parsePlaybooksArgs(words("-x"))).toThrow(/unknown option -x/);
  });

  it("rejects the -p=N form", () => {
    expect(() => parsePlaybooksArgs(words("-p=2"))).toThrow(/usage/);
  });

  it("treats non-flag dash tokens and anything after -- as query words", () => {
    expect(parsePlaybooksArgs(words("a - -5")).query).toBe("a - -5");
    expect(parsePlaybooksArgs(words("--page 2 -- --limit x")).query).toBe("--limit x");
  });
});

describe("playbooksPageCommand", () => {
  it("rebuilds the command from the query words", () => {
    expect(playbooksPageCommand({ queryWords: ["tests", "http"], limit: 8 }, 3)).toBe("playbooks tests http --page 3");
    expect(playbooksPageCommand({ queryWords: [], limit: 8 }, 2)).toBe("playbooks --page 2");
  });

  it("keeps a non-default limit and the verb", () => {
    expect(playbooksPageCommand({ queryWords: ["x"], limit: 20 }, 2, "catalog")).toBe("catalog x --limit 20 --page 2");
  });
});

describe("paginate", () => {
  const items = Array.from({ length: 37 }, (_, index) => index + 1);

  it("returns the requested page with 1-based offsets", () => {
    expect(paginate(items, 2, 8)).toEqual({
      items: [9, 10, 11, 12, 13, 14, 15, 16],
      page: 2,
      pageCount: 5,
      total: 37,
      start: 9,
      end: 16,
    });
  });

  it("returns a partial last page", () => {
    const result = paginate(items, 5, 8);
    expect(result.items).toEqual([33, 34, 35, 36, 37]);
    expect(result.start).toBe(33);
    expect(result.end).toBe(37);
  });

  it("clamps an out-of-range page to the last page", () => {
    const result = paginate(items, 99, 8);
    expect(result.page).toBe(5);
    expect(result.items).toEqual([33, 34, 35, 36, 37]);
  });

  it("clamps page < 1 to the first page", () => {
    expect(paginate(items, 0, 8).page).toBe(1);
  });

  it("handles an empty list without crashing", () => {
    expect(paginate([], 3, 8)).toEqual({ items: [], page: 1, pageCount: 1, total: 0, start: 0, end: 0 });
  });
});
