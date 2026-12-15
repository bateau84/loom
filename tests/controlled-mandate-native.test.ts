import { expect, test } from "bun:test"
import { matchesControlledMandate, matchesEffectiveControlledMandates, type ControlledAct, type ControlledMandate } from "../src/controlled-mandate.js"

const claim = { record: { kind: "ledger" as const, store_id: "store", session_id: "session", record_id: "request" }, revision: "r1", slot: 0 }
const act: ControlledAct = { namespace: "task-space", task: "task", issuer: "delegate", mandate: { id: "grant", version: "1" },
  kind: "accept", criterion: claim, portion: "rollback", subjectRevision: "subject-1", conditions: "linux" }
const mandate: ControlledMandate = { namespace: "task-space", task: "task", id: "grant", version: "1", delegate: "delegate",
  acts: ["accept"], criterion: claim, portion: "rollback", subjectRevision: "subject-1", conditions: "linux" }

test("a decision matches only its independently supplied exact mandate", () => {
  expect(matchesControlledMandate(act, mandate)).toBe(true)
  expect(matchesControlledMandate(act, { ...mandate, portion: "inventory" })).toBe(false)
  expect(matchesControlledMandate(act, { ...mandate, version: "2" })).toBe(false)
  expect(matchesControlledMandate(act, { ...mandate, delegate: "other" })).toBe(false)
  expect(matchesControlledMandate(act, { ...mandate, acts: ["dismiss"] })).toBe(false)
  expect(matchesControlledMandate(act, { ...mandate, subjectRevision: "subject-2" })).toBe(false)
  expect(matchesControlledMandate(act, { ...mandate, conditions: "windows" })).toBe(false)
  expect(matchesControlledMandate(act, { ...mandate, criterion: { ...claim, slot: 1 } })).toBe(false)
  expect(matchesControlledMandate(act, { ...mandate, criterion: { ...claim, record: { ...claim.record, store_id: "other" } } })).toBe(false)
  expect(matchesControlledMandate(act, { ...mandate, criterion: { ...claim, record: { ...claim.record, session_id: "other" } } })).toBe(false)
  expect(matchesControlledMandate(act, { ...mandate, criterion: { ...claim, record: { ...claim.record, record_id: "other" } } })).toBe(false)
  expect(matchesControlledMandate(act, { ...mandate, criterion: { ...claim, revision: "r2" } })).toBe(false)
  expect(matchesControlledMandate(act, { ...mandate, namespace: "other" })).toBe(false)
  expect(matchesControlledMandate({ ...act, portion: "" }, { ...mandate, portion: "" })).toBe(false)
})

test("a candidate requires its exact mandate independently effective at decision and now", () => {
  expect(matchesEffectiveControlledMandates(act, mandate, mandate)).toBe(true)
  expect(matchesEffectiveControlledMandates(act, undefined, mandate)).toBe(false)
  expect(matchesEffectiveControlledMandates(act, mandate, undefined)).toBe(false)
  expect(matchesEffectiveControlledMandates(act, { ...mandate, version: "2" }, mandate)).toBe(false)
  expect(matchesEffectiveControlledMandates(act, mandate, { ...mandate, portion: "inventory" })).toBe(false)
})
