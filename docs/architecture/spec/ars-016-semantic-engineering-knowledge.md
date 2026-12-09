---
type: Architectural Specification
title: "ARS-016 — Ordinary semantic engineering knowledge and associations"
description: "Owner-qualified references, ordinary attributed recording, evidence roles and source-owned associations."
tags: [loom, semantic-engineering, specification, evidence, provenance]
timestamp: 2026-11-30T00:00:00Z
---

# ARS-016 — Ordinary semantic engineering knowledge and associations

**Status:** A02.5 reconciled architectural specification candidate addressing [C02](https://github.com/bateau84/loom/issues/227#issuecomment-7291636676) for combined independent review; no implementation or assembled runtime qualification. Native result audience/retention eligibility is specified in ARS-018 §7 from the completed [H1.1 assessment](https://github.com/bateau84/loom/pull/272#issuecomment-7289385544). Governing integrated tree: [9e7729a4](https://github.com/bateau84/loom/tree/9e7729a4ba7effd37b0b268276bd96eda1917da5), #265/#266/#269/#268. C01.1 closure is recorded in [#227](https://github.com/bateau84/loom/issues/227#issuecomment-7278604373). Historical proposal labels in merged governing documents do not reopen the maintainer-approved direction. [A02.7 maintainer-approved amendment](https://github.com/bateau84/loom/issues/227#issuecomment-7315668797) governs storage compatibility and rollback (§7); implementation and qualification remain outstanding. [A02.8 exact-classification checkpoint](https://github.com/bateau84/loom/issues/227#issuecomment-7320562364) resolves the source-local derived classification seam (§3, §7 and ARS-018 §6.1), not source authority or producer activation.

An engineer records a diagnosis once, with the scope and evidence already available during work. Another engineer records a correction to it, rather than rewriting the diagnosis. Loom can then find both, a scoped assessment of commit A, independently discovered CI referring to A, and the exact document the diagnosis cited. It must not infer that CI tested A, that the correction resolved the incident, or that the cited document governed the work. This specification defines the shared owner-facing meaning and the ordinary write path; its companion defines admission, selection and disclosure.

## Derived from

- [Semantic engineering Anchor](/docs/anchors/semantic-engineering.md), [ARD-019](../design/ard-019-semantic-engineering-knowledge.md), [ADR-002](../decisions/adr-002-compose-qualified-engineering-relationships.md), [DS-002](/docs/design/design-spec/ds-002-semantic-knowledge-experience.md).
- [Semantic BR-001](/docs/requirements/requirements/semantic-engineering/br-001-establish-useful-engineering-relationships.md), [BR-002](/docs/requirements/requirements/semantic-engineering/br-002-discover-relevant-engineering-knowledge.md), [BR-003](/docs/requirements/requirements/semantic-engineering/br-003-reject-established-semantic-invalidity.md).
- [Semantic OC-001](/docs/requirements/obligation-contracts/semantic-engineering/oc-001-attributed-assertions-and-evidence.md), [OC-002](/docs/requirements/obligation-contracts/semantic-engineering/oc-002-historical-scope-and-current-applicability.md).

## Depends on

- [ARS-003](ars-003-learning-native-source-handoff.md), [ARS-009](ars-009-retrieval-limits.md), [ARS-010](ars-010-read-consistency.md), [ARS-015](ars-015-session-learning.md).
- [Learning OC-002](/docs/requirements/obligation-contracts/learning-retrospectives/oc-002-review-admission-and-evidence-basis.md), [Learning OC-003](/docs/requirements/obligation-contracts/learning-retrospectives/oc-003-protected-source-and-derived-report-access.md).

The [ordinary access and selection contract](ars-017-semantic-engineering-access.md) defines authorization of this material. The [public interface contract](ars-018-semantic-engineering-interfaces.md) realizes the optional recording and retrieval boundary in the existing registered tools, reconciled against [DS-003 at 5f168c0](https://github.com/bateau84/loom/blob/5f168c0c214f7f2c594c344605b3d528c5dc2e45/docs/design/design-spec/ds-003-semantic-knowledge-interfaces.md) (#270).

## 1. Scope and owner seams

Normative types below are logical TypeScript contracts between existing responsibilities, not new public tool names, database APIs or a universal ontology. Equivalent physical representations are acceptable only if lossless and behaviorally identical. No second knowledge store, model, mandatory report, new grant, learning prerequisite, universal undertaking identity or migration of old rows is selected.

| Responsibility | Source evidence on integrated baseline | Contract extension |
| --- | --- | --- |
| Store / Observer | [record and append](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/store.ts#L302-L331); [Actor/LedgerRecord and canonical](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/model.ts#L1-L99); [Observer](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/context.ts#L301-L392) | Append optional attributed knowledge and reference basis in same ordinary write; observation remains host-only. |
| EngineeringConnections | [Transient adjacency](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/engineering-trajectories.ts) | Compose versioned source endpoints and one relation per established fact/authored assertion, navigate inverse without creating second witness. |
| EngineeringHistory | [Existing history query and view](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/engineering-history.ts#L1-L108) | Common decision foundation defined by ARS-017; retain known-root projection. |
| Original owners | [GitHub locator/descriptor](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/external-originals.ts#L1-L84), [resolution](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/external-originals.ts#L222-L371), [native originals](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/native-originals.ts) | Reuse exact identity/representation and actual authority; add fixed subject candidate lookup, not a second acquisition route. |
| ReviewRequests / ObjectiveIndex | [ReviewRequests](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/review-requests.ts), [ObjectiveIndex](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/objectives.ts) | Owner-scoped complete units and attributed relations; no new mandate, association requirement or review evidence claim. |
| OKF / documentary original owner | ARD-019 §5, pinned [OKF source](https://github.com/nrkno/okf-mcp/tree/821c942bce0d663af2f38c191b12473b2b338a81) | Discovery/structural relations separate from versioned original resolution and authority. |

## 2. Identity, revision and representation

All external values, stored extension values and owner responses enter as unknown and are validated against discriminants, required fields, exact tuple shapes, bounds and actual owner evidence. A cast or a claimed type name is not proof. Use readonly data and closed unions; constructors are owner-controlled. Optional input keys mean absent, not null or explicit undefined; null is allowed only where declared. Reject duplicate/conflicting keys in new required meaning, nonfinite numbers, unsafe integers, cyclic/accessor objects and unknown required discriminators. Do not silently normalize invalid values.

~~~
type ID = string; // existing uid: 1..120 ASCII characters per model.ts
type Sha256 = string; // exactly 64 lower-case hexadecimal characters
type GitOID = string; // full 40 or 64 lower-case hex; owner establishes object
type Positive = number; // safe integer > 0
type Nonnegative = number; // safe integer >= 0
type GitRepo = { host: "github.com"; repository_id: Positive };
type CommitKey = { kind: "git-commit"; repo: GitRepo; commit: GitOID };
type DocumentKey = {
  kind: "git-document"; repo: GitRepo; root: string;
  commit: GitOID; path: string; blob: GitOID
};
type CIKey =
  | { kind: "ci-attempt"; repo: GitRepo; run: Positive; attempt: Positive }
  | { kind: "ci-job"; repo: GitRepo; run: Positive; attempt: Positive; job: Positive }
  | { kind: "ci-artifact"; repo: GitRepo; run: Positive; artifact: Positive };
type RecordKey = { kind: "ledger"; store_id: ID; session_id: ID; record_id: ID };
type SpecializedKey =
  | { kind: "review"; store_id: ID; requester_session_id: ID; request_id: ID }
  | { kind: "review-relation"; store_id: ID; requester_session_id: ID;
      request_id: ID; sequence: Positive }
  | { kind: "objective"; store_id: ID; objective_id: ID }
  | { kind: "objective-link"; store_id: ID; objective_id: ID; sequence: Positive };
type NativeKey = {
  kind: "native-user" | "native-tool"; reference_store_id: ID;
  scope: { kind: "owner"; namespace: string } |
    { kind: "local-context"; project_id: string; workspace_id: string | null;
      actual_session_id: ID }; // owner-qualified local read only
  session_id: ID; message_id: ID; part_id: ID | null
};
type LocalSourceKey = RecordKey | SpecializedKey | NativeKey;
type GitHubSourceKey = CommitKey | DocumentKey | CIKey;
type SourceKey = LocalSourceKey | GitHubSourceKey;
type LocalSourcePin = {key:LocalSourceKey;revision:string;representation:RepresentationKind};
type GitHubSourcePin = {key:GitHubSourceKey;revision:string;representation:RepresentationKind};
type SourcePin = LocalSourcePin | GitHubSourcePin; // canonical identity, not resolution
type ResolvedPin =
  | (LocalSourcePin & {resolution:{kind:"owner-key"}})
  | (GitHubSourcePin & {resolution:{kind:"github";locator:string}});
type RepresentationKind =
  "ledger-original" | "owner-original" | "git-blob" | "owner-fields" |
  "native-normalized-part" | "native-user-text" | "excerpt" | "redacted" |
  "formatted-history" | "summary" | "digest-only";
type Representation = {
  pin: ResolvedPin; representation_sha256: Sha256;
  integrity: { kind: "owner-verified" | "representation-only"; basis: string };
  coverage: { kind: "complete-selected-representation" | "limited"; detail: string };
  omissions: readonly string[];
};
type Reference =
  | { state: "established"; pin: ResolvedPin; basis: readonly ResolvedPin[] }
  | { state: "qualified"; locator: string; reason:
      "unresolved" | "ambiguous" | "unavailable" | "unqualified" };
~~~

These are source-side data shapes; a consumer receives only the allowed projection per ARS-017. Public SourcePin is exactly the identity projection {key,revision,representation}, never the private resolution member. A qualified locator string is public only when separately disclosable. No protected locator, tuple, hash, basis or existence may cross that boundary just because it fits a type.

- Ledger and specialized keys are within actual store namespace and owner-proven scope; preserve existing source-ref formats, WorkRefs, native observation provenance, specialized version/digest algorithms. Use the existing exact record digest for ledger revision, existing owner version for review/objective; validate source/store/session/kind against returned original. Same ID in another store or Session is not equality. For native-user require null part_id and native-tool require owner-established part identity; a tool call ID alone is not part ID. The local-context branch establishes equality only in the same qualified current-caller context and does not establish global native identity, origin, historic recoverability or transfer authority.
- Repository names are validated locators, not numeric repository identities; full Git commit object must be established by the owner. Root is canonical repository-relative directory (empty denotes root), and path is full repository-relative file path beneath root; root/path are case-sensitive, use slash separators, reject absolute paths, traversal, empty segments, symlinks, submodules and unsupported Git path forms. Preserve root separately even for same blob. Do not lower-case Git file paths. Commit, tree/path entry and verified blob object establish the committed representation, not an inspected or governing local file.
- CI original revision uses existing exact owner tuple, e.g. run/attempt/job; retain run/attempt association for an explicitly attempt-pinned job even when legacy external descriptor normalizes its URL. An attempt ceiling or job listing is not an exact job log. CI artifact identity is not itself an attempt or tested-checkout proof. Retain existing external descriptor namespace and original-reference IDs for old consumers; the stable numeric repository key is an additional composition key, not a rekeying of existing digest/URL namespaces.
- Equality of SourceKey means same kind and all canonical tuple fields (including owner namespace); equality of SourcePin additionally requires exact revision and representation. Encode tuples with existing canonical serialization (or unambiguous length/escape framing); use structural tuple equality after validation, not a concatenated string or a title/slug/digest alone. For stable deduplication a hash may accelerate equality but cannot replace validation. For ledger/source revisions use the owner's exact existing revision spelling, not a new encoding of prior data. For a new committed documentary pin use existing commit:OID:blob:OID revision, Git path/root remain in key.
- Source revision evidence and representation hash are distinct. Hash only actual returned bytes or the owner's canonical projection as documented by that owner; no raw-Git claim for a GitHub field projection or raw native-history claim for a normalized part. Excerpts and digests never fulfill a full-original request; a projection can be exact *as that projection*. Unknown namespace/revision remains qualified; no promotion from a digest, search hit, URL, declaration or comparable timestamp. All text, including historical commands, is inert evidence.

**Durable owner resolution (C02 M01).** Retain ResolvedPin in every new normalized established reference, provenance/basis pin and material source dependency. For GitHub, resolution.locator is the owner-validated canonical exact URL (existing [locator/descriptor grammar](https://github.com/bateau84/loom/blob/9e7729a4ba7effd37b0b268276bd96eda1917da5/src/external-originals.ts#L15-L84), at most 1000 characters). Canonical lower-case owner/repository, case-sensitive Git path and exact tuple. Under https://github.com/{owner}/{repo}/ use commit/{full-oid}, blob/{full-oid}/{path}, actions/runs/{run}/attempts/{attempt}, actions/runs/{run}/attempts/{attempt}/jobs/{job}, or actions/runs/{run}/artifacts/{artifact} according to the key. Preserve document root/blob in key and exact run/attempt/job revision even when the legacy external descriptor canonicalizes a job URL to /job/{job}. Derive the locator from validated owner metadata and exact tuple, not a guessed slug, branch, PR or latest attempt. For local owner-key, the complete scoped key/revision must suffice for its existing supported resolver; otherwise the exact reference is unavailable. No invented local or numeric repository-ID resolver. This is resolution information, not canonical identity, continuity, current access or evidence that original bytes were retrieved. Equality/dedup/hash of identity or relation uses SourcePin without resolution; the immutable new ledger record digest includes its actual retained normalized bytes, including authorized resolution. Preserve existing source-ref formats and owner original representation digests.

Retain the required minimum locator/identity only under existing source and retention authority in the same ordinary append, including nested basis/dependencies, independently of optional artifact_refs, transient handles or another manual registration. Never retain credentials, private policy or newly unauthorized original bytes. If required resolution cannot be retained, fail the requested exact enrichment before append, not silently downgrade; an explicitly non-exact authorized citation may remain qualified. After restart or new discovery validate stored discriminants/key/locator/revision, authorize discovery/owner/endpoint and actual recipient before lookup, verify actual repository numeric identity at the existing repository metadata boundary before any subsequent object/body/run/log or matching query; pass the expected numeric ID through the internal owner request, not an invented endpoint or a post-content comparison. Then validate exact source tuple/revision/representation against stored pin, and reauthorize dependencies and final union. If name is reused by another repository or exact identity differs, withhold; if old location no longer resolves, original unavailable. A separately supplied and independently authorized exact new locator may resolve the same key after positive owner verification, without rewriting historical bytes or assuming rename continuity. Do not guess a replacement, follow an unqualified alias, use mutable latest or synthesize a numeric-ID route. Inverse matching uses canonical typed identity inside admitted partitions, not locator equality; the validated retained resolution (or a separately validated known exact input) supplies the required existing owner lookup. A public pin alone may be insufficient to call that resolver; return named actions with private resolved bindings when eligible, never serialize resolution by structural spread. No private locator leak in labels/errors/handles.

Reference establishment is positive owner evidence; basis is nonempty for established relationships and includes independent owner receipts or exact original pins as appropriate. A pin may remain historically established even if its original subsequently becomes unavailable. Do not retain newly obtained original bytes, receipts or references outside existing authorized retention. A previous receipt may be retained under its original authority and must not become a fresh grant.

## 3. Ordinary knowledge write

Existing Store.record input, author, observation-only evidence_ids, artifact_refs, verdict and work scope checks remain controlling. Actor and focus are obtained from actual invocation/Store; never accept these as supplied authority. No new record kind is necessary. The optional enrichment is part of the same write for claim, result, concern, assessment or qa; absent enrichment has identical prior behavior. A later correction uses an append, not an edit of the target or a second registration operation.

~~~
type KnowledgeSlot = Nonnegative;
type ClaimKey = { record: RecordKey; revision: string; slot: KnowledgeSlot };
// slot 0 is the existing statement; slots 1..n are optional distinct
// authored propositions in this record, in original array order.
type Subject =
  | { kind: "source"; ref: Reference }
  | { kind: "work"; ref: WorkRef } // existing validated historical WorkRef
  | { kind: "described"; description: string }; // never an exact identity
type EvidenceRole =
  "subject" | "citation" | "support" | "challenge" | "method" |
  "conditions" | "verification-result" | "authority-basis" |
  "applicability-basis" | "continuity-basis" | "tested-checkout" |
  "workflow-head";
type EvidenceStage =
  "requested" | "selected" | "supplied" | "retrieved" | "cited" |
  "inspection-claimed" | "inspection-supported" |
  "verification-reported" | "verification-established";
type EvidenceUse = {
  ref: Reference; role: EvidenceRole; stage: EvidenceStage;
  strength: "reported" | "owner-established";
  actor: Actor | null; scope: string; basis: readonly ResolvedPin[]
};
type MaterialDependency =
  | { kind: "source"; pin: ResolvedPin }
  | { kind: "claim"; claim: ClaimKey }
  | { kind: "local-claim"; slot: KnowledgeSlot }; // enclosing immutable record only
type DependencyBasis = {
  required: readonly MaterialDependency[];
  // Completeness of dependency identification, not evidential strength.
  qualification: "identified" | "unknown";
};
type RelationKind =
  "supports" | "challenges" | "contradicts" | "addresses" | "assesses" |
  "contests" | "supersedes" | "cites" | "aligns-with" | "governing-basis";
type ClaimTarget =
  | { kind: "prior-claim"; claim: ClaimKey }
  | { kind: "source"; ref: Reference }
  | { kind: "local-claim"; slot: KnowledgeSlot };
type AuthoredRelation = {
  kind: RelationKind; target: ClaimTarget; scope: string;
  basis: readonly EvidenceUse[]; dependencies: DependencyBasis;
  qualification: string
};
type Scope = { subjects: readonly Subject[]; conditions: string | null;
  proposition: string | null }; // what was actually addressed, not inferred
type Check = { proposition: string; subject: Subject; method: string | null;
  conditions: string | null; criteria: string | null;
  result: "pass" | "fail" | "inconclusive" | "observed" | "unknown";
  coverage: string | null; basis: readonly EvidenceUse[];
  strength: "reported" | "owner-established" };
type Authority = { standing: "request" | "proposal" | "advice" |
    "accepted" | "governing" | "unknown" | "contested";
  scope: string | null; basis: readonly EvidenceUse[];
  qualification: "attributed" | "established" | "unknown" };
type Applicability = { subject: Subject; conditions: string | null;
  standing: "applies" | "does-not-apply" | "unknown" | "contested";
  basis: readonly EvidenceUse[]; qualification: "attributed" | "established" | "unknown" };
type AuthoredMeaning = {
  scope: Scope; evidence: readonly EvidenceUse[];
  relations: readonly AuthoredRelation[];
  limitations: readonly string[]; open_questions: readonly string[];
  next_discriminating_check: string | null;
  checks: readonly Check[]; authority: Authority | null;
  applicability: readonly Applicability[]; dependencies: DependencyBasis
};
type KnowledgeV1 = {
  version: 1; statement: AuthoredMeaning;
  additional: readonly { statement: string; meaning: AuthoredMeaning }[]
};
~~~

**Author input contract.** The strict draft is distinct from normalized owner output. All other field and array bounds are shared with the retained type; no trusted constructor or attestation is accepted from the author.

~~~
type DraftReference = { kind: "locator"; locator: string } |
  { kind: "exact"; resolved: ResolvedPin }; // owner-validated normalized request, not a public token
type DraftSubject = { kind: "source"; ref: DraftReference } |
  { kind: "work"; ref: WorkRef } | { kind: "described"; description: string };
type DraftEvidence = { ref: DraftReference; role: EvidenceRole;
  stage: Exclude<EvidenceStage, "inspection-supported" | "verification-established">;
  scope: string };
type DraftDependency = { kind: "source"; ref: DraftReference } |
  { kind: "claim"; claim: ClaimKey } | { kind: "local-claim"; slot: KnowledgeSlot };
type DraftDependencies = { required: readonly DraftDependency[];
  qualification: "identified" | "unknown" };
type DraftTarget = { kind: "prior-claim"; claim: ClaimKey } |
  { kind: "source"; ref: DraftReference } | { kind: "local-claim"; slot: KnowledgeSlot };
type DraftRelation = { kind: RelationKind; target: DraftTarget; scope: string;
  basis: readonly DraftEvidence[]; dependencies: DraftDependencies; qualification: string };
type DraftMeaning = {
  scope: { subjects: readonly DraftSubject[]; conditions: string | null; proposition: string | null };
  evidence: readonly DraftEvidence[]; relations: readonly DraftRelation[];
  limitations: readonly string[]; open_questions: readonly string[];
  next_discriminating_check: string | null;
  checks: readonly (Omit<Check, "subject" | "basis" | "strength"> & {
    subject: DraftSubject; basis: readonly DraftEvidence[] })[];
  authority: (Omit<Authority, "basis" | "qualification"> & { basis: readonly DraftEvidence[] }) | null;
  applicability: readonly (Omit<Applicability, "subject" | "basis" | "qualification"> & {
    subject: DraftSubject; basis: readonly DraftEvidence[] })[];
  dependencies: DraftDependencies;
};
type KnowledgeDraftV1 = { version: 1; statement: DraftMeaning;
  additional: readonly { statement: string; meaning: DraftMeaning }[] };
~~~

Input versus retained value: the logical KnowledgeV1 is the normalized owner record extension. At the untrusted author input boundary accept only authored meaning, qualified locators or references from supported source handles, and reported/claimed/cited stages and standing, not owner-issued basis, verified strength, actual author, scope grants or evidence-status attestations. The owner resolves and validates declared pins and required resolution independently; the owner draft exact variant is constructed only after validating the public request, not accepted as an author-supplied attestation; owner-backed facts/stages enter only via trusted owner constructors. For a DraftEvidence the writer sets strength reported, actor to the actual author (the reported actor), not to an alleged examiner; source-owner stage evidence may be separately included with strength owner-established, actual actor where established and nonempty provenance. A report that a source was supplied/retrieved is not an owner-attested supply/retrieval event. An author may cite another actor's established evidence with its actual role but cannot manufacture that actor's inspection or verify a proposition by claiming a stage. Authority/applicability from drafts remain attributed, even when their standing claims accepted/governing/applies. Normalize draft subject and target via owner validation; a requested exact handle or prior-claim key that cannot be established fails the exact enriched request safely, whereas a non-exact locator may remain qualified under §3. To preserve an uncertain relation to an unresolved prior statement, use a qualified source locator, not a fabricated ClaimKey. For an authored check force strength reported; an owner-established check requires positive evidence of the particular proposition, subject/version, method, conditions, result and coverage, not merely an exit code, status or author report. Owner facts from existing specialized contracts retain their own provenance; do not flatten their stage history to the strongest enum or assume progression. For unknown fields of historical material use null/empty with explicit limitation; never convert unreported information to a negative assertion.

**Validation and retention order:**

1. Validate ordinary input using the existing rules (including 100 evidence_ids and 50 artifact_refs of at most 2000 characters). Additional meaning is optional. On enrichment enforce existing 131072 UTF-16 code-unit record serialization budget, 32768-value and depth-48 bounds before copying/serializing; at most 50 additional slots, at most 100 entries in any evidence, dependency, relation, subject, check, applicability or limitations/questions array, text/locator values at most the enclosing record budget (external locators at most the owner's 1000-character ceiling). Nonempty authored statements and nonempty required scope/basis strings; conditions unknown as null, no empty string sentinel. Validate local slot indices and relation targets, disallow self-relations; validate prior target owner/digest/slot when established. An authored unresolved link may remain qualified, never an established edge. Use the source access boundary before looking up any foreign handle; record access and reference retention both need authority.
2. Owner validates exact reference requests; a proven wrong revision, namespace, source kind or forged host provenance fails the enriched operation, rather than quietly accepting as exact. For a non-exact authored citation whose owner cannot establish a pin, retain a qualified locator only when retention and disclosure are authorized. A denied/unknown protected reference does not become a public string or a visible link; inspection authority, including a previously permitted native tool result, does not establish permission to retain new semantic material or expose it to a different execution recipient/provider. The existing capture and owner retention restrictions govern both the new record and its actual dependency closure; ARS-018 §7 separately governs returning its acknowledgement or any new view into native history. where the write cannot safely retain the intended material, fail closed without a partial append. Distinguish an honest unresolved hypothesis from invalid exactness.
3. Establish actual dependency units for the base statement (slot 0), each additional proposition, relation, evidence/authority/applicability/check and any owner-derived representation. Each dependency unit includes the originating owner/source, retained ResolvedPin for any required source lookup, and its actual required input closure. A source used only as a subject or citation is not automatically evidence of the proposition or independent support; if its content or metadata is needed to disclose the proposition, it is a required dependency. For a dependent interpretation retain required protected pins; include their transitive required dependencies. Do not rely on a caller declaring an empty list to declassify material. An owner that cannot establish an independently disclosable representation must retain the applicable whole-unit restriction or withhold derived material. Unknown basis is never proof that no dependency exists. A draft dependency declaration is not an owner attestation; identify the actual dependencies of supplied/retrieved material and inherited qualified references within the supported owner boundary. A local-claim dependency is validated against the same enclosing record's slot range before append; resolve it to the resulting ClaimKey after reading, never persist the enclosing digest inside its own bytes. An independently disclosable authored statement requires a supported basis for its actual release scope, not a false claim to know every private thought or externally copied input. Loom cannot infer complete hidden author lineage from prose; where required source authority or a narrower independent basis is unestablished, withhold the dependent unit. Do not use omission or a new authored record to launder known protected material. Existing source/capture restrictions are not changed for legacy records; no new authority is inferred from old prose.
4. Apply the existing Store transaction (including scope/evidence validation) and persist normalized enrichment with the new ordinary record in the same transaction; no external I/O in the SQLite transaction or observer hooks. Local owner constraints/pins are rechecked inside the transaction before append; externally established immutable pins preserve their historical fact, not a perpetual access decision. Failure/cancellation before commit leaves neither record nor enrichment; if cancellation races after durable commit, do not claim rollback or automatically replay. The caller may inspect its permitted retained result using existing mechanisms. No new exactly-once write/retry guarantee. Source-derived inverse indices are rebuildable from retained owner data, not separately authoritative; an index update cannot publish an orphan association. The exact sparse ledger classification relation specified in ARS-018 §6.1 is likewise owner-local derived acceleration: its membership and scope bindings are maintained within the same SQLite transaction as the source row, never part of the canonical record, pin, digest or frozen population. Absence is usable only under the validated completeness/freshness invariant, not as positive source admission.
5. New data is additive to the existing LedgerRecord owner. The optional versioned member is data.semantic_v1 on newly appended LedgerRecord data. Its slot and dependency fields are normative for this version, with source-local derived indices permitted. Neither whole-record retrieval nor the legacy data mapping is an automatically independently authorized representation of that extension. The normative atomic boundary is the existing Store append transaction, not a new store. Never modify existing bytes, digest, ID or scope. If a legacy projection can expose a protected base statement or extension without the required dependency check, the producer must not emit it under that deployment's unsupported read contract. Do not strip dependencies and retry. All enabled release paths capable of reading the new material (including exact record, context, history, review/learning consumption, exports) must enforce the same owner/dependency rules before protected emission. ARS-018 §§6–7 define the producer gate, affected release inventory and format-independent native audience/retention gate; compatibility must be established before append, not merely before enabling the semantic history tool. A legitimately retained Store record is not automatically eligible for a native result. An acknowledgement (including pin, scope, derived label and navigation) is itself a new disclosure: check the actual native audience/use and retention before returning it; do not publish an unauthorized acknowledgement even if append has committed. Where owner retention cannot be justified under the enabled release paths, refuse before append. Do not use record emission, native replay, old captured observations or copied material to launder known protected input. The Store/Observer must not write new semantic records to an environment with unqualified readers capable of disclosing their bytes. No silent retry as a legacy statement on unsupported enrichment. An independently authorized narrower representation requires an explicit owner basis, not reader-side redaction. A source-local private representation must not leak through diagnostics or a legacy export. Existing old readers retain their old semantics for genuinely legacy data. No change to specialized admission or freeze contracts.
6. Retain existing author attribution, revision/fingerprint, created_at, immutable statement and work scope. Derive ClaimKey after append from actual record pin and slot; local-claim target becomes that slot of the same record on read, never a circular digest stored in its own bytes. No mutation by a later author. Use supported owner/source identity for any replayed captured facts; absence of a qualified replay identity cannot be used for deduplication or exactly-once assertions.

## 4. Qualified relationship composition

~~~
type Endpoint = { kind: "claim"; claim: ClaimKey } |
  { kind: "source"; pin: ResolvedPin } |
  { kind: "commit-subject"; key: CommitKey } |
  { kind: "document-subject"; key: DocumentKey };
type Relation =
  | { meaning: "fact"; kind: "references-commit" | "references-document" |
        "workflow-head" | "document-continuity" | "owner-established";
      from: Endpoint; to: Endpoint; role: EvidenceRole | null;
      provenance: readonly ResolvedPin[]; scope: string; basis: string;
      dependencies: DependencyBasis }
  | { meaning: "authored"; kind: RelationKind;
      from: Endpoint; to: Endpoint; provenance: ClaimKey | ResolvedPin;
      scope: string; basis: readonly EvidenceUse[]; qualification: string;
      dependencies: DependencyBasis }
  | { meaning: "candidate"; kind: "possible-relevance";
      from: Endpoint; to: Endpoint; basis: string; dependencies: DependencyBasis };
~~~

The closed first-increment fact kinds above do not replace specialized existing native/work/review relation kinds. owner-established delegates only an already supported specific factual relation with the owning contract's exact kind, scope and provenance in its basis; it is not an extension hook for arbitrary new facts. Endpoints/roles must match the kind: references-commit connects an actual record/review/source reference to its established CommitKey with subject or citation role, workflow-head connects an exact CI attempt/job pin to a CommitKey with workflow-head role; references-document connects a source/claim to the exact DocumentKey, retaining authored citation/alignment separately. document-continuity connects two distinct exact documentary representations only with explicit positive authority evidence. Incompatible kind/endpoint/role or empty factual provenance rejects an established relation. A candidate never becomes factual or authored simply because text, chronology, a shared version or similarity match. Known native owner facts retain ARS-001/003 semantics; D1 unresolved joins remain qualified.

Use one immutable relation identity, canonical tuple of meaning, kind, ordered typed endpoints, provenance identity (and source-local relation ordinal where authored), role, and exact scope. For an ordinary authored relation the ordinal is its zero-based position in the originating slot's relations array; for specialized relations use the owner's existing stable relation ID/sequence. For source facts with no authored ordinal, identity is based on the exact source-proven role and owner receipt pins, not transient discovery order. Candidate relation identity uses its admitted endpoints and candidate kind, not a false provenance receipt. Duplicate discovery of the same relation is one relation, not multiple independent evidence. If identical identity produces inconsistent basis, invalidate the affected owner selection; never choose the newest explanation. Reverse traversal returns same relation and provenance with direction reversed for navigation, not a reversed proposition or another witness. Persist irreconstructible permitted facts only in the capture owner. Compose transient adjacency; common subject is a hub with individual reference edges, not all possible pairwise edges.

Dependencies apply to endpoints, provenance, scoped relation, and displayed basis including any derived meaning. Expansion requires current authorization for all material dependencies; a relation to an unadmitted endpoint is not navigable, countable or rankable. Material closure may be cyclic: compute a visited-set closure over validated dependency identities, charge budget, and treat a cyclic connected group as indivisible for authorization; unresolved required dependency or exhausted closure withholds its dependent unit rather than silently stopping at the first visited node. Do not hydrate a target before its discovery/inspection checks. When the author recorded a supersession, preserve it as attributed; established authority and applicability are separately evidenced. A correction may address one proposition without resolving another; no newest-wins merge, A verification of B, automatic verdict inheritance, or transitive proof along edges.

## 5. Automatic artifact and CI association

The first supported positive case is an ordinary scoped assessment's full GitHub commit locator and independently discovered Actions evidence referring to that same commit. No manual pair registration; reverse lookup works from either endpoint without an Objective. The A01.1 observed primitive is [revision-filtered runs](https://api.github.com/repos/bateau84/loom/actions/runs?head_sha=081d779a1dab94a57b17e79b0cf96fb07b899428&per_page=10), [explicit attempt](https://api.github.com/repos/bateau84/loom/actions/runs/46400356308/attempts/1), [attempt jobs](https://api.github.com/repos/bateau84/loom/actions/runs/46400356308/attempts/1/jobs?per_page=10). This is API feasibility, not installed permission or checkout qualification.

Logical owner operations, all with the admitted recipient/domain, cancellation and monotonic request budget of ARS-017:

~~~
resolveReference(locator, requestedRevision?, requestedRepresentation?): Reference
findCommitEvidence(subject: ResolvedPin & {key:CommitKey}, continuation?): OwnerPage<CIReference>
findRecordedReferences(subject: CommitKey | DocumentKey, continuation?):
  OwnerPage<RecordedReference>

type CIReference = {
  pin: ResolvedPin & {key:Extract<CIKey,{kind:"ci-attempt"|"ci-job"}>};
  workflow_head: CommitKey; head_repository: GitRepo;
  basis: readonly ResolvedPin[]; // required for established edge, may be empty for candidate
  qualification: "candidate" | "owner-established";
};
type RecordedReference = {
  origin: ResolvedPin; slot: KnowledgeSlot | null; // null for specialized owner
  role: "subject" | "citation"; ref: Reference;
  basis: readonly ResolvedPin[];
};
~~~

All are asynchronous where needed; results distinguish established, qualified gap and terminal error; OwnerPage and safe continuation are defined by ARS-017. CIReference contains owner-validated resolution for the exact run/attempt or job candidate, repository/head repository and full head; the pin does not establish original availability or a factual edge absent positive basis. Unsupported/unresolved exact tuple is a qualified gap, not a forged pin; source metadata is not content retrieval. RecordedReference contains retained record/review/optional-objective source pin, slot/role and actual reference basis; it is a candidate until resolved. Calls accept only a validated typed subject and owner-constructed endpoint, not arbitrary URL/query/shell/account. findCommitEvidence receives the validated commit resolution, verifies the repository numeric identity before fixed matching query. Reverse lookup from an exact CI reference derives the commit locator using its owner-verified repository/full head, revalidates under actual authority and uses canonical CommitKey for inverse matching. Document reverse uses exact DocumentKey; candidates retain their own validated resolution. No lookup by numeric repository ID alone, optional legacy artifact_refs or process-local handle required.

1. Verify the ordinary assessment's actual subject/reference (not incidental prose SHA) against the existing locator and repository numeric identity and Git commit owner. Legacy artifact_refs strings may seed candidates; without declared role retain citation/unknown scope, not an exact assessment of A. A new ordinary enrichment can declare subject; owner checks identity without authenticating judgment. A proven same key produces the reference fact with the proper role.
2. Authorize the actual GitHub repository domain and fixed GET endpoint/query before any query that matches content. Use the existing external-original owner and GitHub CLI transport, exact existing recipient resource construction. Repository name is obtained from validated retained commit resolution or separately authorized exact known input; verify numeric identity before using a name for content matching. Query /repos/{validated-name}/actions/runs?head_sha={full-oid}&per_page={bounded-page-size}&page={positive-page}; page size 1..100, choose within remaining budget. No arbitrary URL, latest-branch lookup, account override or broad query followed by recipient filtering. If collection fields contain finer protected metadata, access is admissible only if authorized for actual matching/disclosure domain or an owner-supported identity-only preflight can avoid protected matching. No such narrower capability assumed. Otherwise return permitted unavailable and keep independently permitted results.
3. Decode only bounded owner responses; validate repository.id and head_repository.id both equal subject.repo.repository_id, exact head_sha, positive run id and run_attempt; missing or inconsistent identity does not produce equality. A fork mismatch is not same-repository evidence; qualify unsupported. Collection run_attempt is a ceiling, not selected immutable attempt. Explore explicit positive attempts up to that ceiling using bounded continuation, preserving older failures/reruns; never use mutable latest as exact. The head-qualified run-list row, validated like the attempt endpoint (run id, numeric repository and head repository, exact head) and completed, establishes its own latest attempt (the ceiling) with no extra read: the reference carries the row's conclusion and is neither a step nor a pair, and adds no resource. Earlier attempts outside the fixed window stay unread and coverage stays partial. A row that is not completed, has no status or whose ceiling lies within the window derives nothing, and an earlier attempt is never substituted for a non-completed rerun. For each admitted attempt call /repos/{name}/actions/runs/{run}/attempts/{attempt}; validate IDs, numeric repository/head repository and exact head, completion as required by existing resolver. Attempt jobs use /repos/{name}/actions/runs/{run}/attempts/{attempt}/jobs with bounded pages; validate run/job/attempt and head against actual owner evidence (use existing exact job membership resolution if needed). If required fields or owner evidence are unavailable, no established join. The exact original log/artifact remains a distinct separately authorized resolution, subject to existing representation and byte limits.
4. Compose individual references-commit and workflow-head edges to the same CommitKey. The assessment's role is subject/citation; CI reported workflow head is workflow-head. Tested-checkout, named test execution and proposition verification require independently supported evidence/attributed interpretation with actual scope. A passing CI run, head match, retrieved log, or assessment verdict alone never creates those facts. Candidate source acquisition does not certify inspection by the engineer or consumer.
5. Reverse starts at a qualified exact CI attempt/job and its owner-verified head. Query only independently admitted Store Session partitions (and separately admitted complete review/optional Objective units) for the exact subject key or retained candidate locators. Preserve owner-specific namespaces and role, verify each candidate through same original owner before established equality. Index owner-local reference tuples/locator candidates; existing ledger_session filter precedes matching. A source-local scan is acceptable only within bounds; no scanning denied bodies or counting denied references. An independently retained record can be found even if CI discovery is currently unavailable. Loss of CI access does not erase historical authorized record facts or imply no CI existed.
6. Paging: count actual calls/pages/bytes, never advertise mixed inventory total_count, page position, hidden attempt count or raw owner cursor. If owner cannot establish stable bounded continuation, label coverage partial/inconsistent and require fresh selection instead of claiming complete history. Broad CI fan-out consumes only its reserved lane; explicit challenge/correction/verification lanes remain available.

## 6. Documentary association and continuity

For a retained actual document reference, resolve owning repository numeric identity, declared corpus root, full commit and exact path with existing Git file/blob owner. The owner follows commit/tree entries to a regular blob, checks blob size/encoding and Git object hash against returned bytes (existing external-originals.ts); preserve representation integrity separately. Corpus key is repo plus root within the established context; local worktree/scan is an additional qualified context, not a committed revision. Same relative path or topic ID in two corpora cannot join. An uncommitted or unsupported reference remains a qualified locator/representation, not the current committed document substituted for it.

The ordinary record's actual reference in the same write supplies a candidate; owner establishes reference identity where supported, then compose references-document plus authored relation with its actual role (citation, claimed alignment, or separately supported governing basis). Reverse starting at the same exact document derives DocumentKey and calls findRecordedReferences within admitted partitions; no OKF inverse-to-Loom assumption or second registration. Exact known-document inspection works with OKF absent/partial/denied when independently authorized.

OKF discovery returns bounded candidate locator and structural relations under actual authorized corpus/root/profile/scan context. It does not establish document version, continuity, original bytes, authority or satisfaction. Pin a supported scan/profile revision or validate the exact committed representations independently; when scan generation/consistency is not established, classify discovery partial/inconsistent and do not certify absence or complete current coverage. Do not query an unscopable restricted corpus. Actual worktree-to-commit binding, stable scan continuation and authorized scan consistency remain D3 qualification, not assumed interfaces. A concept path follows only explicitly evidenced continuity between exact representations; preserve both keys and authority basis. #260 is an illustrative continuity case, not a general rename heuristic. Reused path, matching title, equal digest or structural inverse alone never creates continuity. No permanent global concept identity.

Authority and applicability are separate attributed/established fields; an accepted governing source requires evidence of actual authority and scope, not frontmatter type/status or merge alone. Applicability to current B requires its own revision/conditions/basis; structural alignment or governing standing is not verification/satisfaction. Historical reference remains unchanged if authority or applicability changes.

## 7. Evolution, security and conformance

Reader acceptance: existing record and owner formats stay readable without record migration; missing enrichment means no new established semantics, not an empty complete basis. A valid legacy source may still be a qualified candidate. New established semantic_v1 source positions require ResolvedPin; the semantic extension is unshipped. Bare historical identity remains under its existing owner format, not proof of resolvable exact source; malformed/missing required resolution in new enrichment is unavailable, not reconstructed from incidental prose, unrelated artifact_refs or expired token. No migration of old bytes. Reject unsupported required extension version/discriminator as unavailable for the affected semantic unit, retaining existing independently authorized data only under its existing interpretation. Unknown optional data may be ignored only when explicitly non-semantic and non-disclosing; no arbitrary fields are silently spread into outputs. Producer emission: emit only version 1 normalized fields understood by all consumers on the actual release path; no protected emission until the dependency gates in §3 and ARS-017 are supported. Do not assume old readers ignoring an extension can safely disclose its dependent material. The approved [ARS-018 §6 storage compatibility and deployment contract](ars-018-semantic-engineering-interfaces.md) reserves Action Store application compatibility version 3 for semantic-capable protected state; ordinary legacy initialization and operation remain unchanged. Required extensions must never be emitted into a legacy-version Store. Promotion is offline on a verified stopped copy within enforced isolation, not a migration of original record bytes or identities. Disabling enrichment retains v3 protection; incompatible binary recovery is only from a separately verified pre-enrichment legacy set, never by downgrading or stripping enriched originals. Existing retention authority remains unchanged; no blanket backfill or rewrite of original records. The bounded atomic backfill/rebuild of derived classification in ARS-018 §6.1 is expressly permitted in the existing Store, with v0/1/2 legacy operation and v3 isolation unchanged. Frozen populations, original digests, review mandate/basis, dispatch binding, learning eligibility, purpose and checkpoints do not acquire new membership or authority from a live association. No automatic learning or new foreground capture.

Decisive conformance checks (required later, not executed here):

| ID | Real owner composition and falsifying condition |
| --- | --- |
| K1 | Ordinary Store write, real readback plus EngineeringConnections: claim, challenge, limited A check, partial B correction, unresolved question, one natural write each, no Action/Plan/Objective; author/pin and stage/slot roundtrip; no forced report. Verify legacy exact original bytes/hash, observation-only evidence IDs, append-only behavior, failed/cancelled transaction and postcommit race; forged observation, wrong exact source, unsupported version, malformed input and authored PASS must not become established facts. |
| K2 | Actual existing GitHub transport and authorized owner query, ordinary assessment with explicit A subject, no run/job ID or manual edge. Independently obtain exact run/attempt/job and relation in both directions. Include fork/repo mismatch, different revision, unresolved SHA, failed/rerun attempts, head vs independently different checkout, optional owner off. Test actual reverse lookup, not prelinked fixture. M01: sparse ordinary commit subject plus exact attempt-pinned job citation, no artifact_refs, restart/dispose all handles, fresh question, exact inspection and reverse association using retained resolution. Verify numeric repo mismatch/reused slug, wrong attempt and changed pin are withheld; unavailable old name is a qualified gap; public output does not leak private resolution. Fail on false identity, loss of positive association or invented inspection/verification. |
| K3 | Actual committed document tree/blob lookup + admitted ordinary record lookup, two same-path corpora, exact version A, evidenced move, unrelated replacement, partial/changing scan, uncommitted reference, denied owner, authority/alignment without verification. Navigate both ways without Objective or manual inverse; exact read works independently of scan. Repeat after sparse semantic recording and restart without legacy artifact_refs; prove retained root/path/commit/blob resolution and no wrong-repository substitution. Any namespace conflation, silent current substitution or authority/applicability upgrade fails. D3 integration evidence still required. |
| K4 | Access integration: separate independent slot and B-dependent interpretation in same permitted owner, revoke B; no newly unauthorized dependent output through any supported surface, and no rewriting prior bytes or promise to recall legitimately delivered copies. Existing legacy/known-root/review/learning consumers, exact record read, freeze, backup/restore and capture opt-out preserve their previous obligations. Reader/producer compatibility, actual incompatible-process exclusion, offline promotion and compatible restored-state/legacy recovery conformance F01–F12, exact derived classification conformance M05-01–M05-08 (ARS-018 §6.1), and actual source/recipient/provider/native retention eligibility (ARS-018 §§6–7, I5) must be demonstrated before enabling affected enriched writes and releases; inspect-only and retention-for-Store-only are not authorization for acknowledgement or native result. |

See ARS-017 for assembled QS-001/QS-002 and actual human/fresh-agent proof. D1, D2, D3 and D4 remain precisely scoped there. No native lineage mechanism, stronger native protected release or additional policy gate is selected here. ARS-018 specifies the public interface without changing these limits.
