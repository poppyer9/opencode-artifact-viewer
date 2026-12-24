import { describe, expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { buildTui, formatDevVersion, resolveBuildInfo, resolveVersion } from "../scripts/build-tui.ts"

const root = join(import.meta.dir, "..")
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
  name: string
  version: string
  exports: Record<string, string>
  files: string[]
}
const versionPattern = new RegExp(`^${pkg.version.replaceAll(".", "\\.")}(-\\d{8}\\.[0-9a-f]+)?$`)
const bundlePath = join(root, "dist", "tui.js")
const buildInfoPath = join(root, "dist", "build-info.json")

describe("OpenCode v2 plugin packaging & build", () => {
  test("resolves release vs 0.1.0-<DATE>.<SHA> dev version scheme", () => {
    expect(formatDevVersion("0.1.0", "20261218", "f3831a9")).toBe("0.1.0-20261218.f3831a9")
    expect(formatDevVersion("0.1.0", "bad", "f3831a9")).toBeUndefined()
    expect(resolveVersion("0.1.0", "v0.1.0", "20261218", "f3831a9")).toBe("0.1.0")
    expect(resolveVersion("0.1.0", "v0.0.9", "20261218", "f3831a9")).toBe("0.1.0-20261218.f3831a9")
    expect(resolveVersion("0.1.0", undefined, "20261218", "f3831a9")).toBe("0.1.0-20261218.f3831a9")
    expect(resolveVersion("0.1.0", undefined, undefined, undefined)).toBe("0.1.0")
    expect(resolveBuildInfo(root, { GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: `v${pkg.version}` }).version).toBe(
      pkg.version,
    )
  })

  test("builds dist/tui.js keeping solid-js and @opentui/solid external", async () => {
    const result = await buildTui()
    expect(result.success).toBe(true)
    expect(existsSync(bundlePath)).toBe(true)
    expect(existsSync(buildInfoPath)).toBe(true)

    const bundle = readFileSync(bundlePath, "utf8")
    expect(bundle).toMatch(/from\s*"solid-js"/)
    expect(bundle).not.toContain("function createSignal(")
    expect(bundle).not.toContain("node_modules/solid-js")
    expect(bundle).not.toContain("node_modules/@opentui/solid")

    const buildInfo = JSON.parse(readFileSync(buildInfoPath, "utf8")) as { version: string; commit: string }
    expect(buildInfo.version).toBe(result.buildInfo.version)
    expect(buildInfo.version).toMatch(versionPattern)
  })

  test("server and built tui entries share the same plugin id", async () => {
    expect(pkg.name).toBe("opencode-artifact-viewer")
    expect(pkg.exports["."]).toBe("./src/server.ts")
    expect(pkg.exports["./tui"]).toBe("./dist/tui.js")
    expect(pkg.files).toContain("dist")

    const srv = (await import(join(root, "server.ts"))) as { default: { id: string; setup: () => void } }
    const tui = (await import(join(root, "tui.ts"))) as {
      PLUGIN_VERSION?: string
      default: { id: string; setup: unknown }
    }
    expect(srv.default.id).toBe("opencode-artifact-viewer")
    expect(typeof srv.default.setup).toBe("function")
    expect(tui.default.id).toBe("opencode-artifact-viewer")
    expect(typeof tui.default.setup).toBe("function")
    expect(tui.PLUGIN_VERSION).toMatch(versionPattern)
  })
})
