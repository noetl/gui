import { describe, expect, it } from "vitest";
import {
  credentialGlobMatches,
  credentialListNote,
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
  it("treats a whitespace-only value as empty, like coerceFieldValue does", () => {
    expect(isCredentialValueAllowed("pg_*", " ", undefined)).toBe(true);
    expect(isCredentialValueAllowed("pg_*", "\t \n", "mysql_default")).toBe(true);
  });
  it("checks non-empty values as typed: surrounding spaces are not trimmed", () => {
    expect(isCredentialValueAllowed("pg_*", " pg_main", undefined)).toBe(false);
    expect(isCredentialValueAllowed("pg_?", "pg_a ", undefined)).toBe(false);
    // A trailing `*` still covers trailing spaces: that is the glob's literal meaning.
    expect(isCredentialValueAllowed("pg_*", "pg_main ", undefined)).toBe(true);
    // The declared default is still accepted exactly as declared.
    expect(isCredentialValueAllowed("pg_*", "mysql_default", "mysql_default")).toBe(true);
    expect(isCredentialValueAllowed("pg_*", " mysql_default", "mysql_default")).toBe(false);
  });
  it("requires other values to be strings matching the glob", () => {
    expect(isCredentialValueAllowed("pg_*", "pg_main", "mysql_default")).toBe(true);
    expect(isCredentialValueAllowed("pg_*", "mysql_other", "mysql_default")).toBe(false);
    expect(isCredentialValueAllowed("pg_*", 5, undefined)).toBe(false);
  });
});

describe("credentialListNote", () => {
  it("has a note for loading and error only", () => {
    expect(credentialListNote("loading")).toBe("Loading credentials…");
    expect(credentialListNote("error")).toBe("Couldn't load the credential list; type the credential name.");
    expect(credentialListNote("idle")).toBeNull();
    // An empty list is a successful load, not a failure.
    expect(credentialListNote("loaded")).toBeNull();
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
