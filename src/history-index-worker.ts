import { Database } from "bun:sqlite"
import { storeIdentity } from "./older-stores.js"
import { digest } from "./model.js"
import { sqliteConnection } from "./sqlite-connection.js"
import { advanceHistoryModel } from "./history-read-model.js"
import type { Source } from "./history-indexer.js"

self.onmessage = async ({ data }: MessageEvent<Source>) => {
  const { path, scope, storeID, source } = data
  const same = () => digest({ scope, storeID, file: storeIdentity(path) }) === source
  let db: ReturnType<typeof sqliteConnection> | undefined
  let result = "more"
  try {
    if (!same()) throw Error("Replaced history source")
    db = sqliteConnection(new Database(path, { readwrite: true, create: false }))
    db.exec("PRAGMA busy_timeout=50")
    let rows = 256
    for (let i = 0; i < 8; i++) {
      if (!same() || !db.prepare("SELECT 1 FROM review_store_identity WHERE singleton=1 AND store_id=?").get(storeID))
        throw Error("Changed history Store")
      const start = performance.now()
      if (advanceHistoryModel(db, rows).state === "ready") {
        result = "ready"
        break
      }
      const elapsed = performance.now() - start
      if (elapsed > 50) rows = Math.max(64, rows / 2)
      if (elapsed < 20) rows = Math.min(512, rows * 2)
      await Bun.sleep(5)
    }
  } catch (error) {
    result = ["SQLITE_BUSY", "SQLITE_LOCKED"].includes((error as { code: string }).code) ? "busy" : "failed"
  } finally {
    db?.retire()
  }
  self.postMessage(result)
}
