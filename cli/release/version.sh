#!/usr/bin/env bash
# One version everywhere: cli/node/package.json, cli/python/pyproject.toml and __version__, and the tag's when TAG is
# set. Prints the version, or stops with exit 1.
set -euo pipefail
cd "$(dirname "$0")/../.."
node_v=$(node -p "require('./cli/node/package.json').version")
py_v=$(python3 -c "import re;print(re.search(r'^version = \"(.+?)\"', open('cli/python/pyproject.toml').read(), re.M).group(1))")
init_v=$(python3 -c "import re;print(re.search(r'__version__ = \"(.+?)\"', open('cli/python/src/tickerz/__init__.py').read()).group(1))")
want="${TAG:-}"
want="${want#cli-v}"
want="${want:-$node_v}"
echo "want $want, npm $node_v, pypi $py_v, __version__ $init_v" >&2
for v in "$node_v" "$py_v" "$init_v"; do
  if [ "$v" != "$want" ]; then
    echo "::error::The versions differ. Set the same one in every file, and in the tag." >&2
    exit 1
  fi
done
echo "$node_v"
