// Qualification-only instrumentation, preloaded outside both historical
// checkouts. No source data/SQL text or parameter values are logged.
import { Database } from "bun:sqlite"
import { afterAll } from "bun:test"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
const metrics = { statements: 0, sql_ms: 0, admission_statements: 0, admission_ms: 0, prepares: 0, prepare_ms: 0, participant_enumerations: 0 }
const proxies = new WeakMap<object, object>()
for (const name of ["prepare","query"] as const) {
  const original = Database.prototype[name] as (...args: any[])=>any
  ;(Database.prototype as any)[name] = function (...args: any[]) {
    const start = performance.now()
    const statement = original.apply(this,args)
    metrics.prepares++; metrics.prepare_ms += performance.now()-start
    if (proxies.has(statement)) return proxies.get(statement)
    const classified = /AS affected|semantic_member|semantic_candidates|semantic_action|semantic_session|AS suspect|AS unavailable|enclosing\.key='data'/.test(String(args[0]))
    const proxy = new Proxy(statement,{get(target,key) {
      const value = Reflect.get(target,key,target)
      if (typeof value !== "function") return value
      return (...values: unknown[]) => {
        if (!["get","all","run","values"].includes(String(key))) return Reflect.apply(value,target,values)
        const before = performance.now()
        try { return Reflect.apply(value,target,values) }
        finally {
          const elapsed = performance.now()-before
          metrics.statements++; metrics.sql_ms+=elapsed
          if(classified) {metrics.admission_statements++;metrics.admission_ms+=elapsed}
        }
      }
    }})
    proxies.set(statement,proxy);proxies.set(proxy,proxy)
    return proxy
  }
}
const { LearningSources } = await import(pathToFileURL(join(process.cwd(),"src/learning-sources.ts")).href)
const participants = LearningSources.prototype.participantReferences
LearningSources.prototype.participantReferences = function (...args: any[]) {
  metrics.participant_enumerations++
  return participants.apply(this,args)
}
afterAll(()=>console.log("T02_PROFILE",JSON.stringify(metrics)))
