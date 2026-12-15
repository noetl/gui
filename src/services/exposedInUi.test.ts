import { describe, expect, it } from "vitest";
import { readExposedInUi, resolveExposedInUi } from "./exposedInUi";

const doc = (flag: string) => `apiVersion: noetl.io/v1\nkind: Playbook\nmetadata:\n  name: demo\n${flag}workflow:\n  - step: a\n`;

describe("readExposedInUi", () => {
  it("returns the literal boolean", () => {
    expect(readExposedInUi(doc("  exposed_in_ui: false\n"))).toBe(false);
    expect(readExposedInUi(doc("  exposed_in_ui: true\n"))).toBe(true);
  });
  it("returns undefined when absent, non-boolean, unparsable or empty", () => {
    expect(readExposedInUi(doc(""))).toBeUndefined();
    expect(readExposedInUi(doc('  exposed_in_ui: "false"\n'))).toBeUndefined();
    expect(readExposedInUi("metadata: [")).toBeUndefined();
    expect(readExposedInUi("- a\n- b\n")).toBeUndefined();
    expect(readExposedInUi("")).toBeUndefined();
    expect(readExposedInUi(null)).toBeUndefined();
    expect(readExposedInUi("kind: Playbook\n")).toBeUndefined();
  });
});

describe("resolveExposedInUi", () => {
  it("uses the YAML flag over the ambiguous ui_schema false", () => {
    expect(resolveExposedInUi({ version: 2, exposed_in_ui: false }, { version: 2, content: doc("") })).toBeUndefined();
    expect(resolveExposedInUi({ version: 2, exposed_in_ui: false }, { version: 2, content: doc("  exposed_in_ui: false\n") })).toBe(false);
    expect(resolveExposedInUi({ version: 2, exposed_in_ui: true }, { version: 2, content: doc("  exposed_in_ui: true\n") })).toBe(true);
  });
  it("ignores a resource of a different version", () => {
    expect(resolveExposedInUi({ version: 2, exposed_in_ui: false }, { version: 3, content: doc("  exposed_in_ui: false\n") })).toBeUndefined();
    expect(resolveExposedInUi({ version: 2, exposed_in_ui: true }, { version: 3, content: doc("  exposed_in_ui: false\n") })).toBe(true);
  });
  it("treats a resource without a version as the same version", () => {
    expect(resolveExposedInUi({ version: 2, exposed_in_ui: false }, { content: doc("  exposed_in_ui: false\n") })).toBe(false);
    expect(resolveExposedInUi({ version: 2, exposed_in_ui: false }, { version: null, content: doc("") })).toBeUndefined();
  });
  it("when the YAML is unavailable keeps ui_schema true and treats false as unknown", () => {
    expect(resolveExposedInUi({ version: 1, exposed_in_ui: false }, null)).toBeUndefined();
    expect(resolveExposedInUi({ version: 1, exposed_in_ui: true }, null)).toBe(true);
    expect(resolveExposedInUi({ version: 1, exposed_in_ui: false }, { content: null })).toBeUndefined();
  });
});
