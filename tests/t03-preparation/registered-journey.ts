import { expect } from "bun:test"
import { Database } from "bun:sqlite"
import { canonical, type LedgerRecord } from "../../src/model.js"
import type { LocalResolvedLedgerPin } from "../../src/semantic-reader.js"
import { registeredLoom } from "../helpers/registered-loom.js"
import { createLoomCore } from "../../src/plugin.js"
import { actor, fixture, count, raw, pinOf, unavailable, type PreparedLocalProducer } from "./fixture.js"

export async function registeredProducerJourney(prepared?:PreparedLocalProducer,afterDisable?:(path:string)=>Promise<void>){
  const f=fixture(true,prepared)
  f.closeConnection()
  let enabled=true,ackAllowed=true
  const released:string[]=[]
  const owner={
    assertDeployment(location:{state_path:string}){
      if(location.state_path!==f.path||!enabled)unavailable()
    },
    forInvocation(invocation:{actor:typeof actor}){
      return {...f.authority,
        acknowledgementLimits:{maxBytes:32768,maxLines:1000},
        assertRoute(){if(!enabled)unavailable();f.authority.assertRoute()},
        assertAcknowledgement(material:readonly LocalResolvedLedgerPin[],sha:string){
          if(!enabled||!ackAllowed)unavailable()
          expect(material.length).toBeGreaterThan(0)
          expect(sha).toMatch(/^[a-f0-9]{64}$/);released.push(sha)
        }}
    }
  }
  let host:Awaited<ReturnType<typeof registeredLoom>>|undefined
  let db:Database|undefined
  try{
    host=await registeredLoom([], {directory:f.project,stateHome:f.stateHome,core:createLoomCore(owner)})
    db=new Database(f.path)
    const add=(semantic:unknown,statement="Synthetic dependent concern",session=actor.session_id)=>host!.invoke("record",{
      operation:"add",kind:"concern",statement,semantic},session,actor.agent)
    f.control.required=[]
    const concern=(await add({version:1,limitations:["Synthetic limitation"]})).result
    // The concern is ordinary, not associated with an Action, Plan or Objective.
    expect(concern.format).toBe("loom-semantic-record/v1")
    expect(concern.claims[0].id.slot).toBe(0)
    expect(concern.claims[0].qualification).toBe("authored")
    expect(concern.record.resolution).toBeUndefined()
    expect(concern.navigation.length).toBeGreaterThan(0)
    const offer=concern.record_references.find((r:any)=>r.target.kind==="claim").reference
    const action=concern.navigation[0].input.handle
    expect(offer.handle).toMatch(/^sk1_[A-Za-z0-9_-]{32}$/);expect(action).not.toBe(offer.handle)
    const original=JSON.parse(raw(db,concern.record.key.record_id)) as LedgerRecord
    expect(original.action_id).toBeUndefined()
    const pin=pinOf(f.store,original)
    expect(concern.record.revision).toBe(pin.revision)
    f.expected.set(original.id,{pin,required:[]})
    f.control.required=[pin]
    const correction=(target:unknown)=>({version:1,relations:[{kind:"addresses",target,scope:"Fixture only"}]})
    const before=count(db)
    for(const [target,session] of [
      [offer,"foreign-session"],
      [{...offer,target_kind:"source"},actor.session_id],
      [{...offer,handle:action},actor.session_id],
      [{kind:"claim",claim:{...concern.claims[0].id,slot:1}},actor.session_id],
      [{...offer,handle:"sk1_"+"A".repeat(32)},actor.session_id],
    ] as const){
      await expect(add(correction(target),"Synthetic dependent concern",session)).rejects.toThrow()
      expect(count(db)).toBe(before)
    }
    const corrected=(await add(correction(offer))).result
    const record=JSON.parse(raw(db,corrected.record.key.record_id))
    expect(record.data.semantic_v1.statement.relations[0].target).toEqual({kind:"prior-claim",claim:concern.claims[0].id})
    expect(record.data.semantic_v1.statement.dependencies.required).toEqual([{kind:"source",pin}])
    expect(raw(db,original.id)).toBe(canonical(original));expect(count(db)).toBe(before+1)
    expect(JSON.stringify(record)).not.toContain(offer.handle)
    expect(released.length).toBe(2)
    await host.close();host=undefined
    // A restart invalidates transient offers; an independently known exact
    // claim remains usable with current owner admission.
    host=await registeredLoom([], {directory:f.project,stateHome:f.stateHome,core:createLoomCore(owner)})
    await expect(add(correction(offer))).rejects.toThrow()
    expect(count(db)).toBe(before+1)
    expect((await add(correction({kind:"claim",claim:concern.claims[0].id}))).result.format).toBe("loom-semantic-record/v1")
    ackAllowed=false
    const committed=count(db)
    await expect(add(correction({kind:"claim",claim:concern.claims[0].id}))).rejects.toThrow()
    expect(count(db)).toBe(committed+1)
    const originals=db.query("SELECT id,data FROM ledger ORDER BY seq").all()
    const classifications=db.query("SELECT * FROM ledger_semantic_classification ORDER BY seq").all()
    enabled=false
    const stopped=count(db)
    await expect(add(correction({kind:"claim",claim:concern.claims[0].id}))).rejects.toThrow()
    expect(count(db)).toBe(stopped)
    expect(db.query("PRAGMA user_version").get()).toEqual({user_version:3})
    expect(raw(db,original.id)).toBe(canonical(original))
    await afterDisable?.(f.path)
    expect(db.query("PRAGMA user_version").get()).toEqual({user_version:3})
    expect(db.query("SELECT id,data FROM ledger ORDER BY seq").all()).toEqual(originals)
    expect(db.query("SELECT * FROM ledger_semantic_classification ORDER BY seq").all()).toEqual(classifications)
  } finally {await host?.close();db?.close(true);f.close()}
}
