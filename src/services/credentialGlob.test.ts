import { describe, expect, it } from "vitest";
import {
  credentialGlobMatches,
  filterCredentialNames,
  isCredentialPickerField,
  isCredentialValueAllowed,
} from "./credentialGlob";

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

describe("isCredentialValueAllowed", () => {
  it("accepts empty values and the playbook's own default", () => {
    expect(isCredentialValueAllowed("pg_*", undefined, "mysql")).toBe(true);
    expect(isCredentialValueAllowed("pg_*", null, undefined)).toBe(true);
    expect(isCredentialValueAllowed("pg_*", "", undefined)).toBe(true);
    expect(isCredentialValueAllowed("pg_*", "mysql_default", "mysql_default")).toBe(true);
    expect(isCredentialValueAllowed("pg_*", 5, 5)).toBe(true);
  });
  it("requires other values to be strings matching the glob", () => {
    expect(isCredentialValueAllowed("pg_*", "pg_main", "mysql_default")).toBe(true);
    expect(isCredentialValueAllowed("pg_*", "mysql_other", "mysql_default")).toBe(false);
    expect(isCredentialValueAllowed("pg_*", 5, undefined)).toBe(false);
  });
});

describe("isCredentialPickerField", () => {
  it("covers text-like kinds only", () => {
    expect(isCredentialPickerField({ kind: "string", credential_glob: "pg_*" })).toBe(true);
    expect(isCredentialPickerField({ kind: "null", credential_glob: "pg_*" })).toBe(true);
    expect(isCredentialPickerField({ credential_glob: "pg_*" })).toBe(true);
    expect(isCredentialPickerField({ kind: "enum", credential_glob: "pg_*" })).toBe(false);
    expect(isCredentialPickerField({ kind: "string", credential_glob: null })).toBe(false);
  });
});
