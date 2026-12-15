import yaml from "js-yaml";
import type { UiSchema } from "../types";

/**
 * `metadata.exposed_in_ui` read from a catalog resource's YAML as a tri-state:
 * `true` / `false` only when the key is a literal boolean, `undefined` when it
 * is absent or anything else (unknown).
 */
export function readExposedInUi(content: string | null | undefined): boolean | undefined {
  if (typeof content !== "string" || content.trim() === "") return undefined;
  let doc: unknown;
  try {
    doc = yaml.load(content);
  } catch {
    return undefined;
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return undefined;
  const metadata = (doc as { metadata?: unknown }).metadata;
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return undefined;
  const flag = (metadata as { exposed_in_ui?: unknown }).exposed_in_ui;
  return typeof flag === "boolean" ? flag : undefined;
}

/**
 * The ui_schema endpoint reports `exposed_in_ui: false` both when the playbook
 * says `false` and when it says nothing, so a `false` from it cannot block the
 * run form. Replace it with the tri-state read from the resource YAML:
 * - YAML says true/false: use that.
 * - YAML readable but flag absent: unknown, so do not block.
 * - YAML unavailable (fetch failed, no content, or a different version than
 *   the schema): keep `true` from ui_schema, otherwise unknown.
 */
export function resolveExposedInUi(
  schema: Pick<UiSchema, "exposed_in_ui" | "version">,
  resource: { content?: string | null; version?: number | string | null } | null | undefined,
): boolean | undefined {
  if (resource && typeof resource.content === "string") {
    const sameVersion =
      resource.version === undefined ||
      resource.version === null ||
      String(resource.version) === String(schema.version);
    if (sameVersion) return readExposedInUi(resource.content);
  }
  return schema.exposed_in_ui === true ? true : undefined;
}
