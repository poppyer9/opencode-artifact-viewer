# opencode-artifact-viewer

[![npm version](https://img.shields.io/npm/v/opencode-artifact-viewer)](https://www.npmjs.com/package/opencode-artifact-viewer)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

OpenCode v2 **TUI plugin** for browsing, reading, and reviewing session deliverables published over `/api/experimental/artifacts` and workspace files fetched over `/api/fs/*`.

- **Auto-hiding Artifact Sidebar** in OpenCode's right sidebar (`sidebar.content`) — stays invisible when a session has zero artifacts
- **Fullscreen Viewer Panel** (`[ Viewer | Tree ]`) with formatted Markdown, syntax-highlighted code/JSON with line numbers, HTML preview banner, and binary metadata cards
- **Workspace File Review (`/review`)**: browse and review arbitrary workspace files (`.md` docs, specs, ADRs, chapters) via `@file`, `file://` URIs, Markdown links, plain paths, fuzzy queries, or an empty-arg fuzzy picker
- **Quick Inline Comments (`c` / `C` / `S`)**: quote-anchored or general comments queued per artifact/file and batch-sent to the active session or clipboard
- **Live SSE updates** on `artifact.updated` and subagent-to-root session resolution
- **External Reviewers**: one-key handoff to [`plannotator`](https://github.com/backnotprop/plannotator) (`o`), `$EDITOR` (`e`), or browser (`b`), routing **Review Feedback** straight back to your active session
- **Protocol-only & remote-safe**: consumes OpenCode's `/api/experimental/artifacts` and `/api/fs/*` HTTP + SSE contracts with zero direct filesystem reads ([ADR 0001](docs/adr/0001-experimental-artifacts-protocol-only.md))

![Viewer Panel](docs/assets/viewer-panel.png)

### Artifact Sidebar

![Artifact Sidebar](docs/assets/artifact-sidebar.png)

## Requirements

- **OpenCode v2** (`>= 2.2.4`) with bundled **OpenTUI `>= 0.6.6`**
- An OpenCode server or ACP bridge implementing `/api/experimental/artifacts` (`list`, `get`, `view`)
  - **Native (pure) OpenCode**: `experimental.artifacts` is off by default in release builds. Enable it in `~/.config/opencode/opencode.json` (or `opencode.jsonc`) so OpenCode serves `/api/experimental/artifacts` and registers the `artifact_create` / `artifact_read` / `artifact_update` / `artifact_delete` agent tools:
    ```jsonc
    // ~/.config/opencode/opencode.jsonc
    {
      "experimental": {
        "artifacts": true
      }
    }
    ```
    (Alternatively, launch OpenCode with `OPENCODE_FLAGS=artifacts`.)
- Optional: [`plannotator`](https://github.com/backnotprop/plannotator) on `PATH` for interactive line-level Markdown/Mermaid review (`o`)

## Installation

### npm

Add `"opencode-artifact-viewer"` to `plugins` in your OpenCode v2 `cli.json` (or `opencode.json`):

```jsonc
// ~/.config/opencode/cli.json
{
  "plugins": [
    "opencode-artifact-viewer"
  ]
}
```

Restart OpenCode after installing or changing options.

### Local Checkout

Clone, install dependencies, build `dist/tui.js`, and point `plugins` at the local directory in your OpenCode v2 `cli.json` (or `opencode.json`):

```bash
git clone https://github.com/poppyer9/opencode-artifact-viewer.git
cd opencode-artifact-viewer
bun install
bun run build
```

```jsonc
// ~/.config/opencode/cli.json
{
  "plugins": [
    "/path/to/opencode-artifact-viewer"
  ]
}
```

Restart OpenCode after building or changing options.

## Configuration

Configure options directly on the plugin entry in `cli.json` (OpenCode v2 tuple syntax or plugin options object):

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `sidebar` | `boolean` | `true` | Mount the **Artifact Sidebar** in `sidebar.content`. |
| `feedbackMode` | `"prompt" \| "clipboard"` | `"prompt"` | Send `plannotator` **Review Feedback** as a session prompt or copy to clipboard. |
| `plannotator` | `string \| false` | `"plannotator"` | Executable name/path for `plannotator`, or `false` to disable integration. |
| `slash` | `string` | `"artifact"` | Slash command name for artifacts (leading `/` stripped). |
| `reviewSlash` | `string \| false` | `"review"` | Slash command name for workspace file review (leading `/` stripped), or `false` to disable. |

Example:

```jsonc
// ~/.config/opencode/cli.json
{
  "plugins": [
    [
      "opencode-artifact-viewer",
      {
        "sidebar": true,
        "feedbackMode": "prompt",
        "plannotator": "plannotator",
        "slash": "artifact",
        "reviewSlash": "review"
      }
    ]
  ]
}
```

## Usage

### Slash Commands & Sidebar

- Click any **Artifact** or **Artifact Entry** in the **Artifact Sidebar** to open the fullscreen **Viewer Panel**.
- Run `/artifact` to open the most recently updated **Artifact** in the current session (or toggle the panel closed if already open).
- Run `/artifact <query>` to jump to the best-matching **Artifact** (exact > prefix > substring on title, entry path, or filename).
- Run `/review` with no arguments to open OpenCode's native fuzzy file picker (`.md` / `.mdx` / `.markdown` files prioritized).
- Run `/review [target]` to open a workspace file directly inside the **Viewer Panel** (works even when the session has zero artifacts). Supported target formats:
  - `@file` mentions (e.g., `/review @docs/SPEC.md` or `/review @docs/SPEC.md#L10-L20`) — typing `/review @` triggers OpenCode's native fuzzy file finder without expanding file content into the LLM prompt
  - `file://` URIs (including `file://localhost/...`, percent-encoding, and `#L...` fragments)
  - Markdown links (e.g., `[SPEC](docs/SPEC.md)` or `[SPEC](file:///path/to/SPEC.md#L5)`)
  - Plain paths with optional quotes, backticks, angle brackets, leading `./`, or `:line` / `#Lline` suffixes
  - Bare fuzzy queries (e.g., `/review spec`) — opens immediately on a unique match or opens the fuzzy picker on multiple matches
- Both commands are available from the command palette (`Open artifact viewer`, `Review workspace file`) with `bind: false` so you can bind your own shortcuts in `cli.json` without overriding built-in keys.

### Viewer Panel Keybindings

| Key | Action |
| --- | --- |
| `Tab` | Switch focus between viewer pane and right-hand tree |
| `j` / `k`, `Down` / `Up` | Scroll viewer content or move cursor in tree |
| `Enter` / `Space` | Expand/collapse multi-file artifact or select entry in tree |
| `c` | Add inline comment (anchored to selected text + resolved line range, or general) |
| `C` (`Shift+C`) | Inspect or delete queued comments for the active artifact or file |
| `S` (`Shift+S`) | Batch-send queued comments as **Review Feedback** and close **Viewer Panel** |
| `f` | Toggle right-hand artifact tree (full-width distraction-free view) |
| `a` | Toggle **Session Scope** (`Current Session` ↔ `All Project Artifacts`) |
| `m` | Toggle formatted Markdown vs. raw source with line numbers |
| `o` | Open active text/Markdown entry or workspace file in `plannotator` |
| `e` | Open temporary copy of active text/Markdown entry or workspace file in `$VISUAL` / `$EDITOR` |
| `b` | Open active **Artifact** URL in default browser (hidden for workspace files) |
| `r` | Refresh artifact list/content, or re-fetch the active workspace file |
| `Esc` / `q` | Close **Viewer Panel** (prompts to send if unsent comments exist) |

## Architecture & Docs

- [SPEC.md](SPEC.md) — design spec, user stories, and testing seams
- [GLOSSARY.md](GLOSSARY.md) — canonical domain terminology
- [docs/adr/0001-experimental-artifacts-protocol-only.md](docs/adr/0001-experimental-artifacts-protocol-only.md) — protocol-only boundary ADR

## Development

```bash
bun install
bun run check        # Run test suite + TypeScript typecheck
bun run build        # Build dist/tui.js + dist/build-info.json
bun run screenshot   # Render docs/assets/*.png screenshots from OpenTUI frames
```

Dev builds stamp `dist/build-info.json` and `PLUGIN_VERSION` using `<version>-<YYYYMMDD>.<sha>` (for example, `0.1.0-20261219.<sha>`), and resolve to `<version>` when built on an exact `v<version>` release tag.

## License

[MIT](LICENSE) © 2026 poppyer9
