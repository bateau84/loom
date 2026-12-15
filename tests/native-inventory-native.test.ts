import { expect, test } from "bun:test"
import { nativeInventoryPage } from "../src/native-inventory.js"

test("private inventory page exposes only admitted identity, archive state and continuation", async () => {
  const admitted: Record<string, unknown>[] = []
  const page = await nativeInventoryPage([
    { id: "local", title: "native only", parentID: "parent", time: { archived: 1 }, local: true },
    { id: "local", title: "foreign duplicate", local: false },
    { id: "local", title: "second local", local: true },
    { id: "unarchived", local: true },
  ], "next", async row => row.local === true, row => admitted.push(row))
  expect(page).toEqual({ rows: [
    { id: "local", archived: true }, { id: "local", archived: false }, { id: "unarchived", archived: false },
  ], next: "next" })
  expect(admitted.map(row => row.title)).toEqual(["native only", "second local", undefined])
})
