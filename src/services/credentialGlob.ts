/**
 * Match a credential name against a `# ui:credential=<glob>` pattern.
 * `*` matches any run of characters and `?` exactly one; everything else is
 * literal. The match is case-sensitive and covers the whole name.
 */
export function credentialGlobMatches(glob: string, name: string): boolean {
  let pattern = "";
  for (const ch of glob) {
    if (ch === "*") pattern += ".*";
    else if (ch === "?") pattern += ".";
    else pattern += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${pattern}$`).test(name);
}

/** Names matching `glob`, de-duplicated, in their original order. */
export function filterCredentialNames(glob: string, names: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of names) {
    if (typeof name !== "string" || name === "" || seen.has(name)) continue;
    if (!credentialGlobMatches(glob, name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

/**
 * Whether a credential field's form value is acceptable. Empty values are fine
 * (the playbook default applies). A value equal to the playbook's own default
 * is accepted as declared, even if it doesn't match the glob (for example a
 * templated name). Anything else must be a string matching the glob.
 *
 * Whitespace rule (kept in line with `coerceFieldValue` in the run dialog):
 * a whitespace-only value counts as empty, and is replaced by the default on
 * submit. Values are otherwise never trimmed: a non-empty value is submitted
 * as typed, so it is checked as typed, and " pg_main " does not match `pg_*`.
 * The glob is used as given by the ui_schema.
 */
export function isCredentialValueAllowed(glob: string, value: unknown, defaultValue: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string" && value.trim() === "") return true;
  if (defaultValue !== undefined && defaultValue !== null && value === defaultValue) return true;
  return typeof value === "string" && credentialGlobMatches(glob, value);
}

/** State of the GET /credentials request behind the picker's suggestions. */
export type CredentialListStatus = "idle" | "loading" | "loaded" | "error";

/**
 * Note shown under a credential field for the list request's state, or null
 * when there is nothing to say. A loaded but empty (or non-matching) list is
 * not a failure: the field stays a free-text input and no note is shown.
 */
export function credentialListNote(status: CredentialListStatus): string | null {
  if (status === "loading") return "Loading credentials…";
  if (status === "error") return "Couldn't load the credential list; type the credential name.";
  return null;
}

/**
 * True for fields that get the credential picker: a `credential_glob` on a
 * text-like field (string, or null/absent kind, which renders as text).
 */
export function isCredentialPickerField(field: { kind?: string | null; credential_glob?: string | null }): boolean {
  if (!field.credential_glob) return false;
  return field.kind === "string" || field.kind === "null" || field.kind === undefined || field.kind === null;
}
