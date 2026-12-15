import { expect, test } from "bun:test"
import { controlledBasisDigest, evaluateControlledPortion } from "../src/controlled-evaluator.js"
import { ControlledTaskFixture } from "./t05-host/controlled-task.js"

const claim = { record: { kind: "ledger" as const, store_id: "store", session_id: "session", record_id: "request" }, revision: "r1", slot: 0 }

test("the source owns independent portion histories and checks currentness", () => {
  const source = new ControlledTaskFixture(claim, claim)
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
  const source = new ControlledTaskFixture(claim, claim)
  const read = source.read("rollback")
  read.history.versions.pop()
  expect(read.current()).toBe(false)
  expect(evaluateControlledPortion(source.read("rollback").history).state).toBe("resolved")
})

test("private basis binds admitted independent histories, not hidden siblings", () => {
  const source = new ControlledTaskFixture(claim, claim)
  const rollback = source.read("rollback").history
  const inventory = source.read("inventory").history
  const basis = controlledBasisDigest([rollback], [])
  expect(basis).toBeDefined()
  expect(controlledBasisDigest([{...rollback,request:{...claim,slot:1}}], [])).not.toBe(basis)
  expect(controlledBasisDigest([], [])).toBeUndefined()
  source.withdraw("inventory")
  source.changeUnrelated()
  expect(controlledBasisDigest([source.read("rollback").history], [])).toBe(basis)
  expect(controlledBasisDigest([inventory, rollback], [])).toBe(controlledBasisDigest([rollback, inventory], []))
  const changed = structuredClone(rollback)
  const act = changed.versions[2]!.event
  if (act.kind !== "act" || act.act.support.kind !== "rationale") throw new Error("fixture")
  act.act.support.text = "Different supporting evidence."
  expect(evaluateControlledPortion(changed).state).toBe(evaluateControlledPortion(rollback).state)
  expect(controlledBasisDigest([changed], [])).not.toBe(basis)
})

test("private basis records only exact admitted supporting pins", () => {
  const history = new ControlledTaskFixture(claim, claim).read("rollback").history
  const event = history.versions[2]!.event
  if (event.kind !== "act") throw new Error("fixture")
  const pin = { ...claim, record: { ...claim.record, record_id: "evidence" } }
  event.act.support = { kind: "pin", pin }
  const without = controlledBasisDigest([history], [])
  expect(controlledBasisDigest([history], [{ ...pin, slot: 1 }])).toBe(without)
  expect(controlledBasisDigest([history], [pin])).not.toBe(without)
  expect(evaluateControlledPortion(history, [pin]).state).toBe("resolved")
  expect(evaluateControlledPortion(history, [{ ...pin, slot: 1 }]).state).toBe("unknown")
})
