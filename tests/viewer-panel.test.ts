import { afterAll, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { TextAttributes } from "@opentui/core"
import { testRender } from "@opentui/solid"
import plugin from "../src/plugin.tsx"
import pkg from "../package.json"
import type { ArtifactInfo } from "../src/types.ts"
import { createFakeContext } from "./helpers/fake-context.ts"

const expectedVersion = `v${pkg.version}`

const testXdgDataHome = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-artifacts-xdg-"))
if (!process.env.XDG_DATA_HOME) {
  process.env.XDG_DATA_HOME = testXdgDataHome
}
afterAll(() => {
  fs.rmSync(testXdgDataHome, { recursive: true, force: true })
})

async function waitForRendered(
  view: Awaited<ReturnType<typeof testRender>>,
  predicate: (frame: string) => boolean,
): Promise<string> {
  for (let i = 0; i < 60; i++) {
    await view.renderOnce()
    const frame = view.captureCharFrame()
    if (predicate(frame)) return frame
    await Bun.sleep(15)
  }
  return view.waitForFrame(predicate)
}

const artifact = (over: Partial<ArtifactInfo> & { id: string }): ArtifactInfo => ({
  provider: "agy-brain",
  sessionID: "ses_root",
  title: over.id,
  entry: `${over.id}.md`,
  url: `/api/experimental/artifacts/${over.id}/view/${over.id}.md`,
  time: { created: 1000, updated: 1000 },
  ...over,
})

async function mountViewerHost(fake: ReturnType<typeof createFakeContext>, size = { width: 100, height: 24 }) {
  fake.setPanelWidth(size.width)
  const appSlot = fake.slots.get("app")?.[0]
  const panelSlot = fake.slots.get("session.panel")?.[0]
  expect(appSlot).toBeDefined()
  expect(panelSlot).toBeDefined()

  return testRender(
    () => [
      appSlot!({}) as never,
      (() => {
        const panel = fake.panelInput()
        return (panel ? panelSlot!(panel) : null) as never
      }) as never,
    ],
    size,
  )
}

describe("Viewer Panel (session.panel)", () => {
  test("renders fullscreen [ Viewer | Tree ] with compact header and closes on Esc or q", async () => {
    const plan = artifact({
      id: "art_plan",
      provider: "agy-brain",
      title: "Architecture Plan",
      entry: "plan.md",
      time: { created: 10, updated: 200 },
    })
    const notes = artifact({
      id: "art_notes",
      provider: "agy-scratch",
      title: "Scratch Notes",
      entry: "scratch/notes.md",
      time: { created: 10, updated: 100 },
    })
    const fake = createFakeContext({
      sessionID: "ses_root",
      artifacts: [plan, notes],
      contents: {
        art_plan: {
          info: plan,
          files: { "plan.md": "# Architecture\n\nShip vertical slices." },
        },
        art_notes: {
          info: notes,
          files: { "scratch/notes.md": "Scratch body" },
        },
      },
    })
    const cleanup = await plugin.setup(fake.context)
    const view = await mountViewerHost(fake)

    const openCmd = fake.getCommands().find((c) => c.id === "artifacts.open")!
    const baseLayers = fake.layers.length
    await openCmd.run("")
    await view.renderOnce()

    const frame = await waitForRendered(
      view,
      (f) => f.includes("Architecture Plan") && f.includes("Scratch Notes") && f.includes("Ship vertical slices."),
    )
    expect(frame).not.toContain("Current Session")
    expect(frame).not.toContain("All Project Artifacts")
    expect(frame).toContain("[Artifacts]")
    expect(frame).toContain("Session / All")
    expect(frame).toContain("Artifacts")
    expect(frame).toContain("Scratch")
    expect(frame).toContain("Ship vertical slices.")
    const lines = frame.trimEnd().split("\n")
    expect(lines[0]).toContain("Architecture Plan")
    expect(lines[0]).toContain("· plan.md")
    expect(lines[0]).not.toContain("Esc/q")
    expect(lines[1]).not.toContain("e editor")
    expect(lines.at(-1)).toContain("e editor")
    expect(lines.at(-1)).toContain("b browser")
    expect(lines.at(-1)).toContain("r refresh")
    expect(lines.at(-1)).toContain("Esc/q close")
    expect(lines.at(-1)).not.toContain(" · r · ")
    expect(fake.layers.length).toBe(baseLayers + 1)

    // Esc closes panel and disposes panel keymap layer
    await fake.triggerKey("escape")
    await view.renderOnce()
    await view.waitFor(() => fake.panelInput() === undefined)
    expect(fake.layers.length).toBe(baseLayers)

    // Re-open and close with q (no duplicate layer accumulation)
    await openCmd.run("")
    await view.renderOnce()
    await view.waitForFrame((f) => f.includes("Architecture Plan"))
    expect(fake.layers.length).toBe(baseLayers + 1)
    await fake.triggerKey("q")
    await view.renderOnce()
    await view.waitFor(() => fake.panelInput() === undefined)
    expect(fake.layers.length).toBe(baseLayers)

    await view.dispose()
    await cleanup?.()
  })

  test("toggles full-width zen view with f, toggles Session Scope with a, refreshes with r, and respects panel.focused", async () => {
    const currentArt = artifact({
      id: "art_curr",
      sessionID: "ses_root",
      title: "Current Plan",
      entry: "curr.md",
      time: { created: 10, updated: 200 },
    })
    const otherArt = artifact({
      id: "art_other",
      sessionID: "ses_other",
      title: "Project Spec",
      entry: "spec.md",
      time: { created: 20, updated: 500 },
    })
    const fake = createFakeContext({
      sessionID: "ses_root",
      artifacts: [currentArt, otherArt],
      contents: {
        art_curr: { info: currentArt, files: { "curr.md": "Current session body" } },
        art_other: { info: otherArt, files: { "spec.md": "Other session body" } },
      },
    })
    const cleanup = await plugin.setup(fake.context)
    const view = await mountViewerHost(fake)

    const openCmd = fake.getCommands().find((c) => c.id === "artifacts.open")!
    await openCmd.run("")
    await waitForRendered(view, (f) => f.includes("Current session body"))

    // f hides tree -> zen full-width, keeping fullscreen presentation (never calls toggleFullscreen)
    await fake.triggerKey("f")
    const zenFrame = await waitForRendered(view, (f) => !f.includes("Artifacts (1)"))
    expect(zenFrame).toContain("Current session body")
    expect(fake.panelInput()?.presentation).toBe("fullscreen")

    // f again restores tree
    await fake.triggerKey("f")
    await waitForRendered(view, (f) => f.includes("Artifacts (1)"))

    // a toggles Session Scope -> All Project Artifacts (highlighted in TreeView header, no top-right badge)
    await fake.triggerKey("a")
    const allFrame = await waitForRendered(
      view,
      (f) => f.includes("Artifacts (2)") && f.includes("Project Spec"),
    )
    expect(allFrame).not.toContain("All Project Artifacts")
    expect(allFrame).toContain("Session / All")
    const treeHeaderLineIndex = allFrame.split("\n").findIndex((line) => line.includes("Session / All"))
    expect(treeHeaderLineIndex).toBeGreaterThanOrEqual(0)
    const allHeaderSpans = view.captureSpans().lines[treeHeaderLineIndex]!.spans
    const allSpan = allHeaderSpans.find((s) => s.text.includes("All"))
    const sessionSpan = allHeaderSpans.find((s) => s.text.includes("Session"))
    expect(Boolean((allSpan?.attributes ?? 0) & TextAttributes.BOLD)).toBe(true)
    expect(Boolean((sessionSpan?.attributes ?? 0) & TextAttributes.BOLD)).toBe(false)

    // Select Project Spec via click in tree, then click Session in TreeView header -> falls back to currentArt
    const specRowY = allFrame.split("\n").findIndex((line) => line.includes("Project Spec"))
    expect(specRowY).toBeGreaterThanOrEqual(0)
    await view.mockMouse.click(80, specRowY)
    await waitForRendered(view, (f) => f.includes("Other session body"))

    const sessionClickX = allFrame.split("\n")[treeHeaderLineIndex]!.indexOf("Session") + 1
    await view.mockMouse.click(sessionClickX, treeHeaderLineIndex)
    const backFrame = await waitForRendered(
      view,
      (f) => f.includes("Artifacts (1)") && f.includes("Current session body"),
    )
    expect(backFrame).not.toContain("Project Spec")
    expect(backFrame).not.toContain("Current Session")

    // Clicking All in TreeView header switches back to all scope
    const allClickX = backFrame.split("\n")[treeHeaderLineIndex]!.indexOf("All") + 1
    await view.mockMouse.click(allClickX, treeHeaderLineIndex)
    await waitForRendered(view, (f) => f.includes("Artifacts (2)") && f.includes("Project Spec"))
    await fake.triggerKey("a")
    await waitForRendered(view, (f) => f.includes("Artifacts (1)") && f.includes("Current session body"))

    // r manually refreshes list and reloads active artifact content
    const listBefore = fake.calls.list.length
    const getBefore = fake.calls.get.length
    fake.setContent("art_curr", { info: currentArt, files: { "curr.md": "Refreshed body" } })
    await fake.triggerKey("r")
    await waitForRendered(view, (f) => f.includes("Refreshed body"))
    expect(fake.calls.list.length).toBeGreaterThan(listBefore)
    expect(fake.calls.get.length).toBeGreaterThan(getBefore)

    // When panel.focused is false, viewer keybindings do not fire
    fake.setPanelFocused(false)
    await fake.triggerKey("q")
    await fake.triggerKey("f")
    await view.renderOnce()
    expect(fake.panelInput()?.name).toBe("artifacts")
    expect(view.captureCharFrame()).toContain("Artifacts (1)")

    await view.dispose()
    await cleanup?.()
  })

  test("navigates multi-file tree with Tab/j/k/Enter/Space and scrolls viewer with j/k", async () => {
    const bundle = artifact({
      id: "art_bundle",
      provider: "static",
      title: "Report Bundle",
      entry: "index.html",
      time: { created: 10, updated: 300 },
    })
    const longText = Array.from({ length: 40 }, (_, i) => `Line ${i + 1}: long deliverable content`).join("\n")
    const notes = artifact({
      id: "art_long",
      provider: "agy-brain",
      title: "Long Notes",
      entry: "long.txt",
      time: { created: 10, updated: 200 },
    })
    const fake = createFakeContext({
      sessionID: "ses_root",
      artifacts: [bundle, notes],
      contents: {
        art_bundle: {
          info: bundle,
          files: {
            "index.html": "<h1>Report</h1>",
            "chart.js": "console.log('chart-ready')",
          },
        },
        art_long: {
          info: notes,
          files: {
            "long.txt": longText,
          },
        },
      },
    })
    const cleanup = await plugin.setup(fake.context)
    const view = await mountViewerHost(fake, { width: 100, height: 14 })

    const openCmd = fake.getCommands().find((c) => c.id === "artifacts.open")!
    await openCmd.run("")
    await view.renderOnce()

    // Multi-file artifact auto-selects info.entry and expands its Artifact Entries in tree
    const initial = await view.waitForFrame(
      (f) => f.includes("<h1>Report</h1>") && f.includes("▼ Report Bundle") && f.includes("chart.js"),
    )
    expect(initial).toContain("index.html")

    // Tab focuses tree; j moves from Report Bundle -> index.html -> chart.js
    await fake.triggerKey("tab")
    await fake.triggerKey("j")
    await fake.triggerKey("down")
    await view.renderOnce()
    await view.waitForFrame((f) => f.includes("console.log('chart-ready')"))

    // k twice moves back to Report Bundle header; Enter collapses, Space re-expands
    await fake.triggerKey("k")
    await fake.triggerKey("up")
    await view.renderOnce()
    await fake.triggerKey("return")
    await view.renderOnce()
    const collapsed = await view.waitForFrame((f) => f.includes("▶ Report Bundle"))
    expect(collapsed).not.toContain("chart.js")

    await fake.triggerKey("space")
    await view.renderOnce()
    await view.waitForFrame((f) => f.includes("▼ Report Bundle") && f.includes("chart.js"))

    // Move down to Long Notes and switch focus back to viewer with Tab, then scroll with j/k
    await fake.triggerKey("down") // index.html
    await fake.triggerKey("down") // chart.js
    await fake.triggerKey("down") // Long Notes
    await view.renderOnce()
    await view.waitForFrame((f) => f.includes("Line 1: long deliverable content"))

    await fake.triggerKey("tab") // back to viewer focus
    await fake.triggerKey("j")
    await fake.triggerKey("down")
    await fake.triggerKey("down")
    await fake.triggerKey("down")
    await view.renderOnce()
    const scrolled = await view.waitForFrame((f) => f.includes("Line 10: long deliverable content"))
    expect(scrolled).not.toContain("Line 1: long deliverable content")

    await fake.triggerKey("k")
    await fake.triggerKey("up")
    await fake.triggerKey("up")
    await fake.triggerKey("up")
    await view.renderOnce()
    await view.waitForFrame((f) => f.includes("Line 1: long deliverable content"))

    await view.dispose()
    await cleanup?.()
  })

  test("renders Markdown with m raw toggle, code/JSON with line numbers, HTML with banner, and binary metadata card", async () => {
    const mdArt = artifact({
      id: "art_md",
      provider: "agy-brain",
      title: "Design Doc",
      entry: "design.md",
      time: { created: 100, updated: 400 },
    })
    const codeArt = artifact({
      id: "art_code",
      provider: "agy-brain",
      title: "Helper Script",
      entry: "helper.ts",
      time: { created: 100, updated: 300 },
    })
    const htmlArt = artifact({
      id: "art_html",
      provider: "static",
      title: "Report Page",
      entry: "report.html",
      url: "/api/experimental/artifacts/art_html/view/report.html",
      time: { created: 100, updated: 200 },
    })
    const binArt = artifact({
      id: "art_png",
      provider: "agy-brain",
      title: "Diagram Image",
      entry: "diagram.png",
      url: "/api/experimental/artifacts/art_png/view/diagram.png",
      time: { created: 100, updated: 150 },
    })
    const corruptArt = artifact({
      id: "art_bin",
      provider: "agy-scratch",
      title: "Raw Blob",
      entry: "blob.dat",
      url: "/api/experimental/artifacts/art_bin/view/blob.dat",
      time: { created: 100, updated: 100 },
    })

    const fake = createFakeContext({
      sessionID: "ses_root",
      artifacts: [mdArt, codeArt, htmlArt, binArt, corruptArt],
      contents: {
        art_md: {
          info: mdArt,
          files: { "design.md": "# Title\n\nParagraph with **bold** text." },
        },
        art_code: {
          info: codeArt,
          files: { "helper.ts": "export const answer = 42\nexport const ok = true" },
        },
        art_html: {
          info: htmlArt,
          files: { "report.html": "<html>\n  <body>Hello</body>\n</html>" },
        },
        art_png: {
          info: binArt,
          files: {},
          omitted: { "diagram.png": 4096 },
        },
        art_bin: {
          info: corruptArt,
          files: { "blob.dat": "\u0000\u0001\u0002GARBAGE_BYTES" },
        },
      },
    })
    const cleanup = await plugin.setup(fake.context)
    const view = await mountViewerHost(fake, { width: 110, height: 20 })

    // 1. Markdown rendered -> toggle raw with m -> toggle back
    const openCmd = fake.getCommands().find((c) => c.id === "artifacts.open")!
    await openCmd.run("design")
    const renderedMd = await waitForRendered(view, (f) => f.includes("Paragraph with bold text."))
    expect(renderedMd).not.toContain("**bold**")

    await fake.triggerKey("m")
    const rawMd = await waitForRendered(view, (f) => f.includes("**bold**"))
    expect(rawMd).toContain("1 ")
    expect(rawMd).toContain("3 ")

    await fake.triggerKey("m")
    const backToRendered = await waitForRendered(
      view,
      (f) => !f.includes("**bold**") && f.includes("Paragraph with bold text."),
    )
    expect(backToRendered).toContain("Title")

    // 2. Code with line numbers (Tree order: Artifacts [Design Doc, Helper Script, Diagram Image] -> Static [Report Page] -> Scratch [Raw Blob])
    await fake.triggerKey("tab")
    await fake.triggerKey("down") // Helper Script
    const codeFrame = await waitForRendered(view, (f) => f.includes("export const answer = 42"))
    expect(codeFrame).toContain("1 ")
    expect(codeFrame).toContain("2 ")
    expect(codeFrame).toContain("export const ok = true")

    // 3. Binary image metadata card (no garbled bytes)
    await fake.triggerKey("down") // Diagram Image
    const pngFrame = await waitForRendered(view, (f) => f.includes("Press b to open in browser") && f.includes("diagram.png"))
    expect(pngFrame).toContain("image/png")
    expect(pngFrame).toContain("Artifacts")
    expect(pngFrame).toContain("/api/experimental/artifacts/art_png/view/diagram.png")
    expect(pngFrame).toContain("4096 bytes")

    // 4. HTML banner + raw source
    await fake.triggerKey("down") // Report Page
    const htmlFrame = await waitForRendered(view, (f) => f.includes("HTML artifact — press b to open in browser"))
    expect(htmlFrame).toContain("<html>")
    expect(htmlFrame).toContain("<body>Hello</body>")

    // 5. Non-UTF-8 / NUL-byte content renders metadata card, never raw binary bytes
    await fake.triggerKey("down") // Raw Blob
    const binFrame = await waitForRendered(view, (f) => f.includes("blob.dat") && f.includes("Press b to open in browser"))
    expect(binFrame).toContain("application/octet-stream")
    expect(binFrame).toContain("16 bytes")
    expect(binFrame).toContain("Scratch")
    expect(binFrame).not.toContain("GARBAGE_BYTES")

    await view.dispose()
    await cleanup?.()
  })

  test("refreshes open Viewer Panel live on artifact.updated SSE preserving selection, scroll, and fallback load", async () => {
    const makeLines = (tag: string) =>
      Array.from({ length: 40 }, (_, i) => `Row ${i + 1}: ${tag}`).join("\n")
    const a1 = artifact({
      id: "art_1",
      title: "First Plan",
      entry: "first.txt",
      time: { created: 10, updated: 100 },
    })
    const a2 = artifact({
      id: "art_2",
      title: "Second Plan",
      entry: "second.txt",
      time: { created: 10, updated: 300 },
    })
    const fake = createFakeContext({
      sessionID: "ses_root",
      artifacts: [a1, a2],
      contents: {
        art_1: { info: a1, files: { "first.txt": makeLines("v1") } },
        art_2: { info: a2, files: { "second.txt": "Second fallback body" } },
      },
    })
    const cleanup = await plugin.setup(fake.context)
    const view = await mountViewerHost(fake, { width: 100, height: 14 })

    const openCmd = fake.getCommands().find((c) => c.id === "artifacts.open")!
    await openCmd.run("first")
    await waitForRendered(view, (f) => f.includes("Row 1: v1"))

    // Scroll down so Row 1 is off-screen and Row 10 is visible
    for (let i = 0; i < 5; i++) {
      await fake.triggerKey("down")
    }
    const scrolled = await waitForRendered(view, (f) => f.includes("Row 10: v1"))
    expect(scrolled).not.toContain("Row 1: v1")

    // Emit artifact.updated SSE with updated content for art_1 AND a new artifact art_3
    const a3 = artifact({
      id: "art_3",
      title: "Third Plan",
      entry: "third.txt",
      time: { created: 20, updated: 500 },
    })
    fake.setArtifacts([a1, a2, a3])
    fake.setContent("art_1", { info: a1, files: { "first.txt": makeLines("v2-live") } })
    fake.emitEvent("artifact.updated")

    await view.waitFor(() => fake.calls.get.filter((id) => id === "art_1").length >= 2)
    const updated = await waitForRendered(view, (f) => f.includes("Row 10: v2-live"))
    expect(updated).not.toContain("Row 1: v2-live")
    expect(updated).toContain("First Plan")
    expect(updated).toContain("Third Plan")

    // Emit artifact.updated SSE removing art_1 -> falls back to newest (art_3) and fetches its content
    fake.setContent("art_3", { info: a3, files: { "third.txt": "Third fallback loaded" } })
    fake.setArtifacts([a2, a3])
    fake.emitEvent("artifact.updated")
    await waitForRendered(view, (f) => f.includes("Third fallback loaded"))

    await view.dispose()
    await cleanup?.()
  })

  test("omits duplicate entry path in top header when artifact title equals entry", async () => {
    const rawScratch = artifact({
      id: "art_dup_title",
      provider: "agy-scratch",
      title: "scratch/notes.md",
      entry: "scratch/notes.md",
      time: { created: 10, updated: 300 },
    })
    const titledPlan = artifact({
      id: "art_titled",
      provider: "agy-brain",
      title: "Implementation Plan",
      entry: "plan.md",
      time: { created: 10, updated: 200 },
    })
    const fake = createFakeContext({
      sessionID: "ses_root",
      artifacts: [rawScratch, titledPlan],
      contents: {
        art_dup_title: { info: rawScratch, files: { "scratch/notes.md": "Raw scratch body" } },
        art_titled: { info: titledPlan, files: { "plan.md": "Plan body" } },
      },
    })
    const cleanup = await plugin.setup(fake.context)
    const view = await mountViewerHost(fake)

    const openCmd = fake.getCommands().find((c) => c.id === "artifacts.open")!
    await openCmd.run("")
    const dupFrame = await waitForRendered(view, (f) => f.includes("Raw scratch body"))
    const dupHeader = dupFrame.split("\n")[0]!
    expect(dupHeader).toContain("scratch/notes.md")
    expect(dupHeader).not.toContain("· scratch/notes.md")

    await fake.triggerKey("tab")
    await fake.triggerKey("down")
    const titledFrame = await waitForRendered(view, (f) => f.includes("Plan body"))
    const titledHeader = titledFrame.split("\n")[0]!
    expect(titledHeader).toContain("Implementation Plan")
    expect(titledHeader).toContain("· plan.md")

    await view.dispose()
    await cleanup?.()
  })

  test("truncates bottom shortcut hints cleanly on narrow terminals when idle", async () => {
    const plan = artifact({ id: "art_narrow", title: "Plan", entry: "plan.md" })
    const fake = createFakeContext({
      sessionID: "ses_root",
      artifacts: [plan],
      contents: { art_narrow: { info: plan, files: { "plan.md": "Body" } } },
    })
    const cleanup = await plugin.setup(fake.context, { which: () => "/usr/bin/plannotator" })
    const view = await mountViewerHost(fake, { width: 55, height: 12 })

    await fake.getCommands().find((c) => c.id === "artifacts.open")!.run("")
    const frame = await waitForRendered(view, (f) => f.includes("o plannotator"))
    const footer = frame.trimEnd().split("\n").at(-1)!
    expect(footer.length).toBeLessThanOrEqual(55)
    expect(footer).toContain("o plannotator")
    expect(footer).toContain("...")
    expect(footer).toContain("Esc/q")
    expect(footer).not.toContain(expectedVersion)

    await view.dispose()
    await cleanup?.()
  })

  test("shows idle plugin version in bottom-left footer when wide enough and hides it when squeezed", async () => {
    const plan = artifact({ id: "art_ver", title: "Plan", entry: "plan.md" })

    const renderFooterAtWidth = async (width: number) => {
      const fake = createFakeContext({
        sessionID: "ses_root",
        artifacts: [plan],
        contents: { art_ver: { info: plan, files: { "plan.md": "Body" } } },
      })
      const cleanup = await plugin.setup(fake.context, { which: () => "/usr/bin/plannotator" })
      const view = await mountViewerHost(fake, { width, height: 12 })
      try {
        await fake.getCommands().find((c) => c.id === "artifacts.open")!.run("")
        const frame = await waitForRendered(view, (f) => f.includes("Esc/q close"))
        const footerLine = frame.trimEnd().split("\n").at(-1)!
        const spans = view.captureSpans().lines.at(-1)!.spans
        return { footerLine, spans }
      } finally {
        await view.dispose()
        await cleanup?.()
      }
    }

    // 110 cols: 93 (hints) + 6 (v0.1.x) + 6 (padding/gap) = 105 <= 110 -> shows full version & two-tone bold keys
    const wide = await renderFooterAtWidth(110)
    expect(wide.footerLine).toContain(expectedVersion)
    expect(wide.footerLine).toContain("c comment")
    expect(wide.footerLine).toContain("o plannotator")
    expect(wide.footerLine).toContain("Esc/q close")
    const versionSpan = wide.spans.find((s) => s.text.includes(expectedVersion))
    const closeKeySpan = wide.spans.find((s) => s.text.includes("Esc/q"))
    const closeLabelSpan = wide.spans.find((s) => s.text.includes("close"))
    expect(versionSpan?.attributes ?? 0).toBe(0)
    expect(Boolean((closeKeySpan?.attributes ?? 0) & TextAttributes.BOLD)).toBe(true)
    expect(closeKeySpan?.fg.toInts()).not.toEqual(closeLabelSpan?.fg.toInts())

    // 100 cols: 93 + 6 + 6 = 105 > 100 -> hides version cleanly instead of clipping it
    const squeezed = await renderFooterAtWidth(100)
    expect(squeezed.footerLine).not.toContain(expectedVersion)
    expect(squeezed.footerLine).toContain("o plannotator")
    expect(squeezed.footerLine).toContain("Esc/q close")

    // 97 cols: 93 (hints) + 4 (padding) = 97 -> gap drops to 0 when left text is empty so hints don't truncate
    const exactFit = await renderFooterAtWidth(97)
    expect(exactFit.footerLine).not.toContain(expectedVersion)
    expect(exactFit.footerLine).not.toContain("...")
    expect(exactFit.footerLine).toContain("o plannotator")
    expect(exactFit.footerLine).toContain("Esc/q close")
  })

  test("opens empty Viewer Panel on /artifact when session has 0 artifacts and lets user press a for All Project Artifacts", async () => {
    const projectArt = artifact({
      id: "art_proj",
      sessionID: "ses_other",
      title: "Project Spec",
      entry: "spec.md",
      time: { created: 10, updated: 500 },
    })
    const fake = createFakeContext({
      sessionID: "ses_empty",
      artifacts: [projectArt],
      contents: {
        art_proj: { info: projectArt, files: { "spec.md": "Project spec body" } },
      },
    })
    const cleanup = await plugin.setup(fake.context)
    const view = await mountViewerHost(fake)

    await fake.getCommands().find((c) => c.id === "artifacts.open")!.run("")
    const emptyFrame = await waitForRendered(
      view,
      (f) => f.includes("No artifacts in this session.") && f.includes("Press a to show All Project Artifacts"),
    )
    expect(emptyFrame).not.toContain("Current Session")
    expect(emptyFrame).toContain("Artifacts (0)")
    expect(emptyFrame).toContain("Session / All")
    expect(emptyFrame).toContain("e editor")
    expect(emptyFrame).toContain("a scope")
    expect(fake.toasts).toEqual([])

    // Press a -> switches to All Project Artifacts and renders project artifact
    await fake.triggerKey("a")
    const projectFrame = await waitForRendered(
      view,
      (f) => f.includes("Artifacts (1)") && f.includes("Project spec body"),
    )
    expect(projectFrame).not.toContain("All Project Artifacts")
    expect(projectFrame).toContain("Project Spec")

    // Press a again -> returns to Current Session empty state cleanly
    await fake.triggerKey("a")
    const backEmptyFrame = await waitForRendered(
      view,
      (f) => f.includes("Artifacts (0)") && f.includes("No artifacts in this session."),
    )
    expect(backEmptyFrame).not.toContain("Current Session")
    expect(backEmptyFrame).not.toContain("Project spec body")

    await view.dispose()
    await cleanup?.()

    // When project itself has 0 artifacts, toggling a shows empty project message
    const fakeAllEmpty = createFakeContext({ sessionID: "ses_empty", artifacts: [] })
    const cleanupEmpty = await plugin.setup(fakeAllEmpty.context)
    const emptyView = await mountViewerHost(fakeAllEmpty)

    await fakeAllEmpty.getCommands().find((c) => c.id === "artifacts.open")!.run("")
    await waitForRendered(emptyView, (f) => f.includes("No artifacts in this session."))

    await fakeAllEmpty.triggerKey("a")
    const allEmptyFrame = await waitForRendered(
      emptyView,
      (f) => f.includes("No artifacts in this project."),
    )
    expect(allEmptyFrame).not.toContain("All Project Artifacts")
    expect(allEmptyFrame).toContain("Press a to return to Current Session")

    await emptyView.dispose()
    await cleanupEmpty?.()
  })

  test("keeps TreeView header and Session / All switcher visible when switching from 0 session artifacts to 50+ All artifacts", async () => {
    const projectArtifacts = Array.from({ length: 55 }, (_, i) =>
      artifact({
        id: `art_many_${i}`,
        sessionID: "ses_other",
        title: `Project Plan ${i + 1}`,
        entry: `plan_${i + 1}.md`,
        time: { created: 100 + i, updated: 100 + i },
      }),
    )
    const fake = createFakeContext({
      sessionID: "ses_empty",
      artifacts: projectArtifacts,
      contents: {
        art_many_54: { info: projectArtifacts[54]!, files: { "plan_55.md": "# Plan 55\n\nBody 55" } },
      },
    })
    const cleanup = await plugin.setup(fake.context)
    const view = await mountViewerHost(fake, { width: 100, height: 24 })

    await fake.getCommands().find((c) => c.id === "artifacts.open")!.run("")
    await waitForRendered(view, (f) => f.includes("Artifacts (0)") && f.includes("No artifacts in this session."))

    await fake.triggerKey("a")
    const allFrame = await waitForRendered(
      view,
      (f) => f.includes("Artifacts (55)") && f.includes("Session / All") && f.includes("Project Plan 55"),
    )
    const lines = allFrame.split("\n")
    const headerIdx = lines.findIndex((line) => line.includes("Artifacts (55)") && line.includes("Session / All"))
    expect(headerIdx).toBeGreaterThanOrEqual(0)
    expect(lines[headerIdx + 2]).toContain("Project Plan 55")

    await view.dispose()
    await cleanup?.()
  })
})
