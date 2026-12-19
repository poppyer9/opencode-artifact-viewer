/** @jsxImportSource @opentui/solid */
import { TextAttributes } from "@opentui/core"
import { For, Show } from "solid-js"
import { leftClick, panelThemeColors } from "./theme.ts"
import type { ArtifactEntryNode, ArtifactNode, ArtifactTree } from "./tree.ts"
import type { ArtifactInfo, PluginContext, SessionScope } from "./types.ts"

export interface TreeCursor {
  readonly artifactId: string
  readonly entryPath?: string
}

export type TreeRow =
  | {
      readonly kind: "artifact"
      readonly artifact: ArtifactInfo
      readonly isMultiFile: boolean
      readonly expanded: boolean
    }
  | {
      readonly kind: "entry"
      readonly artifact: ArtifactInfo
      readonly entry: ArtifactEntryNode
    }

/** Flatten visible Artifact and expanded ArtifactEntry rows for keyboard navigation. */
export function flattenTreeRows(
  tree: ArtifactTree,
  collapsedArtifacts: Readonly<Record<string, boolean>>,
): TreeRow[] {
  const rows: TreeRow[] = []
  for (const group of tree.groups) {
    for (const node of group.artifacts) {
      const expanded = node.isMultiFile && !collapsedArtifacts[node.artifact.id]
      rows.push({
        kind: "artifact",
        artifact: node.artifact,
        isMultiFile: node.isMultiFile,
        expanded,
      })
      if (expanded) {
        for (const entry of node.entries) {
          rows.push({
            kind: "entry",
            artifact: node.artifact,
            entry,
          })
        }
      }
    }
  }
  return rows
}

/** Right-hand collapsible Artifact tree inside the fullscreen Viewer Panel. */
export function TreeView(props: {
  readonly context: PluginContext
  readonly tree: ArtifactTree
  readonly scope: SessionScope
  readonly width: number
  readonly focused: boolean
  readonly selectedArtifactId: string | undefined
  readonly selectedEntryPath: string | undefined
  readonly cursor: TreeCursor | undefined
  readonly collapsedArtifacts: Readonly<Record<string, boolean>>
  readonly onSetScope: (scope: SessionScope) => void
  readonly onSelectArtifact: (artifact: ArtifactInfo, entryPath?: string) => void
  readonly onToggleArtifact: (artifactId: string) => void
}) {
  const colors = () => panelThemeColors(props.context)
  const isExpanded = (node: ArtifactNode) => node.isMultiFile && !props.collapsedArtifacts[node.artifact.id]
  const isArtifactCursor = (id: string) =>
    props.focused && props.cursor?.artifactId === id && props.cursor.entryPath === undefined
  const isEntryCursor = (id: string, path: string) =>
    props.focused && props.cursor?.artifactId === id && props.cursor.entryPath === path

  return (
    <box
      width={props.width}
      height="100%"
      flexShrink={0}
      minHeight={0}
      flexDirection="column"
      border={["left"]}
      borderColor={props.focused ? colors().accent : colors().border}
      backgroundColor={colors().bgRaised}
      paddingLeft={1}
      paddingRight={1}
      paddingTop={1}
      paddingBottom={1}
    >
      <box flexDirection="row" gap={1} marginBottom={1}>
        <text
          fg={props.focused ? colors().accent : colors().textMuted}
          attributes={TextAttributes.BOLD}
          wrapMode="none"
          truncate
          flexGrow={1}
          minWidth={0}
        >
          {`Artifacts (${props.tree.totalCount})`}
        </text>
        <box flexDirection="row" flexShrink={0}>
          <text
            fg={props.scope === "current" ? colors().textBase : colors().textMuted}
            attributes={props.scope === "current" ? TextAttributes.BOLD : 0}
            wrapMode="none"
            onMouseUp={leftClick(() => props.onSetScope("current"))}
          >
            Session
          </text>
          <text fg={colors().textFaint} wrapMode="none">
            {" / "}
          </text>
          <text
            fg={props.scope === "all" ? colors().warning : colors().textFaint}
            attributes={props.scope === "all" ? TextAttributes.BOLD : 0}
            wrapMode="none"
            onMouseUp={leftClick(() => props.onSetScope("all"))}
          >
            All
          </text>
        </box>
      </box>
      <scrollbox flexGrow={1} minHeight={0}>
        <For each={props.tree.groups}>
          {(group) => (
            <box flexDirection="column" marginBottom={1}>
              <Show when={props.tree.showGroupHeaders}>
                <text fg={colors().textMuted} attributes={TextAttributes.BOLD} wrapMode="none">
                  {group.label}
                </text>
              </Show>
              <For each={group.artifacts}>
                {(node) => {
                  const selected = () => props.selectedArtifactId === node.artifact.id
                  const expanded = () => isExpanded(node)
                  const artCursor = () => isArtifactCursor(node.artifact.id)
                  return (
                    <box flexDirection="column">
                      <box
                        flexDirection="row"
                        backgroundColor={artCursor() ? colors().bgSelection : undefined}
                        onMouseUp={leftClick(() => {
                          props.onSelectArtifact(node.artifact)
                          if (node.isMultiFile) {
                            props.onToggleArtifact(node.artifact.id)
                          }
                        })}
                      >
                        <text
                          fg={selected() || artCursor() ? colors().accent : colors().textBase}
                          attributes={selected() || artCursor() ? TextAttributes.BOLD : 0}
                          wrapMode="none"
                          truncate
                        >
                          {`${node.isMultiFile ? (expanded() ? "▼" : "▶") : "•"} ${node.artifact.title}`}
                        </text>
                      </box>
                      <Show when={expanded()}>
                        <For each={node.entries}>
                          {(entry: ArtifactEntryNode) => {
                            const entrySelected = () =>
                              selected() && props.selectedEntryPath === entry.path
                            const entryCur = () => isEntryCursor(node.artifact.id, entry.path)
                            return (
                              <box
                                flexDirection="row"
                                paddingLeft={2}
                                backgroundColor={entryCur() ? colors().bgSelection : undefined}
                                onMouseUp={leftClick(() =>
                                  props.onSelectArtifact(node.artifact, entry.path),
                                )}
                              >
                                <text
                                  fg={entrySelected() || entryCur() ? colors().accent : colors().textMuted}
                                  attributes={entrySelected() || entryCur() ? TextAttributes.BOLD : 0}
                                  wrapMode="none"
                                  truncate
                                >
                                  {entry.label}
                                </text>
                              </box>
                            )
                          }}
                        </For>
                      </Show>
                    </box>
                  )
                }}
              </For>
            </box>
          )}
        </For>
      </scrollbox>
    </box>
  )
}
