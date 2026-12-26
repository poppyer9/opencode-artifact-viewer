import { readFileSync } from "node:fs"

/**
 * OpenCode v2 server-side entry (`exports["."]`).
 *
 * OpenCode v2 requires a loadable server entrypoint before activating the TUI
 * entry (`./tui`). All artifact browsing runs in the TUI plugin over
 * `/api/experimental/artifacts`.
 */
declare const __PLUGIN_VERSION__: string | undefined

export const PLUGIN_ID = "opencode-artifact-viewer"
export const PLUGIN_VERSION: string =
  typeof __PLUGIN_VERSION__ === "string"
    ? __PLUGIN_VERSION__
    : (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version

export default {
  id: PLUGIN_ID,
  setup() {},
}
