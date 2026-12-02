import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { prepareLocalProducer } from "./fixture.js"

// Executed by the trusted private-mount controller, before admitting the
// test writer. The paired offline promotion is the real product utility.
const fixture=prepareLocalProducer(true)
const manifest=join(fixture.root,"fixture.json")
writeFileSync(manifest,JSON.stringify(fixture),{mode:0o600})
console.log("PREPARED "+manifest)
