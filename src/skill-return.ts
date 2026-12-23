// Project only the visible text of a completed native skill call. Do not
// substitute registry text, result.output, or a successful outer execute.
export function skillReturnText(content: unknown): { text: string } | { gap: string } {
  const maxBytes = 128 * 1024
  if (typeof content === "string") {
    if (Buffer.byteLength(content) > maxBytes) return { gap: "content-too-large" }
    return content.trim() ? { text: content } : { gap: "empty-content" }
  }
  if (!Array.isArray(content)) return { gap: "unsupported-content" }
  if (content.length > 128) return { gap: "too-many-blocks" }
  const parts: string[] = []
  let bytes = 0
  for (const block of content) {
    if (!block || block.type !== "text" || typeof block.text !== "string") return { gap: "unsupported-content" }
    bytes += Buffer.byteLength(block.text) + (parts.length ? 1 : 0)
    if (bytes > maxBytes) return { gap: "content-too-large" }
    parts.push(block.text)
  }
  const text = parts.join("\n")
  return text.trim() ? { text } : { gap: "empty-content" }
}
