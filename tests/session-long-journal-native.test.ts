import { test, expect } from "bun:test"
import { createHash } from "node:crypto"
import { workReference } from "../src/collaboration.js"
import { actor, iso, ledgerFile, openOwner, rawRow } from "./helpers/retained-owner.js"

// ADR-007 Confirmation case 16 at its literal scale. An unchanged journal of 30,000 facts has a task link and a same-Session
// citation to fact 20,001. Because handles are sealed, not tabled, reading 400 pages to reach it cannot evict the handle being
// sought: it is valid before the first page, while the pages are read, and after the target appears. (ADR-005's table and its
// 1,000-page cap are what this replaces.) One request per page is the accepted cost, and each request reads every fact's metadata by
// the one readable-fact rule (about 0.6 s per page at 30,000 facts), so this takes a few minutes.

test("16 long journal: a task link and a citation to fact 20,001 of 30,000 are reached by reading from the start, and their handles stay valid throughout", async () => {
  const f = ledgerFile(), o = openOwner(f.file, [{ id: "ses_a" }])
  try {
    await o.listed()
    const action = o.store.create("Ship the cache", "g", actor("ses_a"))
    o.store.savePlan(action.id, 0, [{ id: "t0", kind: "task", title: "Task zero" }], actor("ses_a", "planner"))
    const work_ref = workReference(o.store.action(action.id), o.store.plan(action.id), "t0")
    const TOTAL = 30000, COMPLETION = 20000, OBSERVATION = 20001
    const ids = { completion: "", observation: "" }
    o.db.exec("BEGIN")
    for (let i = 0; i < TOTAL; i++) {
      if (i === COMPLETION) ids.completion = rawRow(o, { session: "ses_a", kind: "completion", at: iso(i), action: action.id, node: "t0", agent: "coder",
        data: { statement: "The 20,001st fact", work_ref, artifact_refs: [], verification: "Performing agent reports work finished; not acceptance or proof" } })
      else if (i === OBSERVATION) ids.observation = rawRow(o, { session: "ses_a", kind: "observation", at: iso(i),
        data: { phase: "started", tool: "bash", message_id: "m", call_id: "c", correlation_key: "k", observer_epoch: "e", input_digest: "d", capture_gap: false } })
      else if (i === TOTAL - 1) rawRow(o, { session: "ses_a", kind: "qa", at: iso(i), agent: "reviewer", id: "qa-cites-fact-20002",
        data: { statement: "Cites the observation", verdict: "fail", evidence_ids: [ids.observation], artifact_refs: [], verification: "x" } })
      else rawRow(o, { session: "ses_a", kind: "claim", at: iso(i), data: { statement: "fact " + i, evidence_ids: [], artifact_refs: [], verification: "x" } })
    }
    o.db.exec("COMMIT")
    const handleOf = (id: string) => {
      const row = o.db.query("SELECT seq,data FROM ledger WHERE id=?").get(id) as { seq: number; data: string }
      return o.inventory.entries.seal({ session: "ses_a", seq: row.seq, record_id: id, sha256: createHash("sha256").update(row.data, "utf8").digest("hex") })!
    }
    const [completion, observation, qa] = [handleOf(ids.completion), handleOf(ids.observation), handleOf("qa-cites-fact-20002")]
    // The handles are valid before a single page has been read: nothing about them depends on a table.
    expect((await o.open("ses_a", completion)).entry).toMatchObject({ kind: "completion-reported", text: "The 20,001st fact" })
    // The Plan answer links that exact fact, with the same handle the list will show.
    const actionHandle = JSON.parse(o.actions.list(o.handle("ses_a").handle)).actions[0].handle as string
    const linked = JSON.parse(await o.plan("ses_a", actionHandle)).plan.nodes[0].progress.last_report.entry
    expect(linked).toEqual({ session: o.handle("ses_a").handle, entry: completion })
    // And the citing record's detail links the other fact, again with the handle the list will show.
    expect(JSON.parse(await o.entry("ses_a", qa)).entry.links.map((link: { entry: string }) => link.entry)).toEqual([observation])
    // Read from the start, as the page does, until the target appears: one request per page, none empty, none past the journal bound.
    let continuation: string | undefined, pages = 0, found = false
    for (; pages < 100000 / 50 && !found;) {
      const page = await o.parse("ses_a", continuation)
      pages++
      expect(page.facts.length).toBeGreaterThan(0)
      found = page.facts.some((fact: { entry: string }) => fact.entry === completion) && page.facts.some((fact: { entry: string }) => fact.entry === observation)
      continuation = page.continuation
      if (!continuation && !found) throw new Error("the journal ended before the target appeared")
    }
    expect(pages).toBe(Math.floor(COMPLETION / 50) + 1) // Facts 20,001 and 20,002 share the 401st page.
    // Still valid after 401 reads: the same row, the same bytes, the same handle.
    expect((await o.open("ses_a", completion)).entry.text).toBe("The 20,001st fact")
    expect((await o.open("ses_a", observation)).entry).toMatchObject({ kind: "tool-started", tool: "bash" })
  } finally { o.close(); f.done() }
}, 900000)
