import { describe, expect, it, vi } from "vitest";

vi.mock("../services/api", () => ({ apiService: {} }));

import { buildWorkloadFromForm } from "./PlaybookRunDialog";
import type { UiSchemaField } from "../types";

const field = (f: Partial<UiSchemaField> & { name: string }) => f as UiSchemaField;

describe("buildWorkloadFromForm credential fields", () => {
  it("keeps a picked credential name as a string for null-kind fields", () => {
    const out = buildWorkloadFromForm({ db: "pg_main", n: "123" }, [
      field({ name: "db", kind: "null", default: null, credential_glob: "pg_*" }),
      field({ name: "n", kind: "null", default: null, credential_glob: "*" }),
    ]);
    expect(out).toEqual({ db: "pg_main", n: "123" });
  });
  it("falls back to the default when a credential field is cleared", () => {
    const out = buildWorkloadFromForm({ db: "" }, [
      field({ name: "db", kind: "string", default: "pg_default", credential_glob: "pg_*" }),
    ]);
    expect(out).toEqual({ db: "pg_default" });
  });
  it("still parses JSON for plain null/object fields", () => {
    const out = buildWorkloadFromForm({ cfg: '{"a": 1}' }, [field({ name: "cfg", kind: "object", default: {} })]);
    expect(out).toEqual({ cfg: { a: 1 } });
  });
});
