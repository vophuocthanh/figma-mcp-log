.PHONY: build plugin bin test release

# make build  → dist/plugin.zip + dist/figma-mcp
build: plugin bin

plugin:
	mkdir -p dist && rm -f dist/plugin.zip && cd plugin && zip -r ../dist/plugin.zip .

bin:
	mkdir -p dist && go build -o dist/figma-mcp ./cmd/figma-mcp

# make test  → Go tests + plugin tests (fake Figma API, needs Node 18+)
test:
	go test ./...
	node --test test/*.test.js

# make release  → dist/release/: binaries for macOS, Linux and Windows (amd64 + arm64),
# plugin.zip and SHA256SUMS. Version comes from npm/package.json.
VERSION := $(shell node -p "require('./npm/package.json').version")
TARGETS := darwin/arm64 darwin/amd64 linux/arm64 linux/amd64 windows/amd64 windows/arm64

release: plugin
	rm -rf dist/release && mkdir -p dist/release
	for t in $(TARGETS); do \
	  os=$${t%/*}; arch=$${t#*/}; ext=; [ "$$os" = windows ] && ext=.exe; \
	  echo "building $$os-$$arch"; \
	  CGO_ENABLED=0 GOOS=$$os GOARCH=$$arch go build -trimpath -ldflags="-s -w -X main.version=$(VERSION)" \
	    -o dist/release/figma-mcp-$$os-$$arch$$ext ./cmd/figma-mcp || exit 1; \
	done
	cp dist/plugin.zip dist/release/
	cd dist/release && shasum -a 256 * > SHA256SUMS
