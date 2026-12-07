#!/usr/bin/env bash
# Builds the npm packages from the version in npm/package.json:
#   npm/                          figma-mcp-log: run.js + the Figma plugin, ~100 KB
#   npm/platforms/<os>-<cpu>/     figma-mcp-log-<os>-<cpu>: one binary each
# npm installs only the platform package matching the user's machine
# (optionalDependencies + os/cpu fields), so a user downloads one binary.
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=$(node -p "require('./npm/package.json').version")
rm -rf npm/bin npm/plugin npm/platforms

echo "→ building 6 platform packages (v$VERSION)..."
# GOOS GOARCH = npm os, npm cpu (Node's process.platform / process.arch names)
for t in "darwin arm64 darwin arm64" "darwin amd64 darwin x64" "linux arm64 linux arm64" \
         "linux amd64 linux x64" "windows amd64 win32 x64" "windows arm64 win32 arm64"; do
  set -- $t
  goos=$1 goarch=$2 os=$3 cpu=$4 ext=""
  [ "$goos" = "windows" ] && ext=".exe"
  dir="npm/platforms/$os-$cpu"
  echo "   $os-$cpu"
  CGO_ENABLED=0 GOOS=$goos GOARCH=$goarch \
    go build -trimpath -ldflags="-s -w -X main.version=$VERSION" -o "$dir/figma-mcp$ext" ./cmd/figma-mcp
  OS=$os CPU=$cpu EXT=$ext DIR=$dir node -e '
    const main = require("./npm/package.json");
    const { OS, CPU, EXT, DIR } = process.env;
    const pkg = {
      name: `${main.name}-${OS}-${CPU}`,
      version: main.version,
      description: `The ${main.name} server binary for ${OS}-${CPU}. Install ${main.name} instead.`,
      os: [OS],
      cpu: [CPU],
      files: [`figma-mcp${EXT}`],
      repository: main.repository,
      license: main.license,
    };
    require("fs").writeFileSync(`${DIR}/package.json`, JSON.stringify(pkg, null, 2) + "\n");
  '
done

echo "→ copy plugin, pin optionalDependencies to v$VERSION..."
mkdir -p npm/plugin
cp plugin/code.js plugin/ui.html plugin/manifest.json npm/plugin/
node -e '
  const fs = require("fs");
  const file = "./npm/package.json";
  const main = JSON.parse(fs.readFileSync(file, "utf8"));
  main.optionalDependencies = {};
  for (const d of fs.readdirSync("npm/platforms").sort())
    main.optionalDependencies[`${main.name}-${d}`] = main.version;
  fs.writeFileSync(file, JSON.stringify(main, null, 2) + "\n");
'
echo "✅ done → npm/ and npm/platforms/"
