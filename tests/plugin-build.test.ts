import { describe, expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { buildTui } from "../scripts/build-tui.ts"

const root = join(import.meta.dir, "..")
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
  name: string
  exports: Record<string, string>
  files: string[]
}
const bundlePath = join(root, "dist", "tui.js")

describe("OpenCode v2 plugin packaging & build", () => {
  test("builds dist/tui.js keeping solid-js and @opentui/solid external", async () => {
    const result = await buildTui()
    expect(result.success).toBe(true)
    expect(existsSync(bundlePath)).toBe(true)

    const bundle = readFileSync(bundlePath, "utf8")
    expect(bundle).toMatch(/from\s*"solid-js"/)
    expect(bundle).not.toContain("function createSignal(")
    expect(bundle).not.toContain("node_modules/solid-js")
    expect(bundle).not.toContain("node_modules/@opentui/solid")
  })

  test("server and built tui entries share the same plugin id", async () => {
    expect(pkg.name).toBe("opencode-artifacts")
    expect(pkg.exports["."]).toBe("./src/server.ts")
    expect(pkg.exports["./tui"]).toBe("./dist/tui.js")
    expect(pkg.files).toContain("dist")

    const srv = (await import(join(root, "server.ts"))) as { default: { id: string; setup: () => void } }
    const tui = (await import(join(root, "tui.ts"))) as { default: { id: string; setup: unknown } }
    expect(srv.default.id).toBe("opencode-artifacts")
    expect(typeof srv.default.setup).toBe("function")
    expect(tui.default.id).toBe("opencode-artifacts")
    expect(typeof tui.default.setup).toBe("function")
  })
})
