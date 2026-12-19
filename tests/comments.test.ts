import { afterAll, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { testRender } from "@opentui/solid"
import {
  createCommentStore,
  formatArtifactComments,
  resolveQuoteLineLabel,
} from "../src/comments.ts"
import plugin from "../src/plugin.tsx"
import type { ArtifactInfo } from "../src/types.ts"
import { createFakeContext } from "./helpers/fake-context.ts"

const testXdgDataHome = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-artifacts-comments-xdg-"))
if (!process.env.XDG_DATA_HOME) {
  process.env.XDG_DATA_HOME = testXdgDataHome
}
afterAll(() => {
  fs.rmSync(testXdgDataHome, { recursive: true, force: true })
})

const artifact = (over: Partial<ArtifactInfo> & { id: string }): ArtifactInfo => ({
  provider: "agy-brain",
  sessionID: "ses_root",
  title: over.id,
  entry: `${over.id}.md`,
  url: `/api/experimental/artifacts/${over.id}/view/${over.id}.md`,
  time: { created: 1000, updated: 1000 },
  ...over,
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

async function mountViewerHost(
  fake: ReturnType<typeof createFakeContext>,
  size = { width: 100, height: 24 },
) {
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

describe("resolveQuoteLineLabel", () => {
  const sampleMd = [
    "# Architecture Plan",
    "",
    "Ship **vertical slices** first.",
    "Then run the full test suite.",
    "Repeat until done.",
    "Repeat until done.",
  ].join("\n")

  test("resolves single-line exact match to 1-based line number", () => {
    expect(resolveQuoteLineLabel(sampleMd, "Then run the full test suite.")).toBe("line 4")
  })

  test("resolves multi-line exact match to inclusive line range", () => {
    expect(
      resolveQuoteLineLabel(sampleMd, "Ship **vertical slices** first.\nThen run the full test suite."),
    ).toBe("lines 3–4")
  })

  test("falls back to markdown-stripped line matching when concealed text is selected", () => {
    expect(resolveQuoteLineLabel(sampleMd, "Ship vertical slices first.")).toBe("line 3")
    expect(resolveQuoteLineLabel(sampleMd, "Architecture Plan")).toBe("line 1")
  })

  test("returns undefined when quote is ambiguous or not found", () => {
    expect(resolveQuoteLineLabel(sampleMd, "Repeat until done.")).toBeUndefined()
    expect(resolveQuoteLineLabel(sampleMd, "nonexistent phrase")).toBeUndefined()
    expect(resolveQuoteLineLabel(sampleMd, "   ")).toBeUndefined()
  })
})

describe("createCommentStore", () => {
  test("isolates comments per artifact, trims text, ignores blank comments, and supports remove/clear", () => {
    const store = createCommentStore()

    expect(store.count("art_1")).toBe(0)
    expect(store.add({ artifactId: "art_1", entryPath: "plan.md", text: "   " })).toBeUndefined()

    const c1 = store.add({
      artifactId: "art_1",
      entryPath: "plan.md",
      quote: "  Ship vertical slices  ",
      rawContent: "# Plan\n\nShip **vertical slices**.\n",
      text: "  Keep slices small  ",
    })
    const c2 = store.add({
      artifactId: "art_2",
      entryPath: "other.md",
      text: "Different artifact comment",
    })

    expect(c1).toBeDefined()
    expect(c1?.quote).toBe("Ship vertical slices")
    expect(c1?.lineLabel).toBe("line 3")
    expect(c1?.text).toBe("Keep slices small")
    expect(c2).toBeDefined()

    expect(store.count("art_1")).toBe(1)
    expect(store.count("art_2")).toBe(1)

    store.remove("art_1", c1!.id)
    expect(store.count("art_1")).toBe(0)
    expect(store.count("art_2")).toBe(1)

    store.clear("art_2")
    expect(store.count("art_2")).toBe(0)
  })
})

describe("formatArtifactComments", () => {
  test("formats quoted and general comments into Plannotator-style Markdown feedback", () => {
    const formatted = formatArtifactComments("Architecture Plan", "plan.md", [
      {
        id: "c1",
        artifactId: "art_1",
        entryPath: "plan.md",
        quote: "Ship vertical slices",
        lineLabel: "line 3",
        text: "Split auth from billing",
      },
      {
        id: "c2",
        artifactId: "art_1",
        entryPath: "plan.md",
        text: "Add rollback section",
      },
    ])

    expect(formatted).toBe(
      [
        'Review feedback for artifact "Architecture Plan" (plan.md):',
        "",
        "I've reviewed this artifact and have 2 pieces of feedback:",
        "",
        '## 1. (line 3) Feedback on: "Ship vertical slices"',
        "> Split auth from billing",
        "",
        "## 2. General feedback",
        "> Add rollback section",
      ].join("\n"),
    )
  })

  test("tags entry path when a comment targets a secondary file in a multi-file artifact", () => {
    const formatted = formatArtifactComments("Report Bundle", "index.md", [
      {
        id: "c1",
        artifactId: "art_bundle",
        entryPath: "details/metrics.md",
        quote: "p99 = 400ms",
        lineLabel: "line 12",
        text: "Include p50 too",
      },
    ])

    expect(formatted).toContain('## 1. [details/metrics.md] (line 12) Feedback on: "p99 = 400ms"')
    expect(formatted).toContain("> Include p50 too")
  })
})

describe("ViewerPanel inline comments (Plugin.Context seam)", () => {
  test("mouse-selects markdown text, adds quoted and general comments via c, and batch-sends & closes on shift+s", async () => {
    const plan = artifact({
      id: "art_plan",
      title: "Architecture Plan",
      entry: "plan.md",
      time: { created: 10, updated: 200 },
    })
    const fake = createFakeContext({
      sessionID: "ses_root",
      artifacts: [plan],
      contents: {
        art_plan: {
          info: plan,
          files: {
            "plan.md": "# Architecture\n\nShip vertical slices first.\nVerify every seam.\n",
          },
        },
      },
    })
    const cleanup = await plugin.setup(fake.context)
    const view = await mountViewerHost(fake)

    const openCmd = fake.getCommands().find((c) => c.id === "artifacts.open")!
    await openCmd.run("")
    const initialFrame = await waitForRendered(view, (f) => f.includes("Ship vertical slices first."))
    expect(initialFrame).toContain("c comment")

    // Drag-select "vertical slices" with the mouse
    const lines = initialFrame.split("\n")
    const targetRow = lines.findIndex((line) => line.includes("Ship vertical slices first."))
    expect(targetRow).toBeGreaterThan(0)
    const startX = lines[targetRow]!.indexOf("vertical slices")
    const endX = startX + "vertical slices".length - 1
    await view.mockMouse.drag(startX, targetRow, endX, targetRow)
    await view.renderOnce()

    // Open composer with c — shows selected quote & line number
    await fake.triggerKey("c")
    const composerFrame = await waitForRendered(view, (f) => f.includes('On: "vertical slices"'))
    expect(composerFrame).toContain("line 3")

    // Type comment and submit with Enter
    await view.mockInput.typeText("Keep slices tiny")
    await view.mockInput.pressEnter()
    await waitForRendered(view, (f) => f.includes("1 comment"))

    // Press c again with no selection to add a general comment
    await fake.triggerKey("c")
    await waitForRendered(view, (f) => f.includes("General comment"))
    await view.mockInput.typeText("Add rollback notes")
    await view.mockInput.pressEnter()
    await waitForRendered(view, (f) => f.includes("2 comments"))

    // Batch send with shift+s -> sends formatted prompt, clears queue, closes viewer
    await fake.triggerKey("shift+s")
    await view.renderOnce()
    await view.waitFor(() => fake.panelInput() === undefined)

    expect(fake.prompts.length).toBe(1)
    expect(fake.prompts[0]!.sessionID).toBe("ses_root")
    expect(fake.prompts[0]!.text).toContain('Review feedback for artifact "Architecture Plan" (plan.md):')
    expect(fake.prompts[0]!.text).toContain('## 1. (line 3) Feedback on: "vertical slices"')
    expect(fake.prompts[0]!.text).toContain("> Keep slices tiny")
    expect(fake.prompts[0]!.text).toContain("## 2. General feedback")
    expect(fake.prompts[0]!.text).toContain("> Add rollback notes")

    await view.dispose()
    await cleanup?.()
  })

  test("scopes comments per artifact and prompts Send [Y/n] on q where Enter sends & closes", async () => {
    const planA = artifact({
      id: "art_a",
      title: "Plan A",
      entry: "a.md",
      time: { created: 10, updated: 200 },
    })
    const planB = artifact({
      id: "art_b",
      title: "Plan B",
      entry: "b.md",
      time: { created: 10, updated: 100 },
    })
    const fake = createFakeContext({
      sessionID: "ses_root",
      artifacts: [planA, planB],
      contents: {
        art_a: { info: planA, files: { "a.md": "Alpha content" } },
        art_b: { info: planB, files: { "b.md": "Beta content" } },
      },
    })
    const cleanup = await plugin.setup(fake.context)
    const view = await mountViewerHost(fake)

    const openCmd = fake.getCommands().find((c) => c.id === "artifacts.open")!
    await openCmd.run("Plan A")
    await waitForRendered(view, (f) => f.includes("Alpha content"))

    // Add comment on Plan A
    await fake.triggerKey("c")
    await waitForRendered(view, (f) => f.includes("General comment"))
    await view.mockInput.typeText("Needs diagram")
    await view.mockInput.pressEnter()
    await waitForRendered(view, (f) => f.includes("1 comment"))

    // Switch to Plan B via tree — Plan B has 0 comments, so q closes immediately without prompt
    await fake.triggerKey("tab")
    await fake.triggerKey("down")
    await waitForRendered(view, (f) => f.includes("Beta content"))
    expect(view.captureCharFrame()).not.toContain("1 comment")
    await fake.triggerKey("q")
    await view.renderOnce()
    await view.waitFor(() => fake.panelInput() === undefined)
    expect(fake.prompts.length).toBe(0)

    // Re-open Plan A — unsent comment is still there
    await openCmd.run("Plan A")
    await waitForRendered(view, (f) => f.includes("Alpha content") && f.includes("1 comment"))

    // Press q -> asks Send [Y/n], panel stays open
    await fake.triggerKey("q")
    const confirmFrame = await waitForRendered(view, (f) => f.includes("[Y/n]"))
    expect(confirmFrame).toContain("1 unsent comment")
    expect(fake.panelInput()).toBeDefined()

    // Esc cancels prompt and returns to viewer
    await fake.triggerKey("escape")
    await waitForRendered(view, (f) => !f.includes("[Y/n]") && f.includes("1 comment"))
    expect(fake.panelInput()).toBeDefined()

    // Press q again, then Enter (return) -> YES -> sends feedback and closes panel
    await fake.triggerKey("q")
    await waitForRendered(view, (f) => f.includes("[Y/n]"))
    await fake.triggerKey("return")
    await view.renderOnce()
    await view.waitFor(() => fake.panelInput() === undefined)

    expect(fake.prompts.length).toBe(1)
    expect(fake.prompts[0]!.text).toContain('Review feedback for artifact "Plan A" (a.md):')
    expect(fake.prompts[0]!.text).toContain("> Needs diagram")

    await view.dispose()
    await cleanup?.()
  })

  test("lets user inspect/delete comments via shift+c, close without sending via n, and blocks c on binary entries", async () => {
    const plan = artifact({
      id: "art_plan",
      title: "Spec",
      entry: "spec.md",
      time: { created: 10, updated: 200 },
    })
    const img = artifact({
      id: "art_img",
      title: "Diagram",
      entry: "diagram.png",
      time: { created: 10, updated: 100 },
    })
    const copied: string[] = []
    const fake = createFakeContext({
      sessionID: "ses_root",
      options: { feedbackMode: "clipboard" },
      artifacts: [plan, img],
      contents: {
        art_plan: { info: plan, files: { "spec.md": "Spec body" } },
        art_img: { info: img, files: {}, omitted: { "diagram.png": 1200 } },
      },
    })
    const cleanup = await plugin.setup(fake.context, {
      copyToClipboard: async (text) => {
        copied.push(text)
      },
    })
    const view = await mountViewerHost(fake)

    const openCmd = fake.getCommands().find((c) => c.id === "artifacts.open")!
    await openCmd.run("Spec")
    await waitForRendered(view, (f) => f.includes("Spec body"))

    // Add 2 comments
    await fake.triggerKey("c")
    await waitForRendered(view, (f) => f.includes("General comment"))
    await view.mockInput.typeText("First note")
    await view.mockInput.pressEnter()
    await waitForRendered(view, (f) => f.includes("1 comment"))

    await fake.triggerKey("c")
    await waitForRendered(view, (f) => f.includes("General comment"))
    await view.mockInput.typeText("Second note")
    await view.mockInput.pressEnter()
    await waitForRendered(view, (f) => f.includes("2 comments"))

    // Open comments overlay with shift+c and delete first comment with d
    await fake.triggerKey("shift+c")
    const listFrame = await waitForRendered(
      view,
      (f) => f.includes("First note") && f.includes("Second note"),
    )
    expect(listFrame).toContain("Comments (2)")
    await fake.triggerKey("d")
    await waitForRendered(view, (f) => !f.includes("First note") && f.includes("Second note"))
    await fake.triggerKey("escape")
    await waitForRendered(view, (f) => f.includes("1 comment"))

    // Press q -> shift+n closes without sending (keeps draft)
    await fake.triggerKey("q")
    await waitForRendered(view, (f) => f.includes("[Y/n]"))
    await fake.triggerKey("shift+n")
    await view.renderOnce()
    await view.waitFor(() => fake.panelInput() === undefined)
    expect(copied.length).toBe(0)
    expect(fake.prompts.length).toBe(0)

    // Re-open Spec -> 1 draft remains -> q + shift+y copies to clipboard (feedbackMode='clipboard') and closes
    await openCmd.run("Spec")
    await waitForRendered(view, (f) => f.includes("1 comment"))
    await fake.triggerKey("q")
    await waitForRendered(view, (f) => f.includes("[Y/n]"))
    await fake.triggerKey("shift+y")
    await view.renderOnce()
    await view.waitFor(() => fake.panelInput() === undefined)
    expect(copied.length).toBe(1)
    expect(copied[0]).toContain("> Second note")
    expect(copied[0]).not.toContain("First note")

    // Open binary artifact -> c shows toast and does not open composer
    await openCmd.run("Diagram")
    await waitForRendered(view, (f) => f.includes("image/png"))
    await fake.triggerKey("c")
    await view.renderOnce()
    expect(fake.toasts.some((t) => t.message.includes("only supports text"))).toBe(true)

    await view.dispose()
    await cleanup?.()
  })

  test("clears stale mouse selection on plain click and guards against duplicate concurrent sends", async () => {
    const plan = artifact({
      id: "art_race",
      title: "Race Plan",
      entry: "race.md",
      time: { created: 10, updated: 200 },
    })
    const fake = createFakeContext({
      sessionID: "ses_root",
      artifacts: [plan],
      contents: {
        art_race: { info: plan, files: { "race.md": "Alpha beta gamma" } },
      },
    })
    // Hold session.prompt open briefly to verify concurrent shift+s triggers do not double-send.
    let releasePrompt!: () => void
    const origPrompt = fake.context.client.session.prompt
    ;(fake.context.client.session as { prompt: typeof origPrompt }).prompt = async (input) => {
      await new Promise<void>((resolve) => {
        releasePrompt = resolve
      })
      return origPrompt(input)
    }

    const cleanup = await plugin.setup(fake.context)
    const view = await mountViewerHost(fake)
    await fake.getCommands().find((c) => c.id === "artifacts.open")!.run("")
    const frame = await waitForRendered(view, (f) => f.includes("Alpha beta gamma"))

    // Drag-select "beta", then plain-click to deselect -> pressing c opens General comment (not stale "beta")
    const lines = frame.split("\n")
    const row = lines.findIndex((line) => line.includes("Alpha beta gamma"))
    const startX = lines[row]!.indexOf("beta")
    await view.mockMouse.drag(startX, row, startX + 3, row)
    await waitForRendered(view, (f) => f.includes("Selection ready"))
    await view.mockMouse.click(2, row + 2)
    await waitForRendered(view, (f) => !f.includes("Selection ready"))

    await fake.triggerKey("c")
    await waitForRendered(view, (f) => f.includes("General comment"))
    await view.mockInput.typeText("Only once")
    await view.mockInput.pressEnter()
    await waitForRendered(view, (f) => f.includes("1 comment"))

    // Trigger shift+s twice concurrently before prompt resolves
    const firstSend = fake.triggerKey("shift+s")
    const secondSend = fake.triggerKey("shift+s")
    releasePrompt()
    await Promise.all([firstSend, secondSend])
    await view.renderOnce()
    await view.waitFor(() => fake.panelInput() === undefined)

    expect(fake.prompts.length).toBe(1)

    await view.dispose()
    await cleanup?.()
  })
})
