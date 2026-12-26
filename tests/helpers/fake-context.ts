import { createSignal, getOwner, onCleanup } from "solid-js"
import { PLUGIN_ID } from "../../src/server.ts"
import type {
  ArtifactContent,
  ArtifactInfo,
  Destination,
  DialogSelectOptions,
  FileSystemEntry,
  KeymapCommand,
  KeymapLayer,
  PanelInput,
  PanelPresentation,
  PluginContext,
  PluginPage,
  PluginTheme,
  Route,
  ToastOptions,
} from "../../src/types.ts"

export interface FakeContextOptions {
  readonly options?: Record<string, unknown>
  readonly directory?: string
  readonly sessionID?: string
  readonly sessionRoots?: Record<string, string>
  readonly artifacts?: ArtifactInfo[]
  readonly contents?: Record<string, ArtifactContent>
  readonly binaryViews?: Record<string, Uint8Array>
  readonly files?: Record<string, string | Uint8Array>
  readonly fileFind?: (query: string, limit?: number) => readonly FileSystemEntry[]
  readonly disableFileApi?: boolean
  readonly dialogSelect?: <Value>(options: DialogSelectOptions<Value>) => Promise<Value | undefined>
  readonly disableDialogSelect?: boolean
  readonly baseUrl?: string
  readonly panelWidth?: number
}

export interface FakeContextHandle {
  readonly context: PluginContext
  readonly toasts: ToastOptions[]
  readonly prompts: Array<{ sessionID: string; text: string }>
  readonly slots: Map<string, Array<(input: unknown) => unknown>>
  readonly routes: Map<string, PluginPage["render"]>
  readonly layers: Array<() => KeymapLayer>
  readonly calls: {
    list: Array<{ sessionID?: string; provider?: string } | undefined>
    get: string[]
    view: Array<{ artifactID: string; path: string }>
    fileRead: string[]
    fileFind: Array<{ query: string; type?: "file" | "directory"; limit?: number }>
    dialogSelect: Array<DialogSelectOptions<unknown>>
    suspend: number
    resume: number
  }
  setArtifacts(next: ArtifactInfo[]): void
  setContent(artifactID: string, content: ArtifactContent): void
  setBinaryView(artifactID: string, path: string, bytes: Uint8Array): void
  setFile(path: string, content: string | Uint8Array): void
  setSessionRoot(childID: string, rootID: string): void
  setActiveSession(sessionID: string): void
  setRoute(route: Route): void
  setPanelFocused(focused: boolean): void
  setPanelWidth(width: number): void
  emitEvent(type: string, event?: unknown): void
  getCommands(): KeymapCommand[]
  triggerKey(key: string): Promise<void>
  panelInput(): PanelInput | undefined
}

const DEFAULT_THEME: PluginTheme = {
  text: {
    base: "#e6edf3",
    muted: "#8b949e",
    faint: "#6e7681",
    selection: "#ffffff",
    action: {
      primary: { base: "#58a6ff", focused: "#79c0ff" },
      secondary: { base: "#8b949e", focused: "#e6edf3" },
    },
    feedback: {
      info: { base: "#58a6ff", muted: "#388bfd" },
      success: { base: "#3fb950", muted: "#2ea043" },
      warning: { base: "#d29922", muted: "#bb8009" },
      error: { base: "#f85149", muted: "#da3633" },
    },
  },
  background: {
    base: "#0d1117",
    selection: "#1f6feb",
    raised: { base: "#161b22", high: "#21262d", max: "#30363d" },
    action: {
      primary: { base: "#1f6feb", focused: "#388bfd" },
    },
  },
  border: { base: "#30363d" },
  scrollbar: { base: "#484f58" },
  syntax: {
    comment: "#8b949e",
    string: "#a5d6ff",
    number: "#79c0ff",
    keyword: "#ff7b72",
    function: "#d2a8ff",
    operator: "#ff7b72",
    variable: "#ffa657",
    type: "#ffa657",
    punctuation: "#c9d1d9",
  },
  markdown: {
    heading: "#79c0ff",
    strong: "#e6edf3",
    emphasis: "#e6edf3",
    listItem: "#79c0ff",
    blockQuote: "#8b949e",
    code: "#a5d6ff",
    link: "#58a6ff",
    linkText: "#58a6ff",
  },
}

/** Reusable fake `PluginContext` seam for testing `opencode-artifacts` end to end. */
export function createFakeContext(init: FakeContextOptions = {}): FakeContextHandle {
  let artifacts = [...(init.artifacts ?? [])]
  const contents = new Map<string, ArtifactContent>(Object.entries(init.contents ?? {}))
  const binaryViews = new Map<string, Uint8Array>(Object.entries(init.binaryViews ?? {}))
  const files = new Map<string, Uint8Array>(
    Object.entries(init.files ?? {}).map(([k, v]) => [k, typeof v === "string" ? new TextEncoder().encode(v) : v]),
  )
  const sessionRoots = new Map<string, string>(Object.entries(init.sessionRoots ?? {}))
  const listeners = new Map<string, Set<(event: unknown) => void>>()
  const slots = new Map<string, Array<(input: unknown) => unknown>>()
  const routes = new Map<string, PluginPage["render"]>()
  const layers: Array<() => KeymapLayer> = []
  const toasts: ToastOptions[] = []
  const prompts: Array<{ sessionID: string; text: string }> = []
  const calls: FakeContextHandle["calls"] = {
    list: [],
    get: [],
    view: [],
    fileRead: [],
    fileFind: [],
    dialogSelect: [],
    suspend: 0,
    resume: 0,
  }

  const [activeSession, setActiveSession] = createSignal(init.sessionID ?? "ses_1")
  const [routeOverride, setRouteOverride] = createSignal<Route | undefined>(undefined)
  const [panelState, setPanelState] = createSignal<
    { readonly name: string; readonly sessionID: string; readonly presentation: PanelPresentation } | undefined
  >(undefined)
  const [panelFocused, setPanelFocused] = createSignal(true)
  const [panelWidth, setPanelWidth] = createSignal(init.panelWidth ?? 120)

  const resolveRoot = (sessionID: string): string => sessionRoots.get(sessionID) ?? sessionID

  const closePanel = () => setPanelState(undefined)

  const context: PluginContext = {
    options: init.options ?? {},
    location: init.directory ? { directory: init.directory } : undefined,
    renderer: {
      nativeScene: {},
      async suspend() {
        calls.suspend++
      },
      async resume() {
        calls.resume++
      },
    },
    client: {
      baseUrl: init.baseUrl ?? "http://127.0.0.1:4096",
      experimental: {
        artifacts: {
          async list(input) {
            calls.list.push(input ? { sessionID: input.sessionID, provider: input.provider } : undefined)
            let items = [...artifacts]
            if (input?.sessionID) {
              items = items.filter((item) => item.sessionID === input.sessionID)
            }
            if (input?.provider) {
              items = items.filter((item) => item.provider === input.provider)
            }
            return { data: items }
          },
          async get(input) {
            calls.get.push(input.artifactID)
            const found = contents.get(input.artifactID)
            if (found) return { data: found }
            const info = artifacts.find((item) => item.id === input.artifactID)
            if (!info) throw new Error(`Artifact not found: ${input.artifactID}`)
            return { data: { info, files: { [info.entry]: "" } } }
          },
          async view(input) {
            calls.view.push({ artifactID: input.artifactID, path: input.path })
            const key = `${input.artifactID}:${input.path}`
            return binaryViews.get(key) ?? new Uint8Array()
          },
        },
      },
      ...(init.disableFileApi
        ? {}
        : {
            file: {
              async read(input) {
                calls.fileRead.push(input.path)
                const found = files.get(input.path)
                if (!found) throw new Error(`File not found: ${input.path}`)
                return found
              },
              async find(input) {
                calls.fileFind.push({ query: input.query, type: input.type, limit: input.limit })
                if (init.fileFind) return { data: init.fileFind(input.query, input.limit) }
                const q = input.query.trim().toLowerCase()
                const entries: FileSystemEntry[] = []
                for (const key of files.keys()) {
                  if (!q || key.toLowerCase().includes(q)) {
                    entries.push({ path: key, type: "file" })
                  }
                }
                return { data: input.limit ? entries.slice(0, input.limit) : entries }
              },
              async list() {
                return { data: [...files.keys()].map((p) => ({ path: p, type: "file" as const })) }
              },
            },
          }),
      session: {
        async prompt(input) {
          prompts.push(input)
          return {}
        },
      },
    },
    data: {
      on(type, handler) {
        let set = listeners.get(type)
        if (!set) {
          set = new Set()
          listeners.set(type, set)
        }
        set.add(handler)
        return () => {
          set?.delete(handler)
        }
      },
      session: {
        root(sessionID) {
          return resolveRoot(sessionID)
        },
      },
    },
    theme: DEFAULT_THEME,
    keymap: {
      layer(factory) {
        layers.push(factory)
        if (getOwner()) {
          onCleanup(() => {
            const idx = layers.indexOf(factory)
            if (idx >= 0) layers.splice(idx, 1)
          })
        }
      },
      commands() {
        return getCommands()
      },
    },
    ui: {
      toast: {
        show(options) {
          toasts.push(options)
        },
      },
      panel: {
        open(name, options) {
          const route = routeOverride() ?? { type: "session", sessionID: activeSession() }
          if (route.type !== "session") return false
          setPanelState({
            name,
            sessionID: route.sessionID,
            presentation: options?.presentation ?? "panel",
          })
          return true
        },
        close: closePanel,
        current() {
          const cur = panelState()
          if (!cur) return undefined
          return { name: cur.name, sessionID: cur.sessionID }
        },
      },
      dialog: {
        clear() {},
        ...(init.disableDialogSelect
          ? {}
          : {
              async select<Value>(options: DialogSelectOptions<Value>) {
                calls.dialogSelect.push(options as DialogSelectOptions<unknown>)
                if (init.dialogSelect) return init.dialogSelect(options)
                return undefined
              },
            }),
      },
      router: {
        register(page) {
          routes.set(page.name, page.render)
          return () => {
            if (routes.get(page.name) === page.render) routes.delete(page.name)
          }
        },
        navigate(destination: Destination) {
          if (destination.type === "plugin") {
            const id = "id" in destination ? destination.id : PLUGIN_ID
            setRouteOverride({ ...destination, id })
            return
          }
          setRouteOverride(destination)
        },
        current() {
          return routeOverride() ?? { type: "session", sessionID: activeSession() }
        },
      },
      slot(claim) {
        const target = claim.append ?? claim.prepend ?? claim.before ?? claim.after ?? claim.replace
        if (!target) throw new Error("Slot claim requires placement key")
        let list = slots.get(target)
        if (!list) {
          list = []
          slots.set(target, list)
        }
        list.push(claim.render)
        return () => {
          const arr = slots.get(target)
          if (!arr) return
          const idx = arr.indexOf(claim.render)
          if (idx >= 0) arr.splice(idx, 1)
        }
      },
    },
  }

  function isEnabled(value: boolean | (() => boolean) | undefined): boolean {
    if (value === undefined) return true
    return typeof value === "function" ? value() : value
  }

  function getCommands(): KeymapCommand[] {
    const out: KeymapCommand[] = []
    for (const factory of layers) {
      const layer = factory()
      if (!isEnabled(layer.enabled)) continue
      for (const cmd of layer.commands ?? []) {
        if (isEnabled(cmd.enabled)) out.push(cmd)
      }
    }
    return out
  }

  return {
    context,
    toasts,
    prompts,
    slots,
    routes,
    layers,
    calls,
    setArtifacts(next) {
      artifacts = [...next]
    },
    setContent(artifactID, content) {
      contents.set(artifactID, content)
    },
    setBinaryView(artifactID, path, bytes) {
      binaryViews.set(`${artifactID}:${path}`, bytes)
    },
    setFile(path, content) {
      files.set(path, typeof content === "string" ? new TextEncoder().encode(content) : content)
    },
    setSessionRoot(childID, rootID) {
      sessionRoots.set(childID, rootID)
    },
    setActiveSession(sessionID) {
      setRouteOverride(undefined)
      setActiveSession(sessionID)
    },
    setRoute(route) {
      setRouteOverride(route)
    },
    setPanelFocused(focused) {
      setPanelFocused(focused)
    },
    setPanelWidth(width) {
      setPanelWidth(width)
    },
    emitEvent(type, event = { type, data: {} }) {
      const set = listeners.get(type)
      if (!set) return
      for (const handler of set) handler(event)
    },
    getCommands,
    async triggerKey(key) {
      const normalized = key.toLowerCase()
      const cmds = getCommands()
      for (let i = cmds.length - 1; i >= 0; i--) {
        const cmd = cmds[i]!
        if (
          typeof cmd.bind === "string" &&
          cmd.bind
            .split(",")
            .some((binding) => binding.trim().toLowerCase() === normalized)
        ) {
          await cmd.run()
          return
        }
      }
    },
    panelInput() {
      const cur = panelState()
      if (!cur) return undefined
      return {
        get name() {
          return panelState()?.name ?? cur.name
        },
        get sessionID() {
          return panelState()?.sessionID ?? cur.sessionID
        },
        get width() {
          return panelWidth()
        },
        get presentation() {
          return panelState()?.presentation ?? cur.presentation
        },
        get focused() {
          return panelFocused()
        },
        focus() {
          setPanelFocused(true)
        },
        close: closePanel,
        toggleFullscreen() {
          setPanelState((prev) =>
            prev ? { ...prev, presentation: prev.presentation === "fullscreen" ? "panel" : "fullscreen" } : undefined,
          )
        },
      }
    },
  }
}
