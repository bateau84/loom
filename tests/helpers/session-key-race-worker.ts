// One process of the F3 key-creation race. It opens the shared disposable Store file, waits for the go-file so that every worker reaches
// the creation at about the same time, and reports only the outcome class and whether the key matches its own key_id (never the key).
import { Database } from "bun:sqlite"
import { existsSync } from "node:fs"
import { sqliteConnection } from "../../src/sqlite-connection.js"
import { ensureSessionFingerprintKey, sessionKeyId } from "../../src/session-lifetime-marks.js"
import { createHash } from "node:crypto"

const [file, goFile] = process.argv.slice(2)
if (!file || !goFile) throw new Error("usage: worker <database> <go-file>")
const db = new Database(file)
db.exec("PRAGMA busy_timeout=5000")
const connection = sqliteConnection(db)
const deadline = Date.now() + 10000
while (!existsSync(goFile) && Date.now() < deadline) await Bun.sleep(1)
const result = ensureSessionFingerprintKey(connection)
const outcome = result.status === "ready"
  ? { status: "ready", consistent: Buffer.compare(Buffer.from(sessionKeyId(result.key)), Buffer.from(result.keyId)) === 0,
      // A digest of the key lets the parent compare processes without the test ever holding the key text.
      same: createHash("sha256").update(result.key).digest("hex") }
  : { status: "off", reason: result.reason }
console.log(JSON.stringify(outcome))
db.close(true)
