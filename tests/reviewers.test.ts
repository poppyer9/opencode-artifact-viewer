import { afterAll, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { testRender } from "@opentui/solid"
import plugin from "../src/plugin.tsx"
import pkg from "../package.json"
import {
  createPlannotatorDetector,
  detectPlannotator,
  openInBrowser,
  openInEditor,
  reviewWithPlannotator,
} from "../src/reviewers.ts"
import type { ArtifactInfo } from "../src/types.ts"
import { createFakeContext } from "./helpers/fake-context.ts"

const testTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-artifacts-test-"))
const testXdgDataHome = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-artifacts-xdg-"))
if (!process.env.XDG_DATA_HOME) {
  process.env.XDG_DATA_HOME = testXdgDataHome
}
afterAll(() => {
  fs.rmSync(testTempRoot, { recursive: true, force: true })
  fs.rmSync(testXdgDataHome, { recursive: true, force: true })
})

async function mountViewerHost(fake: ReturnType<typeof createFakeContext>, size = { width: 100, height: 24 }) {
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

const artifact = (over: Partial<ArtifactInfo> & { id: string }): ArtifactInfo => ({
  provider: "agy-brain",
  sessionID: "ses_root",
  title: over.id,
  entry: `${over.id}.md`,
  url: `/api/experimental/artifacts/${over.id}/view/${over.id}.md`,
  time: { created: 1000, updated: 1000 },
  ...over,
})

describe("detectPlannotator", () => {
  test("returns false immediately when option is false without probing PATH", () => {
    let calls = 0
    const detected = detectPlannotator(false, {
      which: () => {
        calls++
        return "/usr/local/bin/plannotator"
      },
    })

    expect(detected).toBe(false)
    expect(calls).toBe(0)
  })

  test("resolves command on PATH and caches result per command via detector", () => {
    const probed: string[] = []
    const detector = createPlannotatorDetector({
      which: (cmd) => {
        probed.push(cmd)
        return cmd === "plannotator" ? "/home/user/.local/bin/plannotator" : null
      },
    })

    expect(detector.detect("plannotator")).toBe("/home/user/.local/bin/plannotator")
    expect(detector.detect("plannotator")).toBe("/home/user/.local/bin/plannotator")
    expect(detector.detect("missing-bin")).toBe(false)
    expect(detector.detect("missing-bin")).toBe(false)
    expect(probed).toEqual(["plannotator", "missing-bin"])
  })

  test("supports explicit executable path check when given a path with separator", () => {
    const checked: string[] = []
    const detected = detectPlannotator("/opt/tools/plannotator", {
      which: (cmd) => {
        checked.push(cmd)
        return cmd === "/opt/tools/plannotator" ? cmd : null
      },
    })

    expect(detected).toBe("/opt/tools/plannotator")
    expect(checked).toEqual(["/opt/tools/plannotator"])
  })
})

describe("reviewWithPlannotator", () => {
  test("exports temp file preserving basename, sends prompt on feedbackMode='prompt', and cleans up temp dir", async () => {
    const fake = createFakeContext({ sessionID: "ses_active" })
    const art = artifact({ id: "art_plan", title: "Implementation Plan", entry: "docs/implementation_plan.md" })
    let seenArgs: readonly string[] = []
    let seenContent = ""
    let seenTempDir = ""

    await reviewWithPlannotator(
      {
        artifact: art,
        entryPath: "docs/implementation_plan.md",
        content: "# Plan\n\nStep 1",
        command: "/usr/local/bin/plannotator",
        sessionID: "ses_active",
        feedbackMode: "prompt",
        client: fake.context.client,
        toast: fake.context.ui.toast,
      },
      {
        tempRoot: testTempRoot,
        runCommand: async ({ command, args }) => {
          expect(command).toBe("/usr/local/bin/plannotator")
          seenArgs = args
          const tmpFile = args[1]!
          seenTempDir = path.dirname(tmpFile)
          seenContent = fs.readFileSync(tmpFile, "utf8")
          return {
            exitCode: 0,
            stdout: JSON.stringify({ decision: "annotated", feedback: "Line 3: clarify rollback" }),
            stderr: "",
          }
        },
      },
    )

    expect(seenArgs[0]).toBe("annotate")
    expect(path.basename(seenArgs[1]!)).toBe("implementation_plan.md")
    expect(seenArgs.slice(2)).toEqual(["--gate", "--json"])
    expect(seenContent).toBe("# Plan\n\nStep 1")
    expect(fs.existsSync(seenTempDir)).toBe(false)
    expect(fake.prompts).toEqual([
      {
        sessionID: "ses_active",
        text: 'Review feedback for artifact "Implementation Plan" (docs/implementation_plan.md):\n\nLine 3: clarify rollback',
      },
    ])
    expect(fake.toasts).toEqual([{ message: "Sent review feedback to session", variant: "info" }])
  })

  test("copies formatted feedback to clipboard when feedbackMode='clipboard'", async () => {
    const fake = createFakeContext({ sessionID: "ses_active" })
    const art = artifact({ id: "art_spec", title: "API Spec", entry: "spec.md" })
    const copied: string[] = []

    await reviewWithPlannotator(
      {
        artifact: art,
        entryPath: "spec.md",
        content: "# Spec",
        command: "plannotator",
        sessionID: "ses_active",
        feedbackMode: "clipboard",
        client: fake.context.client,
        toast: fake.context.ui.toast,
      },
      {
        tempRoot: testTempRoot,
        copyToClipboard: async (text) => {
          copied.push(text)
        },
        runCommand: async () => ({
          exitCode: 0,
          stdout: JSON.stringify({ decision: "annotated", feedback: "Add auth section" }),
          stderr: "",
        }),
      },
    )

    expect(fake.prompts).toHaveLength(0)
    expect(copied).toEqual(['Review feedback for artifact "API Spec" (spec.md):\n\nAdd auth section'])
    expect(fake.toasts).toEqual([{ message: "Copied review feedback to clipboard", variant: "info" }])
  })

  test("toasts Approved without prompting on commentless approval", async () => {
    const fake = createFakeContext({ sessionID: "ses_active" })
    const art = artifact({ id: "art_ok", title: "Release Notes", entry: "release.md" })

    await reviewWithPlannotator(
      {
        artifact: art,
        entryPath: "release.md",
        content: "All good",
        command: "plannotator",
        sessionID: "ses_active",
        feedbackMode: "prompt",
        client: fake.context.client,
        toast: fake.context.ui.toast,
      },
      {
        tempRoot: testTempRoot,
        runCommand: async () => ({
          exitCode: 0,
          stdout: JSON.stringify({ decision: "approved" }),
          stderr: "",
        }),
      },
    )

    expect(fake.prompts).toHaveLength(0)
    expect(fake.toasts).toEqual([{ message: "Approved Release Notes", variant: "info" }])
  })

  test("treats nothingToSend: true as no feedback even when placeholder feedback text is present", async () => {
    const fake = createFakeContext({ sessionID: "ses_active" })
    const art = artifact({ id: "art_noop", title: "Spec", entry: "spec.md" })

    await reviewWithPlannotator(
      {
        artifact: art,
        entryPath: "spec.md",
        content: "# Spec",
        command: "plannotator",
        sessionID: "ses_active",
        feedbackMode: "prompt",
        client: fake.context.client,
        toast: fake.context.ui.toast,
      },
      {
        tempRoot: testTempRoot,
        runCommand: async () => ({
          exitCode: 0,
          stdout: JSON.stringify({
            decision: "approved",
            feedback: "User reviewed the document and has no feedback.",
            nothingToSend: true,
          }),
          stderr: "",
        }),
      },
    )
    expect(fake.prompts).toHaveLength(0)
    expect(fake.toasts).toEqual([{ message: "Approved Spec", variant: "info" }])

    await reviewWithPlannotator(
      {
        artifact: art,
        entryPath: "spec.md",
        content: "# Spec",
        command: "plannotator",
        sessionID: "ses_active",
        feedbackMode: "prompt",
        client: fake.context.client,
        toast: fake.context.ui.toast,
      },
      {
        tempRoot: testTempRoot,
        runCommand: async () => ({
          exitCode: 0,
          stdout: JSON.stringify({
            decision: "annotated",
            feedback: "User reviewed the document and has no feedback.",
            nothingToSend: true,
          }),
          stderr: "",
        }),
      },
    )
    expect(fake.prompts).toHaveLength(0)
    expect(fake.toasts).toHaveLength(1)
  })

  test("ignores dismissed cancel without error toast and still cleans up temp dir on spawn error", async () => {
    const fake = createFakeContext({ sessionID: "ses_active" })
    const art = artifact({ id: "art_cancel", title: "Draft", entry: "draft.md" })

    await reviewWithPlannotator(
      {
        artifact: art,
        entryPath: "draft.md",
        content: "Draft",
        command: "plannotator",
        sessionID: "ses_active",
        feedbackMode: "prompt",
        client: fake.context.client,
        toast: fake.context.ui.toast,
      },
      {
        tempRoot: testTempRoot,
        runCommand: async () => ({
          exitCode: 0,
          stdout: JSON.stringify({ decision: "dismissed" }),
          stderr: "",
        }),
      },
    )
    expect(fake.prompts).toHaveLength(0)
    expect(fake.toasts).toHaveLength(0)

    let failedTempDir = ""
    await reviewWithPlannotator(
      {
        artifact: art,
        entryPath: "draft.md",
        content: "Draft",
        command: "plannotator",
        sessionID: "ses_active",
        feedbackMode: "prompt",
        client: fake.context.client,
        toast: fake.context.ui.toast,
      },
      {
        tempRoot: testTempRoot,
        runCommand: async ({ args }) => {
          failedTempDir = path.dirname(args[1]!)
          return { exitCode: 2, stdout: "", stderr: "startup error" }
        },
      },
    )
    expect(fs.existsSync(failedTempDir)).toBe(false)
    expect(fake.toasts[0]?.variant).toBe("error")
  })

  test("guards against double-launch on the same artifact entry while review is in flight", async () => {
    const fake = createFakeContext({ sessionID: "ses_active" })
    const art = artifact({ id: "art_dup", title: "Spec", entry: "spec.md" })
    const inFlight = new Set<string>()
    let resolveStarted!: () => void
    const started = new Promise<void>((resolve) => {
      resolveStarted = resolve
    })
    let resolveRun!: (result: { exitCode: number; stdout: string; stderr: string }) => void
    let launchCount = 0

    const deps = {
      tempRoot: testTempRoot,
      runCommand: () => {
        launchCount++
        resolveStarted()
        return new Promise<{ exitCode: number; stdout: string; stderr: string }>((resolve) => {
          resolveRun = resolve
        })
      },
    }

    const first = reviewWithPlannotator(
      {
        artifact: art,
        entryPath: "spec.md",
        content: "Spec",
        command: "plannotator",
        sessionID: "ses_active",
        feedbackMode: "prompt",
        client: fake.context.client,
        toast: fake.context.ui.toast,
        inFlight,
      },
      deps,
    )
    await started

    // Second launch while first is running should be ignored cleanly
    await reviewWithPlannotator(
      {
        artifact: art,
        entryPath: "spec.md",
        content: "Spec",
        command: "plannotator",
        sessionID: "ses_active",
        feedbackMode: "prompt",
        client: fake.context.client,
        toast: fake.context.ui.toast,
        inFlight,
      },
      deps,
    )
    expect(launchCount).toBe(1)
    expect(fake.toasts[0]?.variant).toBe("info")

    resolveRun({ exitCode: 0, stdout: JSON.stringify({ decision: "approved" }), stderr: "" })
    await first
    expect(inFlight.size).toBe(0)
  })

  test("streams stderr readiness URL to onStatus via defaultRunCommand and clears on finish", async () => {
    const fake = createFakeContext({ sessionID: "ses_active" })
    const art = artifact({ id: "art_stream", title: "Live Plan", entry: "plan.md" })
    const statuses: Array<string | undefined> = []

    const fakeScript = path.join(testTempRoot, "fake-plannotator-stream.sh")
    fs.writeFileSync(
      fakeScript,
      [
        "#!/bin/sh",
        'printf "  Plannotator session ready: http://127.0.0.1:45678\\n" >&2',
        "sleep 0.03",
        'printf \'{"decision":"approved"}\\n\'',
      ].join("\n"),
      { mode: 0o755 },
    )

    await reviewWithPlannotator(
      {
        artifact: art,
        entryPath: "plan.md",
        content: "# Plan",
        command: fakeScript,
        sessionID: "ses_active",
        feedbackMode: "prompt",
        client: fake.context.client,
        toast: fake.context.ui.toast,
        onStatus: (s) => statuses.push(s),
      },
      { tempRoot: testTempRoot },
    )

    expect(statuses).toEqual([
      "Starting plannotator…",
      "Plannotator ready · http://127.0.0.1:45678",
      undefined,
    ])
    expect(fake.toasts).toEqual([{ message: "Approved Live Plan", variant: "info" }])
  })
})

describe("openInBrowser", () => {
  test("resolves relative artifact url against client.baseUrl and passes http(s) URL to opener", async () => {
    const fake = createFakeContext({ baseUrl: "http://127.0.0.1:4096" })
    const opened: string[] = []

    await openInBrowser(
      {
        url: "/api/experimental/artifacts/art_1/view/index.html",
        client: fake.context.client,
        toast: fake.context.ui.toast,
      },
      {
        openUrl: async (url) => {
          opened.push(url)
        },
      },
    )

    expect(opened).toEqual(["http://127.0.0.1:4096/api/experimental/artifacts/art_1/view/index.html"])
    expect(fake.toasts).toHaveLength(0)
  })

  test("rejects non-http/https schemes and toasts on opener failure", async () => {
    const fake = createFakeContext({ baseUrl: "http://127.0.0.1:4096" })
    const opened: string[] = []

    await openInBrowser(
      {
        url: "file:///etc/passwd",
        client: fake.context.client,
        toast: fake.context.ui.toast,
      },
      {
        openUrl: async (url) => {
          opened.push(url)
        },
      },
    )
    expect(opened).toHaveLength(0)
    expect(fake.toasts[0]?.variant).toBe("error")

    await openInBrowser(
      {
        url: "https://example.com/report.html",
        client: fake.context.client,
        toast: fake.context.ui.toast,
      },
      {
        openUrl: async () => {
          throw new Error("xdg-open missing")
        },
      },
    )
    expect(fake.toasts[1]?.variant).toBe("error")
    expect(fake.toasts[1]?.message).toContain("xdg-open missing")
  })
})

describe("openInEditor", () => {
  test("suspends renderer, writes temp file with preserved basename, resumes renderer, and cleans up", async () => {
    const fake = createFakeContext()
    const events: string[] = []
    let seenTempDir = ""
    let seenContent = ""

    await openInEditor(
      {
        entryPath: "src/example.ts",
        content: "export const x = 1\n",
        renderer: {
          async suspend() {
            events.push("suspend")
            await fake.context.renderer?.suspend?.()
          },
          async resume() {
            events.push("resume")
            await fake.context.renderer?.resume?.()
          },
        },
        toast: fake.context.ui.toast,
      },
      {
        tempRoot: testTempRoot,
        env: { EDITOR: "nvim -R" },
        runCommand: async ({ command, args, stdio }) => {
          events.push("spawn")
          expect(command).toBe("nvim")
          expect(args[0]).toBe("-R")
          expect(path.basename(args[1]!)).toBe("example.ts")
          expect(stdio).toBe("inherit")
          seenTempDir = path.dirname(args[1]!)
          seenContent = fs.readFileSync(args[1]!, "utf8")
          return { exitCode: 0, stdout: "", stderr: "" }
        },
      },
    )

    expect(events).toEqual(["suspend", "spawn", "resume"])
    expect(fake.calls.suspend).toBe(1)
    expect(fake.calls.resume).toBe(1)
    expect(seenContent).toBe("export const x = 1\n")
    expect(fs.existsSync(seenTempDir)).toBe(false)
    expect(fake.toasts).toHaveLength(0)
  })

  test("resumes renderer and cleans up temp dir even on editor error, and warns when $EDITOR is unset", async () => {
    const fake = createFakeContext()
    let seenTempDir = ""

    await openInEditor(
      {
        entryPath: "notes.md",
        content: "hello",
        renderer: fake.context.renderer,
        toast: fake.context.ui.toast,
      },
      {
        tempRoot: testTempRoot,
        env: {},
      },
    )
    expect(fake.calls.suspend).toBe(0)
    expect(fake.toasts[0]?.variant).toBe("warning")

    await openInEditor(
      {
        entryPath: "notes.md",
        content: "hello",
        renderer: fake.context.renderer,
        toast: fake.context.ui.toast,
      },
      {
        tempRoot: testTempRoot,
        env: { VISUAL: "vi" },
        runCommand: async ({ args }) => {
          seenTempDir = path.dirname(args[0]!)
          return { exitCode: 1, stdout: "", stderr: "" }
        },
      },
    )
    expect(fake.calls.suspend).toBe(1)
    expect(fake.calls.resume).toBe(1)
    expect(fs.existsSync(seenTempDir)).toBe(false)
    expect(fake.toasts[1]?.variant).toBe("error")
  })

  test("preserves quoted binary paths and quoted flag arguments in $VISUAL/$EDITOR", async () => {
    const fake = createFakeContext()
    let seenCommand = ""
    let seenArgs: readonly string[] = []

    await openInEditor(
      {
        entryPath: "notes.md",
        content: "hello",
        renderer: fake.context.renderer,
        toast: fake.context.ui.toast,
      },
      {
        tempRoot: testTempRoot,
        env: { EDITOR: '"/Applications/My Editor/code" --wait -c \'set ro\'' },
        runCommand: async ({ command, args }) => {
          seenCommand = command
          seenArgs = args
          return { exitCode: 0, stdout: "", stderr: "" }
        },
      },
    )

    expect(seenCommand).toBe("/Applications/My Editor/code")
    expect(seenArgs.slice(0, 3)).toEqual(["--wait", "-c", "set ro"])
    expect(path.basename(seenArgs[3]!)).toBe("notes.md")
  })
})

describe("ViewerPanel external reviewer wiring (Plugin.Context seam)", () => {
  test("shows o plannotator hint when detected, routes o/b/e keys, and blocks o/e on binary entries", async () => {
    const mdArt = artifact({
      id: "art_plan",
      sessionID: "ses_review",
      title: "Implementation Plan",
      entry: "plan.md",
      url: "/api/experimental/artifacts/art_plan/view/plan.md",
      time: { created: 10, updated: 200 },
    })
    const binArt = artifact({
      id: "art_img",
      sessionID: "ses_review",
      title: "Diagram",
      entry: "diagram.png",
      url: "/api/experimental/artifacts/art_img/view/diagram.png",
      time: { created: 10, updated: 100 },
    })

    const fake = createFakeContext({
      sessionID: "ses_review",
      baseUrl: "http://127.0.0.1:4321",
      artifacts: [mdArt, binArt],
      contents: {
        art_plan: { info: mdArt, files: { "plan.md": "# Plan\n\nBody" } },
        art_img: { info: binArt, files: {}, omitted: { "diagram.png": 512 } },
      },
    })

    const openedUrls: string[] = []
    const spawned: Array<{ command: string; args: readonly string[] }> = []

    const cleanup = await plugin.setup(fake.context, {
      tempRoot: testTempRoot,
      env: { EDITOR: "nano" },
      which: () => "/usr/local/bin/plannotator",
      openUrl: async (url) => {
        openedUrls.push(url)
      },
      runCommand: async ({ command, args }) => {
        spawned.push({ command, args })
        if (command === "/usr/local/bin/plannotator") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ decision: "annotated", feedback: "Tighten step 2" }),
            stderr: "",
          }
        }
        return { exitCode: 0, stdout: "", stderr: "" }
      },
    })

    const view = await mountViewerHost(fake)
    const openCmd = fake.getCommands().find((c) => c.id === "artifacts.open")!
    await openCmd.run("")
    const frame = await waitForRendered(view, (f) => f.includes("Implementation Plan") && f.includes("o plannotator"))
    expect(frame).toContain("e editor")
    expect(frame).toContain("b browser")

    // Pressing o runs plannotator and sends Review Feedback to panel.sessionID
    await fake.triggerKey("o")
    await waitForCondition(() => fake.prompts.length === 1)
    expect(fake.prompts[0]).toEqual({
      sessionID: "ses_review",
      text: 'Review feedback for artifact "Implementation Plan" (plan.md):\n\nTighten step 2',
    })

    // Pressing b opens resolved url in browser
    await fake.triggerKey("b")
    await waitForCondition(() => openedUrls.length === 1)
    expect(openedUrls[0]).toBe("http://127.0.0.1:4321/api/experimental/artifacts/art_plan/view/plan.md")

    // Pressing e launches $EDITOR with suspend/resume
    await fake.triggerKey("e")
    await waitForCondition(() => fake.calls.resume === 1)
    expect(spawned.some((s) => s.command === "nano" && path.basename(s.args[0]!) === "plan.md")).toBe(true)

    // When panel is unfocused, o/b/e do not fire
    fake.setPanelFocused(false)
    const countBeforeBlur = spawned.length
    await fake.triggerKey("o")
    await fake.triggerKey("b")
    await fake.triggerKey("e")
    await Bun.sleep(20)
    expect(spawned.length).toBe(countBeforeBlur)
    expect(openedUrls.length).toBe(1)
    fake.setPanelFocused(true)

    // Switch to binary entry -> o and e toast and do not spawn; b still opens browser
    await fake.triggerKey("tab")
    await fake.triggerKey("down")
    await waitForRendered(view, (f) => f.includes("diagram.png"))
    const spawnsBeforeBin = spawned.length
    await fake.triggerKey("o")
    await fake.triggerKey("e")
    await view.renderOnce()
    expect(spawned.length).toBe(spawnsBeforeBin)
    expect(fake.toasts.some((t) => t.message.includes("text and Markdown Artifact Entries"))).toBe(true)
    expect(fake.toasts.some((t) => t.message.includes("$EDITOR") && t.message.includes("Artifact Entries"))).toBe(true)

    await fake.triggerKey("b")
    await waitForCondition(() => openedUrls.length === 2)
    expect(openedUrls[1]).toBe("http://127.0.0.1:4321/api/experimental/artifacts/art_img/view/diagram.png")

    await view.dispose()
    await cleanup?.()
  })

  test("hides o plannotator hint when unavailable or disabled and respects feedbackMode='clipboard'", async () => {
    const makePlan = (sessionID: string) =>
      artifact({
        id: "art_plan",
        sessionID,
        title: "Plan",
        entry: "plan.md",
        time: { created: 10, updated: 200 },
      })

    // Case 1: plannotator disabled via options.plannotator === false
    const art1 = makePlan("ses_1")
    const fakeDisabled = createFakeContext({
      options: { plannotator: false },
      sessionID: "ses_1",
      artifacts: [art1],
      contents: { art_plan: { info: art1, files: { "plan.md": "# Hi" } } },
    })
    let whichCalled = 0
    const cleanup1 = await plugin.setup(fakeDisabled.context, {
      which: () => {
        whichCalled++
        return "/usr/bin/plannotator"
      },
    })
    const view1 = await mountViewerHost(fakeDisabled)
    await fakeDisabled.getCommands().find((c) => c.id === "artifacts.open")!.run("")
    const frame1 = await waitForRendered(view1, (f) => f.includes("e editor"))
    expect(frame1).not.toContain("o plannotator")
    expect(whichCalled).toBe(0)

    await fakeDisabled.triggerKey("o")
    await view1.renderOnce()
    expect(fakeDisabled.toasts.at(-1)?.message).toContain("disabled")

    await view1.dispose()
    await cleanup1?.()

    // Case 2: plannotator missing on PATH -> hint hidden, pressing o toasts
    const art2 = makePlan("ses_2")
    const fakeMissing = createFakeContext({
      sessionID: "ses_2",
      artifacts: [art2],
      contents: { art_plan: { info: art2, files: { "plan.md": "# Hi" } } },
    })
    const cleanup2 = await plugin.setup(fakeMissing.context, { which: () => null })
    const view2 = await mountViewerHost(fakeMissing)
    await fakeMissing.getCommands().find((c) => c.id === "artifacts.open")!.run("")
    const frame2 = await waitForRendered(view2, (f) => f.includes("e editor"))
    expect(frame2).not.toContain("o plannotator")

    await fakeMissing.triggerKey("o")
    await view2.renderOnce()
    expect(fakeMissing.toasts.at(-1)?.message).toContain("not found")

    await view2.dispose()
    await cleanup2?.()

    // Case 3: options.feedbackMode === "clipboard" routes feedback to clipboard instead of session.prompt
    const copied: string[] = []
    const art3 = makePlan("ses_3")
    const fakeClip = createFakeContext({
      options: { feedbackMode: "clipboard" },
      sessionID: "ses_3",
      artifacts: [art3],
      contents: { art_plan: { info: art3, files: { "plan.md": "# Hi" } } },
    })
    const cleanup3 = await plugin.setup(fakeClip.context, {
      tempRoot: testTempRoot,
      which: () => "/usr/bin/plannotator",
      copyToClipboard: async (text) => {
        copied.push(text)
      },
      runCommand: async () => ({
        exitCode: 0,
        stdout: JSON.stringify({ decision: "annotated", feedback: "Copy me" }),
        stderr: "",
      }),
    })
    const view3 = await mountViewerHost(fakeClip)
    await fakeClip.getCommands().find((c) => c.id === "artifacts.open")!.run("")
    await waitForRendered(view3, (f) => f.includes("o plannotator"))
    await fakeClip.triggerKey("o")
    await waitForCondition(() => copied.length === 1)
    expect(fakeClip.prompts).toHaveLength(0)
    expect(copied[0]).toContain("Copy me")

    await view3.dispose()
    await cleanup3?.()
  })

  test("displays live plannotator status on the bottom status line alongside shortcut hints", async () => {
    const art = artifact({
      id: "art_live",
      sessionID: "ses_live",
      title: "Architecture Plan",
      entry: "plan.md",
      time: { created: 10, updated: 200 },
    })
    const fake = createFakeContext({
      sessionID: "ses_live",
      artifacts: [art],
      contents: { art_live: { info: art, files: { "plan.md": "# Plan\n\nBody" } } },
    })

    let emitStderrLine: ((line: string) => void) | undefined
    let resolveRun!: (result: { exitCode: number; stdout: string; stderr: string }) => void
    let resolveStarted!: () => void
    const started = new Promise<void>((resolve) => {
      resolveStarted = resolve
    })

    const cleanup = await plugin.setup(fake.context, {
      tempRoot: testTempRoot,
      which: () => "/usr/local/bin/plannotator",
      runCommand: ({ onStderrLine }) => {
        emitStderrLine = onStderrLine
        resolveStarted()
        return new Promise((resolve) => {
          resolveRun = resolve
        })
      },
    })

    const view = await mountViewerHost(fake, { width: 110, height: 20 })
    const openCmd = fake.getCommands().find((c) => c.id === "artifacts.open")!
    await openCmd.run("")
    const expectedVersion = `v${pkg.version}`
    const idleFrame = await waitForRendered(view, (f) => f.includes("Architecture Plan"))
    expect(idleFrame.trimEnd().split("\n").at(-1)).toContain(expectedVersion)

    await fake.triggerKey("o")
    await started

    const startingFrame = await waitForRendered(view, (f) => f.includes("Starting plannotator…"))
    const startingFooter = startingFrame.trimEnd().split("\n").at(-1)!
    expect(startingFooter).toContain("Starting plannotator…")
    expect(startingFooter).not.toContain(expectedVersion)
    expect(startingFooter).toContain("o plannotator")

    emitStderrLine?.("  Plannotator session ready: http://127.0.0.1:51234")
    const readyFrame = await waitForRendered(view, (f) => f.includes("Plannotator ready · http://127.0.0.1:51234"))
    const readyFooter = readyFrame.trimEnd().split("\n").at(-1)!
    expect(readyFooter).toContain("Plannotator ready · http://127.0.0.1:51234")
    expect(readyFooter).not.toContain(expectedVersion)
    expect(readyFooter).toContain("o plannotator")

    // Closing and reopening panel while plannotator is running preserves the live status
    await fake.triggerKey("escape")
    await view.waitFor(() => fake.panelInput() === undefined)
    await openCmd.run("")
    const reopenedFrame = await waitForRendered(view, (f) => f.includes("Plannotator ready · http://127.0.0.1:51234"))
    expect(reopenedFrame.trimEnd().split("\n").at(-1)).toContain("Plannotator ready · http://127.0.0.1:51234")

    resolveRun({ exitCode: 0, stdout: JSON.stringify({ decision: "approved" }), stderr: "" })
    const doneFrame = await waitForRendered(view, (f) => !f.includes("Plannotator ready"))
    const doneFooter = doneFrame.trimEnd().split("\n").at(-1)!
    expect(doneFooter).toContain(expectedVersion)
    expect(doneFooter).toContain("Esc/q close")

    await view.dispose()
    await cleanup?.()
  })
})
