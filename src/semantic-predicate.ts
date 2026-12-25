// Inspect enclosing members, not $.data (SQLite and JS disagree on duplicate
// keys). Explicit null, unsupported versions and ambiguous data are not legacy.
// Invalid legacy JSON retains the existing owner's corruption behavior.
export const requiredSemanticSQL = (column: "data" | "ledger.data" | "source" | "NEW.data") =>
  `CASE WHEN json_valid(${column}) THEN
    (SELECT count(*) FROM json_each(${column}) AS enclosing WHERE enclosing.key='data')>1
    OR EXISTS (
      SELECT 1 FROM json_each(${column}) AS enclosing
      JOIN json_each(CASE WHEN enclosing.type='object' THEN enclosing.value ELSE '{}' END) AS member
      WHERE enclosing.key='data' AND member.key GLOB 'semantic_v[0-9]*'
    ) ELSE 0 END`
