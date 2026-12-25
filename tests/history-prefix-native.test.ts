import { Database } from "bun:sqlite"
import { test, expect } from "bun:test"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Store } from "../src/store.js"
import { advanceHistoryModel } from "../src/history-read-model.js"
import { prefix } from "../src/history-prefix.js"
import { assertClassification, SemanticReaderUnavailable } from "../src/semantic-reader.js"

function fixture() {
  const db = new Database(":memory:")
  const sql = sqliteConnection(db)
  new Store(sql)
  const add = (id: string, data: string) =>
    db.prepare("INSERT INTO ledger(id,session_id,kind,data) VALUES(?,'s','claim',?)").run(id, data)
  add("a", '{"data":{}}')
  add("b", '{"data":{}}')
  const verify = () => assertClassification(sqliteConnection(db), true)
  return { db, sql, add, verify }
}

test("new history readers verify only the uncovered tail and reject a missing classification", () => {
  const { db, sql, add, verify } = fixture()
  try {
    advanceHistoryModel(sql, 1)
    expect(prefix(sql)).toMatchObject({ through: 1, ordinary: 1 })
    verify()
    advanceHistoryModel(sql, 1)
    const statements: string[] = []
    const reader = sqliteConnection(db)
    assertClassification(
      {
        ...reader,
        prepare: (s) => {
          statements.push(s)
          return reader.prepare(s)
        },
      },
      true,
    )
    expect(statements.some((s) => s.includes("seq>? AND") && s.includes("json_each"))).toBe(true)
    add("c", '{"data":{"semantic_v2":null}}')
    verify()
    db.exec("DELETE FROM ledger_semantic_classification")
    expect(verify).toThrow(SemanticReaderUnavailable)
    advanceHistoryModel(sql)
    expect(prefix(sql)?.ordinary).toBe(0)
    expect(verify).toThrow(SemanticReaderUnavailable)
  } finally {
    db.close()
  }
})

test("backdated edits, rollback, duplicate keys, schema changes and orphans cannot bypass equality", () => {
  const { db, sql, verify } = fixture()
  try {
    advanceHistoryModel(sql)
    db.exec("BEGIN; DELETE FROM ledger WHERE id='a'")
    expect(prefix(sql)).toBeUndefined()
    db.exec("ROLLBACK")
    expect(prefix(sql)?.through).toBe(2)
    db.exec("CREATE TABLE unrelated(k)")
    expect(prefix(sql)).toBeUndefined()
    advanceHistoryModel(sql)
    db.prepare("UPDATE ledger SET data=? WHERE seq=1").run('{"data":{},"data":{}}')
    expect(prefix(sql)).toBeUndefined()
    db.exec("DELETE FROM ledger_semantic_classification")
    expect(verify).toThrow(SemanticReaderUnavailable)
    db.exec("DELETE FROM ledger WHERE seq=1")
    advanceHistoryModel(sql)
    db.exec("INSERT INTO ledger_semantic_classification VALUES(99,'orphan',NULL,'s')")
    expect(verify).toThrow(SemanticReaderUnavailable)
  } finally {
    db.close()
  }
})
