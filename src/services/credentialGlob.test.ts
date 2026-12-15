import { describe, expect, it } from "vitest";
import { credentialGlobMatches, filterCredentialNames } from "./credentialGlob";

describe("credentialGlobMatches", () => {
  it("matches * and ? and treats other characters literally", () => {
    expect(credentialGlobMatches("pg_*", "pg_main")).toBe(true);
    expect(credentialGlobMatches("pg_*", "pg_")).toBe(true);
    expect(credentialGlobMatches("pg_*", "mysql_main")).toBe(false);
    expect(credentialGlobMatches("pg_?", "pg_a")).toBe(true);
    expect(credentialGlobMatches("pg_?", "pg_ab")).toBe(false);
    expect(credentialGlobMatches("a.b", "axb")).toBe(false);
    expect(credentialGlobMatches("a.b", "a.b")).toBe(true);
    expect(credentialGlobMatches("*", "anything")).toBe(true);
    expect(credentialGlobMatches("PG_*", "pg_main")).toBe(false);
  });
});

describe("filterCredentialNames", () => {
  it("keeps matching names, drops duplicates and empty values, keeps order", () => {
    expect(filterCredentialNames("pg_*", ["pg_b", "mysql", "pg_a", "pg_b", "", null, undefined])).toEqual([
      "pg_b",
      "pg_a",
    ]);
  });
});
