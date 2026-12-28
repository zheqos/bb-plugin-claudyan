#!/usr/bin/env bash
# Check a trusted Git snapshot without touching the installed plugin.
set -euo pipefail
repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
commit=$(git -C "$repo" rev-parse --verify --end-of-options "${1:-HEAD}^{commit}")
cli=${BB_CLI:-bb}
if ! command -v "$cli" >/dev/null; then
  echo "Install the BB CLI or set BB_CLI to its absolute path." >&2
  exit 2
fi

work=$(mktemp -d "${TMPDIR:-/tmp}/bb-plugin-check.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/git" "$work/dev"
git -C "$repo" archive "$commit" > "$work/source.tar"
for dir in git dev; do
  tar -xf "$work/source.tar" -C "$work/$dir"
done

echo "Checking $commit with BB $("$cli" --version)"
echo "Building with the dependencies installed by BB for Git sources"
(
  cd "$work/git"
  npm install --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund
  "$cli" plugin build .
  node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const pkg = read("package.json");
const id = pkg.name.replace(/^bb-plugin-/, "");
// npm install can rewrite the lockfile. Inspect the untouched copy.
const lock = read("../dev/package-lock.json");
assert.equal(lock.version, pkg.version);
assert.equal(lock.packages[""].version, pkg.version);
for (const part of ["app", "server"]) {
  const meta = read(`dist/${part}.meta.json`);
  assert.equal(meta.pluginId, id);
  assert.equal(meta.pluginVersion, pkg.version);
}
JS
)

echo "Checking the SDK, TypeScript, tests and development build"
(
  cd "$work/dev"
  npm ci --include=dev --ignore-scripts --no-audit --no-fund
  "$cli" plugin types . --check
  npm run typecheck
  npm test
  npm run build:css
  diff -qr "$work/git/themes" themes
  "$cli" plugin build .
)

# Source maps can contain the temporary build directories.
diff -qr -x '*.map' "$work/git/dist" "$work/dev/dist"
echo "Both builds match."
