/** @jsxImportSource @opentui/solid */
import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core"
import { createEffect, createMemo, createSignal, Show } from "solid-js"
import { ContentView, isMarkdownEntry } from "./content-view.tsx"
import type { ArtifactSelection } from "./state.ts"
import type { ArtifactStore } from "./store.ts"
import { panelThemeColors } from "./theme.ts"
import { providerLabel } from "./tree.ts"
import { flattenTreeRows, TreeView, type TreeCursor, type TreeRow } from "./tree-view.tsx"
import type { ArtifactInfo, PanelInput, PluginContext } from "./types.ts"

/** Fullscreen `session.panel` Viewer Panel (`[ Viewer (left) | Tree (right) ]`). */
export function ViewerPanel(props: {
  readonly context: PluginContext
  readonly store: ArtifactStore
  readonly selection: ArtifactSelection
  readonly panel: PanelInput
}) {
  const [treeVisible, setTreeVisible] = createSignal(true)
  const [focusPane, setFocusPane] = createSignal<"viewer" | "tree">("viewer")
  const [rawMarkdown, setRawMarkdown] = createSignal(false)
  const [collapsedArtifacts, setCollapsedArtifacts] = createSignal<Record<string, boolean>>({})
  const [treeCursor, setTreeCursor] = createSignal<TreeCursor | undefined>(undefined)
  let contentScroll: ScrollBoxRenderable | undefined

  const isTreeFocused = () => treeVisible() && focusPane() === "tree"

  createEffect(() => {
    const sid = props.panel.sessionID
    if (sid) {
      void props.store.ensureSession(sid)
    }
  })

  const activeArtifact = createMemo(() => {
    const list = props.store.artifacts()
    const id = props.selection.selectedArtifactId()
    return list.find((artifact) => artifact.id === id) ?? list[0]
  })

  createEffect(() => {
    const art = activeArtifact()
    if (!art) return
    props.store.setTrackedArtifactID(art.id)
    if (!props.store.getContent(art.id)) {
      void props.store.loadContent(art.id)
    }
  })

  const activeContent = createMemo(() => {
    const art = activeArtifact()
    return art ? props.store.getContent(art.id) : undefined
  })

  const activeEntryPath = createMemo(() => {
    const art = activeArtifact()
    if (!art) return undefined
    const selected = props.selection.selectedEntryPath()
    const content = activeContent()
    if (selected && (!content || Object.hasOwn(content.files, selected))) {
      return selected
    }
    return art.entry
  })

  const colors = () => panelThemeColors(props.context)
  const scopeLabel = () => (props.store.scope() === "current" ? "Current Session" : "All Project Artifacts")
  const treeWidth = () => Math.min(36, Math.max(28, Math.floor(props.panel.width * 0.28)))

  const treeRows = createMemo(() => flattenTreeRows(props.store.tree(), collapsedArtifacts()))

  const resolvedCursorIndex = () => {
    const rows = treeRows()
    if (rows.length === 0) return -1
    const cur = treeCursor()
    if (cur) {
      const exact = rows.findIndex((row) =>
        row.kind === "artifact"
          ? cur.entryPath === undefined && row.artifact.id === cur.artifactId
          : row.artifact.id === cur.artifactId && row.entry.path === cur.entryPath,
      )
      if (exact >= 0) return exact
    }
    const activeId = activeArtifact()?.id
    if (activeId) {
      const artIdx = rows.findIndex((row) => row.kind === "artifact" && row.artifact.id === activeId)
      if (artIdx >= 0) return artIdx
    }
    return 0
  }

  const selectRow = async (row: TreeRow) => {
    if (row.kind === "artifact") {
      setTreeCursor({ artifactId: row.artifact.id })
      await props.selection.selectArtifact(row.artifact, row.artifact.entry)
    } else {
      setTreeCursor({ artifactId: row.artifact.id, entryPath: row.entry.path })
      await props.selection.selectArtifact(row.artifact, row.entry.path)
    }
    contentScroll?.scrollTo(0)
  }

  const moveTree = async (delta: -1 | 1) => {
    const rows = treeRows()
    if (rows.length === 0) return
    const currentIdx = resolvedCursorIndex()
    const baseIdx = currentIdx >= 0 ? currentIdx : 0
    const nextIdx = Math.max(0, Math.min(rows.length - 1, baseIdx + delta))
    const nextRow = rows[nextIdx]
    if (nextRow) {
      await selectRow(nextRow)
    }
  }

  const toggleOrActivateCursor = async () => {
    const rows = treeRows()
    const idx = resolvedCursorIndex()
    const row = idx >= 0 ? rows[idx] : undefined
    if (!row) return
    if (row.kind === "artifact") {
      if (row.isMultiFile) {
        setCollapsedArtifacts((prev) => ({ ...prev, [row.artifact.id]: !prev[row.artifact.id] }))
      } else {
        await selectRow(row)
      }
      return
    }
    await selectRow(row)
  }

  const syncSelectionAfterListChange = async () => {
    const list = props.store.artifacts()
    const currentId = props.selection.selectedArtifactId()
    if (list.length > 0 && (!currentId || !list.some((artifact) => artifact.id === currentId))) {
      setTreeCursor({ artifactId: list[0]!.id })
      await props.selection.selectArtifact(list[0]!)
      contentScroll?.scrollTo(0)
    }
  }

  const toggleScope = async () => {
    await props.store.toggleScope()
    await syncSelectionAfterListChange()
  }

  const refreshActive = async () => {
    await props.store.refresh({ reloadArtifactID: activeArtifact()?.id })
    await syncSelectionAfterListChange()
  }

  props.context.keymap.layer(() => ({
    mode: "global",
    enabled: () => props.panel.focused,
    commands: [
      {
        bind: "tab",
        title: "Switch focus between viewer and tree",
        run: () => {
          if (!treeVisible()) return
          setFocusPane((pane) => {
            const next = pane === "viewer" ? "tree" : "viewer"
            if (next === "tree" && !treeCursor() && activeArtifact()) {
              setTreeCursor({ artifactId: activeArtifact()!.id })
            }
            return next
          })
        },
      },
      {
        bind: "down,j",
        title: "Scroll down or move down in tree",
        run: () => {
          if (isTreeFocused()) {
            return moveTree(1)
          }
          contentScroll?.scrollBy(1)
        },
      },
      {
        bind: "up,k",
        title: "Scroll up or move up in tree",
        run: () => {
          if (isTreeFocused()) {
            return moveTree(-1)
          }
          contentScroll?.scrollBy(-1)
        },
      },
      {
        bind: "return,space",
        title: "Expand or select artifact in tree",
        run: () => {
          if (isTreeFocused()) {
            return toggleOrActivateCursor()
          }
        },
      },
      {
        bind: "m",
        title: "Toggle raw Markdown",
        run: () => {
          if (isMarkdownEntry(activeEntryPath())) {
            setRawMarkdown((raw) => !raw)
          }
        },
      },
      {
        bind: "f",
        title: "Toggle artifact tree",
        run: () => {
          setTreeVisible((visible) => !visible)
        },
      },
      {
        bind: "a",
        title: "Toggle session scope",
        run: () => toggleScope(),
      },
      {
        bind: "r",
        title: "Refresh artifacts",
        run: () => refreshActive(),
      },
      {
        bind: "escape,q",
        title: "Close artifact viewer",
        run: () => props.panel.close(),
      },
    ],
  }))

  return (
    <box width="100%" height="100%" flexDirection="column" backgroundColor={colors().bgBase}>
      <box
        height={2}
        flexShrink={0}
        flexDirection="row"
        paddingLeft={2}
        paddingRight={2}
        border={["bottom"]}
        borderColor={colors().border}
        gap={2}
      >
        <box flexDirection="row" flexGrow={1} minWidth={0} gap={1}>
          <text fg={colors().textBase} attributes={TextAttributes.BOLD} wrapMode="none" truncate>
            {activeArtifact()?.title ?? "Artifacts"}
          </text>
          <Show when={activeEntryPath()}>
            {(entry) => (
              <text fg={colors().textMuted} wrapMode="none" truncate>
                {`· ${entry()}`}
              </text>
            )}
          </Show>
        </box>
        <box flexDirection="row" flexShrink={0} gap={1}>
          <Show when={activeArtifact()}>
            {(art) => (
              <text fg={colors().accent} wrapMode="none">
                {`[${providerLabel(art().provider)}]`}
              </text>
            )}
          </Show>
          <text fg={colors().textMuted} wrapMode="none">
            {`[${scopeLabel()}]`}
          </text>
          <text fg={colors().textFaint} wrapMode="none">
            {isMarkdownEntry(activeEntryPath())
              ? `f tree · a scope · m ${rawMarkdown() ? "md" : "raw"} · r · Esc/q`
              : "f tree · a scope · r · Esc/q"}
          </text>
        </box>
      </box>
      <box flexDirection="row" flexGrow={1} minHeight={0}>
        <ContentView
          context={props.context}
          artifact={activeArtifact()}
          entryPath={activeEntryPath()}
          content={activeContent()}
          loading={props.store.loading()}
          error={props.store.error()}
          rawMarkdown={rawMarkdown()}
          onScrollRef={(scroll) => {
            contentScroll = scroll
          }}
        />
        <Show when={treeVisible()}>
          <TreeView
            context={props.context}
            tree={props.store.tree()}
            width={treeWidth()}
            focused={isTreeFocused()}
            selectedArtifactId={activeArtifact()?.id}
            selectedEntryPath={activeEntryPath()}
            cursor={treeCursor() ?? (activeArtifact() ? { artifactId: activeArtifact()!.id } : undefined)}
            collapsedArtifacts={collapsedArtifacts()}
            onSelectArtifact={(art: ArtifactInfo, entryPath?: string) => {
              setTreeCursor(entryPath ? { artifactId: art.id, entryPath } : { artifactId: art.id })
              contentScroll?.scrollTo(0)
              void props.selection.selectArtifact(art, entryPath)
            }}
            onToggleArtifact={(id) =>
              setCollapsedArtifacts((prev) => ({ ...prev, [id]: !prev[id] }))
            }
          />
        </Show>
      </box>
    </box>
  )
}
