import type { SQL } from "./store.js"

/** Dormant reader boundary. No production host profile is qualified to release
 * required semantic material. Legacy readers cannot interpret even its base
 * fields as independent. A scope that depends on such a row is unavailable;
 * an exact independent legacy record retains its original read contract.
 * This is not a native permission, a per-source grant, or a rollback fence. */
export class SemanticReaderUnavailable extends Error {
  constructor() { super("Semantic material unavailable for this reader"); this.name = "SemanticReaderUnavailable" }
}

// Explicit null and unsupported versions are required semantics too, not
// absence. json_each avoids relying on the first occurrence of a duplicate
// extension member. Existing owners retain their legacy corruption checks.
export const requiredSemanticSQL = (column: "data" | "ledger.data" | "source") =>
  `CASE WHEN json_valid(${column}) THEN EXISTS (
    SELECT 1 FROM json_each(${column},'$.data') AS semantic_member
    WHERE semantic_member.key GLOB 'semantic_v[0-9]*'
  ) ELSE 0 END`

/** Only owner-authored SQL predicates, with bound values, may enter here.
 * No content, identity, counts or dependency descriptors cross the driver.
 * Call before matching/ordering/counting and inside the owning snapshot
 * where there is one. The existing producer must remain disabled. */
export function requireLegacyLedger(db: SQL, where: string, params: readonly unknown[] = []): void {
  if (db.prepare(`SELECT 1 AS affected FROM ledger WHERE (${where}) AND (${requiredSemanticSQL("data")}) LIMIT 1`).get(...params))
    throw new SemanticReaderUnavailable()
}

export function hasRequiredSemantic(data: unknown): boolean {
  return !!data && typeof data === "object" && !Array.isArray(data) &&
    Object.keys(data).some(key => /^semantic_v[0-9]/.test(key))
}
export function requireLegacyRecord(record: unknown): void {
  if (record && typeof record === "object" && hasRequiredSemantic((record as { data?: unknown }).data))
    throw new SemanticReaderUnavailable()
}
export function requireDormantWriter(input: unknown): void {
  if (input && typeof input === "object" && (Object.hasOwn(input, "semantic") || hasRequiredSemantic(input)))
    throw new SemanticReaderUnavailable()
}
