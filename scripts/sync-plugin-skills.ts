// Copy skills/ into plugin/skills/, so the Claude Code plugin ships the same skills as `npx skills add`, and into
// skills.json, the one file tickerz.com/mcp reads them from.
//
// skills/ is the source. The plugin needs its own copy: Claude Code copies a marketplace plugin into its cache and
// refuses a component path or a symlink that leads outside the plugin's folder. test/skills.test.ts fails when the two
// differ, so run this after any change to skills/:
//
//   npx tsx scripts/sync-plugin-skills.ts
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Every file under `dir`, as paths relative to it, sorted. */
export function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const name of readdirSync(path.join(dir, rel)).sort()) {
      const r = rel ? `${rel}/${name}` : name;
      if (statSync(path.join(dir, r)).isDirectory()) walk(r);
      else out.push(r);
    }
  };
  walk("");
  return out;
}

/** skills.json: each skill's name and its SKILL.md. The MCP server serves one file a skill, so a second one stops here. */
export function skillsFile(root = ROOT): string {
  const src = path.join(root, "skills");
  const extra = filesUnder(src).filter((f) => !/^[^/]+\/SKILL\.md$/.test(f));
  if (extra.length) throw new Error(`the MCP server serves only SKILL.md, not ${extra.join(", ")}`);
  return `${JSON.stringify(Object.fromEntries(filesUnder(src).map((f) => [path.dirname(f), readFileSync(path.join(src, f), "utf8")])), null, 2)}\n`;
}

/** The differences between skills/ and its two copies: files missing on either side or with different bytes. */
export function skillCopyDiffs(root = ROOT): string[] {
  const src = path.join(root, "skills");
  const dst = path.join(root, "plugin", "skills");
  const a = filesUnder(src);
  const b = filesUnder(dst);
  const diffs: string[] = [];
  for (const f of a) {
    if (!b.includes(f)) diffs.push(`missing in plugin/skills: ${f}`);
    else if (!readFileSync(path.join(src, f)).equals(readFileSync(path.join(dst, f)))) diffs.push(`differs: ${f}`);
  }
  for (const f of b) if (!a.includes(f)) diffs.push(`only in plugin/skills: ${f}`);
  const file = path.join(root, "skills.json");
  if (!existsSync(file) || readFileSync(file, "utf8") !== skillsFile(root)) diffs.push("differs: skills.json");
  return diffs;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dst = path.join(ROOT, "plugin", "skills");
  rmSync(dst, { recursive: true, force: true });
  mkdirSync(dst, { recursive: true });
  for (const name of readdirSync(path.join(ROOT, "skills")).sort()) {
    cpSync(path.join(ROOT, "skills", name), path.join(dst, name), { recursive: true });
  }
  writeFileSync(path.join(ROOT, "skills.json"), skillsFile());
  const left = skillCopyDiffs();
  console.log(left.length ? left.join("\n") : `plugin/skills and skills.json match skills/ (${filesUnder(dst).length} files)`);
  process.exit(left.length ? 1 : 0);
}
