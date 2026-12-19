/**
 * OpenCode v2 server-side entry (`exports["."]`).
 *
 * OpenCode v2 requires a loadable server entrypoint before activating the TUI
 * entry (`./tui`). All artifact browsing runs in the TUI plugin over
 * `/api/experimental/artifacts`.
 */
export const PLUGIN_ID = "opencode-artifacts"

export default {
  id: PLUGIN_ID,
  setup() {},
}
