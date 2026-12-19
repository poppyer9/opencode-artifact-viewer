import { createSignal } from "solid-js"
import type { ArtifactStore } from "./store.ts"
import type { ArtifactInfo, PluginContext } from "./types.ts"

export const ARTIFACTS_PANEL_NAME = "artifacts"

export interface ArtifactSelection {
  readonly selectedArtifactId: () => string | undefined
  readonly selectedEntryPath: () => string | undefined
  selectArtifact(artifact: ArtifactInfo, entryPath?: string): Promise<void>
  openArtifact(artifact: ArtifactInfo, entryPath?: string): Promise<boolean>
}

/** Shared Artifact/Entry selection and fullscreen Viewer Panel launcher. */
export function createArtifactSelection(context: PluginContext, store: ArtifactStore): ArtifactSelection {
  const [selectedArtifactId, setSelectedArtifactId] = createSignal<string | undefined>(undefined)
  const [selectedEntryPath, setSelectedEntryPath] = createSignal<string | undefined>(undefined)

  const applySelection = (artifact: ArtifactInfo, entryPath?: string) => {
    setSelectedArtifactId(artifact.id)
    setSelectedEntryPath(entryPath ?? artifact.entry)
    store.setTrackedArtifactID(artifact.id)
  }

  const selectArtifact = async (artifact: ArtifactInfo, entryPath?: string): Promise<void> => {
    applySelection(artifact, entryPath)
    await store.loadContent(artifact.id)
  }

  const openArtifact = async (artifact: ArtifactInfo, entryPath?: string): Promise<boolean> => {
    applySelection(artifact, entryPath)
    context.ui.dialog?.clear()
    const opened = context.ui.panel.open(ARTIFACTS_PANEL_NAME, { presentation: "fullscreen" })
    await store.loadContent(artifact.id)
    return opened
  }

  return {
    selectedArtifactId,
    selectedEntryPath,
    selectArtifact,
    openArtifact,
  }
}
