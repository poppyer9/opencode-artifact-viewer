import path from "node:path"
import type { DialogSelectOption, FileSystemEntry, PluginContext, WorkspaceFileInfo } from "./types.ts"

export interface LineRange {
  readonly start: number
  readonly end?: number
}

export interface NormalizedFileTarget {
  readonly raw: string
  readonly target: string
  readonly kind: "path" | "query"
  readonly lineRange?: LineRange
}

const MARKDOWN_EXT_RE = /\.(?:md|mdx|markdown)$/i
const BINARY_EXT_SET = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".ico",
  ".bmp",
  ".avif",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".tgz",
  ".wasm",
  ".bin",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".mp3",
  ".wav",
  ".mp4",
  ".webm",
  ".mov",
  ".ttf",
  ".otf",
  ".woff",
  ".woff2",
])
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:[\\/]/
const SLASH_WINDOWS_DRIVE_RE = /^\/[a-zA-Z]:\//
const MD_LINK_RE = /^\[[^\]]*\]\(([^)]+)\)$/
const HASH_LINE_RE = /#L(\d+)(?:-L?(\d+))?$/i
const COLON_LINE_RE = /:(\d+)(?:-(\d+))?$/
const HAS_EXTENSION_RE = /(?:^|\/)[^/]+\.[a-zA-Z0-9_-]+$/

function stripOuterWrappers(input: string): string {
  let value = input.trim()
  while (value.length >= 2) {
    const first = value[0]
    const last = value[value.length - 1]
    if (
      (first === '"' && last === '"') ||
      (first === "'" && last === "'") ||
      (first === "`" && last === "`") ||
      (first === "<" && last === ">")
    ) {
      value = value.slice(1, -1).trim()
      continue
    }
    break
  }
  return value
}

function parseLineRange(startRaw: string, endRaw?: string): LineRange | undefined {
  const start = Number.parseInt(startRaw, 10)
  if (!Number.isFinite(start) || start <= 0) return undefined
  if (!endRaw) return { start }
  const end = Number.parseInt(endRaw, 10)
  if (!Number.isFinite(end) || end <= 0) return { start }
  return { start, end }
}

function stripLineSuffix(value: string): { path: string; lineRange?: LineRange } {
  const hashMatch = HASH_LINE_RE.exec(value)
  if (hashMatch) {
    return {
      path: value.slice(0, hashMatch.index),
      lineRange: parseLineRange(hashMatch[1]!, hashMatch[2]),
    }
  }

  const colonMatch = COLON_LINE_RE.exec(value)
  if (colonMatch) {
    const prefix = value.slice(0, colonMatch.index)
    // Avoid misreading a bare Windows drive prefix (e.g. `C:`) as a line suffix.
    if (prefix.length > 0 && !(prefix.length === 1 && /^[a-zA-Z]$/.test(prefix))) {
      return {
        path: prefix,
        lineRange: parseLineRange(colonMatch[1]!, colonMatch[2]),
      }
    }
  }

  return { path: value }
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function parseFileUri(value: string): { path: string; lineRange?: LineRange } | undefined {
  if (!/^file:\/\//i.test(value)) return undefined
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return undefined
  }
  if (parsed.protocol !== "file:") return undefined
  let pathname = safeDecodeURIComponent(parsed.pathname)
  if (SLASH_WINDOWS_DRIVE_RE.test(pathname)) {
    pathname = pathname.slice(1)
  }
  const hashMatch = HASH_LINE_RE.exec(parsed.hash)
  const lineRange = hashMatch ? parseLineRange(hashMatch[1]!, hashMatch[2]) : undefined
  return { path: pathname, lineRange }
}

function normalizePosixSeparators(value: string): string {
  return WINDOWS_DRIVE_RE.test(value) ? value.replaceAll("\\", "/") : value
}

function relativizeToWorkspace(targetPath: string, workspaceDir?: string): string {
  if (!workspaceDir) return targetPath
  const normWs = normalizePosixSeparators(workspaceDir).replace(/\/+$/, "")
  const normTarget = normalizePosixSeparators(targetPath)
  if (!normWs) return normTarget

  if (WINDOWS_DRIVE_RE.test(normWs) && WINDOWS_DRIVE_RE.test(normTarget)) {
    if (normTarget.toLowerCase().startsWith(`${normWs.toLowerCase()}/`)) {
      return normTarget.slice(normWs.length + 1)
    }
    return normTarget
  }

  if (normTarget.startsWith(`${normWs}/`)) {
    return normTarget.slice(normWs.length + 1)
  }
  return normTarget
}

/**
 * Normalize a raw `/review-file` target into either a direct file path or a bare fuzzy query.
 * Supports `@file`, `file://` URIs, Markdown links, quotes/backticks/angle brackets, and line suffixes.
 */
export function normalizeFileReviewTarget(raw: string, workspaceDir?: string): NormalizedFileTarget | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined

  let working = stripOuterWrappers(trimmed)
  if (!working) return undefined

  let explicitPath = false
  const mdMatch = MD_LINK_RE.exec(working)
  if (mdMatch) {
    working = stripOuterWrappers(mdMatch[1]!)
    explicitPath = true
  }

  if (working.startsWith("@")) {
    working = stripOuterWrappers(working.slice(1))
    explicitPath = true
  }
  if (!working) return undefined

  let lineRange: LineRange | undefined
  const uriParsed = parseFileUri(working)
  if (uriParsed) {
    working = uriParsed.path
    lineRange = uriParsed.lineRange
    explicitPath = true
  } else {
    const stripped = stripLineSuffix(working)
    working = stripped.path
    lineRange = stripped.lineRange
    if (lineRange) explicitPath = true
  }

  working = working.trim()
  if (!working) return undefined

  if (working.startsWith("./")) {
    working = working.slice(2)
    explicitPath = true
  }

  const normalized = relativizeToWorkspace(working, workspaceDir)
  if (!normalized) return undefined

  const isPath =
    explicitPath ||
    normalized.includes("/") ||
    normalized.includes("\\") ||
    normalized.startsWith(".") ||
    HAS_EXTENSION_RE.test(normalized)

  return {
    raw: trimmed,
    target: normalized,
    kind: isPath ? "path" : "query",
    ...(lineRange ? { lineRange } : {}),
  }
}

/** Fetch and decode a Workspace File via OpenCode's protocol-only `client.file.read` API. */
export async function readWorkspaceFile(context: PluginContext, filePath: string): Promise<WorkspaceFileInfo> {
  const fileApi = context.client.file
  if (!fileApi) throw new Error("Workspace file review requires OpenCode file API")
  const bytes = await fileApi.read(
    context.location ? { path: filePath, location: context.location } : { path: filePath },
  )
  return decodeFileBytes(filePath, bytes)
}

/** Decode raw bytes returned by `client.file.read` into a `WorkspaceFileInfo`. */
export function decodeFileBytes(filePath: string, bytes: Uint8Array): WorkspaceFileInfo {
  const title = path.posix.basename(filePath) || filePath
  const ext = path.posix.extname(filePath).toLowerCase()
  const sizeBytes = bytes.byteLength
  const id = `file:${filePath}`

  if (BINARY_EXT_SET.has(ext) || bytes.includes(0)) {
    return { id, path: filePath, title, content: "", binary: true, sizeBytes }
  }

  try {
    const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    return { id, path: filePath, title, content, sizeBytes }
  } catch {
    return { id, path: filePath, title, content: "", binary: true, sizeBytes }
  }
}

function isMarkdownPath(filePath: string): boolean {
  return MARKDOWN_EXT_RE.test(filePath)
}

/** Build `ui.dialog.select` options from `client.file.find` entries, prioritizing Markdown files. */
export function buildFilePickerOptions(entries: readonly FileSystemEntry[]): DialogSelectOption<string>[] {
  const seen = new Set<string>()
  const markdown: DialogSelectOption<string>[] = []
  const other: DialogSelectOption<string>[] = []

  for (const entry of entries) {
    if (entry.type !== "file") continue
    const clean = entry.path.trim()
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    const isMd = isMarkdownPath(clean)
    const option: DialogSelectOption<string> = {
      title: clean,
      value: clean,
      category: isMd ? "Markdown" : "Other files",
    }
    if (isMd) markdown.push(option)
    else other.push(option)
  }

  return [...markdown, ...other]
}

function subsequenceScore(query: string, candidate: string): number {
  let qi = 0
  let gaps = 0
  let lastIdx = -1
  for (let ci = 0; ci < candidate.length && qi < query.length; ci++) {
    if (candidate[ci] === query[qi]) {
      if (lastIdx >= 0) gaps += ci - lastIdx - 1
      lastIdx = ci
      qi++
    }
  }
  return qi === query.length ? gaps : -1
}

/** Fuzzy-filter file picker options for `ui.dialog.select`, preserving Markdown-first order when empty. */
export function filterFilePickerOptions(
  query: string,
  options: readonly DialogSelectOption<string>[],
): readonly DialogSelectOption<string>[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return options

  const scored: Array<{ option: DialogSelectOption<string>; rank: number; tie: number }> = []
  for (let i = 0; i < options.length; i++) {
    const option = options[i]!
    const value = option.value.toLowerCase()
    const base = path.posix.basename(value)
    if (base === needle || value === needle) {
      scored.push({ option, rank: 0, tie: i })
    } else if (base.startsWith(needle) || value.startsWith(needle)) {
      scored.push({ option, rank: 1, tie: i })
    } else if (value.includes(needle)) {
      scored.push({ option, rank: 2, tie: i })
    } else {
      const gaps = subsequenceScore(needle, value)
      if (gaps >= 0) {
        scored.push({ option, rank: 3 + gaps / 1000, tie: i })
      }
    }
  }

  scored.sort((a, b) => a.rank - b.rank || a.tie - b.tie)
  return scored.map((item) => item.option)
}
