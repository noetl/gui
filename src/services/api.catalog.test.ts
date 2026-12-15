import { beforeEach, describe, expect, it, vi } from "vitest";

const { post } = vi.hoisted(() => ({ post: vi.fn() }));

vi.mock("axios", () => {
  const instance = {
    post,
    get: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
  };
  class AxiosError extends Error {}
  return { default: { create: () => instance }, AxiosError };
});

// api.ts reads window-backed runtime config at import; keep it out of node.
vi.mock("./runtimeEnv", () => ({ readAppEnv: (_k: string, fallback = "") => fallback, isEnvTrue: () => false }));
vi.mock("./gatewayBaseUrl", () => ({ resolveGatewayBaseUrl: () => "http://gateway.test" }));
vi.mock("./gatewayAuth", () => ({ isSkipAuthAllowed: () => false }));

import { apiService } from "./api";

beforeEach(() => {
  post.mockReset();
  post.mockResolvedValue({ data: { entries: [] } });
});

describe("listCatalog", () => {
  it("sends latest_only:true and resource_type when asked", async () => {
    await apiService.listCatalog({ kind: "playbook", latestOnly: true });
    expect(post).toHaveBeenCalledWith("/catalog/list", { resource_type: "playbook", latest_only: true });
  });

  it("omits latest_only unless asked", async () => {
    await apiService.listCatalog({ kind: "playbook" });
    expect(post).toHaveBeenLastCalledWith("/catalog/list", { resource_type: "playbook" });

    await apiService.listCatalog({ kind: "playbook", latestOnly: false });
    expect(post).toHaveBeenLastCalledWith("/catalog/list", { resource_type: "playbook" });
  });

  it("omits resource_type when no kind is given", async () => {
    await apiService.listCatalog();
    expect(post).toHaveBeenLastCalledWith("/catalog/list", {});

    await apiService.listCatalog({ latestOnly: true });
    expect(post).toHaveBeenLastCalledWith("/catalog/list", { latest_only: true });
  });

  it("returns entries with a default status, and [] when entries are missing", async () => {
    post.mockResolvedValueOnce({ data: { entries: [{ catalog_id: "1", path: "p", version: 3 }] } });
    expect(await apiService.listCatalog({ kind: "playbook" })).toEqual([
      { catalog_id: "1", path: "p", version: 3, status: "active" },
    ]);

    post.mockResolvedValueOnce({ data: {} });
    expect(await apiService.listCatalog()).toEqual([]);
  });
});

describe("listCatalog fallback for servers that reject latest_only", () => {
  const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status } });

  it.each([400, 422])("retries once without latest_only on HTTP %i", async (status) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    post
      .mockRejectedValueOnce(httpError(status))
      .mockResolvedValueOnce({ data: { entries: [{ catalog_id: "1", path: "p", version: 1, kind: "Playbook" }] } });

    const out = await apiService.listCatalog({ latestOnly: true });

    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenNthCalledWith(1, "/catalog/list", { latest_only: true });
    expect(post).toHaveBeenNthCalledWith(2, "/catalog/list", {});
    expect(out.map((x) => x.catalog_id)).toEqual(["1"]);
    warn.mockRestore();
  });

  it("keeps resource_type on the retry", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    post.mockRejectedValueOnce(httpError(422));
    await apiService.listCatalog({ kind: "playbook", latestOnly: true });
    expect(post).toHaveBeenNthCalledWith(2, "/catalog/list", { resource_type: "playbook" });
    warn.mockRestore();
  });

  it.each([401, 500])("does not retry on HTTP %i", async (status) => {
    post.mockRejectedValueOnce(httpError(status));
    await expect(apiService.listCatalog({ latestOnly: true })).rejects.toThrow(`HTTP ${status}`);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("does not retry on a network error with no response", async () => {
    post.mockRejectedValueOnce(new Error("Network Error"));
    await expect(apiService.listCatalog({ latestOnly: true })).rejects.toThrow("Network Error");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("does not retry when latest_only was not requested", async () => {
    post.mockRejectedValueOnce(httpError(400));
    await expect(apiService.listCatalog({ kind: "playbook" })).rejects.toThrow("HTTP 400");
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe("existing catalog calls keep their request bodies", () => {
  // NoetlPrompt resolves playbooks by catalog_id through getPlaybooks, so it
  // must keep seeing every version: no latest_only here.
  it("getPlaybooks", async () => {
    await apiService.getPlaybooks();
    expect(post).toHaveBeenCalledWith("/catalog/list", { resource_type: "Playbook" });
  });

  it("searchPlaybooks", async () => {
    await apiService.searchPlaybooks("weather");
    expect(post).toHaveBeenCalledWith("/catalog/list", { resource_type: "Playbook" });
  });

  it("getCatalogResources", async () => {
    await apiService.getCatalogResources("Agent");
    expect(post).toHaveBeenCalledWith("/catalog/list", { resource_type: "Agent" });
  });
});

describe("getPlaybook", () => {
  it("posts the version as a string (the server's version field is Option<String>)", async () => {
    post.mockResolvedValue({ data: { path: "p", version: 1 } });
    await apiService.getPlaybook("p", 1);
    expect(post).toHaveBeenLastCalledWith("/catalog/resource", { path: "p", version: "1" });
    await apiService.getPlaybook("p");
    expect(post).toHaveBeenLastCalledWith("/catalog/resource", { path: "p", version: "latest" });
  });
});
