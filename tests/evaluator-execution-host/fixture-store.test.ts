/** Actual durable fixture-owner accounting; not production inference authority. */
import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ACCOUNT, FixtureStore, MODEL } from "./fixture-store.js"

const hash = (text: string) => createHash("sha256").update(text).digest("hex")
const rootInput = { model: MODEL, agent: "evaluator", kind: "primary", prompt_sha256: hash("controlled input") }
const helperInput = { model: MODEL, agent: "reviewer", native_agent: "reviewer", kind: "primary" }

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "loom-helper-accounting-"))
  mkdirSync(join(root, "config/opencode"), { recursive: true })
  const configuration = JSON.stringify({ automations: false })
  writeFileSync(join(root, "config/opencode/opencode.json"), configuration)
  const policy = { enabled: true, source_enabled: true, composed_learning: true, helper_enabled: true,
    expires_at: new Date(Date.now() + 60000).toISOString(), account: ACCOUNT,
    method: { id: "controlled-method", revision: "test" }, configuration_sha256: hash(configuration) }
  writeFileSync(join(root, "policy.json"), JSON.stringify(policy))
  const store = new FixtureStore(root)
  store.db.query("INSERT INTO fixture_pools(pool_key,capacity,reserved) VALUES ('pool',4,4)").run()
  store.db.query("INSERT INTO fixture_grants(semantic_key,grant_json) VALUES (?,?)")
    .run("issue", JSON.stringify({ expires_at: policy.expires_at, method: policy.method }))
  store.db.query(`INSERT INTO fixture_enrollments(issue_key,session_id,input_id,binding_sha256,pool_key,
    prompt_sha256,mode,expires_at_ms,enabled,request_limit,helper_request_limit) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run("issue", "learning", "input", "admission", "pool", rootInput.prompt_sha256, "complete", Date.parse(policy.expires_at), 1, 2, 2)
  return { root, store, cleanup() { store.close(); rmSync(root, { recursive: true, force: true }) } }
}

function bind(store: FixtureStore) {
  store.bindHelper("learning", "native-message", "call_helper_issue", { id: "helper", parentID: "learning", agent: "reviewer" })
}

test("root and exact native helper share one durable reservation including extra-send refusal after restart", () => {
  const f = fixture()
  try {
    expect(f.store.claim("learning", rootInput)).not.toBeNull()
    bind(f.store)
    bind(f.store)
    expect(f.store.claimHelper("helper", "learning", helperInput)).not.toBeNull()
    f.store.db.query("UPDATE fixture_enrollments SET source_delivery_count=1,source_delivery_sha256='source' WHERE issue_key='issue'").run()
    expect(f.store.claim("learning", { ...rootInput, source_result_sha256: "source", source_tool_id: "call_eval_issue" })).not.toBeNull()
    const reopened = new FixtureStore(f.root)
    try {
      expect(reopened.claimHelper("helper", "learning", helperInput)).not.toBeNull()
      expect(reopened.claimHelper("helper", "learning", helperInput)).toBeNull()
      expect(reopened.claim("learning", { ...rootInput, source_result_sha256: "source", source_tool_id: "call_eval_issue" })).toBeNull()
      expect(reopened.enrollment("issue")).toMatchObject({ sends: 2, helper_sends: 2, denied_sends: 1, helper_denied_sends: 1,
        helper_session_id: "helper", helper_message_id: "native-message", helper_call_id: "call_helper_issue" })
      expect(reopened.db.query("SELECT * FROM fixture_pools").get()).toEqual({ pool_key: "pool", capacity: 4, reserved: 4, consumed: 4 })
      const events = (reopened.db.query("SELECT type,data FROM fixture_events ORDER BY sequence").all() as Array<{ type: string; data: string }>)
        .map(row => ({ type: row.type, data: JSON.parse(row.data) }))
      expect(events.filter(row => row.type === "helper-native-bound")).toHaveLength(1)
      const admissions = events.filter(row => row.type === "provider-admitted").map(row => row.data)
      expect(admissions.map(row => [row.session_id, row.recipient_kind, row.request_number])).toEqual([
        ["learning", "root", 1], ["helper", "helper", 2], ["learning", "root", 3], ["helper", "helper", 4]])
      expect(events.every(row => row.data.pool_id === "pool" && row.data.admission_sha256 === "admission")).toBe(true)
    } finally { reopened.close() }
  } finally { f.cleanup() }
})

test("same agent, parent label and auxiliary request cannot authorize an unbound or wrong-stage helper", () => {
  const f = fixture()
  try {
    expect(f.store.claimHelper("helper", "learning", helperInput)).toBeNull()
    expect(() => bind(f.store)).toThrow("exact native helper dispatch denied")
    expect(f.store.claim("learning", rootInput)).not.toBeNull()
    bind(f.store)
    expect(() => f.store.bindHelper("learning", "foreign-message", "call_helper_issue", {
      id: "helper", parentID: "learning", agent: "reviewer" })).toThrow("exact native helper dispatch denied")
    expect(() => f.store.bindHelper("learning", "native-message", "call_helper_issue", {
      id: "other-helper", parentID: "learning", agent: "reviewer" })).toThrow("exact native helper dispatch denied")
    for (const input of [{ ...helperInput, kind: "title" }, { ...helperInput, agent: "evaluator" },
      { ...helperInput, native_agent: "evaluator" }, { ...helperInput, model: "paid-model" }])
      expect(f.store.claimHelper("helper", "learning", input)).toBeNull()
    expect(f.store.claimHelper("other-helper", "learning", helperInput)).toBeNull()
    expect(f.store.claimHelper("helper", "learning", helperInput)).not.toBeNull()
    expect(f.store.enrollment("issue")).toMatchObject({ sends: 1, helper_sends: 1, helper_denied_sends: 6 })
    expect(f.store.db.query("SELECT consumed,reserved FROM fixture_pools").get()).toEqual({ consumed: 2, reserved: 4 })
  } finally { f.cleanup() }
})

test("revocation keeps consumed root and helper units reserved while refusing every later send", () => {
  const f = fixture()
  try {
    f.store.claim("learning", rootInput)
    bind(f.store)
    f.store.claimHelper("helper", "learning", helperInput)
    f.store.db.query("UPDATE fixture_enrollments SET enabled=0,revoked=1 WHERE issue_key='issue'").run()
    expect(f.store.claimHelper("helper", "learning", helperInput)).toBeNull()
    expect(f.store.claim("learning", rootInput)).toBeNull()
    expect(f.store.enrollment("issue")).toMatchObject({ sends: 1, helper_sends: 1, denied_sends: 1, helper_denied_sends: 1 })
    expect(f.store.db.query("SELECT consumed,reserved FROM fixture_pools").get()).toEqual({ consumed: 2, reserved: 4 })
  } finally { f.cleanup() }
})
