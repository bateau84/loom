import { expect, test } from "bun:test"
import { evaluateControlledTask, evaluateControlledPortion, type ControlledPortionHistory, type ControlledSnapshot } from "../src/controlled-evaluator.js"
import { validatePublicEvents } from "../src/controlled-public-events.js"

const claim = { record: { kind: "ledger" as const, store_id: "store", session_id: "session", record_id: "request" }, revision: "r1", slot: 0 }
const scope = { namespace: "space", task: "task", criterion: claim, portion: "rollback", subjectRevision: "s1", conditions: "linux" }
const grant = { ...scope, id: "g", version: "1", delegate: "delegate", acts: ["accept", "dismiss"] as const }
const act = { ...scope, id: "a", issuer: "delegate", mandate: { id: "g", version: "1" }, kind: "accept" as const, predecessors: [], support: { kind: "rationale" as const, text: "checked" } }
const snapshot: ControlledSnapshot = { namespace: "space", task: "task", currentVersion: 4, versions: [
  { version: 1, event: { kind: "commitment", scope } },
  { version: 2, event: { kind: "commitment", scope: { ...scope, portion: "inventory" } } },
  { version: 3, event: { kind: "mandate", mandate: grant } },
  { version: 4, event: { kind: "act", act } },
] }

test("derives scoped decisions from the source inventory and mandate history", () => {
  expect(evaluateControlledTask(snapshot).map(x => [x.portion, x.state])).toEqual([["rollback", "resolved"], ["inventory", "outstanding"]])
  const wrong: ControlledSnapshot = { ...snapshot, versions: snapshot.versions.map(v =>
    v.event.kind === "mandate" ? { ...v, event: { kind: "mandate", mandate: { ...v.event.mandate, portion: "inventory" } } } : v) }
  expect(evaluateControlledTask(wrong).map(x => x.state)).toEqual(["outstanding", "outstanding"])
})

test("each state retains its exact commitment scope when portion labels collide", () => {
  const outstanding = { ...scope, criterion: { ...claim, slot: 1 }, subjectRevision: "s2", conditions: "windows" }
  const unknown = { ...scope, criterion: { ...claim, record: { ...claim.record, record_id: "other" } }, subjectRevision: "s3", conditions: "mac" }
  const versions: ControlledSnapshot["versions"] = [
    { version: 1, event: { kind: "commitment", scope: unknown } },
    { version: 2, event: { kind: "commitment", scope: outstanding } },
    { version: 3, event: { kind: "commitment", scope } },
    { version: 4, event: { kind: "mandate", mandate: grant } },
    { version: 5, event: { kind: "act", act } },
    { version: 6, event: { kind: "applicability", scope: { ...unknown, conditions: "changed" } } },
  ]
  const results = evaluateControlledTask({ ...snapshot, currentVersion: 6, versions })
  expect(results.map(({ scope: resultScope, state }) => ({ scope: resultScope, state }))).toEqual([
    { scope: unknown, state: "unknown" },
    { scope: outstanding, state: "outstanding" },
    { scope, state: "resolved" },
  ])
})

test("an act cannot resolve a commitment introduced later", () => {
  const versions = [
    { version: 1, event: { kind: "mandate" as const, mandate: grant } },
    { version: 2, event: { kind: "act" as const, act } },
    { version: 3, event: { kind: "commitment" as const, scope } },
  ]
  expect(evaluateControlledTask({ ...snapshot, currentVersion: 3, versions })[0]?.state).toBe("unknown")
})

test("changed current subject or conditions invalidate the old act", () => {
  for (const changed of [{ subjectRevision: "s2" }, { conditions: "windows" }]) {
    const versions: ControlledSnapshot["versions"] = [...snapshot.versions,
      { version: 5, event: { kind: "applicability", scope: { ...scope, ...changed } } }]
    expect(evaluateControlledTask({ ...snapshot, currentVersion: 5, versions }).map(x => x.state))
      .toEqual(["unknown", "outstanding"])
  }
  const versions: ControlledSnapshot["versions"] = [
    ...snapshot.versions.slice(0, 3),
    { version: 4, event: { kind: "applicability", scope: { ...scope, subjectRevision: "s2" } } },
    { version: 5, event: { kind: "act", act } },
    { version: 6, event: { kind: "applicability", scope } },
  ]
  expect(evaluateControlledTask({ ...snapshot, currentVersion: 6, versions })[0]?.state).toBe("unknown")
})

test("evidence support requires an independently admitted exact pin", () => {
  const pin = { ...claim, record: { ...claim.record, record_id: "evidence" } }
  const versions: ControlledSnapshot["versions"] = snapshot.versions.map(v =>
    v.event.kind === "act" ? { ...v, event: { kind: "act", act: { ...act, support: { kind: "pin", pin } } } } : v)
  const input = { ...snapshot, versions }
  expect(evaluateControlledTask(input)[0]?.state).toBe("unknown")
  expect(evaluateControlledTask(input, [{ ...pin, revision: "r2" }])[0]?.state).toBe("unknown")
  expect(evaluateControlledTask(input, [pin])[0]?.state).toBe("resolved")
})

test("missing coverage and support remain unknown, unsupported challengers do not veto", () => {
  expect(evaluateControlledTask({ ...snapshot, versions: snapshot.versions.filter(v => v.version !== 3) }).map(x => x.state)).toEqual(["unknown", "unknown"])
  const missing: ControlledSnapshot = { ...snapshot, versions: snapshot.versions.map(v =>
    v.event.kind === "act" ? { ...v, event: { kind: "act", act: { ...act, support: { kind: "missing" } } } } : v) }
  expect(evaluateControlledTask(missing).map(x => x.state)).toEqual(["unknown", "outstanding"])
  const challenger = { ...act, id: "b", kind: "dismiss" as const, support: { kind: "unsupported" as const } }
  expect(evaluateControlledTask({ ...snapshot, currentVersion: 5, versions: [...snapshot.versions, { version: 5, event: { kind: "act", act: challenger } }] }).map(x => x.state)).toEqual(["resolved", "outstanding"])
})

test("conflicting acts require explicit eligible succession and revocation is unknown", () => {
  const other = { ...act, id: "b", kind: "dismiss" as const }
  const conflict: ControlledSnapshot = { ...snapshot, currentVersion: 5, versions: [...snapshot.versions, { version: 5, event: { kind: "act", act: other } }] }
  expect(evaluateControlledTask(conflict).map(x => x.state)).toEqual(["unknown", "outstanding"])
  const successor: ControlledSnapshot = { ...snapshot, currentVersion: 5, versions: [...snapshot.versions, { version: 5, event: { kind: "act", act: { ...other, predecessors: ["a"] } } }] }
  const result = evaluateControlledTask(successor)
  expect(result.map(x => x.state)).toEqual(["resolved", "outstanding"])
  expect(result[0]?.act?.id).toBe("b")
  expect(evaluateControlledTask({ ...snapshot, currentVersion: 5, versions: [...snapshot.versions, { version: 5, event: { kind: "withdraw-mandate", id: "g", version: "1" } }] }).map(x => x.state)).toEqual(["unknown", "outstanding"])
})

test("independently sourced portion histories retain scoped versions and isolate siblings", () => {
  const history = { scope, request: claim, namespace: "space", task: "task", currentVersion: 3, versions: [
    { version: 1, event: { kind: "commitment" as const, scope } },
    { version: 2, event: { kind: "mandate" as const, mandate: grant } },
    { version: 3, event: { kind: "act" as const, act } },
  ] }
  const secondScope = { ...scope, portion: "inventory" }
  const second = { ...history, scope: secondScope, versions: [
    { version: 1, event: { kind: "commitment" as const, scope: secondScope } },
    { version: 2, event: { kind: "mandate" as const, mandate: { ...grant, portion: "inventory" } } },
    { version: 3, event: { kind: "act" as const, act: { ...act, portion: "inventory" } } },
  ] }
  expect(evaluateControlledPortion(history).state).toBe("resolved")
  expect(evaluateControlledPortion(second).state).toBe("resolved")
  const retained = evaluateControlledPortion(history)
  const hiddenChange = { ...second, currentVersion: 4, versions: [...second.versions,
    { version: 4, event: { kind: "withdraw-mandate" as const, id: "g", version: "1" } }] }
  expect(evaluateControlledPortion(hiddenChange).state).toBe("unknown")
  expect(evaluateControlledPortion(history)).toEqual(retained)
  expect(evaluateControlledPortion({ ...history, currentVersion: 4 }).state).toBe("unknown")
  expect(evaluateControlledPortion({ ...history, versions: [
    history.versions[0]!, second.versions[1]!, history.versions[2]!,
  ] }).state).toBe("unknown")
  expect(evaluateControlledPortion({ ...history, versions: [history.versions[1]!, history.versions[2]!] }).state).toBe("unknown")
  expect(evaluateControlledPortion({ ...history, versions: [
    history.versions[0]!, history.versions[1]!, { ...history.versions[2]!, version: 4 },
  ] }).state).toBe("unknown")
  expect(evaluateControlledPortion({ ...history, currentVersion: 4, versions: [...history.versions,
    { version: 4, event: { kind: "applicability", scope: { ...scope, conditions: "changed" } } },
  ] }).state).toBe("unknown")
})

test("a cited cross-portion original needs an independently admitted exact target", () => {
  const target = { ...scope, criterion: { ...claim, slot: 1 }, portion: "inventory" }
  const crossGrant = { ...grant, ...target }
  const makeHistory = (mandate: typeof grant) => ({ namespace: "space", task: "task", scope, request: claim, currentVersion: 3, versions: [
    { version: 1, event: { kind: "commitment" as const, scope } },
    { version: 2, event: { kind: "mandate" as const, mandate } },
    { version: 3, event: { kind: "act" as const, act } },
  ] })
  const local = makeHistory(grant), cross = makeHistory(crossGrant)
  const originals = (history: ControlledPortionHistory) => history.versions.map(({ version, event }) =>
    ({ namespace: history.namespace, task: history.task, criterion: scope.criterion, portion: scope.portion, version, event }))
  const context = [{ mandate: crossGrant, target }]
  expect(evaluateControlledPortion(local).state).toBe("resolved")
  expect(evaluateControlledPortion(cross).state).toBe("unknown")
  expect(validatePublicEvents(cross, originals(cross))).toBeUndefined()
  expect(evaluateControlledPortion(cross, [], context).state).toBe("outstanding")
  expect(validatePublicEvents(cross, originals(cross), context)).toEqual(originals(cross))
  expect(evaluateControlledPortion(cross, [], [{ mandate: crossGrant, target: { ...target, subjectRevision: "stale" } }]).state).toBe("unknown")
  expect(evaluateControlledPortion(cross, [], [{ mandate: { ...crossGrant, version: "2" }, target }]).state).toBe("unknown")
  expect(validatePublicEvents(cross, originals(cross), [{ mandate: crossGrant, target: { ...target, task: "other" } }])).toBeUndefined()
  const changedOriginals = originals(cross).map((entry, index) => index === 1 ? { ...entry, portion: "inventory" } : entry)
  expect(validatePublicEvents(cross, changedOriginals, context)).toBeUndefined()
  const withdrawn = { ...cross, currentVersion: 4, versions: [...cross.versions,
    { version: 4, event: { kind: "withdraw-mandate" as const, id: "g", version: "1" } }] }
  expect(evaluateControlledPortion(withdrawn, [], context).state).toBe("unknown")
  expect(validatePublicEvents(withdrawn, originals(withdrawn), context)).toBeUndefined()
  const uncited = { ...cross, versions: [cross.versions[0]!, cross.versions[1]!,
    { version: 3, event: { kind: "act" as const, act: { ...act, mandate: { id: "other", version: "1" } } } }] }
  expect(evaluateControlledPortion(uncited, [], context).state).toBe("unknown")
  expect(validatePublicEvents(uncited, originals(uncited), context)).toBeUndefined()
})
