import { batch, createSignal } from "solid-js"
import { PLUGIN_ID } from "./server.ts"
import type { ArtifactStore } from "./store.ts"
import type { ArtifactInfo, PluginContext, Route, WorkspaceFileInfo } from "./types.ts"

export const ARTIFACTS_PANEL_NAME = "artifacts"

/** Check whether `route` is this plugin's fullscreen fallback route. */
export function isOwnPluginRoute(route: Route | undefined): boolean {
  return route?.type === "plugin" && route.id === PLUGIN_ID && route.name === ARTIFACTS_PANEL_NAME
}

/** Extract a safe return route from fallback route data, defaulting to `{ type: "home" }`. */
export function extractReturnRoute(data: Record<string, unknown> | undefined): Route {
  const candidate = data?.returnRoute
  if (candidate && typeof candidate === "object") {
    const rec = candidate as Record<string, unknown>
    if (rec.type === "home") return { type: "home" }
    if (rec.type === "session" && typeof rec.sessionID === "string") {
      return { type: "session", sessionID: rec.sessionID }
    }
    if (rec.type === "plugin" && typeof rec.id === "string" && typeof rec.name === "string") {
      const routeData =
        rec.data && typeof rec.data === "object" ? { ...(rec.data as Record<string, unknown>) } : undefined
      return { type: "plugin", id: rec.id, name: rec.name, ...(routeData ? { data: routeData } : {}) }
    }
  }
  return { type: "home" }
}

/** Resolve the active session ID for the current route without leaking a stale session on non-session routes. */
export function resolveRouteSessionID(route: Route | undefined, fallbackSessionID: string): string {
  if (!route) return fallbackSessionID
  if (route.type === "session") return route.sessionID
  if (isOwnPluginRoute(route)) {
    const back = extractReturnRoute(route.type === "plugin" ? route.data : undefined)
    return back.type === "session" ? back.sessionID : ""
  }
  return ""
}

export interface ArtifactSelection {
  readonly selectedArtifactId: () => string | undefined
  readonly selectedEntryPath: () => string | undefined
  readonly selectedFile: () => WorkspaceFileInfo | undefined
  clearSelection(): void
  selectArtifact(artifact: ArtifactInfo, entryPath?: string): Promise<void>
  setSelectedFile(file: WorkspaceFileInfo | undefined): void
  openPanel(): boolean
  closePanel(): void
  openArtifact(artifact: ArtifactInfo, entryPath?: string): Promise<boolean>
  openFile(file: WorkspaceFileInfo): boolean
}

/** Shared Artifact/Entry and Workspace File selection and fullscreen Viewer Panel launcher. */
export function createArtifactSelection(context: PluginContext, store: ArtifactStore): ArtifactSelection {
  const [selectedArtifactId, setSelectedArtifactId] = createSignal<string | undefined>(undefined)
  const [selectedEntryPath, setSelectedEntryPath] = createSignal<string | undefined>(undefined)
  const [selectedFile, setSelectedFile] = createSignal<WorkspaceFileInfo | undefined>(undefined)

  const clearSelection = () => {
    setSelectedArtifactId(undefined)
    setSelectedEntryPath(undefined)
    setSelectedFile(undefined)
    store.setTrackedArtifactID(undefined)
  }

  const applySelection = (artifact: ArtifactInfo, entryPath?: string) => {
    setSelectedFile(undefined)
    setSelectedArtifactId(artifact.id)
    setSelectedEntryPath(entryPath ?? artifact.entry)
    store.setTrackedArtifactID(artifact.id)
  }

  const selectArtifact = async (artifact: ArtifactInfo, entryPath?: string): Promise<void> => {
    applySelection(artifact, entryPath)
    await store.loadContent(artifact.id)
  }

  const openPanel = (): boolean => {
    if (context.ui.panel.open(ARTIFACTS_PANEL_NAME, { presentation: "fullscreen" })) {
      context.ui.dialog?.clear()
      return true
    }
    const router = context.ui.router
    if (!router?.navigate) {
      context.ui.toast.show({
        message: "Open a session to use the viewer panel",
        variant: "info",
      })
      return false
    }
    context.ui.dialog?.clear()
    const current = router.current()
    if (isOwnPluginRoute(current)) return true
    router.navigate({
      type: "plugin",
      name: ARTIFACTS_PANEL_NAME,
      data: { returnRoute: extractReturnRoute({ returnRoute: current }) },
    })
    return true
  }

  const closePanel = (): void => {
    const route = context.ui.router?.current()
    if (isOwnPluginRoute(route)) {
      context.ui.router?.navigate?.(extractReturnRoute(route?.type === "plugin" ? route.data : undefined))
      return
    }
    context.ui.panel.close()
  }

  const openArtifact = async (artifact: ArtifactInfo, entryPath?: string): Promise<boolean> => {
    const opened = batch(() => {
      if (!openPanel()) return false
      applySelection(artifact, entryPath)
      return true
    })
    if (!opened) return false
    await store.loadContent(artifact.id)
    return true
  }

  const openFile = (file: WorkspaceFileInfo): boolean =>
    batch(() => {
      if (!openPanel()) return false
      setSelectedArtifactId(undefined)
      setSelectedEntryPath(undefined)
      store.setTrackedArtifactID(undefined)
      setSelectedFile(file)
      return true
    })

  return {
    selectedArtifactId,
    selectedEntryPath,
    selectedFile,
    clearSelection,
    selectArtifact,
    setSelectedFile,
    openPanel,
    closePanel,
    openArtifact,
    openFile,
  }
}

export interface ReviewerStatusTracker {
  readonly text: () => string | undefined
  set(key: string, status: string | undefined): void
}

/** Reactive status tracker for in-flight external reviewer actions. */
export function createReviewerStatusTracker(): ReviewerStatusTracker {
  const [entries, setEntries] = createSignal<ReadonlyArray<readonly [string, string]>>([])
  return {
    text: () => {
      const list = entries()
      return list.length > 0 ? list[list.length - 1]![1] : undefined
    },
    set(key: string, status: string | undefined) {
      setEntries((prev) => {
        const filtered = prev.filter(([k]) => k !== key)
        return status ? [...filtered, [key, status] as const] : filtered
      })
    },
  }
}
