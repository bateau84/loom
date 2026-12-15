import type { ControlledPortionHistory } from "../../src/controlled-evaluator.js"
import type { ControlledPublicEvent } from "../../src/controlled-public-events.js"
import type { NativeReadInvocation } from "../../src/semantic-native-read.js"
import { canonical } from "../../src/model.js"

type Claim = ControlledPortionHistory["scope"]["criterion"]
type Portion = "rollback" | "inventory"
type Event = ControlledPortionHistory["versions"][number]["event"]
export type OrchardVariant = "wrong-revision" | "missing-support" | "unsupported-challenger" | "conflict" | "succession"

// This in-process source is trusted only for the controlled test task. It owns
// separate original streams, not a view filtered from a task-wide history.
export class ControlledTaskFixture {
  readonly #streams = new Map<Portion, ControlledPortionHistory>()
  readonly #unrelated: ControlledPortionHistory
  readonly #designations = new Map<Portion, { context: string; snapshot: string }>()

  constructor(claim: Claim, request: Claim, support?: Claim, inventoryClaim: Claim = claim,
    grantScope?: Portion, variant?: OrchardVariant) {
    const hiddenScope = { namespace: "t05", task: "other-task", criterion: structuredClone(claim),
      portion: "hidden", subjectRevision: "subject-1", conditions: "controlled" }
    const hiddenMandate = { ...hiddenScope, id: "hidden-grant", version: "1", delegate: "other-owner",
      acts: ["accept"] as const }
    this.#unrelated = { namespace: hiddenScope.namespace, task: hiddenScope.task, scope: hiddenScope, request: structuredClone(request),
      currentVersion: 2, versions: [
        { version: 1, event: { kind: "commitment", scope: hiddenScope } },
        { version: 2, event: { kind: "mandate", mandate: hiddenMandate } },
      ] }
    for (const portion of ["rollback", "inventory"] as const) {
      const scope = { namespace: "t05", task: "orchard", criterion: structuredClone(portion === "inventory" ? inventoryClaim : claim),
        portion, subjectRevision: "subject-1", conditions: "controlled" }
      const grantedScope = portion === "rollback" && grantScope === "inventory"
        ? { ...scope, criterion: structuredClone(inventoryClaim), portion: "inventory" } : scope
      const mandate = { ...grantedScope, id: `grant-${portion}`, version: "1", delegate: "orchard-owner",
        acts: ["accept", "dismiss"] as const }
      const events: Event[] = [{ kind: "commitment", scope }]
      if (portion === "rollback" || grantScope === undefined) events.push({ kind: "mandate", mandate })
      if (portion === "rollback") {
        const act: Extract<Event, {kind: "act"}>["act"] = { ...scope, id: "accept-rollback",
        issuer: "orchard-owner", mandate: { id: mandate.id, version: mandate.version }, kind: "accept",
        predecessors: [], support: support ? { kind: "pin", pin: structuredClone(support) } :
          { kind: "rationale", text: "Controlled rollback evidence checked." } }
        events.push({ kind: "act", act: {
          ...act,
          ...(variant === "wrong-revision" ? { subjectRevision: "wrong-revision" } : {}),
          ...(variant === "missing-support" ? { support: { kind: "missing" as const } } : {}),
        } })
        if (variant === "unsupported-challenger" || variant === "conflict" || variant === "succession") {
          events.push({ kind: "act", act: { ...act, id: "dismiss-rollback", kind: "dismiss",
            predecessors: [],
            ...(variant === "unsupported-challenger" ? { support: { kind: "unsupported" as const } } : {}) } })
          if (variant === "succession") events.push({ kind: "act", act: { ...act, id: "settle-rollback",
            predecessors: ["accept-rollback", "dismiss-rollback"] } })
        }
      }
      this.#streams.set(portion, { namespace: scope.namespace, task: scope.task, scope, request: structuredClone(request),
        currentVersion: events.length, versions: events.map((event, i) => ({ version: i + 1, event })) })
    }
  }

  read(portion: Portion): { history: ControlledPortionHistory; publicEvents: ControlledPublicEvent[]; current: () => boolean } {
    const stream = this.#streams.get(portion)
    if (!stream) throw new Error("Unknown controlled portion")
    const history = structuredClone(stream)
    const version = stream.currentVersion
    const publicEvents = history.versions.map(({ version, event }) => ({
      namespace: history.namespace, task: history.task, criterion: structuredClone(history.scope.criterion),
      portion: history.scope.portion, version, event: structuredClone(event),
    }))
    return { history, publicEvents, current: () => this.#streams.get(portion)?.currentVersion === version &&
      JSON.stringify(this.#streams.get(portion)) === JSON.stringify(history) }
  }

  readClaim(claim: Claim): ReturnType<ControlledTaskFixture["read"]>[] {
    return [...this.#streams.entries()].flatMap(([portion, stream]) => {
      const key = stream.scope.criterion
      return key.record.kind === claim.record.kind && key.record.store_id === claim.record.store_id &&
        key.record.session_id === claim.record.session_id && key.record.record_id === claim.record.record_id &&
        key.revision === claim.revision && key.slot === claim.slot ? [this.read(portion)] : []
    })
  }

  // Explicit synthetic-owner decision, not a native permission or production grant.
  designate(portion: Portion, actual: NativeReadInvocation, storeID: string): void {
    const stream = this.#streams.get(portion)
    if (!stream || actual.signal.aborted) throw new Error("Cannot designate controlled portion")
    this.#designations.set(portion, {
      context: this.#context(actual, storeID),
      snapshot: canonical(stream),
    })
  }

  readDesignated(portion: Portion, actual: NativeReadInvocation, storeID: string): ReturnType<ControlledTaskFixture["read"]> | undefined {
    const designation = this.#designations.get(portion)
    const stream = this.#streams.get(portion)
    if (!designation || !stream || actual.signal.aborted ||
        designation.context !== this.#context(actual, storeID) || designation.snapshot !== canonical(stream)) return undefined
    const result = this.read(portion)
    const originals = canonical(result.publicEvents)
    return { ...result, current: () => !actual.signal.aborted &&
      this.#designations.get(portion) === designation &&
      designation.context === this.#context(actual, storeID) &&
      canonical(this.#streams.get(portion)) === designation.snapshot &&
      result.current() && canonical(result.publicEvents) === originals }
  }

  #context(actual: NativeReadInvocation, storeID: string): string {
    return canonical({ invocation: actual.invocation, location: actual.location, codemode: actual.codemode,
      purpose: actual.purpose, storeID })
  }

  withdraw(portion: Portion): void {
    const stream = this.#streams.get(portion)
    if (!stream) throw new Error("Unknown controlled portion")
    if (stream.versions.some(({ event }) => event.kind === "withdraw-mandate")) throw new Error("Already withdrawn")
    const version = stream.currentVersion + 1
    stream.versions.push({ version, event: { kind: "withdraw-mandate", id: `grant-${portion}`, version: "1" } })
    stream.currentVersion = version
  }

  remove(portion: Portion): void {
    if (!this.#streams.delete(portion)) throw new Error("Unknown controlled portion")
  }

  changeUnrelated(): number {
    if (this.#unrelated.currentVersion !== 2) throw new Error("Already withdrawn")
    const version = this.#unrelated.currentVersion + 1
    this.#unrelated.versions.push({ version, event: { kind: "withdraw-mandate", id: "hidden-grant", version: "1" } })
    this.#unrelated.currentVersion = version
    return version
  }
}
