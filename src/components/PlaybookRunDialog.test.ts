import { describe, expect, it, vi } from "vitest";

// api.ts reads window-backed runtime config at import; the helper under
// test never calls it, so keep it out of the node test environment.
vi.mock("../services/api", () => ({ apiService: {} }));

import { isRunBlockedByUiSchema } from "./PlaybookRunDialog";

describe("isRunBlockedByUiSchema", () => {
  it("blocks only when exposed_in_ui is explicitly false", () => {
    expect(isRunBlockedByUiSchema({ exposed_in_ui: false })).toBe(true);
  });

  it("allows true, missing (older server) and null", () => {
    expect(isRunBlockedByUiSchema({ exposed_in_ui: true })).toBe(false);
    expect(isRunBlockedByUiSchema({})).toBe(false);
    expect(isRunBlockedByUiSchema({ exposed_in_ui: undefined })).toBe(false);
    expect(isRunBlockedByUiSchema({ exposed_in_ui: null as unknown as boolean })).toBe(false);
    expect(isRunBlockedByUiSchema(null)).toBe(false);
    expect(isRunBlockedByUiSchema(undefined)).toBe(false);
  });
});
