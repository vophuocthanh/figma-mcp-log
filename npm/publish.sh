#!/usr/bin/env bash
# Publishes the packages built by npm/build.sh: the 6 platform packages first
# (the main package depends on them), then figma-mcp-log. A package whose
# version is already on npm is skipped, so a failed release can simply re-run.
# Used by .github/workflows/release.yml; run it locally only for a first
# release of new package names (Trusted Publishing needs the package to exist).
set -euo pipefail
cd "$(dirname "$0")"

for dir in platforms/* .; do
  name=$(node -p "require('./$dir/package.json').name")
  version=$(node -p "require('./$dir/package.json').version")
  if npm view "$name@$version" version >/dev/null 2>&1; then
    echo "skip $name@$version (already published)"
  else
    echo "publish $name@$version"
    (cd "$dir" && npm publish --access public)
  fi
done
