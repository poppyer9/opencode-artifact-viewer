import { afterAll, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { testRender } from "@opentui/solid"
import plugin from "../src/plugin.tsx"
import type { ArtifactInfo, DialogSelectOptions } from "../src/types.ts"
import { createFakeContext } from "./helpers/fake-context.ts"

const testTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-file-review-test-"))
const testXdgDataHome = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-file-review-xdg-"))
if (!process.env.XDG_DATA_HOME) {
  process.env.XDG_DATA_HOME = testXdgDataHome
}
afterAll(() => {
  fs.rmSync(testTempRoot, { recursive: true, force: true })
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

async function waitForCondition(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return
    await Bun.sleep(10)
  }
  throw new Error("Timed out waiting for condition")
}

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
        const route = fake.context.ui.router?.current()
        if (route?.type === "plugin") {
          const renderRoute = fake.routes.get(route.name)
          return (renderRoute ? renderRoute({ data: route.data }) : null) as never
        }
        if (route?.type === "session") {
          const panel = fake.panelInput()
          return (panel ? panelSlot!(panel) : null) as never
        }
        return null as never
      }) as never,
    ],
    size,
  )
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

describe("/review-file workspace file review", () => {
  test("omits artifacts.review when options.reviewSlash is false", async () => {
    const fake = createFakeContext({ options: { reviewSlash: false, sidebar: false } })
    const cleanup = await plugin.setup(fake.context)
    const view = await mountViewerHost(fake)

    expect(fake.getCommands().map((c) => c.id)).toEqual(["artifacts.open"])

    await view.dispose()
    await cleanup?.()
  })

  test("opens @file and file:// URIs in ViewerPanel with zero artifacts, m raw toggle, r refresh, and no browser hint", async () => {
    const fake = createFakeContext({
      directory: "/repo",
      sessionID: "ses_empty",
      artifacts: [],
      files: {
        "docs/SPEC.md": "# Spec Title\n\nFirst draft body.\n",
      },
    })
    const cleanup = await plugin.setup(fake.context)
    const view = await mountViewerHost(fake)
    const reviewCmd = fake.getCommands().find((c) => c.id === "artifacts.review")!

    await reviewCmd.run("@docs/SPEC.md")
    const frame = await waitForRendered(view, (f) => f.includes("First draft body."))
    expect(fake.calls.fileRead).toEqual(["docs/SPEC.md"])
    expect(frame).toContain("docs/SPEC.md")
    expect(frame).toContain("[File]")
    expect(frame).not.toContain("b browser")
    expect(frame).toContain("m raw")

    // Toggle raw Markdown source with line numbers
    await fake.triggerKey("m")
    const rawFrame = await waitForRendered(view, (f) => f.includes("# Spec Title") && f.includes("m md"))
    expect(rawFrame).toContain("1")
    expect(rawFrame).toContain("3")

    // Update file on server and refresh with r
    fake.setFile("docs/SPEC.md", "# Spec Title\n\nUpdated body v2.\n")
    await fake.triggerKey("r")
    await waitForRendered(view, (f) => f.includes("Updated body v2."))
    expect(fake.calls.fileRead).toEqual(["docs/SPEC.md", "docs/SPEC.md"])

    // Open via file:// URI with fragment
    await reviewCmd.run("file:///repo/docs/SPEC.md#L1-L3")
    await waitForRendered(view, (f) => f.includes("Updated body v2."))
    expect(fake.calls.fileRead.at(-1)).toBe("docs/SPEC.md")

    // Close cleanly when no comments are queued
    await fake.triggerKey("q")
    await view.waitFor(() => fake.panelInput() === undefined)

    await view.dispose()
    await cleanup?.()
  })

  test("empty-arg /review-file falls back to '.' when empty query returns none, prioritizes .md, and handles select/cancel/missing dialog", async () => {
    let selectedOptions: DialogSelectOptions<string> | undefined
    let nextPick: string | undefined = "docs/SPEC.md"
    const fake = createFakeContext({
      directory: "/repo",
      sessionID: "ses_empty",
      files: {
        "src/app.ts": "export const app = 1\n",
        "docs/SPEC.md": "# Picked Spec\n",
        "docs/NOTES.md": "# Notes\n",
      },
      fileFind: (query) => {
        if (query === "") return []
        return [
          { path: "src/app.ts", type: "file" },
          { path: "docs/SPEC.md", type: "file" },
          { path: "docs/NOTES.md", type: "file" },
        ]
      },
      dialogSelect: async (opts) => {
        selectedOptions = opts as unknown as DialogSelectOptions<string>
        return nextPick as never
      },
    })
    const cleanup = await plugin.setup(fake.context)
    const view = await mountViewerHost(fake)
    const reviewCmd = fake.getCommands().find((c) => c.id === "artifacts.review")!

    // Empty arg triggers "" then "." fallback and prioritizes Markdown
    await reviewCmd.run("")
    expect(fake.calls.fileFind.map((c) => c.query)).toEqual(["", "."])
    expect(selectedOptions?.options.map((o) => o.value)).toEqual(["docs/SPEC.md", "docs/NOTES.md", "src/app.ts"])
    expect(selectedOptions?.options[0]?.category).toBe("Markdown")
    expect(selectedOptions?.search?.("nts", selectedOptions.options).map((o) => o.value)).toEqual(["docs/NOTES.md"])
    await waitForRendered(view, (f) => f.includes("Picked Spec"))

    // Cancel closes picker without changing or failing
    nextPick = undefined
    const readCountBefore = fake.calls.fileRead.length
    await reviewCmd.run("docs")
    expect(fake.calls.fileRead.length).toBe(readCountBefore)

    // Missing ui.dialog.select shows usage toast
    const noDialog = createFakeContext({
      directory: "/repo",
      disableDialogSelect: true,
      files: { "docs/SPEC.md": "# Spec\n" },
    })
    const cleanupNoDialog = await plugin.setup(noDialog.context)
    const viewNoDialog = await mountViewerHost(noDialog)
    await noDialog.getCommands().find((c) => c.id === "artifacts.review")!.run("")
    expect(noDialog.toasts).toEqual([{ message: "Usage: /review-file <path or @file>", variant: "info" }])

    // Custom reviewSlash override is reflected in usage toast
    const customNoDialog = createFakeContext({
      directory: "/repo",
      options: { reviewSlash: "/inspect" },
      disableDialogSelect: true,
      files: { "docs/SPEC.md": "# Spec\n" },
    })
    const cleanupCustomNoDialog = await plugin.setup(customNoDialog.context)
    const viewCustomNoDialog = await mountViewerHost(customNoDialog)
    await customNoDialog.getCommands().find((c) => c.id === "artifacts.review")!.run("")
    expect(customNoDialog.toasts).toEqual([{ message: "Usage: /inspect <path or @file>", variant: "info" }])

    // Empty workspace shows info toast
    const emptyWs = createFakeContext({ directory: "/repo", files: {} })
    const cleanupEmpty = await plugin.setup(emptyWs.context)
    const viewEmpty = await mountViewerHost(emptyWs)
    await emptyWs.getCommands().find((c) => c.id === "artifacts.review")!.run("")
    expect(emptyWs.toasts).toEqual([{ message: "No workspace files found", variant: "info" }])

    await viewEmpty.dispose()
    await cleanupEmpty?.()
    await viewCustomNoDialog.dispose()
    await cleanupCustomNoDialog?.()
    await viewNoDialog.dispose()
    await cleanupNoDialog?.()
    await view.dispose()
    await cleanup?.()
  })

  test("supports inline comments (c/C/S), plannotator (o), and $EDITOR (e) emitting file-scoped Review Feedback", async () => {
    const plan = artifact({
      id: "art_plan",
      title: "Artifact Plan",
      entry: "plan.md",
      time: { created: 10, updated: 200 },
    })
    const plannotatorArgs: string[][] = []
    const editorArgs: string[][] = []
    const fake = createFakeContext({
      directory: "/repo",
      sessionID: "ses_root",
      artifacts: [plan],
      contents: {
        art_plan: { info: plan, files: { "plan.md": "Artifact body" } },
      },
      files: {
        "docs/SPEC.md": "# Workspace Spec\n\nClarify API contract.\n",
      },
    })
    const cleanup = await plugin.setup(fake.context, {
      which: (cmd) => (cmd === "plannotator" ? "/usr/bin/plannotator" : null),
      tempRoot: testTempRoot,
      env: { EDITOR: "nvim" },
      runCommand: async (input) => {
        if (input.command === "/usr/bin/plannotator") {
          plannotatorArgs.push([...input.args])
          return {
            exitCode: 0,
            stdout: JSON.stringify({ decision: "annotated", feedback: "Tighten scope" }),
            stderr: "",
          }
        }
        editorArgs.push([...input.args])
        return { exitCode: 0, stdout: "", stderr: "" }
      },
    })
    const view = await mountViewerHost(fake)
    const reviewCmd = fake.getCommands().find((c) => c.id === "artifacts.review")!

    await reviewCmd.run("docs/SPEC.md")
    await waitForRendered(view, (f) => f.includes("Clarify API contract."))

    // Add comment, inspect with C, send with S
    await fake.triggerKey("c")
    await waitForRendered(view, (f) => f.includes("General comment on docs/SPEC.md"))
    await view.mockInput.typeText("Add examples")
    await view.mockInput.pressEnter()
    await waitForRendered(view, (f) => f.includes("1 comment"))

    await fake.triggerKey("shift+c")
    await waitForRendered(view, (f) => f.includes("Add examples"))
    await fake.triggerKey("escape")

    await fake.triggerKey("shift+s")
    await view.waitFor(() => fake.panelInput() === undefined)

    expect(fake.prompts.length).toBe(1)
    expect(fake.prompts[0]!.text).toBe(
      [
        'Review feedback for file "docs/SPEC.md":',
        "",
        "I've reviewed this file and have 1 piece of feedback:",
        "",
        "## 1. General feedback",
        "> Add examples",
      ].join("\n"),
    )

    // Re-open, run plannotator (o) and $EDITOR (e)
    await reviewCmd.run("docs/SPEC.md")
    await waitForRendered(view, (f) => f.includes("Clarify API contract."))

    await fake.triggerKey("o")
    await waitForCondition(() => fake.prompts.length === 2)
    expect(plannotatorArgs[0]?.[1]).toMatch(/SPEC\.md$/)
    expect(fake.prompts[1]!.text).toBe('Review feedback for file "docs/SPEC.md":\n\nTighten scope')

    await fake.triggerKey("e")
    await waitForCondition(() => editorArgs.length === 1)
    expect(editorArgs[0]?.[0]).toMatch(/SPEC\.md$/)
    expect(fake.calls.suspend).toBe(1)
    expect(fake.calls.resume).toBe(1)

    // Pressing a toggles artifact scope without clobbering the open workspace file
    await fake.triggerKey("a")
    await view.renderOnce()
    expect(view.captureCharFrame()).toContain("Clarify API contract.")

    await view.dispose()
    await cleanup?.()
  })

  test("resolves single fuzzy match directly and keeps file comments isolated from artifacts", async () => {
    const art = artifact({
      id: "docs/ARCHITECTURE.md",
      title: "Architecture Artifact",
      entry: "docs/ARCHITECTURE.md",
      time: { created: 10, updated: 200 },
    })
    const fake = createFakeContext({
      directory: "/repo",
      sessionID: "ses_root",
      artifacts: [art],
      contents: {
        "docs/ARCHITECTURE.md": {
          info: art,
          files: { "docs/ARCHITECTURE.md": "# Arch Artifact\n\nArtifact body.\n" },
        },
      },
      files: {
        "docs/ARCHITECTURE.md": "# Arch\n\nDeep modules.\n",
      },
    })
    const cleanup = await plugin.setup(fake.context)
    const view = await mountViewerHost(fake)
    const reviewCmd = fake.getCommands().find((c) => c.id === "artifacts.review")!
    const openCmd = fake.getCommands().find((c) => c.id === "artifacts.open")!

    await reviewCmd.run("arch")
    await waitForRendered(view, (f) => f.includes("Deep modules."))
    expect(fake.calls.fileFind).toEqual([{ query: "arch", type: "file", limit: 20 }])
    expect(fake.calls.fileRead).toEqual(["docs/ARCHITECTURE.md"])

    // Add comment to workspace file (`file:docs/ARCHITECTURE.md`)
    await fake.triggerKey("c")
    await waitForRendered(view, (f) => f.includes("General comment on docs/ARCHITECTURE.md"))
    await view.mockInput.typeText("File-only comment")
    await view.mockInput.pressEnter()
    await waitForRendered(view, (f) => f.includes("1 comment"))

    // Switch to artifact with identical path/id — must not show the file's comment
    await openCmd.run("Architecture Artifact")
    const artFrame = await waitForRendered(view, (f) => f.includes("Artifact body."))
    expect(artFrame).not.toContain("1 comment")

    // Re-open workspace file — its comment persists
    await reviewCmd.run("docs/ARCHITECTURE.md")
    await waitForRendered(view, (f) => f.includes("Deep modules.") && f.includes("1 comment"))

    await view.dispose()
    await cleanup?.()
  })

  test("surfaces non-404 file.read errors instead of masking them as not-found", async () => {
    const fake = createFakeContext({
      directory: "/repo",
      sessionID: "ses_root",
      files: {},
    })
    ;(fake.context.client.file as { read: NonNullable<typeof fake.context.client.file>["read"] }).read = async () => {
      throw new Error("503 Service Unavailable")
    }
    const cleanup = await plugin.setup(fake.context)
    const view = await mountViewerHost(fake)
    const reviewCmd = fake.getCommands().find((c) => c.id === "artifacts.review")!

    await reviewCmd.run("docs/SPEC.md")
    expect(fake.toasts).toEqual([
      { message: 'Failed to open "docs/SPEC.md": 503 Service Unavailable', variant: "error" },
    ])

    await view.dispose()
    await cleanup?.()
  })

  test("opens /review-file in a fullscreen plugin route on the home screen and returns to home on close", async () => {
    const fake = createFakeContext({
      directory: "/repo",
      files: {
        "docs/HOME.md": "# Home Review\n\nOpened from new session screen.\n",
        "docs/SECOND.md": "# Second File\n\nSwitched while on fallback route.\n",
      },
      dialogSelect: async () => "docs/HOME.md" as never,
    })
    fake.setRoute({ type: "home" })
    const cleanup = await plugin.setup(fake.context)
    const view = await mountViewerHost(fake)
    const reviewCmd = fake.getCommands().find((c) => c.id === "artifacts.review")!

    await reviewCmd.run("")
    expect(fake.panelInput()).toBeUndefined()
    expect(fake.context.ui.router?.current()).toEqual({
      type: "plugin",
      id: "opencode-artifact-viewer",
      name: "artifacts",
      data: { returnRoute: { type: "home" } },
    })
    const frame = await waitForRendered(view, (f) => f.includes("Opened from new session screen."))
    expect(frame).toContain("docs/HOME.md")
    expect(frame).toContain("[File]")

    // Opening another file while already on the fallback route must keep returnRoute as home
    await reviewCmd.run("docs/SECOND.md")
    await waitForRendered(view, (f) => f.includes("Switched while on fallback route."))
    expect(fake.context.ui.router?.current()).toEqual({
      type: "plugin",
      id: "opencode-artifact-viewer",
      name: "artifacts",
      data: { returnRoute: { type: "home" } },
    })

    // Closing navigates back to home
    await fake.triggerKey("q")
    await view.waitFor(() => fake.context.ui.router?.current().type === "home")

    await view.dispose()
    await cleanup?.()
  })

  test("toggles /artifact closed on the fallback route and toasts without mutating state when router.navigate is unavailable", async () => {
    const fake = createFakeContext({ directory: "/repo", artifacts: [] })
    fake.setRoute({ type: "home" })
    const cleanup = await plugin.setup(fake.context)
    const view = await mountViewerHost(fake)
    const openCmd = fake.getCommands().find((c) => c.id === "artifacts.open")!

    await openCmd.run("")
    expect(fake.context.ui.router?.current()).toEqual({
      type: "plugin",
      id: "opencode-artifact-viewer",
      name: "artifacts",
      data: { returnRoute: { type: "home" } },
    })

    await openCmd.run("")
    expect(fake.context.ui.router?.current()).toEqual({ type: "home" })

    // Host without router.navigate on home route must toast and avoid clobbering selection
    const legacy = createFakeContext({
      directory: "/repo",
      files: { "docs/HOME.md": "# Legacy\n" },
    })
    delete (legacy.context.ui.router as { navigate?: unknown }).navigate
    legacy.setRoute({ type: "home" })
    const cleanupLegacy = await plugin.setup(legacy.context)
    const viewLegacy = await mountViewerHost(legacy)

    await legacy.getCommands().find((c) => c.id === "artifacts.review")!.run("docs/HOME.md")
    expect(legacy.toasts).toEqual([{ message: "Open a session to use the viewer panel", variant: "info" }])
    expect(legacy.panelInput()).toBeUndefined()
    expect(legacy.context.ui.router?.current()).toEqual({ type: "home" })

    await viewLegacy.dispose()
    await cleanupLegacy?.()
    await view.dispose()
    await cleanup?.()
  })

  test("does not leak a previously active session when sending comments or opening /artifact on home, and preserves non-home returnRoute", async () => {
    const prevArt = artifact({
      id: "art_prev",
      sessionID: "ses_prev",
      title: "Prev Session Artifact",
      entry: "prev.md",
    })
    const fake = createFakeContext({
      directory: "/repo",
      sessionID: "ses_prev",
      artifacts: [prevArt],
      contents: { art_prev: { info: prevArt, files: { "prev.md": "Stale session body" } } },
      files: { "docs/HOME.md": "# Home Review\n\nNo session here.\n" },
    })
    const cleanup = await plugin.setup(fake.context)
    const view = await mountViewerHost(fake)
    const openCmd = fake.getCommands().find((c) => c.id === "artifacts.open")!
    const reviewCmd = fake.getCommands().find((c) => c.id === "artifacts.review")!

    // Visit a real session first so store.activeSessionID() is populated
    await openCmd.run("")
    await waitForRendered(view, (f) => f.includes("Stale session body"))
    await fake.triggerKey("q")
    await view.waitFor(() => fake.panelInput() === undefined)

    // Move to home: /review-file must NOT send prompt feedback to ses_prev
    fake.setRoute({ type: "home" })
    await reviewCmd.run("docs/HOME.md")
    await waitForRendered(view, (f) => f.includes("No session here."))
    await fake.triggerKey("c")
    await waitForRendered(view, (f) => f.includes("General comment on docs/HOME.md"))
    await view.mockInput.typeText("Home feedback")
    await view.mockInput.pressEnter()
    await waitForRendered(view, (f) => f.includes("1 comment"))
    await fake.triggerKey("shift+s")
    expect(fake.prompts).toEqual([])
    expect(fake.toasts.at(-1)).toEqual({
      message: "No active session to receive review feedback",
      variant: "error",
    })
    await fake.triggerKey("q")
    await waitForRendered(view, (f) => f.includes("Send? [Y/n]"))
    await fake.triggerKey("n")
    await view.waitFor(() => fake.context.ui.router?.current().type === "home")

    // On home, /artifact must NOT display ses_prev's artifacts
    await openCmd.run("")
    const homeArtFrame = await waitForRendered(view, (f) => f.includes("No artifacts"))
    expect(homeArtFrame).not.toContain("Stale session body")
    await fake.triggerKey("q")
    await view.waitFor(() => fake.context.ui.router?.current().type === "home")

    // Non-home plugin returnRoute is preserved across re-invocation and close
    const otherRoute = { type: "plugin" as const, id: "opencode.stats", name: "stats", data: { tab: "usage" } }
    fake.setRoute(otherRoute)
    await reviewCmd.run("docs/HOME.md")
    await waitForRendered(view, (f) => f.includes("No session here."))
    await openCmd.run("missing")
    expect(fake.context.ui.router?.current()).toEqual({
      type: "plugin",
      id: "opencode-artifact-viewer",
      name: "artifacts",
      data: { returnRoute: otherRoute },
    })
    await fake.triggerKey("q")
    await view.waitFor(() => fake.context.ui.router?.current().type === "plugin" && (fake.context.ui.router?.current() as { id?: string }).id === "opencode.stats")

    await view.dispose()
    await cleanup?.()
  })
})
