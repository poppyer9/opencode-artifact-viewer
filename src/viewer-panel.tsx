/** @jsxImportSource @opentui/solid */
import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { classifyContent, ContentView, isMarkdownEntry } from "./content-view.tsx"
import { parseOptions } from "./options.ts"
import {
  detectPlannotator,
  openInBrowser,
  openInEditor,
  reviewWithPlannotator,
  type ReviewerDeps,
} from "./reviewers.ts"
import { createReviewerStatusTracker, type ArtifactSelection, type ReviewerStatusTracker } from "./state.ts"
import { PLUGIN_VERSION } from "./server.ts"
import type { ArtifactStore } from "./store.ts"
import { panelThemeColors } from "./theme.ts"
import { providerLabel } from "./tree.ts"
import { flattenTreeRows, TreeView, type TreeCursor, type TreeRow } from "./tree-view.tsx"
import type { ArtifactInfo, ArtifactsPluginOptions, PanelInput, PluginContext, SessionScope } from "./types.ts"

const FOOTER_PADDING_X = 2
const FOOTER_GAP = 2
const HINT_SEPARATOR = "  "

/** Fullscreen `session.panel` Viewer Panel (`[ Viewer (left) | Tree (right) ]`). */
export function ViewerPanel(props: {
  readonly context: PluginContext
  readonly options?: ArtifactsPluginOptions
  readonly store: ArtifactStore
  readonly selection: ArtifactSelection
  readonly panel: PanelInput
  readonly plannotatorCommand?: string | false
  readonly inFlightReviews?: Set<string>
  readonly reviewerStatus?: ReviewerStatusTracker
  readonly reviewerDeps?: ReviewerDeps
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
  const treeWidth = () => Math.min(36, Math.max(31, Math.floor(props.panel.width * 0.28)))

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
    if (list.length === 0) {
      setTreeCursor(undefined)
      props.selection.clearSelection()
      contentScroll?.scrollTo(0)
      return
    }
    const currentId = props.selection.selectedArtifactId()
    if (!currentId || !list.some((artifact) => artifact.id === currentId)) {
      setTreeCursor({ artifactId: list[0]!.id })
      await props.selection.selectArtifact(list[0]!)
      contentScroll?.scrollTo(0)
    }
  }

  const setScope = async (next: SessionScope) => {
    await props.store.setScope(next)
    await syncSelectionAfterListChange()
  }

  const toggleScope = async () => {
    await props.store.toggleScope()
    await syncSelectionAfterListChange()
  }

  const refreshActive = async () => {
    await props.store.refresh({ reloadArtifactID: activeArtifact()?.id })
    await syncSelectionAfterListChange()
  }

  const options = createMemo(() => props.options ?? parseOptions(props.context.options))
  const plannotatorCommand = createMemo(() =>
    props.plannotatorCommand !== undefined
      ? props.plannotatorCommand
      : detectPlannotator(options().plannotator, props.reviewerDeps),
  )
  const localInFlightReviews = new Set<string>()
  const inFlightReviews = () => props.inFlightReviews ?? localInFlightReviews
  const reviewerStatus = props.reviewerStatus ?? createReviewerStatusTracker()

  const resolveTextEntry = (toolLabel: string) => {
    const art = activeArtifact()
    const entry = activeEntryPath()
    const content = activeContent()
    if (!art || !entry) return undefined
    if (!content) {
      props.context.ui.toast.show({ message: "Artifact content not loaded yet", variant: "info" })
      return undefined
    }
    const classified = classifyContent(entry, content)
    if (classified.kind === "binary") {
      props.context.ui.toast.show({
        message: `${toolLabel} only supports text and Markdown Artifact Entries (press b for browser)`,
        variant: "info",
      })
      return undefined
    }
    return { artifact: art, entryPath: entry, text: classified.text }
  }

  const launchPlannotator = () => {
    const cmd = plannotatorCommand()
    if (!cmd) {
      props.context.ui.toast.show({
        message:
          options().plannotator === false
            ? "Plannotator integration is disabled"
            : "plannotator not found on PATH",
        variant: "info",
      })
      return
    }
    const resolved = resolveTextEntry("Plannotator")
    if (!resolved) return
    const sessionID = props.panel.sessionID || props.store.activeSessionID()
    const statusKey = `plannotator:${resolved.artifact.id}:${resolved.entryPath}`
    void reviewWithPlannotator(
      {
        artifact: resolved.artifact,
        entryPath: resolved.entryPath,
        content: resolved.text,
        command: cmd,
        sessionID,
        feedbackMode: options().feedbackMode,
        client: props.context.client,
        toast: props.context.ui.toast,
        renderer: props.context.renderer,
        inFlight: inFlightReviews(),
        onStatus: (status) => reviewerStatus.set(statusKey, status),
      },
      props.reviewerDeps,
    )
  }

  const launchBrowser = () => {
    const art = activeArtifact()
    if (!art) return
    void openInBrowser(
      {
        url: art.url,
        client: props.context.client,
        toast: props.context.ui.toast,
      },
      props.reviewerDeps,
    )
  }

  const launchEditor = () => {
    const resolved = resolveTextEntry("$EDITOR")
    if (!resolved) return
    void openInEditor(
      {
        entryPath: resolved.entryPath,
        content: resolved.text,
        renderer: props.context.renderer,
        toast: props.context.ui.toast,
      },
      props.reviewerDeps,
    )
  }

  interface FooterHint {
    readonly key: string
    readonly label: string
  }

  const hintItems = createMemo((): FooterHint[] => {
    const items: FooterHint[] = []
    if (plannotatorCommand()) items.push({ key: "o", label: "plannotator" })
    items.push(
      { key: "e", label: "editor" },
      { key: "b", label: "browser" },
      { key: "f", label: "tree" },
      { key: "a", label: "scope" },
    )
    if (isMarkdownEntry(activeEntryPath())) {
      items.push({ key: "m", label: rawMarkdown() ? "md" : "raw" })
    }
    items.push({ key: "r", label: "refresh" }, { key: "Esc/q", label: "close" })
    return items
  })

  const hintWidth = () =>
    hintItems().reduce(
      (sum, item, index) => sum + (index > 0 ? HINT_SEPARATOR.length : 0) + item.key.length + 1 + item.label.length,
      0,
    )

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
        bind: "o",
        title: "Open in plannotator",
        run: () => launchPlannotator(),
      },
      {
        bind: "b",
        title: "Open artifact in browser",
        run: () => launchBrowser(),
      },
      {
        bind: "e",
        title: "Open in $EDITOR",
        run: () => launchEditor(),
      },
      {
        bind: "escape,q",
        title: "Close artifact viewer",
        run: () => props.panel.close(),
      },
    ],
  }))

  const showDistinctEntry = () => {
    const art = activeArtifact()
    const entry = activeEntryPath()
    return Boolean(art && entry && entry !== art.title)
  }

  const versionLabel = `v${PLUGIN_VERSION}`
  const footerStatus = () => reviewerStatus.text() ?? ""
  // Only show the idle version when it fits without clipping or squeezing hints.
  const idleVersion = () =>
    props.panel.width >= hintWidth() + versionLabel.length + FOOTER_PADDING_X * 2 + FOOTER_GAP ? versionLabel : ""
  const footerLeftText = () => footerStatus() || idleVersion()

  return (
    <box width="100%" height="100%" flexDirection="column" backgroundColor={colors().bgBase}>
      <box
        height={2}
        flexShrink={0}
        flexDirection="row"
        paddingLeft={2}
        paddingRight={2}
        gap={2}
        border={["bottom"]}
        borderColor={colors().border}
      >
        <box flexDirection="row" flexGrow={1} minWidth={0} gap={1}>
          <text fg={colors().textBase} attributes={TextAttributes.BOLD} wrapMode="none" truncate>
            {activeArtifact()?.title ?? "Artifacts"}
          </text>
          <Show when={showDistinctEntry()}>
            <text fg={colors().textMuted} wrapMode="none" truncate>
              {`· ${activeEntryPath()}`}
            </text>
          </Show>
        </box>
        <box flexDirection="row" flexShrink={0}>
          <Show when={activeArtifact()}>
            {(art) => (
              <text fg={colors().accent} wrapMode="none">
                {`[${providerLabel(art().provider)}]`}
              </text>
            )}
          </Show>
        </box>
      </box>
      <box flexDirection="row" flexGrow={1} minHeight={0}>
        <ContentView
          context={props.context}
          artifact={activeArtifact()}
          entryPath={activeEntryPath()}
          content={activeContent()}
          scope={props.store.scope()}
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
            scope={props.store.scope()}
            width={treeWidth()}
            focused={isTreeFocused()}
            selectedArtifactId={activeArtifact()?.id}
            selectedEntryPath={activeEntryPath()}
            cursor={treeCursor() ?? (activeArtifact() ? { artifactId: activeArtifact()!.id } : undefined)}
            collapsedArtifacts={collapsedArtifacts()}
            onSetScope={(next) => void setScope(next)}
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
      <box
        height={2}
        flexShrink={0}
        flexDirection="row"
        paddingLeft={FOOTER_PADDING_X}
        paddingRight={FOOTER_PADDING_X}
        gap={footerLeftText() ? FOOTER_GAP : 0}
        border={["top"]}
        borderColor={colors().border}
      >
        <box flexGrow={1} flexShrink={footerStatus() ? 1 : 100} minWidth={0}>
          <text
            fg={footerStatus() ? colors().accent : colors().textFaint}
            attributes={footerStatus() ? TextAttributes.BOLD : 0}
            wrapMode="none"
            truncate
          >
            {footerLeftText()}
          </text>
        </box>
        {/* Give active status shrink priority over trailing shortcut hints on narrow terminals. */}
        <box flexShrink={footerStatus() ? 100 : 1} minWidth={0}>
          <text wrapMode="none" truncate>
            <For each={hintItems()}>
              {(item, index) => (
                <>
                  <Show when={index() > 0}>
                    <span style={{ fg: colors().textFaint }}>{HINT_SEPARATOR}</span>
                  </Show>
                  <span style={{ fg: colors().textMuted }}>
                    <b>{item.key}</b>
                  </span>
                  <span style={{ fg: colors().textFaint }}>{` ${item.label}`}</span>
                </>
              )}
            </For>
          </text>
        </box>
      </box>
    </box>
  )
}
