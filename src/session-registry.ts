/**
 * ARS-024 (revision a0d6cb6) sections 2, 3, 4, 5 and 13: the owner's in-memory Session reference registry and fingerprint capture.
 *
 * ISOLATED PRODUCTION MODULE. Nothing imports it yet: no route, control, release check, window, classification, F2 lookup, Store read, key
 * source or dashboard uses it, and the Session handles of `src/session-catalog.ts` are untouched. Integration stays held until the pure model
 * passes V37-V43 and independent critic review accepts the specification (ARS-024 Confirmation).
 *
 * What it owns. For every Session lifetime it is told about, one generation record whose identity fields are written once, plus one handle
 * per generation. State is bounded by the number of distinct generations, never by the number of visits: a repeated visit (T2, T3) moves only
 * `lastObs` and, once, a missing continuity baseline. Nothing per observation or per answer is retained beyond the call that made it.
 *
 * Owner lifetime (I3). One registry belongs to one `AbortSignal`. There is no reset: after the abort it issues nothing and resolves nothing,
 * and its tables are dropped. A new owner lifetime creates a new registry whose `g` starts at 0. Callers compare handles through `current`,
 * never `(id, g)` across an `await`.
 *
 * Synchronous. `observe`, `issueAnswer`, `handleOf`, `resolve` and `current` never await, so one answer's transitions cannot interleave with another's.
 * Order between answers is carried only by the observation numbers (`startObs`) and the ledger high-water marks taken together in `observe`.
 *
 * Local authority (ARS-024 amendment, ARD-022 decision 5). Each generation carries `local`, set once to true and never cleared or copied: it
 * says that some `readable-here` read, or a capture, issued this generation. A handle whose generation is not `local` was only ever issued for a
 * Session this owner has not been admitted to read (a "discovered-only" reference). Which kind a read is comes only from an explicit `scope`:
 *   - `issueAnswer` is today's admission. Every read in it is `readable-here`, and a read that carries a `scope` is refused there, so nothing
 *     foreign can reach it by omission. Capture (section 14) and every existing caller use it unchanged.
 *   - `issueScopedAnswer` requires `scope` on every read and accepts nothing else. It is the only way to issue an `eligible-elsewhere` read.
 * `scope` is never compared by I3b and never decides a transition; it only decides `local` once the transition for an ID is known. A consumer reads
 * `local` and supersession together from one `resolve` in its final synchronous turn, never from a value taken earlier (the amendment's read point).
 *
 * No fingerprint, key, ID or slug appears in an error message (I5, OC-003). `Evidence` never leaves the owner.
 */
import { randomBytes } from "node:crypto"
import { compareFingerprints, computeSessionFingerprint } from "./session-fingerprint.js"

/** 64 lowercase hexadecimal characters: 32 random bytes, as today's Session handles. */
export type Handle64 = string
export type Evidence = Readonly<{ fp: Uint8Array; keyId: Uint8Array }> | null
/** Only `observe()` makes one. The registry recognizes its own objects by identity, so a copy or a forged pair is refused. */
export type Observation = Readonly<{ startObs: number; hPre: number }>
/** F2's private result for the ID (section 8). */
export type LookupState = "slug" | "absent" | "mismatch"
/** The intervening-mark check (section 3). */
export type MarksProbe = "contrary" | "clear" | "unknown"
/** Whether a valid direct author mark of `id` under the baseline's key, with another fingerprint, has `baseline.hw < seq <= hPre`. */
export type MarksSince = (id: string, baseline: Readonly<{ fp: Uint8Array; keyId: Uint8Array; hw: number }>, hPre: number) => MarksProbe

export type AdmittedRead = Readonly<{
  id: string
  /** Native `time.created`, a safe non-negative integer. */
  created: number
  /** `captureFingerprint` for this read. Null unless `lookup` is `slug`. */
  cur: Evidence
  lookup: LookupState
  /** The pair taken immediately before this read (I3a). */
  observation: Observation
}>

/**
 * What kind of authority an issuing read has (ARD-022 decision 1). `readable-here` is eligible and `sessionIsLocal`, today's admission;
 * `eligible-elsewhere` is eligible but not readable by this owner.
 */
export type ReadScope = "readable-here" | "eligible-elsewhere"
/** A read for `issueScopedAnswer`: the scope is explicit and required. */
export type ScopedRead = AdmittedRead & Readonly<{ scope: ReadScope }>

/**
 * The section 2 record. Every field is written once, except `lastObs`, a missing continuity baseline (once), `closeHw` (once) and `local`
 * (false to true, once, I6).
 */
export type Generation = Readonly<{
  g: number
  /** I6: some `readable-here` read or capture issued this generation. Monotone, and never copied from another generation. */
  local: boolean
  handle: Handle64
  created: number
  fp: Uint8Array | null
  keyId: Uint8Array | null
  /** Read by the window W(G) only. */
  issuedHw: number
  /** `startObs` of the creating answer. */
  obs: number
  /** The highest `startObs` of the creating answer and every T2 and T3. */
  lastObs: number
  /** The continuity baseline: never read by W(G). */
  cmpFp: Uint8Array | null
  cmpKeyId: Uint8Array | null
  cmpHw: number | null
  openHw: number | null
  closeHw: number | null
}>
type MutableGeneration = { -readonly [K in keyof Generation]: Generation[K] }

export type IssueOutcome =
  | Readonly<{ kind: "issued"; transition: "T1" | "T2" | "T3" | "T4"; handle: Handle64; g: number; superseded?: Readonly<{ handle: Handle64; g: number }> }>
  /** T6: this observation is stale. T7: the native record is stale against the snapshot. No handle, no registry change. */
  | Readonly<{ kind: "stale"; transition: "T6" | "T7" }>

export type AnswerOutcome =
  | Readonly<{ kind: "issued"; byId: ReadonlyMap<string, IssueOutcome> }>
  /** I3b: reads of one ID conflict. Nothing is issued for any ID. */
  | Readonly<{ kind: "unavailable"; reason: "native-records-conflict" }>
  /** I3: the owner lifetime ended. The answer is abandoned. */
  | Readonly<{ kind: "aborted" }>

/**
 * A read-only copy of one ID's generations at the moment of the call. `local` is the flag of generation `g`, the handle's own, taken in the same
 * synchronous step as `state`, so a release turn that calls `resolve` once sees both together. The copy never changes afterwards.
 */
export type Reference = Readonly<{ id: string; g: number; local: boolean; state: "current" | "superseded"; generations: readonly Generation[] }>

export interface SessionRegistry {
  /** The owner lifetime (I3). */
  readonly signal: AbortSignal
  live(): boolean
  /** Synchronous: `startObs := nextObs++` and `hPre := ledgerBoundary()`, with no await between (I3a). Throws when aborted. */
  observe(): Observation
  /**
   * One call per answer, after `hPost` is read (section 3). Applies I3b, then T1-T7 per ID (section 5). `marksSince` is a synchronous
   * read in the answer's Store snapshot; it is called only when the ID's continuity baseline is known and the answer is not already
   * decided by the creation time or the fingerprint. A throw or an unrecognized result from it reads as `unknown`.
   *
   * Today's admission: every read is `readable-here`, so a transition for an ID sets that generation's `local`. A read that carries a `scope` is
   * refused here (`issueScopedAnswer` is the only way to issue any other scope); the absence of a scope is never read as a foreign read.
   */
  issueAnswer(input: Readonly<{
    reads: readonly AdmittedRead[]
    hPost: number
    marksSince: MarksSince
  }>): AnswerOutcome
  /**
   * Section 13, for section 7.4 only. The handle of exactly generation `g` of `id`, as a witness binding names it; undefined when that generation
   * was never issued in this lifetime (an unknown ID, a `g` beyond the last, a read that issued nothing), when the binding is malformed, and after
   * the abort. Synchronous and read-only: it mints no handle, takes no observation, writes no table and runs no statement. It never selects a
   * generation by ID alone and never substitutes the ID's current or another generation: a superseded generation answers with its own handle.
   */
  handleOf(binding: Readonly<{ id: string; g: number }>): Handle64 | undefined
  /** Undefined for a malformed, never-issued or other-lifetime handle, and after the abort. */
  resolve(handle: unknown): Reference | undefined
  /** True only if the handle is known in this registry and its generation is still the last of its ID. False after the abort. */
  current(handle: Handle64): boolean
  /** The size of the tables: one entry per distinct ID and per generation, never per visit. Zero after the abort. */
  size(): Readonly<{ ids: number; generations: number }>
}

/**
 * The registry with the explicit scoped issuance. It is a separate type on purpose: a consumer typed `SessionRegistry` (every existing caller, and any
 * fake of it) cannot issue an `eligible-elsewhere` read. Only the code that is handed a `ScopedSessionRegistry` can.
 */
export interface ScopedSessionRegistry extends SessionRegistry {
  /**
   * `issueAnswer` for reads that name their scope (ARS-024 amendment). Identical in every transition, input check and failure result. After the
   * transition for an ID is T1-T4, `local` is set on the resulting current generation if ANY of that ID's reads in the answer is `readable-here`:
   * T1 and T4 create the generation with `local` equal to that, T2 and T3 may only raise it. T6, T7, a conflict, an invalid input and an abort
   * change no `local`. An `eligible-elsewhere` read never lowers it, and no generation takes `local` from another one. Every read must name a
   * scope, and anything else is refused with nothing written.
   */
  issueScopedAnswer(input: Readonly<{
    reads: readonly ScopedRead[]
    hPost: number
    marksSince: MarksSince
  }>): AnswerOutcome
}

const HANDLE = /^[0-9a-f]{64}$/
const FP_BYTES = 32
const KEY_ID_BYTES = 8
const LOOKUPS: ReadonlySet<unknown> = new Set<LookupState>(["slug", "absent", "mismatch"])
const SCOPES: ReadonlySet<unknown> = new Set<ReadScope>(["readable-here", "eligible-elsewhere"])

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0
const isBytes = (value: unknown, length: number): value is Uint8Array => value instanceof Uint8Array && value.length === length
const copy = (bytes: Uint8Array | null): Uint8Array | null => (bytes === null ? null : Uint8Array.from(bytes))
const usableEvidence = (value: unknown): value is NonNullable<Evidence> => {
  if (typeof value !== "object" || value === null) return false
  const { fp, keyId } = value as Partial<Record<"fp" | "keyId", unknown>>
  return isBytes(fp, FP_BYTES) && isBytes(keyId, KEY_ID_BYTES)
}
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i])
/** Messages name the rule broken, never a value (I5). */
const invalid = (what: string): never => { throw new TypeError(`session registry: ${what}`) }

/**
 * One native read that is checked and trusted from here on. `cur` is a private copy: the registry keeps no reference to a caller's array.
 */
type Read = Readonly<{ id: string; created: number; cur: Evidence; lookup: LookupState; observation: Observation; scope: ReadScope }>

type Step =
  | Readonly<{ kind: "stale"; transition: "T6" | "T7" }>
  | Readonly<{ kind: "T1"; rep: Read }>
  | Readonly<{ kind: "T4"; rep: Read; last: MutableGeneration; list: MutableGeneration[] }>
  | Readonly<{ kind: "T2" | "T3"; rep: Read; last: MutableGeneration }>

export function createSessionRegistry(deps: Readonly<{
  signal: AbortSignal
  /** `SELECT seq FROM sqlite_sequence WHERE name = 'ledger'`, or 0. Synchronous, and monotone for the life of the Store. */
  ledgerBoundary: () => number
  /** Tests only. Default: 32 random bytes as hex. */
  mint?: () => Handle64
}>): ScopedSessionRegistry {
  const { signal, ledgerBoundary } = deps
  const mint = deps.mint ?? (() => randomBytes(32).toString("hex"))
  const gens = new Map<string, MutableGeneration[]>()
  const byHandle = new Map<Handle64, Readonly<{ id: string; list: MutableGeneration[]; gen: MutableGeneration }>>()
  /** An observation's own record of the IDs an answer has already issued from it; collected with the observation. */
  const observations = new WeakMap<Observation, Set<string>>()
  let nextObs = 0
  let lastHPre = 0
  let issuing = false

  const live = () => !signal.aborted
  const discard = () => { gens.clear(); byHandle.clear() }
  if (signal.aborted) discard()
  else signal.addEventListener("abort", discard, { once: true })

  const snapshot = (gen: MutableGeneration): Generation =>
    Object.freeze({ ...gen, fp: copy(gen.fp), keyId: copy(gen.keyId), cmpFp: copy(gen.cmpFp), cmpKeyId: copy(gen.cmpKeyId) })

  function observe(): Observation {
    signal.throwIfAborted()
    const hPre = ledgerBoundary()
    if (!isCount(hPre)) return invalid("ledgerBoundary() must return a safe non-negative integer")
    if (hPre < lastHPre) throw new RangeError("session registry: the ledger high-water mark went backwards (I3a)")
    signal.throwIfAborted()
    lastHPre = hPre
    const observation: Observation = Object.freeze({ startObs: nextObs++, hPre })
    observations.set(observation, new Set())
    return observation
  }

  /** Section 4. Compares with G's continuity baseline, never with the fields W(G) reads. */
  function continuity(G: MutableGeneration, rep: Read, id: string, marksSince: MarksSince): "same" | "changed" | "unverified" {
    if (rep.created !== G.created) return "changed"
    if (G.cmpFp === null || G.cmpKeyId === null || G.cmpHw === null) return "unverified"
    const comparison = rep.cur === null ? "unestablished" : compareFingerprints({ fp: G.cmpFp, keyId: G.cmpKeyId }, rep.cur)
    if (comparison === "different") return "changed"
    let probe: MarksProbe
    try {
      const result = marksSince(id, { fp: Uint8Array.from(G.cmpFp), keyId: Uint8Array.from(G.cmpKeyId), hw: G.cmpHw }, rep.observation.hPre)
      probe = result === "contrary" || result === "clear" ? result : "unknown"
    } catch {
      // Section 3: a failed read is `unknown`. It is never a difference and never a match.
      probe = "unknown"
    }
    if (probe === "contrary") return "changed"
    return comparison === "equal" && probe === "clear" ? "same" : "unverified"
  }

  /** `sep(G)` (section 7.1): G's fingerprint is known and every earlier generation has a known, comparable and different one. */
  function separable(list: readonly MutableGeneration[], G: MutableGeneration): boolean {
    if (G.fp === null || G.keyId === null) return false
    for (let i = 0; i < G.g; i++) {
      const earlier = list[i]!
      if (earlier.fp === null || earlier.keyId === null) return false
      if (compareFingerprints({ fp: G.fp, keyId: G.keyId }, { fp: earlier.fp, keyId: earlier.keyId }) !== "different") return false
    }
    return true
  }

  /** Section 5, rows in the order T7, T1, T6, T2, T4, T3. Reads the registry and calls `marksSince`; writes nothing. */
  function decide(id: string, rep: Read, hasMismatch: boolean, marksSince: MarksSince): Step {
    if (hasMismatch) return { kind: "stale", transition: "T7" }
    const list = gens.get(id)
    if (list === undefined) return { kind: "T1", rep }
    const last = list[list.length - 1]!
    const rel = continuity(last, rep, id, marksSince)
    const startObs = rep.observation.startObs
    if (rel !== "same" && startObs < last.obs) return { kind: "stale", transition: "T6" } // (a) the answer began before G was created
    if (rel === "changed" && startObs < last.lastObs) return { kind: "stale", transition: "T6" } // (b) a newer answer confirmed G
    // (c) a same read that began before a non-separable change cannot tell G from an earlier generation
    if (rel === "same" && last.g >= 1 && startObs < last.obs && !separable(list, last)) return { kind: "stale", transition: "T6" }
    if (rel === "same") return { kind: "T2", rep, last }
    if (rel === "changed") return { kind: "T4", rep, last, list }
    return { kind: "T3", rep, last }
  }

  /** Today's admission: every read is `readable-here`. A read that names a scope is refused, so omission can never stand for a foreign read. */
  function issueAnswer(input: Readonly<{ reads: readonly AdmittedRead[]; hPost: number; marksSince: MarksSince }>): AnswerOutcome {
    const { reads, hPost, marksSince } = input
    const scoped: ScopedRead[] = []
    for (const raw of reads) {
      if (typeof raw === "object" && raw !== null && "scope" in raw) return invalid("a read with a scope is issued through issueScopedAnswer")
      scoped.push({ ...raw, scope: "readable-here" })
    }
    return issue({ reads: scoped, hPost, marksSince })
  }

  function issue(input: Readonly<{ reads: readonly ScopedRead[]; hPost: number; marksSince: MarksSince }>): AnswerOutcome {
    if (issuing) throw new Error("session registry: issueAnswer is not re-entrant")
    if (!live()) return { kind: "aborted" }
    const { reads, hPost, marksSince } = input
    if (!isCount(hPost)) return invalid("hPost must be a safe non-negative integer")

    // 1. Check every read before anything is decided: a bad input never leaves a half-applied answer.
    const byId = new Map<string, Read[]>()
    for (const raw of reads) {
      const { id, created, cur, lookup, observation, scope } = raw
      if (typeof id !== "string" || id.length === 0) return invalid("a read needs a non-empty ID")
      if (!SCOPES.has(scope)) return invalid("scope must be readable-here or eligible-elsewhere")
      if (!isCount(created)) return invalid("created must be a safe non-negative integer")
      if (!LOOKUPS.has(lookup)) return invalid("lookup must be slug, absent or mismatch")
      if (cur !== null && !usableEvidence(cur)) return invalid("cur must be null or a 32-byte fingerprint with an 8-byte key ID")
      if (cur !== null && lookup !== "slug") return invalid("a read that is not a slug lookup has no fingerprint")
      const used = observations.get(observation)
      if (used === undefined) return invalid("an observation must come from this registry's observe()")
      if (used.has(id)) return invalid("an observation issues an ID once")
      const group = byId.get(id) ?? []
      if (group.some((other) => other.observation === observation)) return invalid("an observation is used once per ID in an answer")
      if (observation.hPre > hPost) return invalid("hPost must not be below an observation's hPre")
      group.push({ id, created, cur: cur === null ? null : { fp: Uint8Array.from(cur.fp), keyId: Uint8Array.from(cur.keyId) }, lookup, observation, scope })
      byId.set(id, group)
    }

    // 2. I3b, conflict first: every pair of reads of one ID, in any order. One conflict makes the whole answer unavailable.
    for (const group of byId.values()) if (conflicting(group)) return { kind: "unavailable", reason: "native-records-conflict" }

    // 3. Decide every ID without writing. `marksSince` and `mint` are foreign code, so nothing is changed until both have run and the owner is still live.
    issuing = true
    let steps: Map<string, Step>
    let handles: Handle64[]
    try {
      steps = new Map()
      for (const [id, group] of byId) {
        const rep = representativeRead(group)
        steps.set(id, decide(id, rep, group.some((read) => read.lookup === "mismatch"), marksSince))
      }
      if (!live()) return { kind: "aborted" }
      handles = []
      for (const step of steps.values()) {
        if (step.kind !== "T1" && step.kind !== "T4") continue
        const handle = mint()
        if (typeof handle !== "string" || !HANDLE.test(handle)) return invalid("mint() must return 64 lowercase hexadecimal characters")
        if (byHandle.has(handle) || handles.includes(handle)) throw new Error("session registry: a handle is never reused (I3)")
        handles.push(handle)
      }
      // `mint` is foreign code too: an abort during it has already dropped the tables, so applying now would write into a dead lifetime (I3).
      if (!live()) return { kind: "aborted" }
    } finally {
      issuing = false
    }

    // 4. Apply. Nothing below can throw.
    const outcomes = new Map<string, IssueOutcome>()
    for (const [id, step] of steps) {
      if (step.kind === "stale") {
        outcomes.set(id, { kind: "stale", transition: step.transition })
        continue
      }
      const { startObs, hPre } = step.rep.observation
      // Local authority: any `readable-here` read of this ID in the answer, not only the representative one. Scope decides nothing before this point.
      const here = byId.get(id)!.some((read) => read.scope === "readable-here")
      if (step.kind === "T1") {
        const list: MutableGeneration[] = []
        const gen = append(id, list, 0, handles.shift()!, step.rep, null, here)
        gens.set(id, list)
        outcomes.set(id, { kind: "issued", transition: "T1", handle: gen.handle, g: 0 })
      } else if (step.kind === "T4") {
        step.last.closeHw = hPre
        // The new generation starts from this answer's own reads. It takes nothing from the one it replaces, even when the fingerprints are equal (I6).
        const gen = append(id, step.list, step.last.g + 1, handles.shift()!, step.rep, hPost, here)
        outcomes.set(id, { kind: "issued", transition: "T4", handle: gen.handle, g: gen.g, superseded: { handle: step.last.handle, g: step.last.g } })
      } else {
        const { last } = step
        if (here) last.local = true
        // T3 sets a missing baseline only as the newest observation, judged before `lastObs` is raised (owner ruling F3).
        const newest = startObs > last.lastObs
        last.lastObs = Math.max(last.lastObs, startObs)
        const cur = step.rep.cur
        if (step.kind === "T3" && last.cmpFp === null && cur !== null && newest) {
          last.cmpFp = cur.fp
          last.cmpKeyId = cur.keyId
          last.cmpHw = hPre
        }
        outcomes.set(id, { kind: "issued", transition: step.kind, handle: last.handle, g: last.g })
      }
    }
    for (const group of byId.values()) for (const read of group) observations.get(read.observation)!.add(read.id)
    return { kind: "issued", byId: outcomes }
  }

  /** Writes one generation into `list` and the handle table. The caller adds a new list to `gens`. */
  function append(id: string, list: MutableGeneration[], g: number, handle: Handle64, rep: Read, openHw: number | null, local: boolean): MutableGeneration {
    const { startObs, hPre } = rep.observation
    const cur = rep.cur
    const gen: MutableGeneration = {
      g, local, handle, created: rep.created,
      fp: cur?.fp ?? null, keyId: cur?.keyId ?? null,
      issuedHw: hPre, obs: startObs, lastObs: startObs,
      cmpFp: cur?.fp ?? null, cmpKeyId: cur?.keyId ?? null, cmpHw: cur === null ? null : hPre,
      openHw, closeHw: null,
    }
    list.push(gen)
    byHandle.set(handle, { id, list, gen })
    return gen
  }

  return {
    signal,
    live,
    observe,
    issueAnswer,
    issueScopedAnswer: issue,
    handleOf(binding) {
      if (!live() || typeof binding !== "object" || binding === null) return undefined
      const { id, g } = binding as Partial<Record<"id" | "g", unknown>>
      if (typeof id !== "string" || !isCount(g)) return undefined
      // `gens` is a Map keyed by the ID, and `g` is a count, so the lookup is by index: never by property name, never by ID alone.
      const gen = gens.get(id)?.[g]
      return gen !== undefined && gen.g === g ? gen.handle : undefined
    },
    resolve(handle) {
      if (!live() || typeof handle !== "string" || !HANDLE.test(handle)) return undefined
      const entry = byHandle.get(handle)
      if (entry === undefined) return undefined
      return Object.freeze({
        id: entry.id, g: entry.gen.g, local: entry.gen.local, state: entry.gen.closeHw === null ? "current" : "superseded",
        generations: Object.freeze(entry.list.map(snapshot)),
      })
    },
    current(handle) {
      if (!live() || typeof handle !== "string") return false
      return byHandle.get(handle)?.gen.closeHw === null
    },
    size: () => ({ ids: gens.size, generations: byHandle.size }),
  }
}

/**
 * I3b: two reads of one ID conflict when their creation times differ, or both fingerprints are known and differ, whether in the bytes or
 * under different key IDs. Compared across every pair: one known and one null fingerprint are equal, so a null read cannot hide a conflict.
 */
function conflicting(reads: readonly Pick<Read, "created" | "cur">[]): boolean {
  let known: NonNullable<Evidence> | undefined
  for (const read of reads) {
    if (read.created !== reads[0]!.created) return true
    if (read.cur === null) continue
    if (known === undefined) known = read.cur
    else if (!sameBytes(known.keyId, read.cur.keyId) || !sameBytes(known.fp, read.cur.fp)) return true
  }
  return false
}

/**
 * I3b over the admitted reads of ANY IDs, the registry's own rule applied to each ID's reads: true when one ID's reads conflict. A caller that will issue only
 * some of the IDs asks this over everything it admitted first, so a conflict is never hidden by the choice of which IDs to issue.
 */
export function admittedReadsConflict(reads: readonly Pick<AdmittedRead, "id" | "created" | "cur">[]): boolean {
  const byId = new Map<string, Pick<AdmittedRead, "id" | "created" | "cur">[]>()
  for (const read of reads) byId.set(read.id, [...(byId.get(read.id) ?? []), read])
  for (const group of byId.values()) if (conflicting(group)) return true
  return false
}

/**
 * The read that stands for one ID's reads (section 5): the newest observation among the reads that have a fingerprint, else the newest of all. The
 * registry stores and judges the ID by it, so evidence about that ID's lifetime is taken from it and from no other read.
 */
export function representativeRead<T extends Pick<AdmittedRead, "cur" | "observation">>(group: readonly T[]): T {
  const known = group.filter((read) => read.cur !== null)
  const pool = known.length > 0 ? known : group
  return pool.reduce((newest, read) => (read.observation.startObs > newest.observation.startObs ? read : newest))
}

/**
 * Section 13. Fingerprint capture, once per admitted read, in the same snapshot as the read. `null` when K is off, when F2's lookup is not a
 * `slug`, when there is no row, or when `computeSessionFingerprint` refuses the input (its slug rule is the only one, and it refuses U+FFFD).
 * The key and the row are not kept; both outputs are fresh copies. `Evidence` never reaches a response, a log, an error or a handle (I5).
 */
export function captureFingerprint(
  key: Uint8Array | null,
  lookup: LookupState,
  row: Readonly<{ id: string; slug: string; timeCreated: number }> | null,
): Evidence {
  if (key === null || lookup !== "slug" || row === null) return null
  const result = computeSessionFingerprint(key, { id: row.id, slug: row.slug, timeCreated: row.timeCreated })
  return result.kind === "fingerprint" ? { fp: result.fingerprint.fp, keyId: result.fingerprint.keyId } : null
}
