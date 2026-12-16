import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Form } from "antd";
import { describe, expect, it, vi } from "vitest";
import type { UiSchema } from "../types";
import type { CredentialListStatus } from "../services/credentialGlob";

// api.ts reads window-backed runtime config at import; nothing here calls
// it, so keep it out of the node test environment.
vi.mock("../services/api", () => ({ apiService: {} }));

import { RunFormBody, renderFooter } from "./PlaybookRunDialog";

// Server-side render with react-dom/server (vitest runs in node, no DOM
// or testing-library needed). The Modal itself portals into the DOM, so
// the form body and the footer are rendered directly.

const schema = (exposed_in_ui: boolean | undefined): UiSchema => ({
  path: "demo/playbook",
  version: 1,
  kind: "playbook",
  title: "Demo",
  exposed_in_ui,
  fields: [{ name: "city", kind: "string", default: "Paris" } as UiSchema["fields"][number]],
  generated_at: "2026-12-09T00:00:00Z",
});

const FormHost: React.FC<{ schema: UiSchema }> = ({ schema: s }) => {
  const [form] = Form.useForm();
  return <RunFormBody schema={s} form={form} />;
};

const footer = (runBlocked: boolean) =>
  renderToStaticMarkup(
    <>
      {renderFooter({
        phase: "form",
        runBlocked,
        submitting: false,
        onClose: () => {},
        onSubmit: () => {},
        executionId: null,
        navigate: (() => {}) as never,
      })}
    </>,
  );

describe("PlaybookRunDialog blocked form (exposed_in_ui === false)", () => {
  it("renders the notice instead of the form and has no Run button", () => {
    const body = renderToStaticMarkup(<FormHost schema={schema(false)} />);
    expect(body).toContain("This playbook is not exposed in the UI");
    expect(body).not.toContain("playbook-run-dialog-form");
    expect(body).not.toContain("city");

    const html = footer(true);
    expect(html).not.toContain("Run");
    expect(html).toContain("Close");
  });

  it("renders the form and the Run button when exposed or the flag is missing", () => {
    for (const flag of [true, undefined]) {
      const body = renderToStaticMarkup(<FormHost schema={schema(flag)} />);
      expect(body).toContain("playbook-run-dialog-form");
      expect(body).toContain("city");
      expect(body).not.toContain("This playbook is not exposed in the UI");
    }
    expect(footer(false)).toContain("Run");
  });
});

describe("RunFormBody credential fields (# ui:credential)", () => {
  const credSchema = {
    ...schema(true),
    fields: [
      { name: "db", kind: "string", default: "", credential_glob: "pg_*" } as UiSchema["fields"][number],
    ],
  };
  const Host: React.FC<{ names: string[] | null }> = ({ names }) => {
    const [form] = Form.useForm();
    return <RunFormBody schema={credSchema} form={form} credentialNames={names} />;
  };

  it("renders an autocomplete for a credential_glob field and keeps the glob tag", () => {
    const html = renderToStaticMarkup(<Host names={["pg_main", "mysql"]} />);
    expect(html).toContain("ant-select-auto-complete");
    expect(html).toContain("credential: pg_*");
  });

  it("still renders the field when the credential list is unavailable", () => {
    const html = renderToStaticMarkup(<Host names={null} />);
    expect(html).toContain("ant-select-auto-complete");
  });
});

describe("RunFormBody credential fields: list status note", () => {
  const field = {
    name: "db",
    kind: "string",
    default: "",
    credential_glob: "pg_*",
    description: "Pick a db",
  } as UiSchema["fields"][number];
  const s = { ...schema(true), fields: [field] };
  const render = (names: string[] | null, status: CredentialListStatus) => {
    const Host: React.FC = () => {
      const [form] = Form.useForm();
      return <RunFormBody schema={s} form={form} credentialNames={names} credentialStatus={status} />;
    };
    return renderToStaticMarkup(<Host />);
  };
  const LOADING = "Loading credentials…";
  const ERROR = "Couldn&#x27;t load the credential list; type the credential name.";

  it("shows a loading note next to the description while the list loads", () => {
    const html = render(null, "loading");
    expect(html).toContain(LOADING);
    expect(html).toContain("Pick a db");
    expect(html).not.toContain(ERROR);
  });
  it("shows an error note next to the description when the list fails", () => {
    const html = render(null, "error");
    expect(html).toContain(ERROR);
    expect(html).toContain("Pick a db");
    expect(html).toContain("ant-select-auto-complete");
  });
  it("shows no note once loaded, even when nothing matches", () => {
    for (const names of [[], ["mysql"]]) {
      const html = render(names, "loaded");
      expect(html).not.toContain(LOADING);
      expect(html).not.toContain(ERROR);
      expect(html).toContain("Pick a db");
    }
  });
});

describe("RunFormBody credential fields: variants", () => {
  const render = (field: Record<string, unknown>) => {
    const s = { ...schema(true), fields: [field as unknown as UiSchema["fields"][number]] };
    const Host: React.FC = () => {
      const [form] = Form.useForm();
      return <RunFormBody schema={s} form={form} credentialNames={["pg_main"]} />;
    };
    return renderToStaticMarkup(<Host />);
  };
  it("renders the picker for a null-kind field with a glob", () => {
    expect(render({ name: "db", kind: "null", default: null, credential_glob: "pg_*" })).toContain(
      "ant-select-auto-complete",
    );
  });
  it("keeps a secret credential field masked", () => {
    const html = render({ name: "db", kind: "string", default: "", credential_glob: "pg_*", secret: true });
    expect(html).toContain("ant-select-auto-complete");
    expect(html).toContain('type="password"');
  });
  it("puts the description in extra so validation errors stay visible", () => {
    const html = render({ name: "db", kind: "string", default: "", credential_glob: "pg_*", description: "Pick a db" });
    expect(html).toContain("ant-form-item-extra");
    expect(html).toContain("Pick a db");
  });
  it("drops the clear icon on a secret field so it can't overlap the password toggle", () => {
    // Positive control: with a value set, a plain credential field shows the clear icon.
    const plain = render({ name: "db", kind: "string", default: "pg_main", credential_glob: "pg_*" });
    expect(plain).toContain("ant-select-clear");
    const secret = render({ name: "db", kind: "string", default: "pg_main", credential_glob: "pg_*", secret: true });
    expect(secret).toContain('type="password"');
    expect(secret).not.toContain("ant-select-clear");
  });
  it("leaves an enum field with a glob as a select", () => {
    const html = render({ name: "db", kind: "enum", default: "", credential_glob: "pg_*", options: ["a"] });
    expect(html).not.toContain("ant-select-auto-complete");
  });
});
