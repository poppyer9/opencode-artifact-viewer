/** @jsxImportSource @opentui/solid */
import { useTerminalDimensions } from "@opentui/solid"
import { Show } from "solid-js"
import { ArtifactCommands } from "./commands.ts"
import { createCommentStore, type CommentStore } from "./comments.ts"
import { parseOptions } from "./options.ts"
import { createPlannotatorDetector, type ReviewerDeps } from "./reviewers.ts"
import { PLUGIN_ID, PLUGIN_VERSION } from "./server.ts"
import { ArtifactSidebar } from "./sidebar.tsx"
import {
  ARTIFACTS_PANEL_NAME,
  createArtifactSelection,
  createReviewerStatusTracker,
  extractReturnRoute,
  type ArtifactSelection,
  type ReviewerStatusTracker,
} from "./state.ts"
import { createArtifactStore, type ArtifactStore } from "./store.ts"
import type { ArtifactsPluginOptions, PanelInput, PluginContext } from "./types.ts"
import { ViewerPanel } from "./viewer-panel.tsx"

export { PLUGIN_ID, PLUGIN_VERSION }

function ArtifactRouteView(props: {
  readonly context: PluginContext
  readonly options: ArtifactsPluginOptions
  readonly store: ArtifactStore
  readonly selection: ArtifactSelection
  readonly data?: Record<string, unknown>
  readonly plannotatorCommand: string | false
  readonly inFlightReviews: Set<string>
  readonly reviewerStatus: ReviewerStatusTracker
  readonly commentStore: CommentStore
  readonly reviewerDeps?: ReviewerDeps
}) {
  const dimensions = useTerminalDimensions()
  const returnRoute = () => extractReturnRoute(props.data)
  const panel: PanelInput = {
    name: ARTIFACTS_PANEL_NAME,
    get sessionID() {
      const back = returnRoute()
      return back.type === "session" ? back.sessionID : ""
    },
    get width() {
      return dimensions().width
    },
    presentation: "fullscreen",
    focused: true,
    focus() {},
    close() {
      props.context.ui.router?.navigate?.(returnRoute())
    },
    toggleFullscreen() {},
  }

  return (
    <box
      position="absolute"
      zIndex={2500}
      left={0}
      top={0}
      width={dimensions().width}
      height={dimensions().height}
    >
      <ViewerPanel
        context={props.context}
        options={props.options}
        store={props.store}
        selection={props.selection}
        panel={panel}
        plannotatorCommand={props.plannotatorCommand}
        inFlightReviews={props.inFlightReviews}
        reviewerStatus={props.reviewerStatus}
        commentStore={props.commentStore}
        reviewerDeps={props.reviewerDeps}
      />
    </box>
  )
}

/** OpenCode v2 TUI plugin entrypoint (`exports["./tui"]`). */
export const setup = (context: PluginContext, reviewerDeps?: ReviewerDeps) => {
  const options = parseOptions(context.options)
  const store = createArtifactStore(context)
  const selection = createArtifactSelection(context, store)
  const plannotatorCommand = createPlannotatorDetector(reviewerDeps).detect(options.plannotator)
  const inFlightReviews = new Set<string>()
  const reviewerStatus = createReviewerStatusTracker()
  const commentStore = createCommentStore()

  const cleanups: Array<(() => void) | undefined> = []

  if (options.sidebar) {
    // Do not destructure `props`: reading `props.sessionID` inside JSX preserves
    // OpenCode v2's reactive Slot proxy across session tab switches.
    cleanups.push(
      context.ui.slot({
        append: "sidebar.content",
        render: (props: { readonly sessionID?: string }) => (
          <ArtifactSidebar
            sessionID={props.sessionID ?? ""}
            context={context}
            store={store}
            selection={selection}
          />
        ),
      }),
    )
  }

  cleanups.push(
    context.ui.slot({
      append: "session.panel",
      render: (panel: PanelInput) => (
        <Show when={panel.name === ARTIFACTS_PANEL_NAME}>
          <ViewerPanel
            context={context}
            options={options}
            store={store}
            selection={selection}
            panel={panel}
            plannotatorCommand={plannotatorCommand}
            inFlightReviews={inFlightReviews}
            reviewerStatus={reviewerStatus}
            commentStore={commentStore}
            reviewerDeps={reviewerDeps}
          />
        </Show>
      ),
    }),
  )

  if (context.ui.router?.register) {
    cleanups.push(
      context.ui.router.register({
        name: ARTIFACTS_PANEL_NAME,
        render: ({ data }) => (
          <ArtifactRouteView
            context={context}
            options={options}
            store={store}
            selection={selection}
            data={data}
            plannotatorCommand={plannotatorCommand}
            inFlightReviews={inFlightReviews}
            reviewerStatus={reviewerStatus}
            commentStore={commentStore}
            reviewerDeps={reviewerDeps}
          />
        ),
      }),
    )
  }

  cleanups.push(
    context.ui.slot({
      append: "app",
      render: () => <ArtifactCommands context={context} options={options} store={store} selection={selection} />,
    }),
  )

  return () => {
    for (const cleanup of cleanups) cleanup?.()
    store.dispose()
  }
}

const plugin = { id: PLUGIN_ID, setup }
export default plugin
