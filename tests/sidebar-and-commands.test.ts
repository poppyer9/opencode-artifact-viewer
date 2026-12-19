import { describe, expect, test } from "bun:test"
import { createSignal } from "solid-js"
import { testRender } from "@opentui/solid"
import plugin from "../src/plugin.tsx"
import type { ArtifactInfo } from "../src/types.ts"
import { createFakeContext } from "./helpers/fake-context.ts"

const artifact = (over: Partial<ArtifactInfo> & { id: string }): ArtifactInfo => ({
  provider: "agy-brain",
  sessionID: "ses_root",
  title: over.id,
  entry: `${over.id}.md`,
  url: `/api/experimental/artifacts/${over.id}/view/${over.id}.md`,
  time: { created: 1000, updated: 1000 },
  ...over,
})

async function mountAppSlot(fake: ReturnType<typeof createFakeContext>) {
  const appSlot = fake.slots.get("app")?.[0]
  expect(appSlot).toBeDefined()
  return testRender(() => appSlot!({}) as never, { width: 80, height: 24 })
}

describe("/artifact slash command & palette", () => {
  test("registers single command with bind:false, palette:true, arguments:true, custom slash, and no aliases", async () => {
    const fake = createFakeContext({ options: { slash: "deliverable", sidebar: false } })
    const cleanup = await plugin.setup(fake.context)
    const app = await mountAppSlot(fake)

    const cmds = fake.getCommands()
    expect(cmds).toHaveLength(1)
    expect(cmds[0]!.id).toBe("artifacts.open")
    expect(cmds[0]!.palette).toBe(true)
    expect(cmds[0]!.bind).toBe(false)
    expect(cmds[0]!.slash).toEqual({ name: "deliverable", arguments: true })

    await app.dispose()
    await cleanup?.()
  })

  test("opens latest artifact on empty args, toggles closed on second empty invoke, and matches <query>", async () => {
    const a1 = artifact({ id: "art_old", title: "Alpha Spec", entry: "alpha.md", time: { created: 1, updated: 100 } })
    const a2 = artifact({ id: "art_new", title: "Implementation Plan", entry: "plan.md", time: { created: 2, updated: 300 } })
    const fake = createFakeContext({
      sessionID: "ses_child",
      sessionRoots: { ses_child: "ses_root" },
      artifacts: [a1, a2],
    })
    const cleanup = await plugin.setup(fake.context)
    const app = await mountAppSlot(fake)
    const cmd = fake.getCommands()[0]!

    // Empty args -> opens latest artifact in fullscreen Viewer Panel
    await cmd.run("")
    expect(fake.panelInput()?.name).toBe("artifacts")
    expect(fake.panelInput()?.presentation).toBe("fullscreen")
    expect(fake.panelInput()?.sessionID).toBe("ses_child")
    expect(fake.calls.list.at(-1)).toEqual({ sessionID: "ses_root", provider: undefined })
    expect(fake.calls.get.at(-1)).toBe("art_new")

    // Second empty invoke while already open on active session -> toggles closed
    await cmd.run("")
    expect(fake.panelInput()).toBeUndefined()

    // Query match -> opens matched artifact
    await cmd.run("alpha")
    expect(fake.panelInput()?.presentation).toBe("fullscreen")
    expect(fake.calls.get.at(-1)).toBe("art_old")
    expect(fake.toasts).toHaveLength(0)

    await app.dispose()
    await cleanup?.()
  })

  test("toasts and falls back to latest artifact when query matches nothing", async () => {
    const a1 = artifact({ id: "art_old", title: "Alpha Spec", entry: "alpha.md", time: { created: 1, updated: 100 } })
    const a2 = artifact({ id: "art_latest", title: "Beta Plan", entry: "beta.md", time: { created: 2, updated: 300 } })
    const fake = createFakeContext({
      sessionID: "ses_root",
      artifacts: [a1, a2],
    })
    const cleanup = await plugin.setup(fake.context)
    const app = await mountAppSlot(fake)
    const cmd = fake.getCommands()[0]!

    await cmd.run("nonexistent")
    expect(fake.toasts).toEqual([
      {
        message: 'No artifact matching "nonexistent" — showing latest',
        variant: "info",
      },
    ])
    expect(fake.panelInput()?.presentation).toBe("fullscreen")
    expect(fake.calls.get.at(-1)).toBe("art_latest")

    await app.dispose()
    await cleanup?.()
  })

  test("opens fullscreen Viewer Panel with no toast when session has 0 artifacts, and toasts on unmatched <query>", async () => {
    const fake = createFakeContext({
      sessionID: "ses_empty",
      artifacts: [artifact({ id: "art_other", sessionID: "ses_other" })],
    })
    const cleanup = await plugin.setup(fake.context)
    const app = await mountAppSlot(fake)
    const cmd = fake.getCommands()[0]!

    await cmd.run("")
    expect(fake.panelInput()?.name).toBe("artifacts")
    expect(fake.panelInput()?.presentation).toBe("fullscreen")
    expect(fake.panelInput()?.sessionID).toBe("ses_empty")
    expect(fake.toasts).toEqual([])

    // Second empty invoke while open still toggles closed
    await cmd.run("")
    expect(fake.panelInput()).toBeUndefined()

    // Non-empty query on empty session opens fullscreen Viewer Panel and shows info toast
    await cmd.run("anything")
    expect(fake.panelInput()?.name).toBe("artifacts")
    expect(fake.panelInput()?.presentation).toBe("fullscreen")
    expect(fake.toasts).toEqual([
      {
        message: 'No artifact matching "anything" — no artifacts in this session',
        variant: "info",
      },
    ])

    await app.dispose()
    await cleanup?.()
  })
})

describe("Artifact Sidebar (sidebar.content)", () => {
  test("does not claim sidebar.content when options.sidebar is false", async () => {
    const fake = createFakeContext({
      options: { sidebar: false },
      artifacts: [artifact({ id: "art_1", title: "Plan" })],
    })
    const cleanup = await plugin.setup(fake.context)

    expect(fake.slots.get("sidebar.content") ?? []).toHaveLength(0)

    await cleanup?.()
  })

  test("auto-hides when session has 0 artifacts and renders grouped tree when N artifacts exist", async () => {
    const a1 = artifact({
      id: "art_1",
      provider: "agy-brain",
      sessionID: "ses_root",
      title: "Architecture Plan",
      time: { created: 10, updated: 200 },
    })
    const a2 = artifact({
      id: "art_2",
      provider: "agy-scratch",
      sessionID: "ses_root",
      title: "Scratch Notes",
      time: { created: 10, updated: 100 },
    })

    const fake = createFakeContext({
      sessionID: "ses_child",
      sessionRoots: { ses_child: "ses_root", ses_empty_child: "ses_empty" },
      artifacts: [a1, a2],
    })
    const cleanup = await plugin.setup(fake.context)
    const sidebarSlot = fake.slots.get("sidebar.content")?.[0]
    expect(sidebarSlot).toBeDefined()

    const [sid, setSid] = createSignal("ses_empty_child")
    const view = await testRender(
      () =>
        sidebarSlot!({
          get sessionID() {
            return sid()
          },
        }) as never,
      { width: 34, height: 14 },
    )

    // 0-artifact session hides sidebar completely
    await view.renderOnce()
    expect(view.captureCharFrame().trim()).toBe("")

    // Reactive sessionID switch to subagent child resolves to ses_root and shows grouped tree
    setSid("ses_child")
    await view.waitForFrame((frame) => frame.includes("Architecture Plan"))
    const frame = view.captureCharFrame()
    expect(frame).toContain("Artifacts")
    expect(frame).toContain("Scratch")
    expect(frame).toContain("Architecture Plan")
    expect(frame).toContain("Scratch Notes")

    // Click Architecture Plan row -> selects it and opens fullscreen Viewer Panel
    const lines = frame.split("\n")
    const rowY = lines.findIndex((line) => line.includes("Architecture Plan"))
    expect(rowY).toBeGreaterThanOrEqual(0)
    await view.mockMouse.click(4, rowY)
    await view.waitFor(() => fake.panelInput() !== undefined)

    expect(fake.panelInput()?.name).toBe("artifacts")
    expect(fake.panelInput()?.presentation).toBe("fullscreen")
    expect(fake.calls.get.at(-1)).toBe("art_1")

    await view.dispose()
    await cleanup?.()
  })

  test("hides group header for single provider and folds on header click", async () => {
    const a1 = artifact({
      id: "art_only",
      provider: "agy-brain",
      sessionID: "ses_root",
      title: "Solo Deliverable",
      time: { created: 10, updated: 200 },
    })

    const fake = createFakeContext({
      sessionID: "ses_root",
      artifacts: [a1],
    })
    const cleanup = await plugin.setup(fake.context)
    const sidebarSlot = fake.slots.get("sidebar.content")?.[0]
    expect(sidebarSlot).toBeDefined()

    const view = await testRender(() => sidebarSlot!({ sessionID: "ses_root" }) as never, { width: 34, height: 10 })
    await view.waitForFrame((frame) => frame.includes("Solo Deliverable"))
    const initial = view.captureCharFrame()
    expect(initial).toContain("▼ Artifacts (1)")
    expect(initial).not.toContain("Scratch")

    // Click section header -> folds rows
    await view.mockMouse.click(2, 0)
    await view.waitForFrame((frame) => frame.includes("▶ Artifacts (1)"))
    expect(view.captureCharFrame()).not.toContain("Solo Deliverable")

    await view.dispose()
    await cleanup?.()
  })

  test("expands multi-file artifact and opens clicked Artifact Entry", async () => {
    const bundle = artifact({
      id: "art_bundle",
      provider: "static",
      sessionID: "ses_root",
      title: "Report Bundle",
      entry: "index.html",
      time: { created: 10, updated: 300 },
    })
    const fake = createFakeContext({
      sessionID: "ses_root",
      artifacts: [bundle],
      contents: {
        art_bundle: {
          info: bundle,
          files: {
            "index.html": "<h1>Report</h1>",
            "chart.js": "console.log(1)",
          },
        },
      },
    })
    const cleanup = await plugin.setup(fake.context)
    const sidebarSlot = fake.slots.get("sidebar.content")?.[0]
    expect(sidebarSlot).toBeDefined()

    // Pre-open once so multi-file content is populated in store, then close panel and verify sidebar tree
    const app = await mountAppSlot(fake)
    const cmd = fake.getCommands()[0]!
    await cmd.run("")
    await cmd.run("")

    const view = await testRender(() => sidebarSlot!({ sessionID: "ses_root" }) as never, { width: 34, height: 12 })
    await view.waitForFrame((frame) => frame.includes("▶ Report Bundle"))

    // Expand multi-file artifact
    const rowY = view.captureCharFrame().split("\n").findIndex((line) => line.includes("▶ Report Bundle"))
    await view.mockMouse.click(3, rowY)
    await view.waitForFrame((frame) => frame.includes("chart.js"))

    // Click chart.js entry -> opens fullscreen Viewer Panel
    const entryY = view.captureCharFrame().split("\n").findIndex((line) => line.includes("chart.js"))
    await view.mockMouse.click(4, entryY)
    await view.waitFor(() => fake.panelInput() !== undefined)
    expect(fake.panelInput()?.presentation).toBe("fullscreen")

    await view.dispose()
    await app.dispose()
    await cleanup?.()
  })
})
