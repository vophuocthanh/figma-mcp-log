# Figma MCP Log

[![npm](https://img.shields.io/npm/v/figma-mcp-log?color=cb3837&logo=npm)](https://www.npmjs.com/package/figma-mcp-log)
[![MCP](https://img.shields.io/badge/MCP-Compatible-blue)](https://modelcontextprotocol.io/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/vophuocthanh/figma-mcp-log/blob/main/LICENSE)

> **Let your AI assistant design in Figma — no API token, no rate limits.**
> Works with Claude CLI · Claude Desktop · Codex · VS Code · Cursor · Antigravity · any MCP client.

## ✨ What can it do?

- 🖥️ **Figma → Code** — paste a link to a Figma frame, and the AI implements that exact screen in your codebase, exporting the design's icons and images into your project instead of inventing its own
- 🎨 **Requirement → Figma** — paste a requirement, and the AI draws the screen in Figma, then screenshots its own work and fixes what's off
- 🔁 **Token sync** — pull design tokens into your theme config, or build a design system in Figma from your code
- ✏️ **Bulk editing** — rename layers, replace text across a page, reorganize frames

## 🧩 What problems does it solve?

| The everyday problem                                                 | What changes with Figma MCP Log                                                                                                                                                                                 |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The AI "implements the design" but guesses spacing, colors and icons | It reads the real frame — layout, sizes, colors, fonts, bound variables — in **code-ready CSS values**, and exports the real icons and images into your project                                                 |
| You can't tell how close the built page is to the design             | **`compare_images`** diffs a screenshot of your page against the Figma frame: % of pixels that differ, the regions that differ most (in Figma coordinates), and a red diff image                                |
| Design tokens in code drift away from Figma                          | **`export_tokens`** writes the variables to JSON, CSS custom properties or a Tailwind v4 `@theme` block, light/dark modes included. Re-run it after every design change. **`import_tokens`** goes the other way |
| Mocking up a screen or editing 200 layers by hand takes hours        | The AI builds whole screens with auto-layout, components, variants and prototype links, and does bulk renames and text replacements in one go                                                                   |
| Setting up a Figma API token, then hitting rate limits               | **No token, no rate limits.** Everything runs locally through a plugin in Figma Desktop                                                                                                                         |
| You don't trust an AI to touch the team's design file                | **Read-only mode**, one-step **undo**, and **AI notes** that mark every layer the AI changed so a person can review it                                                                                          |

## 🆚 How is it different from other Figma MCP servers?

Most Figma MCP servers take one of two routes. Some call the **Figma REST API**: you need a personal access token, you are rate-limited, and the REST API can only _read_ a file. Others are **read-focused design-to-code** servers. Figma MCP Log runs **inside Figma** through a plugin, so it reads _and_ writes the file you have open, with the same power as a Figma plugin.

|                                                     |         Figma MCP Log          |  Typical REST-API MCP   |
| --------------------------------------------------- | :----------------------------: | :---------------------: |
| Needs a Figma API token                             |             **No**             |           Yes           |
| Rate limits                                         |        **None** (local)        |           Yes           |
| Create and edit designs                             |       **Yes, 69 tools**        |     No (read-only)      |
| Sees unsaved, live changes                          |            **Yes**             | No (saved version only) |
| Several Figma files and several AI sessions at once |   **Yes, one shared bridge**   |  One file per request   |
| FigJam (stickies, shapes, connectors)               |            **Yes**             |        Read only        |
| Setup                                               | `npx` + import the plugin once |     Token + config      |

**What you won't find elsewhere:**

- 🔗 **Zero-config shared bridge.** Every AI session and every open Figma file share one local bridge. The first server to start owns it. If that server exits, another session takes over in about a second. Ports 2000–2009 are tried automatically.
- ⚡ **`batch` with references.** The AI can build a whole layout in a single round trip, and later steps use earlier results (`"$1.id"`). `create_frame` also takes nested `children`, so one call can build a full card with its auto-layout.
- 📐 **Code-ready design context.** `get_design_context` with `format: "css"` returns flex layout, fill/hug sizing, hex/rgba colors, borders, shadows and typography, plus the variable and style names behind each value. The AI writes `var(--color-primary)`, not `#3b82f6`.
- 🖼️ **Visual diff against the design** (`compare_images`). The AI can check its own implementation instead of saying "looks right".
- 👆 **"Pick it, then I continue."** `wait_for_selection` lets the AI wait while you click a frame in Figma, then carry on with what you picked.
- 🤖 **AI notes and undo.** `set_node_note` leaves a visible annotation on every layer the AI changed. The plugin's **Undo** button (or the `undo` tool) reverts the AI's last command or a whole batch in one step.
- 🔒 **Read-only mode.** One environment variable hides every editing tool, which suits design reviews and shared files.
- 📋 **Selection panel.** Whatever you select shows up in the plugin window: frames copy as a name + link ready to paste into a prompt, and other elements copy as SVG.
- 🧱 **Full design-system workflow.** Variables and modes, paint/text/effect styles, components, variant sets, BOOLEAN/TEXT/INSTANCE_SWAP properties, instances and prototype reactions.
- 📦 **A single Go binary** for macOS, Linux and Windows (x64 and ARM), with no runtime dependencies besides `npx` to fetch it.

## 🛠 All tools at a glance

| Area               | Tools                                                                                                                                                                                                                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read               | `list_files`, `get_metadata`, `get_selection`, `get_design_context`, `find_nodes`, `get_screenshot`, `list_available_fonts`, `list_pages`, `wait_for_selection`, `get_node_notes`                                                                                          |
| Create             | `create_frame`, `create_rectangle`, `create_ellipse`, `create_line`, `create_text`, `import_image`, `clone_node`, `create_vector_from_svg`                                                                                                                                 |
| Edit               | `set_characters`, `set_fills`, `set_strokes`, `set_effects`, `set_corner_radius`, `set_auto_layout`, `set_node_props`, `move_nodes`, `resize_nodes`, `remove_nodes`, `group_nodes`, `ungroup_nodes`, `append_children`, `set_selection`, `create_boolean`, `flatten_nodes` |
| Many steps at once | `batch`, `undo`                                                                                                                                                                                                                                                            |
| Pages              | `create_page`, `rename_page`, `set_current_page`                                                                                                                                                                                                                           |
| Prototype          | `set_reactions`                                                                                                                                                                                                                                                            |
| Components         | `create_component`, `get_local_components`, `create_instance`, `swap_component`, `detach_instance`, `create_component_set`, `add_component_property`, `bind_component_property`, `set_instance_properties`                                                                 |
| Styles & variables | `get_local_styles`, `create_paint_style`, `create_text_style`, `create_effect_style`, `apply_style`, `get_variable_defs`, `create_variable_collection`, `add_variable_mode`, `create_variable`, `set_variable_value`, `set_bound_variable`                                 |
| Design ↔ code      | `download_assets`, `export_tokens`, `import_tokens`, `compare_images`                                                                                                                                                                                                      |
| FigJam             | `create_sticky`, `create_shape_with_text`, `create_connector`, `create_section` (sections also work in Figma)                                                                                                                                                              |
| Review             | `set_node_note`, `get_node_notes`                                                                                                                                                                                                                                          |

## 🤝 Works with your AI tool

Claude, Codex, Cursor and the others are the *clients*: they talk to Figma through this server. All of them get the same 69 tools. What differs is how you add the server and where your project rules live.

| AI tool | Add the server | Scope | Project rules file |
|---|---|---|---|
| Claude CLI | `claude mcp add figma-console -- npx -y figma-mcp-log@latest` | One project, or all with `--scope user` | `CLAUDE.md` |
| Claude Desktop | `claude_desktop_config.json` | Global | Project instructions |
| Codex CLI | `codex mcp add figma-console -- npx -y figma-mcp-log@latest` | Global (`~/.codex/config.toml`) | `AGENTS.md` |
| Cursor | `.cursor/mcp.json` | Project | `.cursorrules` |
| VS Code (Copilot, Agent mode) | `.vscode/mcp.json` | Project | `.github/copilot-instructions.md` |
| Antigravity | `mcp_config.json` | Global | — |
| Windsurf, Cline, opencode, Gemini CLI, Zed, … | `npx -y figma-mcp-log@latest` over stdio | Depends on the client | `.windsurfrules`, `AGENTS.md`, … |

> Exported assets and token files are written relative to the folder the server runs in. Project-scoped setups (Claude CLI, Cursor, VS Code) put them in your project automatically. With a global setup, tell the AI an explicit path.

## 📊 Benchmarks

These numbers measure this server's own overhead. Each run starts the real binary, connects a real MCP client over stdio, and puts a fake plugin on the other end of the WebSocket bridge that answers at once. **Figma's own work is not included** (creating nodes, exporting PNGs), and neither is the time the AI model takes to decide on each call.

Measured on an Apple M1 Pro with Go 1.26.5:

| What | Result |
|---|---|
| Server start, until the client has the tool list | ~45 ms (27–88 ms across runs) |
| One tool call, AI client → server → bridge → plugin → back | **0.25 ms** |
| 20 frames as 20 separate calls | 3.9 ms |
| The same 20 frames in one `batch` call | **0.65 ms (6× faster)** |
| `compare_images` diff: 1440×2000 frame vs 2880×4000 retina screenshot | 266 ms, 92 MB allocated |
| Release binary size (`-s -w`, darwin/arm64) | 9.0 MB |

In practice the server is never the slow part. Each separate tool call also costs one AI model turn, which usually takes seconds, so `batch` and nested `children` save far more time with a real AI than the 6× above shows.

Run them yourself:

```sh
go test ./cmd/figma-mcp -run '^$' -bench . -benchtime 200x
go test ./internal/tools -run '^$' -bench CompareImages -benchmem
```

---

## ⚡ Quick start

About 5 minutes. You set up three pieces once:

```text
Your AI tool ──▶ MCP server (runs on your machine) ──▶ Figma plugin (in Figma Desktop) ──▶ your open file
   Step 1               started by the AI tool                Step 2
```

### Step 0 — Check what you need

| You need | How to check | Notes |
|---|---|---|
| **Node.js 18 or newer** | `node --version` prints `v18.x` or higher | Get it from [nodejs.org](https://nodejs.org). `npx` comes with it |
| **Figma Desktop** | The app is installed and you are logged in | The browser version can't run development plugins |
| **An MCP-capable AI tool** | Claude CLI, Claude Desktop, Codex, Cursor, VS Code Copilot, … | See the list in Step 1 |

You do **not** need a Figma API token or a paid Figma plan.

### Step 1 — Add the server to your AI tool

There is nothing to install by hand. Your AI tool starts the server with `npx`, which downloads the right binary for your OS (macOS, Linux or Windows, Intel or ARM) on first run and keeps it cached.

> 💡 **Project or global?** Exported icons, images and token files are written into the folder the server runs in. If your tool supports a project-level config, prefer it: files then land in that project automatically.

<details>
<summary><b>Claude CLI (Claude Code)</b></summary>

For **one project**, run this inside the project folder:

```sh
claude mcp add figma-console -- npx -y figma-mcp-log@latest
```

For **all your projects**, add it once for your user:

```sh
claude mcp add --scope user figma-console -- npx -y figma-mcp-log@latest
```

Both behave the same at runtime: each Claude session starts its own server in the folder you opened, and all sessions share one local bridge to Figma.

Or commit it for your team in the project's `.mcp.json`:

```json
{
  "mcpServers": {
    "figma-console": {
      "command": "npx",
      "args": ["-y", "figma-mcp-log@latest"]
    }
  }
}
```

**Check:** `claude mcp list` shows `figma-console: … ✔ Connected`. Inside a session, `/mcp` lists it too.

</details>

<details>
<summary><b>Claude Desktop</b></summary>

1. Open **Settings → Developer → Edit Config**. This opens `claude_desktop_config.json`.
2. Add the server:

```json
{
  "mcpServers": {
    "figma-console": {
      "command": "npx",
      "args": ["-y", "figma-mcp-log@latest"]
    }
  }
}
```

On Windows use `"command": "cmd"` and `"args": ["/c", "npx", "-y", "figma-mcp-log@latest"]`.

3. Quit Claude Desktop completely and open it again.

**Check:** the tools icon in the chat box lists `figma-console`.

> Claude Desktop has no project folder, so tell the AI an explicit path when exporting assets (for example `~/my-app/public/icons`).

</details>

<details>
<summary><b>Codex CLI</b></summary>

```sh
codex mcp add figma-console -- npx -y figma-mcp-log@latest
```

Or add it to `~/.codex/config.toml`:

```toml
[mcp_servers.figma-console]
command = "npx"
args = ["-y", "figma-mcp-log@latest"]
```

**Check:** `codex mcp list` shows `figma-console`.

</details>

<details>
<summary><b>VS Code (GitHub Copilot)</b></summary>

Create `.vscode/mcp.json` in your project (or run **Command Palette → "MCP: Add Server"**):

```json
{
  "servers": {
    "figma-console": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "figma-mcp-log@latest"],
      "cwd": "${workspaceFolder}"
    }
  }
}
```

Click **Start** above the server entry in `mcp.json`, then use Copilot Chat in **Agent** mode.

**Check:** the tools button in Copilot Chat lists the `figma-console` tools.

</details>

<details>
<summary><b>Cursor</b></summary>

Create `.cursor/mcp.json` in your project (or **Settings → MCP → Add new MCP server**):

```json
{
  "mcpServers": {
    "figma-console": {
      "command": "npx",
      "args": ["-y", "figma-mcp-log@latest"]
    }
  }
}
```

**Check:** **Settings → MCP** shows `figma-console` with a green dot.

</details>

<details>
<summary><b>Antigravity</b></summary>

Agent panel → **MCP Servers → Manage MCP servers → View raw config** (`mcp_config.json`):

```json
{
  "mcpServers": {
    "figma-console": {
      "command": "npx",
      "args": ["-y", "figma-mcp-log@latest"]
    }
  }
}
```

Click **Refresh** after saving.

</details>

<details>
<summary><b>Other MCP clients (opencode, Windsurf, Cline, Gemini CLI, Zed, …)</b></summary>

Any client that speaks MCP over stdio works. Use command `npx` with args `["-y", "figma-mcp-log@latest"]`, and set the working directory to your project if the client allows it.

</details>

<details>
<summary><b>Optional settings (environment variables)</b></summary>

| Variable | What it does |
|---|---|
| `FIGMA_MCP_READONLY=1` | Only tools that never change the Figma file are offered (see [Read-only mode](https://github.com/vophuocthanh/figma-mcp-log#-read-only-mode)) |
| `FIGMA_MCP_PORT=2001` | Use another bridge port if 2000 is taken. Must be 2000–2009, the ports the plugin looks on |

Example for Claude CLI: `claude mcp add -e FIGMA_MCP_READONLY=1 figma-console -- npx -y figma-mcp-log@latest`

</details>

### Step 2 — Install the Figma plugin (one time)

**2a. Get the plugin folder.** Pick one option:

| Option | How | Best for |
|---|---|---|
| **A. Download (recommended)** | Download **[plugin.zip](https://github.com/vophuocthanh/figma-mcp-log/releases/latest)** and unzip it | Most people |
| **B. Command** | Run `npx figma-mcp-log install-plugin`. It copies the plugin to `~/figma-mcp-log-plugin` and opens that folder | When the download is blocked |
| **C. From source** | `git clone` this repo and use the `plugin/` folder as it is | Contributors, or to try unreleased changes |

You should now have a folder with three files: `manifest.json`, `code.js`, `ui.html`.

**2b. Import it into Figma Desktop.**

1. Open any design file in **Figma Desktop**.
2. Menu **Plugins → Development → Import plugin from manifest…**
3. Select `manifest.json` from the folder above.

Figma remembers the plugin, so you only do this once. If you move or delete the folder, import it again.

**2c. Run it.**

1. Menu **Plugins → Development → Figma MCP Log**.
2. A small window opens. **Keep it open** while you work with the AI. Closing it disconnects that file.
3. Read the status line:

| The plugin window shows | Meaning |
|---|---|
| 🟢 **Connected · \<file name\>** | Ready. The AI can read and edit this file |
| **Searching for MCP server…** | Normal until your AI tool has started the server. Start a chat (or restart the AI tool) and it connects by itself within a few seconds |
| **⚠ Plugin outdated** | The server is newer than the plugin. Download the latest plugin and import it again |

Working with several Figma files at once? Run the plugin in **each** file. They all connect to the same server, and the AI picks the file you name.

### Step 3 — Check the connection

Ask your AI:

```text
List the pages of my open Figma file.
```

You should get your page names back. If you get *"no Figma plugin is connected"*, the plugin window is closed or still searching; see [Troubleshooting](https://github.com/vophuocthanh/figma-mcp-log#-troubleshooting).

### Step 4 — Try it

**Figma → code.** In Figma, right-click a frame → **Copy link to selection** (or select it and click **Copy** in the plugin window), then:

```text
Implement this Figma page in our project: <paste link>. Match layout, spacing,
type and colors; export its icons/images into the project; screenshot the frame
and compare when done.
```

**Requirement → Figma:**

```text
Design a SaaS landing page in Figma (desktop, 1440px): hero + CTA, three feature
cards, pricing with three plans, footer. Light theme, use auto-layout, then
screenshot and fix anything off.
```

**Design tokens → code:**

```text
Export the Figma variables as a Tailwind v4 theme into src/styles/tokens.css.
```

**Check the build against the design:**

```text
Take a screenshot of http://localhost:3000 at 1440px wide, save it as page.png,
then compare it with the "Landing" frame in Figma and fix the biggest differences.
```

**Let you point, then continue:**

```text
Wait until I select a frame in Figma, then write the React component for it.
```

> 🎯 Asking the AI to **screenshot and compare** at the end makes it check its own work instead of guessing.

> ↩️ Not happy with a change? Click **Undo AI** in the plugin window to revert the AI's last command (a whole batch counts as one).

> 📎 **Grabbing links from the plugin window**: whatever you select in Figma shows up in the plugin's _Selected_ list. **Copy** gives a frame's name + link, ready to paste into a prompt; any other element copies as SVG. The file key comes from `figma.fileKey`. If it's ever missing, the window asks once for the file URL (**Share → Copy link**, or the address bar) and remembers it for that file. **File URL** in the list header changes it later.

### Updating to a new version

- **Server:** `@latest` in the config means you get the newest release the next time your AI tool starts. Restart the AI tool (close every session) to pick it up.
- **Plugin:** download the new `plugin.zip`, unzip it **over the same folder**, then close and reopen the plugin window in Figma. No need to import again unless the folder moved.

### Using your own build (contributors)

```sh
git clone https://github.com/vophuocthanh/figma-mcp-log.git
cd figma-mcp-log
make test      # Go + plugin tests
make build     # dist/figma-mcp (server) and dist/plugin.zip
```

Point your AI tool at the binary instead of `npx`, for example `claude mcp add figma-console -- /path/to/figma-mcp-log/dist/figma-mcp`, and import `plugin/manifest.json` in Figma. After changing plugin code, just close and reopen the plugin window. After changing server code, rebuild and restart the AI tool.

**Releasing** (maintainers): set `version` in `npm/package.json`, commit, then push a matching tag, e.g. `git tag v1.1.0 && git push origin v1.1.0`. GitHub Actions runs the tests, publishes `figma-mcp-log` and its 6 platform packages (`figma-mcp-log-<os>-<cpu>`, one binary each) to npm with Trusted Publishing (no token or OTP), and creates the GitHub Release with `plugin.zip` and the binaries.

---

## 🗂 Multiple files, multiple projects

All AI sessions and all Figma files share **one local bridge** on port 2000 — the first MCP server to start owns it, later ones join it automatically, and if the owner exits another session takes over within a second. Nothing to configure. If another app already uses port 2000, start the server with `FIGMA_MCP_PORT=2001` (any port from 2000 to 2009); the plugin window looks on all of them and connects to whichever answers.

- **Several Figma files**: run the plugin in each file (its window shows _Connected · \<file name\>_). With more than one file connected, every tool accepts a `file` parameter (file name, case-insensitive), and `list_files` shows what's connected — so you can say things like _"copy the primary color from **Design System** into the CTA button in **Landing Page**"_ in a single session. With one file connected, nothing changes.
- **Several code projects**: each AI session (one per project) reaches every connected file through the shared bridge. State which file you mean in the prompt and each session works with the right one.

## 🧠 Teach your AI what to export, and where

Exports follow the file extension the AI picks (`.svg` for vector, `.png`/`.jpg` for bitmap, with an optional 0.5–4x scale). It decides based on what you ask — so put your preferences in the project rules file once, and stop repeating yourself:

| AI tool                     | Rules file                        |
| --------------------------- | --------------------------------- |
| Claude CLI / Claude Desktop | `CLAUDE.md`                       |
| Codex / opencode            | `AGENTS.md`                       |
| Cursor                      | `.cursorrules`                    |
| VS Code Copilot             | `.github/copilot-instructions.md` |
| Windsurf                    | `.windsurfrules`                  |

> **📋 Copy-paste rules** (adjust paths — this fits Next.js):

```markdown
## Figma asset rules

- Icons: SVG into public/icons/. Images: PNG into public/images/.
- File names: kebab-case English (arrow-left.svg, hero-banner.png).
- Read design tokens with get_variable_defs; map them to our theme config.
- After building a screen, screenshot and fix issues before finishing.
```

## 🔒 Read-only mode

Want the AI to read designs but never change them? Set `FIGMA_MCP_READONLY=1` on the server (for Claude CLI: add `-e FIGMA_MCP_READONLY=1` to `claude mcp add`). Only tools that don't edit the Figma file are registered — reading, screenshots, and exports into your project.

## 🔧 Troubleshooting

| Problem                                                       | Fix                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ❌ "no Figma plugin is connected"                             | Open the plugin in Figma Desktop (**Plugins → Development → Figma MCP Log**) and keep its window open — in every file you want the AI to touch                                                                                                                        |
| 🕐 Plugin says "Searching for MCP server…"                    | Normal before your AI client connects — the server starts automatically with it. If it never connects, click the status line to retry, or restart your AI client                                                                                                      |
| 🗂 "N Figma files are connected; pass the file parameter"     | More than one plugin window is open — tell the AI which file you mean (or close the extra plugin windows)                                                                                                                                                             |
| 🔌 "Searching for MCP server…" and another app uses port 2000 | Start the server on a different port between 2001 and 2009 (`FIGMA_MCP_PORT=2001`, or `--port 2001`). The plugin window finds it on its own. Ports outside 2000–2009 are not reachable because Figma only lets the plugin connect to the ports listed in its manifest |
| 🚫 The MCP server doesn't appear in your AI tool              | Check Node.js 18+ is installed (`node -v`)                                                                                                                                                                                                                            |
| 📁 Exported files end up in the wrong folder                  | Exports are written relative to where the server runs. Register it in the project-level config, or tell the AI an explicit export path                                                                                                                                |
| 🔤 Font errors when creating text                             | The Figma file uses a font not installed on your machine — the error message names it                                                                                                                                                                                 |

## 📄 License

[MIT](https://github.com/vophuocthanh/figma-mcp-log/blob/main/LICENSE) — © [ThanhDev](https://github.com/vophuocthanh)

> This is an independent community project, not affiliated with or endorsed by Figma, Inc. "Figma" is a trademark of Figma, Inc.
