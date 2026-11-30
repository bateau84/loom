/** Qualification only. No production Loom source, permission hook, policy
 * inspection, protected content or model-generated authorization. */
import { Plugin } from "@opencode/plugin"
import { appendFileSync, readFileSync, existsSync } from "node:fs"
import { join, resolve } from "node:path"
import { createHash } from "node:crypto"

export default Plugin.define({
  id: "loom.qualification.resource-sets",
  async setup(ctx) {
    const root = process.env.LOOM_QUESTION_FIXTURE
    if (!root || resolve(ctx.location.directory) !== resolve(join(root, "project")))
      throw new Error("Synthetic qualification location required")
    const record = (data: unknown) => appendFileSync(join(root, "resource-probe.ndjson"), JSON.stringify(data)+"\n")
    const registered = await ctx.tool.transform(editor => {
      editor.namespace({name:"qualification", description:"Disposable resource-set qualification"})
      editor.add({
        name:"resource_sets", description:"Run one named synthetic authorization probe.",
        input:{type:"object",properties:{scenario:{enum:["allow25","allow300","mixed300","independent","ask300","feedback","terminal","revoke300"]}},required:["scenario"],additionalProperties:false},
        options:{namespace:"qualification",codemode:true},
        async execute(raw, invocation) {
          const fixture = JSON.parse(readFileSync(join(root,"resource-fixture.json"),"utf8"))
          const scenario = (raw as {scenario:string}).scenario
          if (fixture.reader !== invocation.sessionID || !Array.isArray(fixture.ids) || fixture.ids.length !== 300) throw Error("Foreign fixture")
          const ids: string[] = fixture.ids
          const wanted = scenario === "allow25" ? ids.slice(0,25) : ids
          const enc = encodeURIComponent, scope = (id:string) => "session:"+enc(id)
          const discovery = (id:string) => "loom:evidence:discover:"+scope(id)
          const view = (id:string) => ["loom:evidence:inspect:"+scope(id)+":view:engineering-history",
            "loom:evidence:disclose:"+scope(id)+":view:engineering-history:recipient:"+enc(invocation.sessionID)]
          const common = ["loom:qualification:inventory",join(root,"synthetic-ledger")], shared="loom:qualification:shared"
          const begin = Date.now(), stages:string[]=[]
          let checked=0, asserted=0
          const hash=(value:string[])=>createHash("sha256").update(JSON.stringify(value)).digest("hex")
          const assertion=async(stage:string, resources:string[])=>{
            invocation.signal.throwIfAborted()
            if (++asserted>24) throw Error("Probe assertion cap exceeded")
            const set=[...new Set(resources)]
            stages.push(stage)
            record({scenario,stage,event:"assert",count:set.length,sha256:hash(set),bytes:Buffer.byteLength(JSON.stringify(set)),at:Date.now()})
            try {
              await ctx.permission.assert({action:"read",resources:set,sessionID:invocation.sessionID,agent:invocation.agent,
                source:{type:"tool",messageID:invocation.messageID,id:invocation.id},
                metadata:{purpose:"a02-resource-sets",scenario,stage}})
              invocation.signal.throwIfAborted()
              record({scenario,stage,event:"allow",at:Date.now()})
              return true
            } catch(error) {
              // Read only the native structured error discriminants, not policy,
              // resources, rule diagnostics or textual refusal reasons.
              const e=error as {_tag?:unknown;error?:{_tag?:unknown}}
              const tag=e?._tag, cause=e?.error?._tag
              record({scenario,stage,event:"refusal",tag,cause,at:Date.now()})
              invocation.signal.throwIfAborted()
              if(tag==="Tool.Error"&&(cause==="Permission.BlockedError"||cause==="Permission.CorrectedError")) return false
              throw error
            }
          }
          const lookup=async(id:string)=>{
            const raw=await ctx.session.get({sessionID:id})
            const session=(raw as {data?:{id?:string}}).data ?? raw as {id?:string}
            if(session.id!==id)throw Error("Wrong native Session")
            checked++
          }
          const end=(outcome:string, selected:string[]=[])=>
            ({content:JSON.stringify({result:{scenario,outcome,asserted,checked,stages,selected:selected.length,
              selected_sha256:hash(selected),elapsed_ms:Date.now()-begin}})})
          if(!await assertion("inventory",common))return end("unavailable")
          if(scenario==="independent"||scenario==="feedback"||scenario==="terminal"){
            const selected:string[]=[], final=[...common]
            for(const id of ids.slice(0,3)){
              if(!await assertion("discover-"+ids.indexOf(id),[discovery(id)]))continue
              await lookup(id)
              const unit=[discovery(id),...view(id),shared]
              if(!await assertion("view-"+ids.indexOf(id),[...view(id),shared]))continue
              selected.push(id);final.push(...unit)
            }
            if(!await assertion("final",final))return end("invalidated")
            return end("available",selected)
          }
          if(!await assertion("discover-all",wanted.map(discovery)))return end("unavailable")
          for(const id of wanted)await lookup(id)
          if(!await assertion("view-all",wanted.flatMap(view)))return end("unavailable")
          if(scenario==="revoke300"){
            record({scenario,event:"before-final",at:Date.now()})
            for(let i=0;!existsSync(join(root,"allow-final"));i++){
              invocation.signal.throwIfAborted()
              if(i>=400)throw Error("Synthetic barrier timeout")
              await new Promise(r=>setTimeout(r,25))
            }
          }
          if(!await assertion("final",[...common,...wanted.map(discovery),...wanted.flatMap(view)]))
            return end("invalidated")
          return end("available",wanted)
        }
      })
    })
    return () => registered.dispose()
  }
})
