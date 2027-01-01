# opencode-artifact-viewer

[![npm version](https://img.shields.io/npm/v/opencode-artifact-viewer)](https://www.npmjs.com/package/opencode-artifact-viewer)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Read session artifacts and review any workspace file directly inside OpenCode TUI — with inline comments sent straight back to your agent.

- **Two simple commands**: `/artifact` for session deliverables, `/review-file` for any project file
- **Auto-hiding sidebar** that stays out of the way when a session has no artifacts
- **Clean fullscreen reader** for Markdown, code, JSON, HTML, and binary files
- **Inline review workflow**: quote lines with `c`, review queued notes with `C`, batch-send with `S` — or hand off to [`plannotator`](https://github.com/backnotprop/plannotator) (`o`), `$EDITOR` (`e`), or your browser (`b`)

## What You Get

### `/artifact` — Browse Session Deliverables

Run `/artifact` (or click an item in the sidebar) to open plans, reports, HTML bundles, and notes from the current session or across the whole project.

![/artifact Viewer Panel](docs/assets/viewer-panel.png)

When artifacts exist in your session, a compact tree appears in the right sidebar automatically:

![Artifact Sidebar](docs/assets/artifact-sidebar.png)

### `/review-file` — Review Any Workspace File

Run `/review-file` to pick a file from a Markdown-first list, or type `/review-file @` to use OpenCode's fuzzy file finder. Select text, add inline comments, and send everything back to your agent in one shot — even in a session with zero artifacts.

![/review-file Workspace File Review](docs/assets/review-file.png)

Supported `/review-file` targets: `@file` mentions, `file://` URIs, Markdown links, plain paths (with optional `:line` or `#Lline` ranges), and fuzzy search keywords.

## Install

Add `"opencode-artifact-viewer"` to `plugins` in your OpenCode v2 `cli.json` (or `opencode.json`), then restart OpenCode:

```jsonc
// ~/.config/opencode/cli.json
{
  "plugins": [
    "opencode-artifact-viewer"
  ]
}
```

### Requirements

- **OpenCode v2** (`>= 2.2.4`)
- For `/artifact` on native OpenCode, enable `"experimental": { "artifacts": true }` in `~/.config/opencode/opencode.jsonc`
- Optional: [`plannotator`](https://github.com/backnotprop/plannotator) on `PATH` for interactive browser-based Markdown/Mermaid review (`o`)

## Quick Keys

| Key | Action |
| --- | --- |
| `Tab` | Switch between reader and tree |
| `j` / `k`, `Down` / `Up` | Scroll reader or move in tree |
| `Enter` / `Space` | Expand multi-file artifact or open selected entry |
| `c` | Add inline comment (on selected text or general) |
| `C` | View or delete queued comments |
| `S` | Send queued comments to your agent and close |
| `f` | Toggle full-width reading mode |
| `a` | Switch between current session and all project artifacts |
| `m` | Toggle formatted Markdown vs. raw source with line numbers |
| `o` / `e` / `b` | Open in `plannotator`, `$EDITOR`, or browser (`b` for artifacts only) |
| `r` | Refresh current view |
| `Esc` / `q` | Close (asks before leaving unsent comments) |

## Configuration

All options are optional and live on the plugin entry in `cli.json`:

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `sidebar` | `boolean` | `true` | Show the auto-hiding artifact sidebar. |
| `feedbackMode` | `"prompt" \| "clipboard"` | `"prompt"` | Send review feedback to the session or copy to clipboard. |
| `plannotator` | `string \| false` | `"plannotator"` | Command/path for `plannotator`, or `false` to disable. |
| `slash` | `string` | `"artifact"` | Rename the `/artifact` command. |
| `reviewSlash` | `string \| false` | `"review-file"` | Rename the `/review-file` command, or `false` to disable. |

```jsonc
// ~/.config/opencode/cli.json
{
  "plugins": [
    [
      "opencode-artifact-viewer",
      {
        "feedbackMode": "prompt",
        "plannotator": "plannotator",
        "slash": "artifact",
        "reviewSlash": "review-file"
      }
    ]
  ]
}
```

Both commands also appear in the command palette (`Open artifact viewer`, `Review workspace file`) with no default global shortcut so you can bind your own keys in `cli.json`.

## Technical Docs

- [SPEC.md](SPEC.md) — architecture, protocol contract, testing seams, and development commands
- [GLOSSARY.md](GLOSSARY.md) — domain terminology
- [docs/adr/0001-experimental-artifacts-protocol-only.md](docs/adr/0001-experimental-artifacts-protocol-only.md) — protocol-only design decision

## License

[MIT](LICENSE) © 2026 poppyer9
