import { expect, test } from "bun:test"
import { evaluateControlledPortion } from "../src/controlled-evaluator.js"
import { ControlledTaskFixture } from "./t05-host/controlled-task.js"

const claim = { record: { kind: "ledger" as const, store_id: "store", session_id: "session", record_id: "request" }, revision: "r1", slot: 0 }

test("the source owns independent portion histories and checks currentness", () => {
  const source = new ControlledTaskFixture(claim)
  expect(source.readClaim(claim).map(x => x.history.scope.portion)).toEqual(["rollback", "inventory"])
  expect(source.readClaim({ ...claim, revision: "r2" })).toEqual([])
  expect(source.readClaim({ ...claim, slot: 1 })).toEqual([])
  const rollback = source.read("rollback")
  const inventory = source.read("inventory")
  expect(evaluateControlledPortion(rollback.history).state).toBe("resolved")
  expect(evaluateControlledPortion(inventory.history).state).toBe("outstanding")
  expect(rollback.current()).toBe(true)
  source.withdraw("inventory")
  expect(source.read("rollback").history).toEqual(rollback.history)
  expect(rollback.current()).toBe(true)
  expect(inventory.current()).toBe(false)
  expect(source.changeUnrelated()).toBe(3)
  expect(source.read("rollback").history).toEqual(rollback.history)
  expect(rollback.current()).toBe(true)
  source.withdraw("rollback")
  expect(rollback.current()).toBe(false)
  expect(evaluateControlledPortion(source.read("rollback").history).state).toBe("unknown")
})

test("a consumer cannot mutate the owned source through a returned snapshot", () => {
  const source = new ControlledTaskFixture(claim)
  const read = source.read("rollback")
  read.history.versions.pop()
  expect(read.current()).toBe(false)
  expect(evaluateControlledPortion(source.read("rollback").history).state).toBe("resolved")
})
