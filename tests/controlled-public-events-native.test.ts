import { expect, test } from "bun:test"
import { validatePublicEvents } from "../src/controlled-public-events.js"
import { ControlledTaskFixture } from "./t05-host/controlled-task.js"

const claim = { record: { kind: "ledger" as const, store_id: "store", session_id: "session", record_id: "claim" }, revision: "r1", slot: 0 }

test("designated public events correspond exactly to the owned portion stream, not recipient admission", () => {
  const owner = new ControlledTaskFixture(claim, claim)
  const { history, publicEvents } = owner.read("rollback")
  expect(validatePublicEvents(history, publicEvents)).toEqual(publicEvents)
  expect(publicEvents.map(x => x.version)).toEqual([1, 2, 3])
  const altered = structuredClone(publicEvents)
  altered[0]!.event = { kind: "withdraw-mandate", id: "other", version: "1" }
  expect(validatePublicEvents(history, altered)).toBeUndefined()
  expect(validatePublicEvents(history, publicEvents.slice(1))).toBeUndefined()
  expect(validatePublicEvents(history, publicEvents.map((x, i) => i ? x : { ...x, secret: "unsafe" }))).toBeUndefined()
  expect(validatePublicEvents(history, publicEvents.map((x, i) => i ? x : { ...x, task: "other" }))).toBeUndefined()
  const nested = publicEvents.map((x, i) => i ? x : { ...x, event: { ...x.event, secret: "unsafe" } })
  expect(validatePublicEvents(history, nested)).toBeUndefined()
  const wrongScope = { ...history, scope: { ...history.scope, portion: "inventory" } }
  expect(validatePublicEvents(wrongScope, publicEvents)).toBeUndefined()
  owner.withdraw("rollback")
  const updated = owner.read("rollback")
  expect(validatePublicEvents(updated.history, updated.publicEvents)).toEqual(updated.publicEvents)
  expect(validatePublicEvents(updated.history, publicEvents)).toBeUndefined()
})
