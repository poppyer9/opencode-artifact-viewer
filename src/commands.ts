import path from "node:path"
import {
  buildFilePickerOptions,
  filterFilePickerOptions,
  normalizeFileReviewTarget,
  readWorkspaceFile,
} from "./file-target.ts"
import type { ArtifactSelection } from "./state.ts"
import { ARTIFACTS_PANEL_NAME, isOwnPluginRoute, resolveRouteSessionID } from "./state.ts"
import type { ArtifactStore } from "./store.ts"
import { findArtifact } from "./tree.ts"
import type { ArtifactsPluginOptions, FileSystemEntry, KeymapCommand, PluginContext } from "./types.ts"

const FILE_FIND_LIMIT = 20
const EMPTY_PICKER_LIMIT = 100
const NOT_FOUND_ERROR_RE = /\b404\b|not found|enoent/i

function withLocation<T extends Record<string, unknown>>(context: PluginContext, params: T) {
  return context.location ? { ...params, location: context.location } : params
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function showError(context: PluginContext, prefix: string, err: unknown): void {
  context.ui.toast.show({ message: `${prefix}: ${errorMessage(err)}`, variant: "error" })
}

async function openWorkspaceFile(
  context: PluginContext,
  selection: ArtifactSelection,
  filePath: string,
): Promise<boolean> {
  return selection.openFile(await readWorkspaceFile(context, filePath))
}

function findUniqueExactMatch(entries: readonly FileSystemEntry[], target: string): string | undefined {
  const needle = target.toLowerCase()
  const files = entries.filter((entry) => entry.type === "file")
  const exactPaths = files.filter((entry) => entry.path.toLowerCase() === needle)
  if (exactPaths.length === 1) return exactPaths[0]!.path
  const exactBases = files.filter((entry) => path.posix.basename(entry.path).toLowerCase() === needle)
  if (exactBases.length === 1) return exactBases[0]!.path
  return undefined
}

async function pickWorkspaceFile(
  context: PluginContext,
  selection: ArtifactSelection,
  entries: readonly FileSystemEntry[],
  slashName: string,
): Promise<void> {
  const options = buildFilePickerOptions(entries)
  if (options.length === 0) {
    context.ui.toast.show({ message: "No workspace files found", variant: "info" })
    return
  }
  const select = context.ui.dialog?.select
  if (!select) {
    context.ui.toast.show({ message: `Usage: /${slashName} <path or @file>`, variant: "info" })
    return
  }
  const chosen = await select({
    title: "Review file",
    placeholder: "Filter workspace files…",
    options,
    search: filterFilePickerOptions,
  })
  if (!chosen) return
  try {
    await openWorkspaceFile(context, selection, chosen)
  } catch (err) {
    showError(context, `Failed to open "${chosen}"`, err)
  }
}

/** Register `/artifact [name]` and `/review-file [target]` slash commands and command palette entries. */
export function ArtifactCommands(props: {
  readonly context: PluginContext
  readonly options: ArtifactsPluginOptions
  readonly store: ArtifactStore
  readonly selection: ArtifactSelection
}) {
  props.context.keymap.layer(() => {
    const commands: KeymapCommand[] = [
      {
        id: "artifacts.open",
        title: "Open artifact viewer",
        slash: { name: props.options.slash, arguments: true },
        palette: true,
        bind: false,
        async run(input?: string) {
          const query = input?.trim() ?? ""
          const route = props.context.ui.router?.current()
          const sessionID = resolveRouteSessionID(route, props.store.activeSessionID())
          const current = props.context.ui.panel.current()

          if (
            !query &&
            !props.selection.selectedFile() &&
            (isOwnPluginRoute(route) ||
              (current?.name === ARTIFACTS_PANEL_NAME && (!sessionID || current.sessionID === sessionID)))
          ) {
            props.selection.closePanel()
            return
          }

          await props.store.refresh({ sessionID })

          const list = props.store.artifacts()
          if (list.length === 0) {
            if (!props.selection.openPanel()) return
            props.selection.clearSelection()
            if (query) {
              const emptyReason =
                props.store.scope() === "all" ? "no project artifacts" : "no artifacts in this session"
              props.context.ui.toast.show({
                message: `No artifact matching "${query}" — ${emptyReason}`,
                variant: "info",
              })
            }
            return
          }

          if (!query) {
            await props.selection.openArtifact(list[0]!)
            return
          }

          const matched = findArtifact(list, query)
          if (matched) {
            await props.selection.openArtifact(matched)
            return
          }

          props.context.ui.toast.show({
            message: `No artifact matching "${query}" — showing latest`,
            variant: "info",
          })
          await props.selection.openArtifact(list[0]!)
        },
      },
    ]

    const reviewSlash = props.options.reviewSlash
    if (reviewSlash !== false) {
      commands.push({
        id: "artifacts.review",
        title: "Review workspace file",
        slash: { name: reviewSlash, arguments: true },
        palette: true,
        bind: false,
        async run(input?: string) {
          const fileApi = props.context.client.file
          if (!fileApi) {
            props.context.ui.toast.show({
              message: "Workspace file review requires OpenCode file API",
              variant: "warning",
            })
            return
          }

          const normalized = normalizeFileReviewTarget(input ?? "", props.context.location?.directory)
          if (!normalized) {
            let candidates: readonly FileSystemEntry[]
            try {
              const first = await fileApi.find(
                withLocation(props.context, { query: "", type: "file" as const, limit: EMPTY_PICKER_LIMIT }),
              )
              candidates = first.data
              if (candidates.length === 0) {
                const fallback = await fileApi.find(
                  withLocation(props.context, { query: ".", type: "file" as const, limit: EMPTY_PICKER_LIMIT }),
                )
                candidates = fallback.data
              }
            } catch (err) {
              showError(props.context, "Failed to list workspace files", err)
              return
            }
            await pickWorkspaceFile(props.context, props.selection, candidates, reviewSlash)
            return
          }

          let readError: unknown
          if (normalized.kind === "path") {
            try {
              await openWorkspaceFile(props.context, props.selection, normalized.target)
              return
            } catch (err) {
              readError = err
              // Fall back to fuzzy search on read miss (e.g. partial path or typo).
            }
          }

          let matches: readonly FileSystemEntry[]
          try {
            const found = await fileApi.find(
              withLocation(props.context, {
                query: normalized.target,
                type: "file" as const,
                limit: FILE_FIND_LIMIT,
              }),
            )
            matches = found.data.filter((entry) => entry.type === "file")
          } catch (err) {
            showError(props.context, "Failed to search workspace files", err)
            return
          }

          if (matches.length === 0) {
            if (readError !== undefined && !NOT_FOUND_ERROR_RE.test(errorMessage(readError))) {
              showError(props.context, `Failed to open "${normalized.target}"`, readError)
              return
            }
            props.context.ui.toast.show({
              message: `No workspace file matching "${normalized.target}"`,
              variant: "info",
            })
            return
          }

          const single = matches.length === 1 ? matches[0]!.path : findUniqueExactMatch(matches, normalized.target)
          if (single) {
            try {
              await openWorkspaceFile(props.context, props.selection, single)
            } catch (err) {
              showError(props.context, `Failed to open "${single}"`, err)
            }
            return
          }

          await pickWorkspaceFile(props.context, props.selection, matches, reviewSlash)
        },
      })
    }

    return { mode: "global", commands }
  })

  return null
}
