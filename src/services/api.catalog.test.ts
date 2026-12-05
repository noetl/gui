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
