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

  it("keeps other dash-prefixed words as query text (back-compat)", () => {
    expect(parsePlaybooksArgs(words("-debug"))).toEqual({ queryWords: ["-debug"], query: "-debug", page: 1, limit: PLAYBOOKS_DEFAULT_LIMIT });
    expect(parsePlaybooksArgs(words("--sort name")).query).toBe("--sort name");
    expect(parsePlaybooksArgs(words("-x")).query).toBe("-x");
    expect(parsePlaybooksArgs(words("demo --experimental")).query).toBe("demo --experimental");
    expect(parsePlaybooksArgs(words("--pages 2")).query).toBe("--pages 2");
    expect(parsePlaybooksArgs(words("--sort=name")).query).toBe("--sort=name");
  });

  it("mixes unrecognized dash words with real paging flags", () => {
    expect(parsePlaybooksArgs(words("--sort name --page 2 -n 5"))).toEqual({
      queryWords: ["--sort", "name"],
      query: "--sort name",
      page: 2,
      limit: 5,
    });
  });

  it("treats -p=N and -n=N as query text (short flags take a separate value only)", () => {
    expect(parsePlaybooksArgs(words("-p=2"))).toEqual({ queryWords: ["-p=2"], query: "-p=2", page: 1, limit: PLAYBOOKS_DEFAULT_LIMIT });
    expect(parsePlaybooksArgs(words("-n=5"))).toEqual({ queryWords: ["-n=5"], query: "-n=5", page: 1, limit: PLAYBOOKS_DEFAULT_LIMIT });
    expect(parsePlaybooksArgs(words("demo -p=2 --page 3 -n=5 -n 4"))).toEqual({
      queryWords: ["demo", "-p=2", "-n=5"],
      query: "demo -p=2 -n=5",
      page: 3,
      limit: 4,
    });
  });

  it("treats non-flag dash tokens and anything after -- as query words", () => {
    expect(parsePlaybooksArgs(words("a - -5")).query).toBe("a - -5");
    expect(parsePlaybooksArgs(words("--page 2 -- --limit x")).query).toBe("--limit x");
  });
});

describe("playbooksPageCommand", () => {
  it("rebuilds the command with flags first", () => {
    expect(playbooksPageCommand({ queryWords: ["tests", "http"], limit: 8 }, 3)).toBe("playbooks --page 3 tests http");
    expect(playbooksPageCommand({ queryWords: [], limit: 8 }, 2)).toBe("playbooks --page 2");
  });

  it("keeps a non-default limit and the verb", () => {
    expect(playbooksPageCommand({ queryWords: ["x"], limit: 20 }, 2, "catalog")).toBe("catalog --limit 20 --page 2 x");
  });

  it("adds a -- separator only when a query word could be read as a flag", () => {
    expect(playbooksPageCommand({ queryWords: ["-debug"], limit: 8 }, 2)).toBe("playbooks --page 2 -debug");
    expect(playbooksPageCommand({ queryWords: ["a", "-p"], limit: 8 }, 2)).toBe("playbooks --page 2 -- a -p");
  });

  it("does not add a -- separator for -p=N / -n=N query words", () => {
    expect(playbooksPageCommand({ queryWords: ["-p=2", "-n=5"], limit: 8 }, 2)).toBe("playbooks --page 2 -p=2 -n=5");
  });

  const roundTrip = (queryWords: string[], limit: number, page: number) => {
    const [verb, ...rest] = words(playbooksPageCommand({ queryWords, limit }, page));
    expect(verb).toBe("playbooks");
    return parsePlaybooksArgs(rest);
  };

  const cases: Array<{ name: string; queryWords: string[]; limit: number; page: number }> = [
    { name: "plain query", queryWords: ["weather"], limit: 8, page: 2 },
    { name: "multi-word query", queryWords: ["tests", "fixtures", "http"], limit: 8, page: 3 },
    { name: "query word --", queryWords: ["a", "--", "b"], limit: 8, page: 2 },
    { name: "query word --page", queryWords: ["--page"], limit: 8, page: 4 },
    { name: "query word -p", queryWords: ["x", "-p"], limit: 8, page: 2 },
    { name: "query word -n", queryWords: ["-n", "y"], limit: 8, page: 2 },
    { name: "query word --limit=5", queryWords: ["--limit=5"], limit: 8, page: 2 },
    { name: "query words -p=2 and -n=5 (no --)", queryWords: ["-p=2", "x", "-n=5"], limit: 8, page: 2 },
    { name: "non-default limit", queryWords: ["demo", "--sort"], limit: 20, page: 5 },
    { name: "empty query with non-default limit", queryWords: [], limit: 3, page: 7 },
  ];

  for (const testCase of cases) {
    it(`round-trips through parsePlaybooksArgs: ${testCase.name}`, () => {
      expect(roundTrip(testCase.queryWords, testCase.limit, testCase.page)).toEqual({
        queryWords: testCase.queryWords,
        query: testCase.queryWords.join(" "),
        page: testCase.page,
        limit: testCase.limit,
      });
    });
  }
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
