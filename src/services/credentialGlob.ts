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
 */
export function isCredentialValueAllowed(glob: string, value: unknown, defaultValue: unknown): boolean {
  if (value === undefined || value === null || value === "") return true;
  if (defaultValue !== undefined && defaultValue !== null && value === defaultValue) return true;
  return typeof value === "string" && credentialGlobMatches(glob, value);
}

/**
 * True for fields that get the credential picker: a `credential_glob` on a
 * text-like field (string, or null/absent kind, which renders as text).
 */
export function isCredentialPickerField(field: { kind?: string | null; credential_glob?: string | null }): boolean {
  if (!field.credential_glob) return false;
  return field.kind === "string" || field.kind === "null" || field.kind === undefined || field.kind === null;
}
