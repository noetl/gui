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
