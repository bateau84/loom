import { expect, test } from "bun:test"
import { controlledBasisDigest, evaluateControlledPortion } from "../src/controlled-evaluator.js"
import { ControlledTaskFixture } from "./t05-host/controlled-task.js"
import type { NativeReadInvocation } from "../src/semantic-native-read.js"

const claim = { record: { kind: "ledger" as const, store_id: "store", session_id: "session", record_id: "request" }, revision: "r1", slot: 0 }

test("synthetic owner designates one exact portion for the actual invocation", () => {
  const source = new ControlledTaskFixture(claim, claim)
  const actual: NativeReadInvocation = { invocation: { sessionID: "recipient", agent: "agent", messageID: "message", callID: "call" },
    location: { directory: "/work", project_id: "project", workspace_id: null, state_path: "/state" },
    codemode: false, purpose: "history", signal: new AbortController().signal }
  expect(source.readDesignated("rollback", actual, "store")).toBeUndefined()
  source.designate("rollback", actual, "store")
  for (const other of [
    { ...actual, invocation: { ...actual.invocation, sessionID: "other" } },
    { ...actual, invocation: { ...actual.invocation, callID: "other" } },
    { ...actual, location: { ...actual.location, project_id: "other" } },
    { ...actual, purpose: "record-reference" as const },
    { ...actual, codemode: true },
  ]) expect(source.readDesignated("rollback", other, "store")).toBeUndefined()
  expect(source.readDesignated("rollback", actual, "other-store")).toBeUndefined()
  expect(source.readDesignated("inventory", actual, "store")).toBeUndefined()
  const original = source.readDesignated("rollback", actual, "store")!
  expect(original.publicEvents).toHaveLength(3)
  expect(original.current()).toBe(true)
  source.changeUnrelated()
  source.withdraw("inventory")
  expect(original.current()).toBe(true)
  source.withdraw("rollback")
  expect(original.current()).toBe(false)
  expect(source.readDesignated("rollback", actual, "store")).toBeUndefined()
  source.designate("rollback", actual, "store")
  const fresh = source.readDesignated("rollback", actual, "store")!
  expect(fresh.publicEvents.at(-1)?.event.kind).toBe("withdraw-mandate")
  expect(fresh.current()).toBe(true)
  fresh.publicEvents.pop()
  expect(fresh.current()).toBe(false)
  expect(original.current()).toBe(false)
})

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
