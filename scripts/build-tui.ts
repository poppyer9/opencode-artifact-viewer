import { createSolidTransformPlugin } from "@opentui/solid/bun-plugin"

/**
 * Build config for the published `./tui` entry.
 *
 * `packages: "external"` keeps `solid-js` and `@opentui/solid` external so
 * OpenCode's host runtime shares one reactive Solid instance with the plugin.
 */
export function buildOptions(entry = "./index.tsx"): Parameters<typeof Bun.build>[0] {
  return {
    entrypoints: [entry],
    outdir: "./dist",
    naming: "tui.js",
    target: "bun",
    format: "esm",
    packages: "external",
    plugins: [createSolidTransformPlugin()],
  }
}

export async function buildTui(
  overrides: Partial<Parameters<typeof Bun.build>[0]> = {},
): Promise<Awaited<ReturnType<typeof Bun.build>>> {
  const result = await Bun.build({ ...buildOptions(), ...overrides })
  if (!result.success) {
    for (const log of result.logs) console.error(log)
    throw new AggregateError(result.logs, "TUI build failed")
  }
  return result
}

if (import.meta.main) {
  const result = await buildTui()
  for (const output of result.outputs) {
    console.log(`${output.path} ${(output.size / 1024).toFixed(1)} KiB`)
  }
}
