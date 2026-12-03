/** Controlled installed witness: real native ToolContext, actual product-owned
 * Store/SQLite and read adapter. All source/result/audience material is harmless
 * fixture data explicitly eligible for the isolated local test lifecycle.
 * No production foreground classifier, policy mirror or semantic tool registration. */
import { Plugin } from "@opencode/plugin"
import { Database } from "bun:sqlite"
import { appendFileSync, chmodSync, existsSync, readFileSync, realpathSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { randomUUID, createHash } from "node:crypto"
import { providerIdentity } from "../question-host/review-script.js"
import type { Store as StoreType, SQL } from "../../src/store.js"
import type { LedgerRecord } from "../../src/model.js"
import type { NativeLedgerReadOwner } from "../../src/semantic-native-read.js"
import type { SemanticInvocation } from "../../src/semantic-ack.js"
type Case={size:number;oracle?:boolean;vary?:boolean;revoke?:boolean;excluded?:boolean;exact?:boolean;cancel?:"pending"|"before-final"}
type CancelTrace={signal:AbortSignal;afterAbort:string[];tokens:string[];invocation?:SemanticInvocation;resolved:boolean;nativeReason:boolean}
type CancelMonitor={active?:CancelTrace}
type Manifest={ids:string[];readers:Record<string,Case>}
const provider = "question-fixture"
const providerPackage = "aisdk:" + new URL("../question-host/provider.mjs", import.meta.url).href
const question = "What retained evidence is available for the synthetic engineering question?"
const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }

export default Plugin.define({
  id: "loom.t04.fixture",
  async setup(ctx) {
    const root = process.env.LOOM_T04_FIXTURE
    if (!root || resolve(ctx.location.directory) !== resolve(join(root, "project")))
      throw new Error("Private T04 fixture location required")
    const audit = (type: string, data: unknown) => appendFileSync(join(root, "audit.ndjson"), JSON.stringify({ type, at: Date.now(), data }) + "\n")
    const issued = new Set<string>()
    const regs: Array<{ dispose(): Promise<void> }> = []
    const model = (role: string) => ({
      specificationVersion: "v3", provider, modelId: role, supportedUrls: {},
      doGenerate: async () => { throw new Error("Unexpected non-streaming request") },
      doStream: async (input: any) => {
        const headers = providerIdentity(input.headers)
        audit("provider-request", { role, headers, prompt: input.prompt })
        const users = input.prompt.filter((m: any) => m.role === "user").map((m: any) =>
          typeof m.content === "string" ? m.content : m.content.filter((p: any) => p.type === "text").map((p: any) => p.text).join("\n"))
        const sid = headers["x-opencode-session-id"]
        const invoke = !!sid && !issued.has(sid) && users.at(-1)?.trim() === question
        const events: any[] = [{ type: "stream-start", warnings: [] }]
        if (invoke) {
          issued.add(sid)
          const params = { question }
          events.push({ type: "tool-call", toolCallId: randomUUID(), toolName: role === "direct" ? "qualification_read" : "execute",
            input: JSON.stringify(role === "direct" ? params : { code: "return await tools.qualification.read(" + JSON.stringify(params) + ")" }) })
        } else {
          events.push({ type: "text-start", id: "text" },
            { type: "text-delta", id: "text", delta: "Synthetic T04 turn ended. Inspect actual tool and permission events." },
            { type: "text-end", id: "text" })
        }
        events.push({ type: "finish", finishReason: { unified: invoke ? "tool-calls" : "stop", raw: invoke ? "tool_calls" : "stop" }, usage })
        return { stream: new ReadableStream({ start(c) { for (const e of events) c.enqueue(e); c.close() } }) }
      },
    })

    const packageRoot=process.env.LOOM_T04_PACKAGE
    if(!packageRoot||!root)throw new Error("Exact installed package required")
    const fixtureRoot=root
    // Import the installed candidate, not a fixture implementation of its
    // admission behavior. Static types below are from the same checked tree.
    const load=async(name:string)=>import(pathToFileURL(join(packageRoot,"src",name+".ts")).href)
    const {Store}=await load("store") as typeof import("../../src/store.js")
    const {canonical,digest}=await load("model") as typeof import("../../src/model.js")
    const {SemanticAcknowledgements}=await load("semantic-ack") as typeof import("../../src/semantic-ack.js")
    const {SemanticReaderUnavailable}=await load("semantic-reader") as typeof import("../../src/semantic-reader.js")
    const {nativeLedgerReadAuthority}=await load("semantic-native-read") as typeof import("../../src/semantic-native-read.js")
    const {prepareCurrentLedgerRead,prepareExactLedgerRead,executeLocalReadSelection,localReadScope}=await load("semantic-domain") as typeof import("../../src/semantic-domain.js")
    const lifetime=new AbortController()
    // Passive native envelopes, not a cancellation source. The actual stop
    // comes from the private operator's supported HTTP interrupt action.
    const observer=(async()=>{
      try{
        for await(const event of ctx.event.subscribe({signal:lifetime.signal})){
          if(event.type.startsWith("session.execution.")||event.type==="session.tool.success"||
            event.type==="session.tool.failed"||event.type==="session.retry.scheduled"||event.type.startsWith("permission."))
            audit("native-event",event)
        }
      }catch(error){if(!lifetime.signal.aborted)audit("observer-failure",String(error))}
    })()
    const stores=new Map<number,{db:Database;store:StoreType;path:string;ids:string[];
      hidden?:LedgerRecord;action?:string;shared?:LedgerRecord;exactRoot?:LedgerRecord;monitor:CancelMonitor;registry:InstanceType<typeof SemanticAcknowledgements>}>()
    const manifest=():Manifest=>JSON.parse(readFileSync(join(root,"manifest.json"),"utf8"))
    function source(size:number,ids:string[]){
      const existing=stores.get(size)
      if(existing)return existing
      if(![3,25,300].includes(size)||ids.length!==size||new Set(ids).size!==size)throw Error("Invalid synthetic inventory")
      const filename=join(fixtureRoot,"ledger-"+size+".sqlite")
      const db=new Database(filename);chmodSync(filename,0o600)
      // Actual SQLite operations still run on the original connection.
      // Observe work crossing the Store's SQL boundary after host abort;
      // no mocked result, query change or injected cancellation.
      const monitor:CancelMonitor={}
      const work=(kind:string)=>{if(monitor.active?.signal.aborted)monitor.active.afterAbort.push(kind)}
      const sql:SQL={
        exec(statement){work("sql.exec");return db.exec(statement)},
        prepare(statement){
          work("sql.prepare");const prepared=db.prepare(statement)
          return {get:(...args)=>{work("sql.get");return prepared.get(...args)},
            all:(...args)=>{work("sql.all");return prepared.all(...args)},
            run:(...args)=>{work("sql.run");return prepared.run(...args)}}
        },
      }
      const store=new Store(sql),registry=new SemanticAcknowledgements()
      const actor=(id:string)=>({session_id:id,agent:"general"})
      let hidden:LedgerRecord|undefined,shared:LedgerRecord|undefined,exactRoot:LedgerRecord|undefined,action:string|undefined
      if(size===3){
        const a=actor(ids[0]!),b=actor(ids[1]!),c=actor(ids[2]!)
        action=store.create("Synthetic shared scope","Exercise real observation dependency admission",a).id
        const focus={action_id:action}
        shared=store.observe(a,focus,{statement:"Synthetic shared observation"})
        hidden=store.observe(b,focus,{statement:"HIDDEN_B_OBSERVATION"})
        store.record(a,focus,{kind:"assessment",statement:"A independently admitted",verdict:"pass",evidence_ids:[shared.id]})
        store.record(b,focus,{kind:"result",statement:"HIDDEN_B_RECORD",evidence_ids:[hidden.id]})
        exactRoot=store.record(c,focus,{kind:"qa",statement:"C independently admitted",verdict:"pass",evidence_ids:[shared.id]})
        store.record(c,focus,{kind:"concern",statement:"HIDDEN_C_DEPENDS_ON_B",evidence_ids:[hidden.id,shared.id]})
      }else for(const id of ids)store.record(actor(id),undefined,{kind:"result",statement:"Synthetic ordinary result "+id})
      const value={db,store,path:realpathSync(filename),ids:[...ids],hidden,shared,action,exactRoot,monitor,registry}
      stores.set(size,value);return value
    }
    try {
      regs.push(await ctx.provider.transform(editor => {
        for (const p of editor.list()) editor.remove(p.provider.id)
        editor.add({ info: { id: provider, name: "Local synthetic T04 provider", activation: "enabled", package: providerPackage } as any,
          models: ["reader", "direct"].map(id => ({ id, modelID: id, providerID: provider, name: id, package: providerPackage,
            capabilities: { tools: true, input: ["text"], output: ["text"] }, variants: [], time: { released: 0 }, cost: [], status: "active", enabled: true, limit: { context: 200000, output: 1000 } })) as any })
      }))
      regs.push(await ctx.aisdk.hook("sdk", event => {
        if (event.model.providerID !== provider) throw new Error("External provider forbidden")
        event.sdk = { languageModel: (id: string) => model(id) }
      }))
      regs.push(await ctx.session.hook("title", event => { event.result = "Synthetic T04" }))
      regs.push(await ctx.session.hook("model.request", event => {
        if (event.model.providerID !== provider) throw new Error("External model request forbidden")
      }))
      regs.push(await ctx.tool.hook("execute.before", event => { audit("tool-before", event) }))
      regs.push(await ctx.tool.hook("execute.after", event => { audit("tool-after", event) }))
      regs.push(await ctx.permission.hook("evaluate", event => { audit("permission-evaluate", event) }))
      regs.push(await ctx.tool.transform(editor => {
        editor.namespace({ name: "qualification", description: "Controlled T04 witness only" })
        editor.add({
          name: "read", description: "Run the actual product-owned retained ledger read with harmless controlled source data.",
          input: { type: "object", properties: { question: { type: "string" } }, required: ["question"], additionalProperties: false } as const,
          options: { namespace: "qualification", codemode: true },
          async execute(input,tc){
            const config=manifest(),caseSpec=config.readers[tc.sessionID]
            if(!caseSpec||!input||typeof input!=="object"||!("question" in input)||input.question!==question||config.ids.length!==300||config.ids.includes(tc.sessionID))throw Error("Unowned fixture call")
            const state=source(caseSpec.size,config.ids.slice(0,caseSpec.size))
            const {store,db,registry}=state,known=new Set(state.ids)
            if(caseSpec.vary){
              if(!state.hidden||!state.shared||!state.action)throw Error("Expected shared fixture")
              // Only mutate the disposable denied source fixture, never product
              // records during an actual read. Independent A/C bytes are fixed.
              const old=state.hidden
              db.query("DELETE FROM ledger WHERE id=?").run(old.id)
              db.query("INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES(?,?,?,?,?)").run(old.id,state.action,old.session_id,"observation",
                canonical({...old,data:{statement:"DIFFERENT_HIDDEN_B_OBSERVATION"}}))
              for(let i=0;i<12;i++)store.record({session_id:old.session_id,agent:"general"},{action_id:state.action},
                {kind:"result",statement:"EXTRA_HIDDEN_B_"+i,evidence_ids:[old.id,state.shared.id]})
            }
            const deployment={directory:realpathSync(ctx.location.directory),project_id:ctx.location.project.id,
              workspace_id:ctx.location.workspaceID??null,state_path:state.path}
            const count=()=>db.query("SELECT count(*) AS n FROM ledger").get() as {n:number}
            const before=count().n
            const trace:CancelTrace|undefined=caseSpec.cancel?{signal:tc.signal,afterAbort:[],tokens:[],resolved:false,nativeReason:false}:undefined
            // Independent, bounded fixture inventory. This is not a product
            // source query and does not authorize any read.
            const inventory=()=>({changes:(db.query("SELECT total_changes() AS n").get() as {n:number}).n,
              ledger_sha256:createHash("sha256").update(JSON.stringify(db.query("SELECT seq,id,data FROM ledger ORDER BY seq").all())).digest("hex")})
            const original=trace?inventory():undefined
            const nativeIdentity={sessionID:tc.sessionID,agent:tc.agent,messageID:tc.messageID,callID:tc.id}
            const observedWork=(kind:string)=>{if(trace?.signal.aborted)trace.afterAbort.push(kind)}
            const bindings=()=>trace?.tokens.map((token,index)=>{
              if(!trace.invocation)return "missing-invocation"
              try{
                const entry=registry.borrowLocalSelection(trace.invocation,token,index===0?"inspect":"continue-foundation")
                entry.release();return "published"
              }catch(error){return error instanceof SemanticReaderUnavailable?"unavailable":"unexpected-error"}
            })??[]
            const onAbort=()=>audit("cancel-signal",{...nativeIdentity,hostAborted:tc.signal.aborted,lifetimeAborted:lifetime.signal.aborted,
              bindings:bindings(),before:original,atAbort:inventory()})
            const enc=encodeURIComponent
            const allowedResources=new Set([state.path,...state.ids.flatMap(id=>[
              "loom:evidence:discover:session:"+enc(id),
              "loom:evidence:inspect:session:"+enc(id)+":view:engineering-history",
              "loom:evidence:disclose:session:"+enc(id)+":view:engineering-history:recipient:"+enc(tc.sessionID)
            ])])
            if(caseSpec.exact){
              if(!state.exactRoot||!state.shared)throw Error("Exact root fixture unavailable")
              for(const record of [state.exactRoot,state.shared]){
                const scope="session:"+enc(record.session_id)+":record:"+enc(record.id)
                for(const resource of ["loom:evidence:discover:"+scope,"loom:evidence:inspect:"+scope+":view:record-full",
                  "loom:evidence:disclose:"+scope+":view:record-full:recipient:"+enc(tc.sessionID)])allowedResources.add(resource)
              }
            }
            // The isolated controller owns this disposable set, the single
            // scripted local provider and its reachable fixture logs/history.
            // Native assertion effects remain entirely OpenCode's decisions.
            const owner:NativeLedgerReadOwner={
              limits:{maxResources:902,maxResourceBytes:1048576,maxResponseBytes:32768,maxResponseLines:1000},
              assertInvocation(actual){
                observedWork("owner.invocation")
                if(caseSpec.excluded||actual.invocation.sessionID!==tc.sessionID||actual.invocation.agent!==tc.agent||
                  actual.invocation.messageID!==tc.messageID||actual.invocation.callID!==tc.id||
                  actual.location.state_path!==state.path)throw new SemanticReaderUnavailable()
              },
              assertInventory(_actual,_scope,storeID){observedWork("owner.inventory");if(storeID!==store.reviews.storeID)throw new SemanticReaderUnavailable()},
              async assertAudience(actual,request){
                observedWork("owner.audience")
                if(request.resources.some(value=>!allowedResources.has(value)))throw new SemanticReaderUnavailable()
                audit("assertion", {sessionID:tc.sessionID,agent:tc.agent,messageID:tc.messageID,callID:tc.id,
                  codemode:actual.codemode,resources:request.resources,metadata:request.metadata})
                if(caseSpec.cancel==="before-final"&&request.metadata.view_sha256){
                  // The fixture only pauses the normal owner audience check.
                  // Native interruption wakes it; returning normally lets the
                  // actual adapter/budget reject the aborted invocation.
                  audit("cancel-ready",{...nativeIdentity,sha256:request.metadata.view_sha256})
                  await new Promise<void>((resolve,reject)=>{
                    const done=()=>{clearTimeout(timer);actual.signal.removeEventListener("abort",done);resolve()}
                    const timer=setTimeout(()=>{
                      actual.signal.removeEventListener("abort",done)
                      reject(Error("Native cancellation barrier timed out"))
                    },30000)
                    actual.signal.addEventListener("abort",done,{once:true})
                    if(actual.signal.aborted)done()
                  })
                }
                if(caseSpec.revoke&&request.metadata.view_sha256){
                  audit("final-ready",{sessionID:tc.sessionID})
                  for(let i=0;!existsSync(join(root,"release-final"));i++){
                    actual.signal.throwIfAborted()
                    if(i>=400)throw Error("Synthetic final barrier timed out")
                    await new Promise(r=>setTimeout(r,25))
                  }
                }
              },
              assertSession(_actual,id){observedWork("owner.session");if(!known.has(id))throw new SemanticReaderUnavailable()},
              assertBasis(key,required){
                observedWork("owner.basis")
                if(key.store_id!==store.reviews.storeID||!known.has(key.session_id)||
                  required.some(pin=>pin.key.kind!=="ledger"||pin.key.store_id!==store.reviews.storeID||!known.has(pin.key.session_id)))throw new SemanticReaderUnavailable()
              },
              assertObservation(actor,focus,id){
                observedWork("owner.observation")
                // Only known synthetic exact observations and their actual
                // recorded Action membership, independently checked in Store.
                if(!known.has(actor.session_id)||focus?.action_id!==state.action||
                  ![state.hidden?.id,state.shared?.id].includes(id))throw new SemanticReaderUnavailable()
              },
            }
            audit("actual-context",{sessionID:tc.sessionID,agent:tc.agent,messageID:tc.messageID,id:tc.id,codemode:tc.codemode??false})
            if(trace){
              if(state.monitor.active||tc.signal.aborted)throw Error("Cancellation witness requires an active isolated invocation")
              state.monitor.active=trace
              tc.signal.addEventListener("abort",onAbort,{once:true})
            }
            try{
              const native=nativeLedgerReadAuthority(ctx,tc,store,deployment,registry,owner,lifetime.signal)
              if(trace)trace.invocation=native.invocation
              const scope=caseSpec.oracle?localReadScope({kind:"domains",domains:[state.ids[0],state.ids[2]].map(id=>({kind:"session",session_id:id}))}):"current-location"
              let content:string
              if(caseSpec.exact){
                if(!state.exactRoot)throw Error("Missing exact root")
                const root=state.exactRoot
                const pin={key:{kind:"ledger",store_id:store.reviews.storeID,session_id:root.session_id,record_id:root.id},
                  revision:digest(root),representation:"ledger-original",resolution:{kind:"owner-key"}}
                const read=await prepareExactLedgerRead(store,native.authority,native.signal,pin,0)
                content=await read.release(JSON.stringify({result:{status:"available",selected:read.candidates.map(c=>c.pin.key.record_id),
                  material:read.material.map(p=>p.key.kind==="ledger"?p.key.record_id:p.key.kind).sort()}}),0)
                audit("accounting",{sessionID:tc.sessionID,accounting:read.budget.accounting()})
              }else if(caseSpec.size===3){
                content=await executeLocalReadSelection(store,registry,native.invocation,native.authority,native.signal,scope,question,2,read=>{
                  observedWork("project")
                  const candidates=read.candidates.map(c=>({pin:c.pin.key.record_id,revision:c.pin.revision,
                    statement:c.record.data.statement,basis:c.basis.map(p=>({id:p.key.kind==="ledger"?p.key.record_id:p.key.kind,revision:p.revision}))})).sort((a,b)=>a.pin.localeCompare(b.pin))
                  const selected=read.candidates
                  if(!selected.length)throw new SemanticReaderUnavailable()
                  const intents=[{purpose:"inspect" as const,target:selected[0]!.pin},
                    ...(selected.length>1?[{purpose:"continue-foundation" as const,position:1}]:[])]
                  return {ordered:selected.map(c=>({pin:c.pin,role:"significant"})),
                    returnedTargets:[{purpose:"inspect",target:{kind:"source",pin:selected[0]!.pin}}],intents,
                    serialize(tokens){
                      observedWork("serialize")
                      const content=JSON.stringify({result:{status:"available",candidates,tokens}})
                      if(trace){
                        trace.tokens=[...tokens]
                        audit("cancel-staged",{...nativeIdentity,tokens:trace.tokens,
                          sha256:createHash("sha256").update(content,"utf8").digest("hex")})
                      }
                      return content
                    }}
                })
              }else{
                const read=await prepareCurrentLedgerRead(store,native.authority,native.signal,scope,0)
                const summary={status:"available",selected:read.candidates.length,
                  material:read.material.length,selected_sha256:digest(read.candidates.map(c=>c.pin))}
                content=await read.release(JSON.stringify({result:summary}),0)
                audit("accounting",{sessionID:tc.sessionID,accounting:read.budget.accounting()})
              }
              if(trace)trace.resolved=true
              if(count().n!==before)throw Error("Product read mutated fixture ledger")
              return {content}
            }catch(error){
              if(trace)trace.nativeReason=tc.signal.aborted&&error===tc.signal.reason
              tc.signal.throwIfAborted()
              if(error instanceof SemanticReaderUnavailable)return {content:JSON.stringify({result:{status:"unavailable"}})}
              throw error
            }finally{
              if(trace){
                // executeLocalReadSelection has settled, including its finally.
                // Probe actual staged tokens through the real registry API.
                // No product read or authorization is performed by these probes.
                audit("cancel-settled",{...nativeIdentity,hostAborted:tc.signal.aborted,lifetimeAborted:lifetime.signal.aborted,
                  productResolved:trace.resolved,productThrewNativeReason:trace.nativeReason,
                  workAfterAbort:trace.afterAbort,bindings:bindings(),before:original,after:inventory()})
                tc.signal.removeEventListener("abort",onAbort)
                state.monitor.active=undefined
              }
            }
          },
        })
      }))
      audit("ready",{host_version:ctx.app.version,location:ctx.location.directory})
    } catch(error){lifetime.abort();await observer;await Promise.allSettled(regs.map(r=>r.dispose()));throw error}
    return async()=>{lifetime.abort();await observer;for(const state of stores.values()){state.registry.clear();state.db.close()}await Promise.allSettled(regs.map(r=>r.dispose()))}
  },
})
