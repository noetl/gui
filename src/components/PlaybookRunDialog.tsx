import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Modal,
  Form,
  Input,
  InputNumber,
  Switch,
  Select,
  AutoComplete,
  Alert,
  Spin,
  Tag,
  Typography,
  Button,
  Space,
} from "antd";
import { PlayCircleOutlined, FileTextOutlined } from "@ant-design/icons";
import { Link, useNavigate } from "react-router-dom";
import { apiService } from "../services/api";
import {
  RESULT_TEXT_MAX_CHARS,
  extractAgentText,
  selectTerminalStepOutput,
  truncateForDisplay,
} from "../services/agentResult";
import { executionStreamUrl, startLiveExecutionUpdates } from "../services/executionStream";
import {
  credentialListNote,
  filterCredentialNames,
  isCredentialPickerField,
  isCredentialValueAllowed,
  type CredentialListStatus,
} from "../services/credentialGlob";
import {
  createRunDialogController,
  isRunBlockedByUiSchema,
  type RunDialogController,
  type RunDialogControllerDeps,
  type RunPhase,
} from "../services/runDialogController";
import type { ExecutionData, UiSchema, UiSchemaField } from "../types";
import { AppMarkdown } from "./widgets/AppMarkdown";
import "../styles/PlaybookRunDialog.css";

const { Title, Text, Paragraph } = Typography;

/**
 * Friendly playbook launcher. Pulls `/api/catalog/{path}/ui_schema` for
 * the inferred workload form, renders one input per top-level workload
 * key based on the field kind, and after submit subscribes to the
 * execution status until terminal so the user sees the agent's text
 * payload inline without leaving the catalog page.
 */

type RunDialogProps = {
  open: boolean;
  onClose: () => void;
  /**
   * Catalog path (no .yaml). When omitted the dialog stays in a "no
   * playbook selected" state — the parent controls when to render us.
   */
  path?: string;
  /** Friendly heading override; falls back to the schema's title or the path. */
  fallbackTitle?: string;
};


const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 5 * 60 * 1000;

const PlaybookRunDialog: React.FC<RunDialogProps> = ({ open, onClose, path, fallbackTitle }) => {
  const navigate = useNavigate();
  const [form] = Form.useForm();
  const [phase, setPhase] = useState<RunPhase>("loading-schema");
  const [schema, setSchema] = useState<UiSchema | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [executionId, setExecutionId] = useState<string | null>(null);
  const [executionData, setExecutionData] = useState<ExecutionData | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Which open (controller epoch) and path the current `schema` was loaded
  // for. Closing keeps the old schema and phase, so on re-open (or a path
  // switch) the first render would otherwise still look like a loaded form.
  const [schemaOwner, setSchemaOwner] = useState<{ epoch: number; path: string | undefined } | null>(null);

  // Run / live-update lifecycle (epoch, live-update session, submit and the
  // open/path effect) lives in the controller, created once per dialog.
  // Its callbacks are read at call time, so they always see the latest
  // props and state setters.
  const controllerDepsRef = useRef<RunDialogControllerDeps | null>(null);
  const controllerDeps: RunDialogControllerDeps = {
    setPhase,
    setError,
    setExecutionId,
    setExecutionData,
    setSubmitting,
    setSchema: (next) => {
      setSchema(next);
      setSchemaOwner(next && controllerRef.current ? { epoch: controllerRef.current.epoch(), path } : null);
    },
    setFieldsValue: (values) => form.setFieldsValue(values),
    resetFields: () => form.resetFields(),
    validateFields: () => form.validateFields(),
    buildWorkload: buildWorkloadFromForm,
    loadSchema: (p) => apiService.getUiSchema(p, "latest"),
    loadResource: (p, version) => apiService.getPlaybook(p, version),
    execute: (request) => apiService.executePlaybookWithPayload(request),
    startLiveUpdates: (args) =>
      startLiveExecutionUpdates<ExecutionData>({
        ...args,
        getExecution: (executionId) => apiService.getExecution(executionId),
      }),
    streamUrl: executionStreamUrl,
    pollTimeoutMs: POLL_TIMEOUT_MS,
    pollIntervalMs: POLL_INTERVAL_MS,
  };
  // Publish this render's deps after commit and before the passive effects
  // run, so the controller's open/path effect below sees the latest values
  // without writing a ref during render.
  useLayoutEffect(() => {
    controllerDepsRef.current = controllerDeps;
  });
  const controllerRef = useRef<RunDialogController | null>(null);
  if (controllerRef.current === null) {
    controllerRef.current = createRunDialogController(() => controllerDepsRef.current as RunDialogControllerDeps);
  }
  const controller = controllerRef.current;

  // Reset state whenever the dialog re-opens for a new playbook AND
  // tear down any in-flight polling when ``open`` flips false or the
  // path changes — Modal `destroyOnClose` only unmounts our children,
  // not us, so without this cleanup setExecutionData would keep firing
  // after the user has closed the dialog or switched to a different
  // playbook.
  useEffect(() => controller.openEffect(Boolean(open && path), path), [open, path, form, controller]);

  const handleSubmit = () => controller.submit({ path, schema });

  // Credential names for `# ui:credential=<glob>` fields, loaded once per
  // dialog open when the form has such a field. A failed load leaves the
  // field as a free-text input with the glob check.
  //
  // The load starts only once the schema of the *current* open is in. The
  // controller bumps its epoch on every close, open and path switch, so a
  // schema left over from an earlier open never matches, and each open sends
  // exactly one request.
  const [credentialList, setCredentialList] = useState<{
    status: CredentialListStatus;
    names: string[] | null;
  }>({ status: "idle", names: null });
  // controller.epoch() is read during render on purpose. It is safe for these
  // reasons:
  // - Every bump that matters while the dialog is open is accompanied by a
  //   state update: openEffect's open branch calls setSchema(null) and
  //   setPhase, and startLive runs after the submit setters, batched with them.
  // - Bumps on close or unmount need no state update of their own, because
  //   wantsCredentials requires `open` (the form is not shown while closed).
  // - The close-time bump is what makes a schema left over from the previous
  //   open fail the epoch check when the dialog is re-opened.
  // - A path switch is caught by the schemaOwner.path === path check.
  // If a future change bumps the epoch while the form is shown without a state
  // update, mirror the epoch into state instead of reading it here.
  const schemaIsCurrent =
    schemaOwner !== null && schemaOwner.epoch === controller.epoch() && schemaOwner.path === path;
  const wantsCredentials =
    open &&
    phase === "form" &&
    schemaIsCurrent &&
    Boolean(schema?.fields.some((field) => isCredentialPickerField(field)));
  useEffect(() => {
    if (!wantsCredentials) {
      setCredentialList((prev) =>
        prev.status === "idle" && prev.names === null ? prev : { status: "idle", names: null },
      );
      return;
    }
    let cancelled = false;
    setCredentialList({ status: "loading", names: null });
    // GET /api/credentials (noetl/server handlers/credentials.rs,
    // ListCredentialsQuery) accepts only `type` and `q`, and its list query has
    // no LIMIT, so this single call returns every stored credential. There is
    // no paging to follow.
    apiService
      .getCredentials()
      .then((items) => {
        if (!cancelled) setCredentialList({ status: "loaded", names: items.map((item) => item.name) });
      })
      .catch(() => {
        if (!cancelled) setCredentialList({ status: "error", names: null });
      });
    return () => {
      cancelled = true;
    };
  }, [wantsCredentials]);

  const heading = useMemo(() => {
    if (schema?.title) return schema.title;
    if (fallbackTitle) return fallbackTitle;
    return path || "Run playbook";
  }, [schema, fallbackTitle, path]);

  return (
    <Modal
      title={
        <Space size={8}>
          <PlayCircleOutlined />
          <span>{heading}</span>
          {schema?.kind && <Tag color="processing">{schema.kind}</Tag>}
        </Space>
      }
      open={open}
      onCancel={onClose}
      footer={renderFooter({
        phase,
        runBlocked: isRunBlockedByUiSchema(schema),
        submitting,
        onClose,
        onSubmit: handleSubmit,
        executionId,
        navigate,
      })}
      width={720}
      destroyOnClose
      maskClosable={phase !== "running"}
      className="playbook-run-dialog"
    >
      {phase === "loading-schema" && (
        <div className="playbook-run-dialog-loading">
          <Spin /> <Text type="secondary">Loading workload form…</Text>
        </div>
      )}

      {phase === "schema-error" && (
        <Alert
          type="warning"
          showIcon
          message="Couldn't load the inferred workload form"
          description={
            <>
              <div>{error}</div>
              <Paragraph type="secondary" style={{ marginTop: 8 }}>
                The catalog endpoint <code>/api/catalog/{`{path}`}/ui_schema</code> may not be
                available on this noetl version. Use the JSON payload modal on the catalog
                row instead.
              </Paragraph>
            </>
          }
        />
      )}

      {phase === "form" && schema && (
        <RunFormBody
          schema={schema}
          form={form}
          credentialNames={credentialList.names}
          credentialStatus={credentialList.status}
        />
      )}

      {(phase === "running" || phase === "terminal") && (
        <ExecutionResultPanel
          executionId={executionId}
          execution={executionData}
          phase={phase}
          error={error}
          onClose={onClose}
        />
      )}
    </Modal>
  );
};

// ---------------------------------------------------------------------------
// Form body
// ---------------------------------------------------------------------------

/**
 * Body of the dialog in the "form" phase: the playbook description, then
 * either the "not exposed in the UI" notice (no form), the "no workload
 * fields" notice, or the workload form. Exported for tests.
 */
export const RunFormBody: React.FC<{
  schema: UiSchema;
  form: ReturnType<typeof Form.useForm>[0];
  credentialNames?: string[] | null;
  /** State of the credential list request; drives the loading / error note. */
  credentialStatus?: CredentialListStatus;
}> = ({ schema, form, credentialNames = null, credentialStatus = "idle" }) => (
  <>
    {schema.description_markdown && (
      // metadata.description from the playbook YAML, rendered with the
      // dependency-free AppMarkdown widget (HTML is escaped first).
      <div className="playbook-run-dialog-description">
        <AppMarkdown args={{ text: schema.description_markdown }} />
      </div>
    )}
    {isRunBlockedByUiSchema(schema) ? (
      <Alert
        type="info"
        showIcon
        message="This playbook is not exposed in the UI"
        description="Its metadata.exposed_in_ui is false, so the run form is disabled. Use Execute or the JSON payload modal on the catalog row instead."
      />
    ) : schema.fields.length === 0 ? (
      <Alert
        type="info"
        showIcon
        message="No workload fields"
        description="This playbook has no `workload:` block — submit will run it with an empty payload."
      />
    ) : (
      <Form layout="vertical" form={form} className="playbook-run-dialog-form">
        {schema.fields.map((field) => renderField(field, credentialNames, credentialStatus))}
      </Form>
    )}
  </>
);

// ---------------------------------------------------------------------------
// Field renderers
// ---------------------------------------------------------------------------

function renderField(
  field: UiSchemaField,
  credentialNames: string[] | null = null,
  credentialStatus: CredentialListStatus = "idle",
): React.ReactNode {
  const label = (
    <Space size={6}>
      <span>{field.name}</span>
      {field.secret && <Tag color="error">secret</Tag>}
      {field.credential_glob && <Tag color="purple">credential: {field.credential_glob}</Tag>}
    </Space>
  );

  const help = field.description || undefined;
  const commonProps = {
    name: field.name,
    label,
    help,
    initialValue: field.default,
  } as const;

  if (isCredentialPickerField(field)) {
    // Suggest the stored credentials whose name matches the glob. Free text
    // stays allowed: aliases kept outside the credential store (for example a
    // keychain alias) won't be listed. The description goes in `extra` so a
    // validation error is still shown (`help` would replace it).
    const glob = field.credential_glob as string;
    const options = filterCredentialNames(glob, credentialNames ?? []).map((name) => ({ value: name }));
    const note = credentialListNote(credentialStatus);
    const extra =
      help || note ? (
        <>
          {help && <div>{help}</div>}
          {note && <div className="playbook-run-dialog-credential-note">{note}</div>}
        </>
      ) : undefined;
    return (
      <Form.Item
        key={field.name}
        {...commonProps}
        help={undefined}
        extra={extra}
        rules={[
          {
            validator: (_rule, value) =>
              isCredentialValueAllowed(glob, value, field.default)
                ? Promise.resolve()
                : Promise.reject(new Error(`Must match ${glob}`)),
          },
        ]}
      >
        <AutoComplete
          options={options}
          placeholder={`Credential matching ${glob}`}
          filterOption={(input, option) =>
            String(option?.value ?? "").toLowerCase().includes(input.toLowerCase())
          }
          // On a secret field the Input.Password visibility toggle would sit
          // on top of the clear icon, so the clear icon is dropped there.
          allowClear={!field.secret}
        >
          {field.secret ? <Input.Password /> : undefined}
        </AutoComplete>
      </Form.Item>
    );
  }

  switch (field.kind) {
    case "boolean":
      return (
        <Form.Item key={field.name} {...commonProps} valuePropName="checked">
          <Switch />
        </Form.Item>
      );
    case "integer":
      return (
        <Form.Item key={field.name} {...commonProps}>
          <InputNumber step={1} style={{ width: "100%" }} />
        </Form.Item>
      );
    case "number":
      return (
        <Form.Item key={field.name} {...commonProps}>
          <InputNumber step={0.01} style={{ width: "100%" }} />
        </Form.Item>
      );
    case "enum":
      return (
        <Form.Item key={field.name} {...commonProps}>
          <Select
            options={(field.options || []).map((opt) => ({
              label: String(opt),
              value: opt as never,
            }))}
            placeholder="Select…"
          />
        </Form.Item>
      );
    case "array":
      return (
        <Form.Item
          key={field.name}
          {...commonProps}
          help={help || "Comma-separated values; press Enter to add a tag."}
        >
          <Select mode="tags" tokenSeparators={[","]} placeholder="Add values…" />
        </Form.Item>
      );
    case "object":
    case "null":
      return (
        <Form.Item
          key={field.name}
          {...commonProps}
          help={help || "Edit as JSON. Defaults to the value declared in the playbook."}
          getValueFromEvent={(event) => event.target.value}
          getValueProps={(value) => ({
            value: typeof value === "string" ? value : JSON.stringify(value, null, 2),
          })}
          // Block submit when the user typed something that doesn't
          // parse — silent fallback to the default would dispatch an
          // execution with a payload the user didn't intend.
          rules={[{ validator: validateJsonText }]}
        >
          <Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} />
        </Form.Item>
      );
    case "string":
    default:
      if (field.secret) {
        return (
          <Form.Item key={field.name} {...commonProps}>
            <Input.Password />
          </Form.Item>
        );
      }
      return (
        <Form.Item key={field.name} {...commonProps}>
          <Input />
        </Form.Item>
      );
  }
}

/**
 * Antd Form async validator for object/null fields. Runs at submit
 * time via `form.validateFields()` and rejects the form if the user
 * typed something that doesn't parse. An empty / whitespace-only
 * string is treated as "leave at the playbook's declared default" —
 * passes validation and `coerceFieldValue` returns the default
 * instead of attempting `JSON.parse("")` (which would otherwise
 * throw and surface as a non-form runtime error).
 */
async function validateJsonText(_rule: unknown, value: unknown): Promise<void> {
  if (value === undefined || value === null) return;
  if (typeof value !== "string" || value.trim() === "") return;
  try {
    JSON.parse(value);
  } catch (err) {
    throw new Error("Invalid JSON — fix the value before running.");
  }
}

// ---------------------------------------------------------------------------
// Workload assembly
// ---------------------------------------------------------------------------

export function buildWorkloadFromForm(
  values: Record<string, unknown>,
  fields: UiSchemaField[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    if (!(field.name in values)) continue;
    out[field.name] = coerceFieldValue(values[field.name], field);
  }
  return out;
}

function coerceFieldValue(raw: unknown, field: UiSchemaField): unknown {
  if (raw === undefined) return field.default;
  if (isCredentialPickerField(field)) {
    // The picker yields a plain credential name, whatever the declared kind.
    // Whitespace-only means "use the default"; anything else is sent as typed
    // (untrimmed). isCredentialValueAllowed applies the same rule.
    return typeof raw === "string" && raw.trim() === "" ? field.default : raw;
  }

  switch (field.kind) {
    case "object":
    case "null":
      if (typeof raw !== "string") return raw;
      // Empty / whitespace-only input is treated as "no override";
      // returning the playbook's declared default avoids an
      // ``JSON.parse("")`` SyntaxError that ``validateJsonText`` lets
      // through (so the user can clear the textarea to revert to
      // the default without seeing a validation error). The two
      // helpers must agree on this case.
      if (raw.trim() === "") return field.default;
      // ``validateJsonText`` rejects the form before this runs when the
      // user typed invalid JSON, so we can parse here without falling
      // back silently — a parse error at this point is a genuine
      // programming bug worth surfacing.
      return JSON.parse(raw);
    case "integer":
      return Number.isFinite(Number(raw)) ? Math.trunc(Number(raw)) : field.default;
    case "number":
      return Number.isFinite(Number(raw)) ? Number(raw) : field.default;
    case "boolean":
      return Boolean(raw);
    case "array":
      if (Array.isArray(raw)) return raw;
      if (typeof raw === "string") return raw.split(",").map((s) => s.trim()).filter(Boolean);
      return field.default;
    default:
      return raw;
  }
}

// ---------------------------------------------------------------------------
// Execution result panel
// ---------------------------------------------------------------------------


export const ExecutionResultPanel: React.FC<{
  executionId: string | null;
  execution: ExecutionData | null;
  phase: RunPhase;
  error: string | null;
  onClose: () => void;
}> = ({ executionId, execution, phase, error, onClose }) => {
  const status = (execution?.status || "running").toLowerCase();
  const tone = status === "failed" ? "error" : status === "completed" ? "success" : "processing";

  // The terminal step's output wins once playbook.completed is in the
  // event log, unless the run failed or was cancelled; otherwise keep
  // the agent-text extraction. Only the terminal output is capped.
  const terminal = useMemo(() => selectTerminalStepOutput(execution), [execution]);
  const display = useMemo(() => {
    if (terminal) {
      let full: string;
      if (terminal.text !== undefined) {
        full = terminal.text;
      } else {
        try {
          full = JSON.stringify(terminal.data, null, 2) ?? String(terminal.data);
        } catch {
          full = String(terminal.data);
        }
      }
      return truncateForDisplay(full, RESULT_TEXT_MAX_CHARS);
    }
    const fallback = execution ? extractAgentText(execution) : "";
    return { text: fallback, truncated: false, totalLength: fallback.length };
  }, [execution, terminal]);
  const text = display.text;

  return (
    <div className="playbook-run-dialog-result">
      <Space size={8} className="playbook-run-dialog-result-head">
        <Tag color={tone}>{status.toUpperCase()}</Tag>
        {executionId && <Text code>{executionId}</Text>}
        {execution?.duration_human && <Text type="secondary">{execution.duration_human}</Text>}
      </Space>

      {phase === "running" && (
        <div className="playbook-run-dialog-result-pending">
          <Spin /> <Text type="secondary">Waiting for execution updates…</Text>
        </div>
      )}

      {error && (
        <Alert type="warning" showIcon message="Result panel notice" description={error} />
      )}

      {terminal?.step && (
        <Text type="secondary">
          Output of step <Text code>{terminal.step}</Text>
          {terminal.source === "fallback" ? " (latest step with output; the terminal step returned none)" : ""}
        </Text>
      )}

      {text && (
        <pre className="playbook-run-dialog-result-text">{text}</pre>
      )}

      {display.truncated && (
        <Text type="secondary" className="playbook-run-dialog-result-truncated">
          Output truncated: showing the first {RESULT_TEXT_MAX_CHARS.toLocaleString("en-US")} of{" "}
          {display.totalLength.toLocaleString("en-US")} characters.{" "}
          {executionId ? (
            <Link to={`/execution/${executionId}`} onClick={onClose}>
              Open the execution detail to see everything.
            </Link>
          ) : (
            "Open the execution detail to see everything."
          )}
        </Text>
      )}
    </div>
  );
};

// extractAgentText lives in services/agentResult.ts and is shared with
// NoetlPrompt so the terminal and the run dialog can't disagree on
// what the agent's output looks like.

// ---------------------------------------------------------------------------
// Footer rendering
// ---------------------------------------------------------------------------

export function renderFooter({
  phase,
  runBlocked,
  submitting,
  onClose,
  onSubmit,
  executionId,
  navigate,
}: {
  phase: RunPhase;
  runBlocked: boolean;
  submitting: boolean;
  onClose: () => void;
  onSubmit: () => void;
  executionId: string | null;
  navigate: ReturnType<typeof useNavigate>;
}): React.ReactNode {
  if (phase === "running" || phase === "terminal") {
    return (
      <Space>
        {executionId && (
          <Button
            type="default"
            icon={<FileTextOutlined />}
            onClick={() => {
              navigate(`/execution/${executionId}`);
              onClose();
            }}
          >
            Open in execution detail
          </Button>
        )}
        <Button onClick={onClose}>Close</Button>
      </Space>
    );
  }

  if (phase === "form" && !runBlocked) {
    return (
      <Space>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          type="primary"
          icon={<PlayCircleOutlined />}
          loading={submitting}
          onClick={onSubmit}
        >
          Run
        </Button>
      </Space>
    );
  }

  return <Button onClick={onClose}>Close</Button>;
}

export default PlaybookRunDialog;

export { isRunBlockedByUiSchema };
