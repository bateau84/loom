/** Installed T05 controlled-only composition. All data is synthetic; the
 * isolated test owner explicitly permits the whole fixture lifecycle.
 * No production eligibility is inferred, no new public qualification tool. */
import { Plugin } from "@opencode/plugin"
import { appendFileSync, readFileSync, realpathSync, writeFileSync, existsSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { randomUUID } from "node:crypto"
import { providerIdentity } from "../question-host/review-script.js"
import type { SemanticRecordingOwner, SemanticInvocation } from "../../src/semantic-ack.js"
import type { NativeLedgerReadOwner } from "../../src/semantic-native-read.js"
import type { SemanticResolvedPin } from "../../src/semantic-reader.js"
import type { DocumentContinuityEvidence } from "../../src/external-originals.js"
import { ControlledTaskFixture } from "./controlled-task.js"
import type { LocalClaimKey } from "../../src/semantic-meaning.js"
import { canonical } from "../../src/model.js"
const provider="question-fixture"
const providerPackage="aisdk:"+new URL("../question-host/provider.mjs",import.meta.url).href
const usage={inputTokens:{total:1,noCache:1,cacheRead:0,cacheWrite:0},outputTokens:{total:1,text:1,reasoning:0}}
type Job={nonce:string;prompt:string;name:"record"|"history";input:Record<string,unknown>;role:"direct"|"reader";pauseFinal?:boolean}
type Jobs=Record<string,Job>
export default Plugin.define({
  id:"loom.t05.fixture",
  async setup(ctx){
    const root=process.env.LOOM_T05_FIXTURE,packageRoot=process.env.LOOM_T05_PACKAGE
    if(!root||!packageRoot||realpathSync(ctx.location.directory)!==resolve(join(root,"project")))throw Error("Private T05 fixture required")
    const audit=(type:string,data:unknown)=>appendFileSync(join(root,"audit.ndjson"),JSON.stringify({type,at:Date.now(),data})+"\n")
    const location={directory:realpathSync(ctx.location.directory),project_id:ctx.location.project.id,canonical:ctx.location.project.canonical}
    if(process.env.LOOM_T05_PROBE==="1"){
      writeFileSync(join(root,"location.json"),JSON.stringify(location))
      return
    }
    const original=JSON.parse(readFileSync(join(root,"location.json"),"utf8"))
    if(JSON.stringify(location)!==JSON.stringify(original))throw Error("Native location changed after stopped promotion")
    const prepared=JSON.parse(readFileSync(join(root,"prepared.json"),"utf8")) as {storeID:string;path:string}
    const jobs=():Jobs=>JSON.parse(readFileSync(join(root,"jobs.json"),"utf8"))
    const issued=new Set<string>()
    const load=async(name:string)=>import(pathToFileURL(join(packageRoot,"src",name+".ts")).href)
    const {createLoomCore}=await load("plugin") as typeof import("../../src/plugin.js")
    const {SemanticReaderUnavailable}=await load("semantic-reader") as typeof import("../../src/semantic-reader.js")
    const refuse=():never=>{throw new SemanticReaderUnavailable()}
    const owned=(sid:string)=>{if(!Object.hasOwn(jobs(),sid))refuse()}
    const qualified=(sid:string,agent:string,name:"record"|"history",codemode?:boolean)=>{
      owned(sid)
      const job=jobs()[sid]!
      if(job.name!==name||agent!=="t05-"+job.role||codemode!==undefined&&codemode!==(job.role==="reader"))refuse()
      return job
    }
    // T06 is a separate, deliberately bounded installed witness. It reads
    // completed public CI sources in this repository using the real gh CLI,
    // not a transport double. No new production profile is created.
    const t06=process.env.LOOM_T06_GITHUB==="1",t07=process.env.LOOM_T07_DOCUMENT==="1",t071=process.env.LOOM_T07_CONTINUITY==="1",githubRepo="bateau84/loom",repoID=1378151150
    const head="db4bb9331666edf7a9b75969a6ac04bd4160177c",prHead="31e0ad1502a33c79d8960403fd2f6e3e7cd304de"
    const runs=new Map<number,Map<number,number>>([[47153775923,new Map([[1,144422090856],[2,144423153854],[3,144426582788]])],
      [47158232794,new Map([[1,144438102889]])]])
    const paths=new Set<string>(["/repos/"+githubRepo,...[head,prHead].map(sha=>"/repos/"+githubRepo+"/git/commits/"+sha),
      "/repos/"+githubRepo+"/actions/runs?head_sha="+head+"&per_page=10&page=1"])
    for(const [run,attempts] of runs)for(const [attempt,job] of attempts){
      const prefix="/repos/"+githubRepo+"/actions/runs/"+run+"/attempts/"+attempt
      paths.add(prefix);paths.add(prefix+"/jobs?per_page=10&page=1");paths.add(prefix+"/jobs?per_page=100")
      paths.add("/repos/"+githubRepo+"/actions/jobs/"+job);paths.add("/repos/"+githubRepo+"/actions/jobs/"+job+"/logs")
    }
    // T07 uses the real immutable baseline Anchor, with a fixed bounded
    // corpus/endpoint grant. No worktree scan or production authority.
    const docCommit="fef94a3d239d468708c2e1637c7443cd706cebc2",docPath="docs/anchors/semantic-engineering.md",
      docBlob="9f8394cf215fdedf19cb999e118cae823fd113e1",docRoot=""
    const docLocator="https://github.com/"+githubRepo+"/blob/"+docCommit+"/"+docPath
    if(t07){
      paths.clear()
      for(const endpoint of ["","/git/commits/"+docCommit,...["97f45c5f0dc9eb4eb6f9a34e10f9df8066b6a14d","82f14a80ae3aa8fa445faa3c7df3718e4de01f15","956bf302092336f84917957e302a808bdccd9865"].map(id=>"/git/trees/"+id),"/git/blobs/"+docBlob])
        paths.add("/repos/"+githubRepo+endpoint)
    }
    // Explicitly admitted, specific #260 relocation. The source change
    // record declares the intentional move and independent preservation
    // review; the witness additionally reconstructs both actual blobs.
    // No generic Git rename algorithm, no arbitrary corpus discovery.
    const oldCommit="389598a0d88645a76c6ef77b91eb060a721e7607",moveCommit="5b22b1b99b8cabc90d8146e2997cc50e49f77d64"
    const oldDoc={commit:oldCommit,path:"docs/retrospective-qa-b-controls.md",blob:"1b6de020c50b375f0051547a6c95614a01d23d87",roots:["","docs"]}
    const moveDoc={commit:moveCommit,path:"docs/user-docs/retrospective-qa-b-controls.md",blob:"c9bead27c2f4063e8089f4b825517fb739395f7f",roots:["","docs/user-docs"]}
    const profile={commit:moveCommit,path:".okf-profile.yaml",blob:"37a276c8310cdaa67e1a29705d5299589edbd72f",roots:[""]}
    const docs=t071?[oldDoc,moveDoc,profile]:t07?[{commit:docCommit,path:docPath,blob:docBlob,roots:[docRoot]}]:[]
    const docLocators=docs.map(d=>"https://github.com/"+githubRepo+"/blob/"+d.commit+"/"+d.path)
    const moveReceipt="https://github.com/"+githubRepo+"/commit/"+moveCommit
    if(t071){
      paths.clear()
      for(const endpoint of ["","/git/commits/"+oldCommit,"/git/commits/"+moveCommit,
        ...["b84ad3c85c7f3629829bb8cde4fcdecff2bebd4c","3a5e33bf18dbf5e9acf857faf9c39a3dfcaffdf6",
          "ddfa824bd96d3984c28566cab70a3a36f896f614","9520cf4bf6945d88ff827013aeb2d5ac03f93852","363122a134c8d76f47e553665b0ecb680ce8db59"].map(id=>"/git/trees/"+id),
        ...docs.map(d=>"/git/blobs/"+d.blob)])paths.add("/repos/"+githubRepo+endpoint)
    }
    const enabled=()=>(t06||t07||t071)&&!existsSync(join(root,"disable-github"))
    const pin=(p:SemanticResolvedPin)=>{
      if(p.key.kind==="ledger"){if(p.key.store_id!==prepared.storeID)return refuse();owned(p.key.session_id);return}
      if(!enabled()||p.key.repo.host!=="github.com"||p.key.repo.repository_id!==repoID)return refuse()
      const k=p.key
      if(k.kind==="git-document"){
        if(!docs.some(d=>k.commit===d.commit&&k.path===d.path&&k.blob===d.blob&&d.roots.includes(k.root)))return refuse()
        return
      }
      if(t071&&k.kind==="git-commit"&&k.commit===moveCommit)return
      if(!t06)return refuse()
      if(k.kind==="git-commit"){if(k.commit!==head&&k.commit!==prHead)return refuse();return}
      const job=runs.get(k.run)?.get(k.attempt)
      if(job===undefined||k.kind==="ci-job"&&k.job!==job)return refuse()
    }
    const material=(p:readonly SemanticResolvedPin[])=>p.forEach(pin)
    const assertObservation=(actor:{session_id:string;agent:string},focus:unknown,id:string)=>{
      const x=JSON.parse(readFileSync(join(root,"observation.json"),"utf8"))
      if(actor.session_id!==x.sessionID||actor.agent!=="t05-reader"||focus!==undefined||id!==x.id)refuse()
    }
    const author:SemanticRecordingOwner={
      assertDeployment(d){if(d.state_path!==prepared.path||d.project_id!==location.project_id||d.directory!==location.directory)refuse()},
      forInvocation(invocation:SemanticInvocation){
        const {actor}=invocation
        const route=()=>qualified(actor.session_id,actor.agent,"record")
        return {
          acknowledgementLimits:{maxBytes:32768,maxLines:1000},
          assertRoute(){route()},
          assertStorage(id,path){route();if(id!==prepared.storeID||path!==prepared.path)refuse()},
          assertMetadata:pin,
          assertObservation,
          assertMaterial(p,required){pin(p);material(required)},
          assertFinal(p,hash){material(p);if(!/^[a-f0-9]{64}$/.test(hash))refuse()},
          assertWrite(proposal,required){const expected=route(),parsed=JSON.parse(proposal);material(required)
            if(parsed.actor.session_id!==actor.session_id||parsed.actor.agent!==actor.agent||typeof expected.input.statement!=="string"||parsed.statement!==expected.input.statement.trim())refuse()},
          assertPageWrite(proposal,required,parent){const expected=route(),parsed=JSON.parse(proposal)
            material(required);material(parent.material)
            if(!parent.resources.length||parsed.actor.session_id!==actor.session_id||parsed.actor.agent!==actor.agent||
              typeof expected.input.statement!=="string"||parsed.statement!==expected.input.statement.trim())refuse()
            audit("combined-write",{sessionID:actor.session_id,parentSources:parent.material.length,writeSources:required.length})
          },
          assertAcknowledgement(p,hash){route();material(p);audit("acknowledgement",{sessionID:actor.session_id,hash})}
        }
      }
    }
    const controlledPath=join(root,"controlled-task.json")
    type ControlledConfig={recipient:string;request:LocalClaimKey;rollback:LocalClaimKey;inventory:LocalClaimKey;grantScope:"rollback"|"inventory";unavailable?: "rollback";variant?: import("./controlled-task.js").OrchardVariant;rollbackControl?:"absent"|"hidden-withdrawal"}
    let controlled:ControlledTaskFixture|undefined, controlledConfig:ControlledConfig|undefined
    let configurationGeneration=0
    const config=():ControlledConfig|undefined=>{
      const next:ControlledConfig|undefined=existsSync(controlledPath)?JSON.parse(readFileSync(controlledPath,"utf8")):undefined
      if(canonical(next)!==canonical(controlledConfig)){
        controlledConfig=next
        controlled=next?new ControlledTaskFixture(next.rollback,next.request,undefined,next.inventory,next.grantScope,next.variant):undefined
        if (next?.rollbackControl === "absent") { controlled!.remove("rollback"); audit("controlled-rollback-control",{state:"absent"}) }
        if (next?.rollbackControl === "hidden-withdrawal") { controlled!.withdraw("rollback"); audit("controlled-rollback-control",{state:"withdrawn-and-withheld",version:4}) }
        configurationGeneration++
      }
      return controlledConfig
    }
    const reader:NativeLedgerReadOwner={
      limits:{maxResources:902,maxResourceBytes:1048576,maxResponseBytes:32768,maxResponseLines:1000},
      controlledTask:{
        eligible(actual,id){
          const c=config()
          return !!c&&id===prepared.storeID&&actual.invocation.sessionID===c.recipient&&
            actual.invocation.agent==="t05-direct"&&actual.purpose==="history"&&!actual.codemode
        },
        async readDesignated(actual,id,keys){
          const c=config()
          if(!c)return {value:undefined,bytes:0}
          const source=controlled!
          const generation=configurationGeneration
          const selected=(["rollback","inventory"] as const).filter(portion=>
            portion!==c.unavailable&&!(portion==="rollback"&&c.rollbackControl)&&keys.some(key=>canonical(key)===canonical(c[portion])))
          const value=selected.flatMap(portion=>{
            let item=source.readDesignated(portion,actual,id)
            if(!item){source.designate(portion,actual,id);item=source.readDesignated(portion,actual,id)}
            if(!item)return []
            const snapshot=item
            return [{...snapshot,current:()=>configurationGeneration===generation&&controlled===source&&snapshot.current()}]
          })
          return {value,bytes:Buffer.byteLength(JSON.stringify(value))}
        }
      },
      ...((t06||t07||t071)?{github:{assertRepository(name:string){if(!enabled()||name!==githubRepo)return refuse()},
        ...((t07||t071)?{assertDocumentCorpus(name:string,root:string){
          if(!enabled()||name!==githubRepo||!docs.some(d=>d.roots.includes(root)))return refuse();return repoID
        }}:{}),
        ...(t071?{qualifyDocumentContinuity(proof:DocumentContinuityEvidence){
          if(!enabled()||existsSync(join(root,"disable-continuity")))return undefined
          pin(proof.old);pin(proof.next);pin(proof.basis)
          const a=proof.old.key,b=proof.next.key
          if(a.root!==""||b.root!==""||a.commit!==oldDoc.commit||a.path!==oldDoc.path||a.blob!==oldDoc.blob||
            b.commit!==moveDoc.commit||b.path!==moveDoc.path||b.blob!==moveDoc.blob||proof.basis.key.commit!==moveCommit||
            !proof.changeMessage.includes("Move 101 existing files")||!proof.changeMessage.includes("Independent review checked 94 substantive document bodies"))return undefined
          return "Explicit #260 documented relocation of QA-B control evidence; original applicability and satisfaction are not established by this move."
        }}:{})}}:{}),
      assertInvocation(actual){qualified(actual.invocation.sessionID,actual.invocation.agent,actual.purpose==="record-reference"?"record":"history",actual.codemode)},
      assertInventory(_actual,_scope,storeID){if(storeID!==prepared.storeID)refuse()},
      ...((t06||t07||t071)?{assertQualifiedLocator(locator:string){
        if(!enabled()||!(t071?[...docLocators,moveReceipt]:t07?[docLocator]:["https://github.com/"+githubRepo+"/commit/"+head,"https://github.com/"+githubRepo+"/commit/"+prHead]).includes(locator))return refuse()
      }}:{}),
      async assertAudience(actual,request){
        if(request.metadata.purpose!=="historical-engineering-evidence"||request.sessionID!==actual.invocation.sessionID)refuse()
        for(const resource of request.resources){
          if(!resource.startsWith("loom:evidence:external:"))continue
          if(resource==="loom:evidence:external:controlled-task:read:recipient:"+encodeURIComponent(actual.invocation.sessionID)&&
            config()?.recipient===actual.invocation.sessionID)continue
          const prefix="loom:evidence:external:github:"+githubRepo+":GET:",suffix=":recipient:"+encodeURIComponent(actual.invocation.sessionID)
          if(!enabled()||!resource.startsWith(prefix)||!resource.endsWith(suffix))return refuse()
          if(!paths.has(decodeURIComponent(resource.slice(prefix.length,-suffix.length))))return refuse()
        }
        audit("assertion",{sessionID:actual.invocation.sessionID,resources:request.resources,metadata:request.metadata})
        const job=jobs()[actual.invocation.sessionID]
        if(job?.pauseFinal&&request.metadata.view_sha256){
          audit("final-ready",{sessionID:actual.invocation.sessionID})
          let changed=false
          for(let i=0;!existsSync(join(root,"release-"+job.nonce));i++){
            actual.signal.throwIfAborted();if(i>=1200)throw Error("Synthetic final barrier timed out")
            const change=join(root,"withdraw-rollback-"+job.nonce)
            if(!changed&&existsSync(change)){
              if(!controlled||actual.invocation.sessionID!==controlledConfig?.recipient)throw Error("Controlled source unavailable at barrier")
              controlled.withdraw("rollback")
              audit("controlled-withdrawn",{sessionID:actual.invocation.sessionID,nonce:job.nonce,portion:"rollback",version:controlled.read("rollback").history.currentVersion})
              changed=true
            }
            await new Promise(r=>setTimeout(r,25))
          }
        }
      },
      assertSession(_actual,sid){owned(sid)},
      assertObservation,
      assertBasis(key,required){if(key.store_id!==prepared.storeID)refuse();owned(key.session_id);material(required)}
    }
    const model=(role:string)=>({
      specificationVersion:"v3",provider,modelId:role,supportedUrls:{},
      doGenerate:async()=>{throw Error("Unexpected non-streaming request")},
      doStream:async(input:any)=>{
        const headers=providerIdentity(input.headers),sid=headers["x-opencode-session-id"],job=sid?jobs()[sid]:undefined
        audit("provider-request",{role,headers,prompt:input.prompt})
        const users=input.prompt.filter((m:any)=>m.role==="user").map((m:any)=>typeof m.content==="string"?m.content:
          m.content.filter((p:any)=>p.type==="text").map((p:any)=>p.text).join("\n"))
        const invoke=!!job&&role===job.role&&users.at(-1)?.trim()===job.prompt&&!issued.has(job.nonce)
        const events:any[]=[{type:"stream-start",warnings:[]}]
        if(invoke&&job){
          issued.add(job.nonce)
          events.push({type:"tool-call",toolCallId:randomUUID(),toolName:role==="direct"?"loom_"+job.name:"execute",
            input:JSON.stringify(role==="direct"?job.input:{code:"return await tools.loom."+job.name+"("+JSON.stringify(job.input)+")"})})
        }else events.push({type:"text-start",id:"text"},{type:"text-delta",id:"text",delta:"Controlled T05 turn complete."},{type:"text-end",id:"text"})
        events.push({type:"finish",finishReason:{unified:invoke?"tool-calls":"stop",raw:invoke?"tool_calls":"stop"},usage})
        return {stream:new ReadableStream({start(c){for(const e of events)c.enqueue(e);c.close()}})}
      }
    })
    const regs:Array<{dispose():Promise<void>}>=[]
    try{
      regs.push(await ctx.provider.transform(editor=>{
        for(const p of editor.list())editor.remove(p.provider.id)
        editor.add({info:{id:provider,name:"Local synthetic T05 provider",activation:"enabled",package:providerPackage} as any,
          models:["reader","direct"].map(id=>({id,modelID:id,providerID:provider,name:id,package:providerPackage,
            capabilities:{tools:true,input:["text"],output:["text"]},variants:[],time:{released:0},cost:[],status:"active",enabled:true,
            limit:{context:200000,output:1000}})) as any})
      }))
      regs.push(await ctx.aisdk.hook("sdk",event=>{if(event.model.providerID!==provider)throw Error("External provider forbidden");event.sdk={languageModel:(id:string)=>model(id)}}))
      regs.push(await ctx.session.hook("title",event=>{event.result="Synthetic T05"}))
      regs.push(await ctx.session.hook("model.request",event=>{if(event.model.providerID!==provider)throw Error("External provider forbidden")}))
      regs.push(await ctx.tool.hook("execute.before",event=>{audit("tool-before",event)}))
      regs.push(await ctx.tool.hook("execute.after",event=>{audit("tool-after",event)}))
      regs.push(await ctx.permission.hook("evaluate",event=>{audit("permission-evaluate",event)}))
      const core=createLoomCore(author,reader)
      // Observe the actual native rejection, including configured denials
      // which can short-circuit the evaluate hook. Do not issue another check.
      const permission={...ctx.permission,assert:async(request:Parameters<typeof ctx.permission.assert>[0])=>{
        try{return await ctx.permission.assert(request)}catch(error){
          const resource="loom:evidence:external:controlled-task:read:recipient:"+encodeURIComponent(request.sessionID)
          if(request.resources.includes(resource)&&error&&typeof error==="object"&&
            "_tag" in error&&error._tag==="Tool.Error"&&"error" in error&&error.error&&
            typeof error.error==="object"&&"_tag" in error.error&&
            (error.error._tag==="Permission.BlockedError"||error.error._tag==="Permission.CorrectedError")){
            try{
              audit("controlled-native-refusal",{sessionID:request.sessionID,nonce:jobs()[request.sessionID]?.nonce,
                resource,tag:error.error._tag,source:request.source})
            }finally{throw error}
          }
          throw error
        }
      }}
      const close=await core.setup({...ctx,permission})
      return async()=>{await close?.();await Promise.allSettled(regs.map(r=>r.dispose()))}
    }catch(error){await Promise.allSettled(regs.map(r=>r.dispose()));throw error}
  }
})
