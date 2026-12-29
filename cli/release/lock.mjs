// Writes the lockfiles that install the released packages back from npm and PyPI. Each holds the hash of the file this
// run built, so the install fails if a registry serves anything else.
// node lock.mjs <folder with the npm .tgz> <folder with the wheel> <version> <output folder>
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [npmDir, pypiDir, version, out] = process.argv.slice(2);
const only = (dir, end) => {
  const found = readdirSync(dir).filter((f) => f.endsWith(end));
  if (found.length !== 1) throw new Error(`${dir} holds ${found.length} ${end} files, not 1`);
  return join(dir, found[0]);
};
const hash = (kind, file, as) => createHash(kind).update(readFileSync(file)).digest(as);

const root = { name: "installed", version: "0.0.0", private: true, dependencies: { tickerz: version } };
const lock = {
  name: root.name,
  version: root.version,
  lockfileVersion: 3,
  requires: true,
  packages: {
    "": { name: root.name, version: root.version, dependencies: root.dependencies },
    "node_modules/tickerz": {
      version,
      resolved: `https://registry.npmjs.org/tickerz/-/tickerz-${version}.tgz`,
      integrity: `sha512-${hash("sha512", only(npmDir, ".tgz"), "base64")}`,
      bin: { tickerz: "dist/cli.js" },
    },
  },
};
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "package.json"), `${JSON.stringify(root, null, 2)}\n`);
writeFileSync(join(out, "package-lock.json"), `${JSON.stringify(lock, null, 2)}\n`);
writeFileSync(join(out, "requirements.txt"), `tickerz==${version} --hash=sha256:${hash("sha256", only(pypiDir, ".whl"), "hex")}\n`);
