import { describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { parseOptions } from "../src/options.ts"
import { createArtifactStore } from "../src/store.ts"
import { buildArtifactTree, findArtifact, providerLabel } from "../src/tree.ts"
import plugin, { PLUGIN_ID } from "../src/plugin.tsx"
import serverPlugin, { PLUGIN_ID as SERVER_PLUGIN_ID } from "../src/server.ts"
import type { ArtifactContent, ArtifactInfo } from "../src/types.ts"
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

describe("parseOptions", () => {
  test("returns defaults when options are missing or invalid", () => {
    expect(parseOptions(undefined)).toEqual({
      sidebar: true,
      feedbackMode: "prompt",
      plannotator: "plannotator",
      slash: "artifact",
    })

    expect(
      parseOptions({
        sidebar: "yes",
        feedbackMode: "email",
        plannotator: 123,
        slash: "   ",
      }),
    ).toEqual({
      sidebar: true,
      feedbackMode: "prompt",
      plannotator: "plannotator",
      slash: "artifact",
    })
  })

  test("accepts valid custom options and strips leading slash", () => {
    expect(
      parseOptions({
        sidebar: false,
        feedbackMode: "clipboard",
        plannotator: "/usr/local/bin/plannotator",
        slash: "/art",
      }),
    ).toEqual({
      sidebar: false,
      feedbackMode: "clipboard",
      plannotator: "/usr/local/bin/plannotator",
      slash: "art",
    })

    expect(parseOptions({ plannotator: false }).plannotator).toBe(false)
  })
})

describe("buildArtifactTree", () => {
  test("hides group header when only one provider exists and sorts newest first", () => {
    const tree = buildArtifactTree([
      artifact({ id: "art_old", title: "Old Plan", time: { created: 100, updated: 100 } }),
      artifact({ id: "art_new", title: "New Plan", time: { created: 200, updated: 300 } }),
    ])

    expect(tree.showGroupHeaders).toBe(false)
    expect(tree.totalCount).toBe(2)
    expect(tree.groups).toHaveLength(1)
    expect(tree.groups[0]!.label).toBe("Artifacts")
    expect(tree.groups[0]!.artifacts.map((a) => a.artifact.id)).toEqual(["art_new", "art_old"])
    expect(tree.groups[0]!.artifacts[0]!.isMultiFile).toBe(false)
  })

  test("shows group headers for multiple providers and expands multi-file entries", () => {
    expect(providerLabel("agy-brain")).toBe("Artifacts")
    expect(providerLabel("agy-scratch")).toBe("Scratch")
    expect(providerLabel("static")).toBe("Static")

    const bundle = artifact({
      id: "art_html",
      provider: "static",
      title: "Report Bundle",
      entry: "index.html",
      time: { created: 100, updated: 500 },
    })
    const scratch = artifact({
      id: "art_scr",
      provider: "agy-scratch",
      title: "Scratch Notes",
      entry: "scratch/notes.md",
      time: { created: 100, updated: 400 },
    })

    const contents = new Map<string, ArtifactContent>([
      [
        "art_html",
        {
          info: bundle,
          files: {
            "styles.css": "body {}",
            "index.html": "<h1>Hello</h1>",
            "app.js": "console.log(1)",
          },
        },
      ],
    ])

    const tree = buildArtifactTree([scratch, bundle], contents)
    expect(tree.showGroupHeaders).toBe(true)
    expect(tree.groups.map((g) => g.label)).toEqual(["Static", "Scratch"])
    const htmlNode = tree.groups[0]!.artifacts[0]!
    expect(htmlNode.isMultiFile).toBe(true)
    expect(htmlNode.entries.map((e) => [e.path, e.isEntry])).toEqual([
      ["index.html", true],
      ["app.js", false],
      ["styles.css", false],
    ])
  })
})

describe("findArtifact", () => {
  const list = [
    artifact({ id: "art_1", title: "Alpha Design", entry: "alpha.md", time: { created: 1, updated: 100 } }),
    artifact({ id: "art_2", title: "Implementation Plan", entry: "implementation_plan.md", time: { created: 1, updated: 300 } }),
    artifact({ id: "art_3", title: "Plan Review", entry: "notes/plan.md", time: { created: 1, updated: 200 } }),
  ]

  test("returns latest artifact on empty query and prefers exact over prefix over substring", () => {
    expect(findArtifact(list, "")?.id).toBe("art_2")
    expect(findArtifact(list, "   ")?.id).toBe("art_2")
    expect(findArtifact([], "plan")).toBeUndefined()

    expect(findArtifact(list, "plan.md")?.id).toBe("art_3")
    expect(findArtifact(list, "Plan")?.id).toBe("art_3")
    expect(findArtifact(list, "implementation")?.id).toBe("art_2")
    expect(findArtifact(list, "Design")?.id).toBe("art_1")
    expect(findArtifact(list, "nonexistent")).toBeUndefined()
  })
})

describe("createArtifactStore", () => {
  test("resolves subagent child sessions to root and switches between current and all scope", async () => {
    const fake = createFakeContext({
      sessionID: "ses_child",
      sessionRoots: { ses_child: "ses_root" },
      artifacts: [
        artifact({ id: "art_root", sessionID: "ses_root", title: "Root Plan", time: { created: 1, updated: 200 } }),
        artifact({ id: "art_other", sessionID: "ses_other", title: "Other Plan", time: { created: 1, updated: 300 } }),
      ],
    })

    const dispose = createRoot((d) => {
      const store = createArtifactStore(fake.context)
      return { store, dispose: d }
    })

    await dispose.store.refresh({ sessionID: "ses_child" })
    expect(fake.calls.list.at(-1)).toEqual({ sessionID: "ses_root", provider: undefined })
    expect(dispose.store.artifacts().map((a) => a.id)).toEqual(["art_root"])

    await dispose.store.setScope("all")
    expect(fake.calls.list.at(-1)).toEqual({ sessionID: undefined, provider: undefined })
    expect(dispose.store.artifacts().map((a) => a.id)).toEqual(["art_other", "art_root"])

    dispose.store.dispose()
    dispose.dispose()
  })

  test("invalidates cached content and refreshes list on artifact.updated SSE", async () => {
    const a1 = artifact({ id: "art_1", title: "Draft 1", time: { created: 1, updated: 100 } })
    const fake = createFakeContext({
      sessionID: "ses_root",
      artifacts: [a1],
      contents: {
        art_1: { info: a1, files: { "art_1.md": "v1" } },
      },
    })

    let store!: ReturnType<typeof createArtifactStore>
    const stopRoot = createRoot((d) => {
      store = createArtifactStore(fake.context)
      return d
    })

    await store.refresh({ sessionID: "ses_root" })
    const v1 = await store.loadContent("art_1")
    expect(v1?.files["art_1.md"]).toBe("v1")

    // Cached read does not hit client.get again unless invalidated
    await store.loadContent("art_1")
    expect(fake.calls.get).toEqual(["art_1"])

    const a2 = artifact({ id: "art_2", title: "New Artifact", time: { created: 2, updated: 200 } })
    fake.setArtifacts([a1, a2])
    fake.setContent("art_1", { info: a1, files: { "art_1.md": "v2" } })

    fake.emitEvent("artifact.updated")
    await Promise.resolve()
    await Promise.resolve()

    expect(store.artifacts().map((a) => a.id)).toEqual(["art_2", "art_1"])
    const v2 = await store.loadContent("art_1")
    expect(v2?.files["art_1.md"]).toBe("v2")

    store.dispose()
    stopRoot()
  })

  test("invalidates and refreshes when artifact_create/update/delete tools succeed without artifact.updated SSE", async () => {
    const a1 = artifact({ id: "art_1", title: "Initial", time: { created: 1, updated: 100 } })
    const fake = createFakeContext({
      sessionID: "ses_root",
      artifacts: [a1],
      contents: {
        art_1: { info: a1, files: { "art_1.md": "v1" } },
      },
    })

    let store!: ReturnType<typeof createArtifactStore>
    const stopRoot = createRoot((d) => {
      store = createArtifactStore(fake.context)
      return d
    })

    await store.refresh({ sessionID: "ses_root" })
    await store.loadContent("art_1")
    const listCallsBefore = fake.calls.list.length

    // Unrelated tools and read-only artifact_read should not trigger a refresh
    fake.emitEvent("session.tool.input.started", {
      type: "session.tool.input.started",
      data: { sessionID: "ses_root", assistantMessageID: "msg_1", id: "call_bash", name: "bash" },
    })
    fake.emitEvent("session.tool.success", {
      type: "session.tool.success",
      data: { sessionID: "ses_root", assistantMessageID: "msg_1", id: "call_bash", executed: true },
    })
    fake.emitEvent("session.tool.input.started", {
      type: "session.tool.input.started",
      data: { sessionID: "ses_root", assistantMessageID: "msg_1", id: "call_read", name: "opencode_artifact_read" },
    })
    fake.emitEvent("session.tool.success", {
      type: "session.tool.success",
      data: { sessionID: "ses_root", assistantMessageID: "msg_1", id: "call_read", executed: true },
    })
    // Failed artifact_create should not trigger a refresh
    fake.emitEvent("session.tool.input.started", {
      type: "session.tool.input.started",
      data: { sessionID: "ses_root", assistantMessageID: "msg_1", id: "call_fail", name: "opencode_artifact_create" },
    })
    fake.emitEvent("session.tool.failed", {
      type: "session.tool.failed",
      data: { sessionID: "ses_root", assistantMessageID: "msg_1", id: "call_fail", executed: true },
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(fake.calls.list.length).toBe(listCallsBefore)

    // Successful opencode_artifact_create invalidates cached content and refreshes list
    const a2 = artifact({ id: "art_2", title: "Created", time: { created: 2, updated: 200 } })
    fake.setArtifacts([a1, a2])
    fake.setContent("art_1", { info: a1, files: { "art_1.md": "v2" } })

    fake.emitEvent("session.tool.input.started", {
      type: "session.tool.input.started",
      data: { sessionID: "ses_root", assistantMessageID: "msg_2", id: "call_create", name: "opencode_artifact_create" },
    })
    fake.emitEvent("session.tool.success", {
      type: "session.tool.success",
      data: { sessionID: "ses_root", assistantMessageID: "msg_2", id: "call_create", executed: true },
    })
    await Promise.resolve()
    await Promise.resolve()

    expect(store.artifacts().map((a) => a.id)).toEqual(["art_2", "art_1"])
    expect((await store.loadContent("art_1"))?.files["art_1.md"]).toBe("v2")

    // Also handles unnamespaced artifact_update and dot-namespaced opencode.artifact_delete
    const a3 = artifact({ id: "art_3", title: "Updated", time: { created: 3, updated: 300 } })
    fake.setArtifacts([a3])
    fake.emitEvent("session.tool.input.started", {
      type: "session.tool.input.started",
      data: { sessionID: "ses_root", assistantMessageID: "msg_3", id: "call_upd", name: "artifact_update" },
    })
    fake.emitEvent("session.tool.success", {
      type: "session.tool.success",
      data: { sessionID: "ses_root", assistantMessageID: "msg_3", id: "call_upd", executed: true },
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(store.artifacts().map((a) => a.id)).toEqual(["art_3"])

    fake.setArtifacts([])
    fake.emitEvent("session.tool.input.started", {
      type: "session.tool.input.started",
      data: { sessionID: "ses_root", assistantMessageID: "msg_4", id: "call_del", name: "opencode.artifact_delete" },
    })
    fake.emitEvent("session.tool.success", {
      type: "session.tool.success",
      data: { sessionID: "ses_root", assistantMessageID: "msg_4", id: "call_del", executed: true },
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(store.artifacts()).toEqual([])

    store.dispose()
    stopRoot()
  })

  test("does not fetch project-wide artifacts in current scope when active session is empty", async () => {
    const fake = createFakeContext({
      artifacts: [artifact({ id: "art_other", sessionID: "ses_other" })],
    })

    let store!: ReturnType<typeof createArtifactStore>
    const stopRoot = createRoot((d) => {
      store = createArtifactStore(fake.context)
      return d
    })

    fake.emitEvent("artifact.updated")
    await Promise.resolve()
    await Promise.resolve()

    expect(fake.calls.list).toHaveLength(0)
    expect(store.artifacts()).toEqual([])

    store.dispose()
    stopRoot()
  })

  test("plugin setup wires store and returns cleanup", async () => {
    expect(PLUGIN_ID).toBe("opencode-artifact-viewer")
    expect(SERVER_PLUGIN_ID).toBe("opencode-artifact-viewer")
    const fake = createFakeContext({ options: { slash: "art", sidebar: false } })
    const cleanup = await plugin.setup(fake.context)
    expect(typeof cleanup).toBe("function")
    await cleanup?.()
  })
})
