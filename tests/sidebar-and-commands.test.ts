import { describe, expect, test } from "bun:test"
import { TextAttributes } from "@opentui/core"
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
  test("registers single artifact command (plus review) with bind:false, palette:true, arguments:true, custom slash, and no aliases", async () => {
    const fake = createFakeContext({ options: { slash: "deliverable", sidebar: false } })
    const cleanup = await plugin.setup(fake.context)
    const app = await mountAppSlot(fake)

    const cmds = fake.getCommands()
    expect(cmds.map((c) => c.id)).toEqual(["artifacts.open", "artifacts.review"])
    expect(cmds[0]!.palette).toBe(true)
    expect(cmds[0]!.bind).toBe(false)
    expect(cmds[0]!.slash).toEqual({ name: "deliverable", arguments: true })
    expect(cmds[1]!.palette).toBe(true)
    expect(cmds[1]!.bind).toBe(false)
    expect(cmds[1]!.slash).toEqual({ name: "review-file", arguments: true })

    await app.dispose()
    await cleanup?.()
  })

  test("registers custom reviewSlash override with leading slash stripped", async () => {
    const fake = createFakeContext({ options: { reviewSlash: "/inspect", sidebar: false } })
    const cleanup = await plugin.setup(fake.context)
    const app = await mountAppSlot(fake)

    const reviewCmd = fake.getCommands().find((c) => c.id === "artifacts.review")
    expect(reviewCmd?.slash).toEqual({ name: "inspect", arguments: true })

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

  test("refreshes stale cached list when /artifact is invoked after an artifact is created without SSE", async () => {
    const fake = createFakeContext({
      sessionID: "ses_root",
      artifacts: [],
    })
    const cleanup = await plugin.setup(fake.context)
    const app = await mountAppSlot(fake)
    const cmd = fake.getCommands()[0]!

    // Initial /artifact caches empty session, then closes
    await cmd.run("")
    expect(fake.panelInput()?.name).toBe("artifacts")
    await cmd.run("")
    expect(fake.panelInput()).toBeUndefined()

    // Artifact created on server without emitting artifact.updated or tool SSE
    const created = artifact({ id: "art_fresh", title: "Fresh Report", entry: "report.md" })
    fake.setArtifacts([created])

    await cmd.run("")
    expect(fake.panelInput()?.name).toBe("artifacts")
    expect(fake.calls.get.at(-1)).toBe("art_fresh")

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

  test("toggles Session / All from the sidebar header and auto-hides when switching back to an empty session", async () => {
    const curr = artifact({
      id: "art_curr",
      sessionID: "ses_root",
      title: "Current Plan",
      time: { created: 10, updated: 200 },
    })
    const other = artifact({
      id: "art_other",
      sessionID: "ses_other",
      title: "Project Spec",
      time: { created: 20, updated: 300 },
    })
    const fake = createFakeContext({
      sessionID: "ses_root",
      artifacts: [curr, other],
    })
    const cleanup = await plugin.setup(fake.context)
    const sidebarSlot = fake.slots.get("sidebar.content")?.[0]
    expect(sidebarSlot).toBeDefined()

    const [sid, setSid] = createSignal("ses_root")
    const view = await testRender(
      () =>
        sidebarSlot!({
          get sessionID() {
            return sid()
          },
        }) as never,
      { width: 34, height: 12 },
    )

    await view.waitForFrame((f) => f.includes("Current Plan"))
    const initialLines = view.captureCharFrame().split("\n")
    expect(initialLines[0]).toContain("▼ Artifacts (1)")
    expect(initialLines[0]).toContain("Session / All")
    expect(view.captureCharFrame()).not.toContain("Project Spec")

    // Default current scope: Session is bold, All is faint/unbolded
    const initialSpans = view.captureSpans().lines[0]!.spans
    const sessionInitSpan = initialSpans.find((s) => s.text.includes("Session"))
    const allInitSpan = initialSpans.find((s) => s.text.includes("All"))
    expect(Boolean((sessionInitSpan?.attributes ?? 0) & TextAttributes.BOLD)).toBe(true)
    expect(Boolean((allInitSpan?.attributes ?? 0) & TextAttributes.BOLD)).toBe(false)

    // Click All -> switches to All Project Artifacts and highlights All in warning bold
    const allX = initialLines[0]!.indexOf("All") + 1
    await view.mockMouse.click(allX, 0)
    await view.waitForFrame((f) => f.includes("▼ Artifacts (2)") && f.includes("Project Spec"))

    const allSpans = view.captureSpans().lines[0]!.spans
    const sessionAllSpan = allSpans.find((s) => s.text.includes("Session"))
    const allActiveSpan = allSpans.find((s) => s.text.includes("All"))
    expect(Boolean((sessionAllSpan?.attributes ?? 0) & TextAttributes.BOLD)).toBe(false)
    expect(Boolean((allActiveSpan?.attributes ?? 0) & TextAttributes.BOLD)).toBe(true)
    expect(allActiveSpan?.fg.toInts()).not.toEqual(allInitSpan?.fg.toInts())

    // Clicking All again is idempotent (stays on All, does not fold)
    await view.mockMouse.click(allX, 0)
    await view.renderOnce()
    expect(view.captureCharFrame()).toContain("▼ Artifacts (2)")
    expect(view.captureCharFrame()).toContain("Project Spec")

    // Switch to empty session while scope is still "all", then click Session -> auto-hides sidebar
    setSid("ses_empty")
    await view.renderOnce()
    expect(view.captureCharFrame()).toContain("Project Spec")

    const allHeaderLine = view.captureCharFrame().split("\n")[0]!
    const sessionX = allHeaderLine.indexOf("Session") + 1
    await view.mockMouse.click(sessionX, 0)
    await view.waitForFrame((f) => f.trim() === "")

    await view.dispose()
    await cleanup?.()
  })

  test("shares Session / All state between ViewerPanel and ArtifactSidebar after closing fullscreen", async () => {
    const projectArt = artifact({
      id: "art_proj",
      sessionID: "ses_other",
      title: "Project Spec",
      entry: "spec.txt",
      time: { created: 20, updated: 300 },
    })
    const fake = createFakeContext({
      sessionID: "ses_empty",
      artifacts: [projectArt],
      contents: {
        art_proj: { info: projectArt, files: { "spec.txt": "Project spec body" } },
      },
    })
    const cleanup = await plugin.setup(fake.context)
    const appSlot = fake.slots.get("app")?.[0]!
    const panelSlot = fake.slots.get("session.panel")?.[0]!
    const sidebarSlot = fake.slots.get("sidebar.content")?.[0]!

    const host = await testRender(
      () => [
        appSlot({}) as never,
        (() => {
          const panel = fake.panelInput()
          return (panel ? panelSlot(panel) : null) as never
        }) as never,
      ],
      { width: 100, height: 24 },
    )
    const sidebar = await testRender(() => sidebarSlot({ sessionID: "ses_empty" }) as never, {
      width: 34,
      height: 12,
    })

    // Initially hidden when session has 0 artifacts
    await sidebar.renderOnce()
    expect(sidebar.captureCharFrame().trim()).toBe("")

    // /artifact -> [a] -> q leaves sidebar in All scope with Session / All switcher
    await fake.getCommands().find((c) => c.id === "artifacts.open")!.run("")
    await host.waitForFrame((f) => f.includes("No artifacts in this session."))
    await fake.triggerKey("a")
    await host.waitForFrame((f) => f.includes("Project spec body"))
    await fake.triggerKey("q")
    await host.waitFor(() => fake.panelInput() === undefined)

    await sidebar.waitForFrame((f) => f.includes("Project Spec"))
    const sidebarHeader = sidebar.captureCharFrame().split("\n")[0]!
    expect(sidebarHeader).toContain("▼ Artifacts (1)")
    expect(sidebarHeader).toContain("Session / All")

    // Clicking Session in sidebar switches back to Current Session and auto-hides
    const sessionX = sidebarHeader.indexOf("Session") + 1
    await sidebar.mockMouse.click(sessionX, 0)
    await sidebar.waitForFrame((f) => f.trim() === "")

    await sidebar.dispose()
    await host.dispose()
    await cleanup?.()
  })

  test("keeps ArtifactSidebar header and Session / All switcher visible when All scope overflows sidebar height", async () => {
    const projectArtifacts = Array.from({ length: 55 }, (_, i) =>
      artifact({
        id: `art_sb_${i}`,
        sessionID: "ses_other",
        title: `Project Plan ${i + 1}`,
        time: { created: 100 + i, updated: 100 + i },
      }),
    )
    const fake = createFakeContext({
      sessionID: "ses_empty",
      artifacts: projectArtifacts,
    })
    const cleanup = await plugin.setup(fake.context)
    const appSlot = fake.slots.get("app")?.[0]!
    const panelSlot = fake.slots.get("session.panel")?.[0]!
    const sidebarSlot = fake.slots.get("sidebar.content")?.[0]!

    const host = await testRender(
      () => [
        appSlot({}) as never,
        (() => {
          const panel = fake.panelInput()
          return (panel ? panelSlot(panel) : null) as never
        }) as never,
      ],
      { width: 100, height: 24 },
    )
    const sidebar = await testRender(() => sidebarSlot({ sessionID: "ses_empty" }) as never, {
      width: 34,
      height: 12,
    })

    await fake.getCommands().find((c) => c.id === "artifacts.open")!.run("")
    await host.waitForFrame((f) => f.includes("No artifacts in this session."))
    await fake.triggerKey("a")
    await host.waitForFrame((f) => f.includes("Artifacts (55)"))
    await fake.triggerKey("q")
    await host.waitFor(() => fake.panelInput() === undefined)

    await sidebar.waitForFrame((f) => f.includes("▼ Artifacts (55)") && f.includes("Project Plan 55"))
    const lines = sidebar.captureCharFrame().split("\n")
    expect(lines[0]).toContain("▼ Artifacts (55)")
    expect(lines[0]).toContain("Session / All")
    expect(lines[1]).toContain("Project Plan 55")

    await sidebar.dispose()
    await host.dispose()
    await cleanup?.()
  })
})
