/** Internal projection; the native adapter retains any native-only metadata. */
export async function nativeInventoryPage(
  data: unknown[],
  next: string | null,
  isLocal: (session: Record<string, unknown>) => Promise<boolean>,
  onAdmitted: (session: Record<string, unknown>) => void,
): Promise<{ rows: Array<{ id: string; archived: boolean }>; next: string | null }> {
  const rows: Array<{ id: string; archived: boolean }> = []
  for (const raw of data) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Expected an object")
    const session = raw as Record<string, unknown>
    if (typeof session.id !== "string" || !await isLocal(session)) continue
    const time = session.time && typeof session.time === "object" && !Array.isArray(session.time)
      ? session.time as Record<string, unknown> : {}
    rows.push({ id: session.id, archived: time.archived !== undefined && time.archived !== null })
    onAdmitted(session)
  }
  return { rows, next }
}
