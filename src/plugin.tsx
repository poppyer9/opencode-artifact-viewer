/** @jsxImportSource @opentui/solid */
import { parseOptions } from "./options.ts"
import { PLUGIN_ID } from "./server.ts"
import { createArtifactStore } from "./store.ts"
import type { PluginContext } from "./types.ts"

export { PLUGIN_ID }

/** OpenCode v2 TUI plugin entrypoint (`exports["./tui"]`). */
export const setup = (context: PluginContext) => {
  const options = parseOptions(context.options)
  const store = createArtifactStore(context)
  void options

  return () => {
    store.dispose()
  }
}

const plugin = { id: PLUGIN_ID, setup }
export default plugin
