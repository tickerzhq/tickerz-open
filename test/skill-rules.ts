/**
 * The rules test/skills.test.ts and test/cookbook.test.ts apply: Agent Skills frontmatter, and the copy rules for text a
 * reader sees. Not a test file itself (no .test.ts), so scripts/test-all.ts does not run it.
 */
/** The Agent Skills frontmatter keys. */
const KEYS = new Set(["name", "description", "license", "allowed-tools", "metadata", "compatibility"]);
const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

type Frontmatter = { fields: Record<string, string>; body: string };

/** The YAML frontmatter of a SKILL.md, as flat `key: value` lines. Throws a short reason when it cannot be read. */
export function parseFrontmatter(text: string): Frontmatter {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text.replace(/\r\n/g, "\n"));
  if (!m) throw new Error("no frontmatter between --- lines at the top");
  const fields: Record<string, string> = {};
  for (const line of m[1].split("\n")) {
    if (!line.trim() || /^\s/.test(line)) continue; // nested lines belong to metadata
    const kv = /^([a-z-]+):\s*(.*)$/.exec(line);
    if (!kv) throw new Error(`not a key: ${line}`);
    fields[kv[1]] = kv[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  return { fields, body: m[2] };
}

/** Every reason a skill folder breaks the format, empty when it is valid. */
export function skillProblems(folder: string, text: string): string[] {
  const out: string[] = [];
  let fm: Frontmatter;
  try {
    fm = parseFrontmatter(text);
  } catch (e) {
    return [(e as Error).message];
  }
  const { name, description } = fm.fields;
  for (const k of Object.keys(fm.fields)) if (!KEYS.has(k)) out.push(`unknown key ${k}`);
  if (!name) out.push("no name");
  else {
    if (name !== folder) out.push(`name ${name} is not the folder name ${folder}`);
    if (!NAME_RE.test(name) || name.length > 64) out.push("name must be lowercase words joined by hyphens, 64 characters at most");
  }
  if (!description) out.push("no description");
  else {
    if (description.length > 1024) out.push(`description is ${description.length} characters, over 1024`);
    if (/[<>]/.test(description)) out.push("description holds < or >");
    if (!/\bUse (when|for|before)\b/.test(description)) out.push("description does not say when to use it");
  }
  if (fm.body.split("\n").length > 500) out.push("body over 500 lines");
  return out;
}

/** Copy rules for reader text: no em or en dash, no exclamation point outside code, never "first print". */
export function copyProblems(text: string): string[] {
  const out: string[] = [];
  if (/[–—]/.test(text)) out.push("em or en dash");
  if (/first print/i.test(text)) out.push('"first print"');
  const prose = text.replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "").replace(/!\[/g, "[");
  if (prose.includes("!")) out.push("exclamation point");
  return out;
}
