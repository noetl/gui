import { describe, expect, it } from "vitest";
import {
  collapseLatest,
  filterCatalogEntries,
  isPlaybookEntry,
  versionNumber,
} from "./catalogVersions";

type Entry = {
  catalog_id: string;
  path: string;
  version: number | string;
  payload?: { metadata?: { name?: string; description?: string } };
};

const e = (catalog_id: string, path: string, version: number | string, extra: Partial<Entry> = {}): Entry => ({
  catalog_id,
  path,
  version,
  ...extra,
});

describe("versionNumber", () => {
  it("parses numbers and numeric strings, ranks junk lowest", () => {
    expect(versionNumber(10)).toBe(10);
    expect(versionNumber("10")).toBe(10);
    expect(versionNumber(" 9 ")).toBe(9);
    expect(versionNumber("latest")).toBe(Number.NEGATIVE_INFINITY);
    expect(versionNumber(undefined)).toBe(Number.NEGATIVE_INFINITY);
  });
});

describe("collapseLatest", () => {
  it("compares versions numerically: 10 beats 9 (number or string on the wire)", () => {
    expect(collapseLatest([e("a9", "p", 9), e("a10", "p", 10)]).map((x) => x.catalog_id)).toEqual(["a10"]);
    expect(collapseLatest([e("a10", "p", "10"), e("a9", "p", "9")]).map((x) => x.catalog_id)).toEqual(["a10"]);
    expect(collapseLatest([e("a9", "p", "9"), e("a10", "p", 10)]).map((x) => x.catalog_id)).toEqual(["a10"]);
  });

  it("keeps exactly one entry per path, in first-seen path order", () => {
    const out = collapseLatest([
      e("b1", "b", 1),
      e("a1", "a", 1),
      e("b3", "b", 3),
      e("a2", "a", 2),
      e("c1", "c", 1),
      e("b2", "b", 2),
    ]);
    expect(out.map((x) => x.path)).toEqual(["b", "a", "c"]);
    expect(out.map((x) => x.catalog_id)).toEqual(["b3", "a2", "c1"]);
  });

  it("is stable on equal versions: the first entry seen wins", () => {
    expect(collapseLatest([e("first", "p", 4), e("second", "p", 4)])[0].catalog_id).toBe("first");
    expect(collapseLatest([e("first", "p", "4"), e("second", "p", 4)])[0].catalog_id).toBe("first");
  });

  it("returns an empty list for empty input", () => {
    expect(collapseLatest([])).toEqual([]);
  });
});

describe("isPlaybookEntry", () => {
  it("accepts playbook kinds (any case) and entries without a kind", () => {
    expect(isPlaybookEntry({ kind: "Playbook" })).toBe(true);
    expect(isPlaybookEntry({ kind: "playbook" })).toBe(true);
    expect(isPlaybookEntry({})).toBe(true);
    expect(isPlaybookEntry({ kind: "Agent" })).toBe(false);
  });
});

describe("filterCatalogEntries", () => {
  const entries = [
    e("1", "tests/weather", 1, { payload: { metadata: { name: "Forecast", description: "Pulls data" } } }),
    e("2", "ops/cleanup", 2, { payload: { metadata: { name: "Janitor", description: "Removes OLD rows" } } }),
    e("3", "misc/bare", 1),
  ];

  it("returns everything for a blank query", () => {
    expect(filterCatalogEntries(entries, "   ")).toBe(entries);
  });

  it("matches path, metadata name and description case-insensitively", () => {
    expect(filterCatalogEntries(entries, "WEATHER").map((x) => x.catalog_id)).toEqual(["1"]);
    expect(filterCatalogEntries(entries, "janitor").map((x) => x.catalog_id)).toEqual(["2"]);
    expect(filterCatalogEntries(entries, "old rows").map((x) => x.catalog_id)).toEqual(["2"]);
    expect(filterCatalogEntries(entries, "nothing-matches")).toEqual([]);
  });
});
