import { describe, expect, test } from "bun:test"
import {
  buildFilePickerOptions,
  decodeFileBytes,
  filterFilePickerOptions,
  normalizeFileReviewTarget,
} from "../src/file-target.ts"

describe("normalizeFileReviewTarget", () => {
  const ws = "/home/user/project"

  test("returns undefined for blank or whitespace-only input", () => {
    expect(normalizeFileReviewTarget("", ws)).toBeUndefined()
    expect(normalizeFileReviewTarget("   \t\n  ", ws)).toBeUndefined()
  })

  test("strips OpenCode @ mention prefix and optional line/range suffix", () => {
    expect(normalizeFileReviewTarget("@docs/SPEC.md", ws)).toEqual({
      raw: "@docs/SPEC.md",
      target: "docs/SPEC.md",
      kind: "path",
    })
    expect(normalizeFileReviewTarget("@docs/SPEC.md#L10-L20", ws)).toEqual({
      raw: "@docs/SPEC.md#L10-L20",
      target: "docs/SPEC.md",
      kind: "path",
      lineRange: { start: 10, end: 20 },
    })
    expect(normalizeFileReviewTarget("@docs/SPEC.md:10-20", ws)).toEqual({
      raw: "@docs/SPEC.md:10-20",
      target: "docs/SPEC.md",
      kind: "path",
      lineRange: { start: 10, end: 20 },
    })
    expect(normalizeFileReviewTarget('@"docs/my file.md"', ws)).toEqual({
      raw: '@"docs/my file.md"',
      target: "docs/my file.md",
      kind: "path",
    })
  })

  test("normalizes file:// URIs, localhost, percent-encoding, and relativizes inside workspaceDir", () => {
    expect(normalizeFileReviewTarget("file:///home/user/project/docs/SPEC.md", ws)).toEqual({
      raw: "file:///home/user/project/docs/SPEC.md",
      target: "docs/SPEC.md",
      kind: "path",
    })
    expect(normalizeFileReviewTarget("file:///home/user/project/docs/SPEC.md#L10-L20", ws)).toEqual({
      raw: "file:///home/user/project/docs/SPEC.md#L10-L20",
      target: "docs/SPEC.md",
      kind: "path",
      lineRange: { start: 10, end: 20 },
    })
    expect(normalizeFileReviewTarget("file://localhost/home/user/project/my%20doc.md", ws)).toEqual({
      raw: "file://localhost/home/user/project/my%20doc.md",
      target: "my doc.md",
      kind: "path",
    })
    expect(normalizeFileReviewTarget("file:///etc/hosts", ws)).toEqual({
      raw: "file:///etc/hosts",
      target: "/etc/hosts",
      kind: "path",
    })
    expect(normalizeFileReviewTarget("file:///C:/repo/docs/SPEC.md#L5", "C:/repo")).toEqual({
      raw: "file:///C:/repo/docs/SPEC.md#L5",
      target: "docs/SPEC.md",
      kind: "path",
      lineRange: { start: 5 },
    })
  })

  test("extracts target from Markdown links", () => {
    expect(normalizeFileReviewTarget("[SPEC](file:///home/user/project/docs/SPEC.md#L5)", ws)).toEqual({
      raw: "[SPEC](file:///home/user/project/docs/SPEC.md#L5)",
      target: "docs/SPEC.md",
      kind: "path",
      lineRange: { start: 5 },
    })
    expect(normalizeFileReviewTarget("[SPEC](docs/SPEC.md)", ws)).toEqual({
      raw: "[SPEC](docs/SPEC.md)",
      target: "docs/SPEC.md",
      kind: "path",
    })
  })

  test("strips quotes, backticks, angle brackets, leading ./, and classifies bare queries", () => {
    expect(normalizeFileReviewTarget('"docs/SPEC.md:12-20"', ws)).toEqual({
      raw: '"docs/SPEC.md:12-20"',
      target: "docs/SPEC.md",
      kind: "path",
      lineRange: { start: 12, end: 20 },
    })
    expect(normalizeFileReviewTarget("`docs/SPEC.md`", ws)).toEqual({
      raw: "`docs/SPEC.md`",
      target: "docs/SPEC.md",
      kind: "path",
    })
    expect(normalizeFileReviewTarget("<./docs/SPEC.md>", ws)).toEqual({
      raw: "<./docs/SPEC.md>",
      target: "docs/SPEC.md",
      kind: "path",
    })
    expect(normalizeFileReviewTarget("./docs/SPEC.md", ws)).toEqual({
      raw: "./docs/SPEC.md",
      target: "docs/SPEC.md",
      kind: "path",
    })
    expect(normalizeFileReviewTarget("spec", ws)).toEqual({
      raw: "spec",
      target: "spec",
      kind: "query",
    })
  })
})

describe("decodeFileBytes", () => {
  test("decodes UTF-8 text files with file:<path> id and flags binary content", () => {
    const text = decodeFileBytes("docs/SPEC.md", new TextEncoder().encode("# Spec\nHello"))
    expect(text).toEqual({
      id: "file:docs/SPEC.md",
      path: "docs/SPEC.md",
      title: "SPEC.md",
      content: "# Spec\nHello",
      sizeBytes: 12,
    })

    const nul = decodeFileBytes("blob.txt", new Uint8Array([0x61, 0x00, 0x62]))
    expect(nul.binary).toBe(true)
    expect(nul.content).toBe("")
    expect(nul.sizeBytes).toBe(3)

    const img = decodeFileBytes("assets/diagram.png", new Uint8Array([1, 2, 3, 4]))
    expect(img.binary).toBe(true)
    expect(img.content).toBe("")
    expect(img.sizeBytes).toBe(4)
  })
})

describe("file picker options & fuzzy filter", () => {
  test("prioritizes Markdown files over other files and filters fuzzily by path", () => {
    const options = buildFilePickerOptions([
      { path: "src/index.ts", type: "file" },
      { path: "docs", type: "directory" },
      { path: "README.md", type: "file" },
      { path: "docs/SPEC.md", type: "file" },
      { path: "README.md", type: "file" },
    ])

    expect(options.map((o) => o.value)).toEqual(["README.md", "docs/SPEC.md", "src/index.ts"])
    expect(options[0]!.category).toBe("Markdown")
    expect(options[1]!.category).toBe("Markdown")
    expect(options[2]!.category).toBe("Other files")

    expect(filterFilePickerOptions("", options).map((o) => o.value)).toEqual([
      "README.md",
      "docs/SPEC.md",
      "src/index.ts",
    ])
    expect(filterFilePickerOptions("dspc", options).map((o) => o.value)).toEqual(["docs/SPEC.md"])
    expect(filterFilePickerOptions("idx", options).map((o) => o.value)).toEqual(["src/index.ts"])
  })
})
