import { releasableAgentIdentifier } from "./record-labels.js"

/** Private inputs to one placement snapshot. All identities except the reported
 * recipient come from paired, admitted Loom observations. */
export type DispatchCall = {
  session: string; created: number; message: string; call: string; status: "completed" | "error"
  start: number; end: number; agent: string | null
  owned?: { child: string; mode: "new" | "resume" }
}
export type AdmittedFamily = ReadonlyMap<string, { created: number; parent?: string | null }>
export type DispatchEvidence = {
  agent: string; mode: "new" | "resume"; child?: string; delivery?: string
  outcome?: "succeeded" | "unsuccessful" | "aborted" | "running"; terminal?: number
}
export type DispatchReader = {
  readDispatches?(calls: readonly DispatchCall[], family: AdmittedFamily, main: string): (DispatchEvidence | null)[] | undefined
}

// Narrow indexed probes. Neither prompt, output nor diagnostic text leaves
// SQLite. Bind each caller to its native lifetime and require an exact, unique
// tool part in that caller's assistant message, including the host call status.
const CALL_SQL = `WITH matches AS (
  SELECT p.type,p.call_id,p.ordinal,CASE WHEN json_valid(p.data) THEN p.data END AS data
  FROM session_part p INDEXED BY session_part_session_message_idx
  JOIN session_message m ON m.id=p.message_id AND m.session_id=p.session_id AND m.type='assistant'
  JOIN session_v2 s ON s.id=p.session_id AND s.time_created=?5 AND s.workspace_id IS NULL
  WHERE p.session_id=?1 AND p.message_id=?2 AND p.call_id=?3 LIMIT 2)
SELECT
  CASE WHEN json_extract(p.data,'$.name')='subagent' AND json_extract(p.data,'$.id')=p.call_id
    AND p.type='tool' AND json_extract(p.data,'$.state.status')=?4 THEN p.ordinal END,
  json_extract(p.data,'$.state.input.agent'),
  CASE WHEN json_type(p.data,'$.state.input.sessionID') IS NULL THEN 'new'
    WHEN json_type(p.data,'$.state.input.sessionID')='text' THEN 'resume' END,
  json_extract(p.data,'$.state.input.sessionID'), json_extract(p.data,'$.state.metadata.sessionID'),
  json_extract(p.data,'$.time.ran'), json_extract(p.data,'$.time.completed')
FROM matches p`

// Completion of OpenCode's tool only acknowledges submission. An execution
// interval needs its own user delivery and idle boundary. Keep the equality
// check for native delivery entirely on the host side. Loom's owned tool has
// an even stronger receipt: the exact admitted child input message ID.
const DELIVERY_SQL = `SELECT u.id,u.seq,u.time_created,c.time_busy,c.time_idle,
    CASE WHEN ?7=1 THEN 1 WHEN json_valid(u.data) THEN
      json_type(u.data,'$.text')='text' AND json_extract(u.data,'$.text')=(
        SELECT CASE WHEN ?10='new' THEN 'You are a subagent spawned by another session.' || char(10) ELSE '' END
          || json_extract(p.data,'$.state.input.prompt')
        FROM session_part p WHERE p.message_id=?8 AND p.ordinal=?9 AND p.session_id=?2
          AND json_type(p.data,'$.state.input.prompt')='text') END
FROM session_v2 c JOIN session_v2 s ON s.id=c.parent_id AND s.time_created=?11 AND s.workspace_id IS NULL
JOIN session_message u INDEXED BY session_message_session_time_created_id_idx ON u.session_id=c.id
WHERE c.id=?1 AND c.parent_id=?2 AND c.time_created=?3 AND c.workspace_id IS NULL
  AND c.fork_session_id IS NULL AND c.agent=?4 AND u.type='user'
  AND u.time_created BETWEEN ?5 AND ?6
ORDER BY u.time_created,u.id LIMIT CASE WHEN ?7=1 THEN 1 ELSE 2 END`

// Seek on (session_id,type,seq) in both directions. In particular never
// attribute a shared idle to several steering inputs, or use the child's
// *latest* outcome for an older round.
const ROUND_SQL = `SELECT i.time_created,CASE WHEN json_valid(i.data) THEN json_extract(i.data,'$.outcome') END,
  (SELECT max(seq) FROM session_message WHERE session_id=?1 AND type='user' AND seq<?2),
  (SELECT max(seq) FROM session_message WHERE session_id=?1 AND type='idle' AND seq<?2),
  (SELECT min(seq) FROM session_message WHERE session_id=?1 AND type='user' AND seq>?2), i.seq
FROM (SELECT 1) LEFT JOIN session_message i ON i.session_id=?1 AND i.seq=(
  SELECT min(seq) FROM session_message WHERE session_id=?1 AND type='idle' AND seq>?2)`

export const isDispatchActivitySql = (sql: string) => sql === CALL_SQL || sql === DELIVERY_SQL || sql === ROUND_SQL

type Binding = string | number | null
type Query = (...params: Binding[]) => unknown[][]
type Statement = { values: Query; finalize(): void }
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0
const id = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 512 && !value.includes("\0")

function probe(input: DispatchCall, family: AdmittedFamily, part: Query, delivery: Query, round: Query): DispatchEvidence | null {
  let { agent, start, end } = input
  const { session, created, message, call, status, owned } = input
  if (family.get(session)?.created !== created || !integer(created) || !integer(start) || start < created || !integer(end) || end < start) return null
  let child: unknown, mode: "new" | "resume", ordinal: number | null = null
  if (owned) {
    child = owned.child
    mode = owned.mode
    if (!releasableAgentIdentifier(agent)) return null
  } else {
    const parts = part(session, message, call, status, created)
    if (parts.length !== 1) return null
    const [index, name, operation, requested, reported, ran, completed] = parts[0]!
    if (!integer(index) || !releasableAgentIdentifier(name) || (agent !== null && agent !== name)
        || (operation !== "new" && operation !== "resume") || !integer(ran) || !integer(completed)
        || ran < created || ran > start || completed < end || (operation === "resume" && !id(requested))) return null
    agent = name
    mode = operation
    ordinal = index
    child = reported
    start = ran
    end = completed
    if (status !== "completed" || (mode === "resume" && requested !== reported)) return { agent, mode }
  }
  const result: DispatchEvidence = { agent, mode }
  if (!id(child) || child === session) return result
  const member = family.get(child)
  if (!member || member.parent !== session || !integer(member.created)
    || (mode === "new" ? member.created < start || member.created > end : member.created > start)) return result
  // Owned submission can return before delivery. Its result digest must
  // independently match the delivered message ID before any link is used.
  const inputs = delivery(child, session, member.created, agent, start, owned ? Number.MAX_SAFE_INTEGER : end,
    owned ? 1 : 0, message, ordinal, mode, created)
  if (inputs.length !== 1) return result
  const [user, seq, delivered, busy, idle, matched] = inputs[0]!
  if (matched !== 1 || !id(user) || !integer(seq) || !integer(delivered)) return result
  result.child = child
  result.delivery = user
  const [finished, outcome, previous, priorIdle, next, terminal] = round(child, seq)[0] ?? []
  if ((previous !== null && (!integer(previous) || !integer(priorIdle) || previous > priorIdle))
    || (next !== null && (!integer(next) || !integer(terminal) || next < terminal))) return result
  if (terminal === null && integer(busy) && busy >= start && busy <= delivered && (idle === null || integer(idle) && idle < busy))
    result.outcome = "running"
  if (integer(terminal) && integer(finished) && finished >= delivered && finished <= 253402300799999) {
    if (outcome === "succeeded") result.outcome = "succeeded"
    if (outcome === "interrupted") result.outcome = "aborted"
    if (outcome === "failed") result.outcome = "unsuccessful"
    if (result.outcome) result.terminal = finished
  }
  return result
}

export function dispatchActivity(prepare: (sql:string) => Statement, calls: readonly DispatchCall[], family: AdmittedFamily) {
  if (!calls.length || calls.length > 128) return undefined
  // Prepare once per batch; each statement returns at most two rows.
  const run = <T>(sql: string, fn: (query: Query) => T) => {
    const statement = prepare(sql)
    try { return fn((...args) => statement.values(...args)) } finally { statement.finalize() }
  }
  return run(CALL_SQL, part => run(DELIVERY_SQL, delivery => run(ROUND_SQL, round =>
    calls.map(call => probe(call, family, part, delivery, round)))))
}
