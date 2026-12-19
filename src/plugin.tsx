/** @jsxImportSource @opentui/solid */
import { PLUGIN_ID } from "./server.ts"
import { createArtifactStore } from "./store.ts"
import type { PluginContext } from "./types.ts"

export { PLUGIN_ID }

/** OpenCode v2 TUI plugin entrypoint (`exports["./tui"]`). */
export const setup = (context: PluginContext) => {
  const store = createArtifactStore(context)

  return () => {
    store.dispose()
  }
}

const plugin = { id: PLUGIN_ID, setup }
export default plugin
