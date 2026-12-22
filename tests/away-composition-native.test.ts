import { describe, expect, test } from "bun:test"
import { awayComposition } from "../src/foreign-history.js"
import type { RootsScope, RootsSnapshot, RootsSource } from "../src/session-roots-catalog.js"

// The composition's answer to ARD-022 decision 1 for the routes that take a `ForeignAdmission` (`awayComposition`): placement under each record's own project, and a
// verdict that reads exactly that snapshot. It reads nothing else, so the whole of it is these two functions.

const admitting = (...ids: string[]): RootsSnapshot => ({ placement: { available: true, admitted: new Set(ids) }, lookups: new Map() })
const UNAVAILABLE: RootsSnapshot = { placement: { available: false }, lookups: new Map() }

function sourceOver(answer: (records: readonly Record<string, unknown>[], scope: RootsScope | undefined) => RootsSnapshot) {
  const asked: Array<{ ids: string[]; scope: RootsScope | undefined }> = []
  const decided: unknown[] = []
  const source: RootsSource & { extra: string } = {
    extra: "kept",
    snapshot: (records, scope) => { asked.push({ ids: records.map(record => String(record.id)), scope }); return answer(records, scope) },
    decide: run => { decided.push(run); return run({ hPost: 0, marksSince: () => "clear" }) },
  }
  return { source, asked, decided }
}

describe("awayComposition (ARD-022 decision 1, for the routes that classify a Session this instance cannot read)", () => {
  test("every placement snapshot of the routes it serves is asked under the database scope, and the rest of the source is untouched", () => {
    const { source, asked, decided } = sourceOver(() => admitting("ses_x"))
    const { source: routed } = awayComposition(source)
    expect(routed.snapshot([{ id: "ses_x" }]).placement).toEqual({ available: true, admitted: new Set(["ses_x"]) })
    expect(asked).toEqual([{ ids: ["ses_x"], scope: "database" }])
    expect(routed.extra).toBe("kept")
    expect(routed.decide(({ hPost }) => hPost)).toBe(0)
    expect(decided).toHaveLength(1)
    expect(awayComposition(source).source).not.toBe(source) // the given source is never changed
    expect(source.snapshot([{ id: "ses_y" }]).placement.available && asked.at(-1)!.scope).toBe(undefined)
  })

  test("the verdict is eligible-elsewhere exactly when the snapshot it was given admitted the record, and refused for everything else", () => {
    const { foreign } = awayComposition(sourceOver(() => admitting()).source)
    const record = { id: "ses_x" }
    expect(foreign.verdict({ record, snapshot: admitting("ses_x", "ses_z") })).toBe("eligible-elsewhere")
    expect(foreign.verdict({ record, snapshot: admitting("ses_z") })).toBe("refused") // another record's admission is not this one's
    expect(foreign.verdict({ record, snapshot: admitting() })).toBe("refused")
    expect(foreign.verdict({ record, snapshot: UNAVAILABLE })).toBe("refused") // never an answer from a snapshot that could not say
    expect(foreign.verdict({ record: {}, snapshot: admitting("undefined") })).toBe("refused") // a record with no ID is never admitted by accident
    expect(foreign.verdict({ record: { id: 7 }, snapshot: admitting("7") })).toBe("refused")
  })

  test("it gives the verdict nothing but the two values it is handed: no read, no Store, no registry", () => {
    const { foreign } = awayComposition(sourceOver(() => admitting()).source)
    expect(Object.keys(foreign)).toEqual(["verdict"])
    expect(Object.isFrozen(foreign)).toBe(true)
    expect(foreign.verdict.length).toBe(1)
  })
})
