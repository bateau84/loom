import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Observer } from "../src/context.js"
import { Store, type SQL } from "../src/store.js"
import { ObjectiveIndex } from "../src/objectives.js"
import { canonical, type LedgerRecord } from "../src/model.js"
import { openState } from "./helpers/evaluator-execution-fixture.js"

const actor = {session_id:"owner",agent:"author"}
const respondent = {session_id:"respondent",agent:"investigator"}
const event = (id:string) => ({sessionID:actor.session_id,agent:actor.agent,messageID:"message",id,tool:"execute",input:{}})
const finish = (e:ReturnType<typeof event>) => ({...e,status:"completed" as const,result:{}})
const rows = (db:Database) => db.query("SELECT * FROM ledger ORDER BY seq").all()
const affect = (db:Database, record:LedgerRecord, data:Record<string,unknown> = record.data) =>
  db.query("UPDATE ledger SET data=? WHERE id=?").run(canonical({...record,data:{...data,semantic_v1:null}}),record.id)
function ambiguous(db:Database, record:LedgerRecord, first:Record<string,unknown>) {
  // SQL JSON path sees the first data object; the historical JS parser sees the last.
  const raw = canonical({...record,data:first})
  db.query("UPDATE ledger SET data=? WHERE id=?").run(raw.slice(0,-1)+',"data":'+canonical({...record.data,semantic_v1:null})+'}',record.id)
}

test("R1.2-01 affected pairing basis refuses before eligibility, wrapper association or durable finish; unrelated pairing remains available",()=>{
  const root=mkdtempSync(join(tmpdir(),"loom-pairing-admission-")), db=new Database(join(root,"ledger.sqlite"))
  try {
    const store=new Store(db), observer=new Observer(store), e=event("affected")
    const start=observer.before(e)
    ambiguous(db,start,{...start.data,correlation_key:"unrelated",phase:"started"})
    const before=rows(db)
    expect(()=>observer.has(e)).toThrow(/unavailable/i)
    expect(()=>observer.noteLearningInvocation(e)).toThrow(/unavailable/i)
    expect(()=>observer.after(finish(e))).toThrow(/unavailable/i)
    expect(()=>observer.after(finish(e),false)).toThrow(/unavailable/i)
    expect(rows(db)).toEqual(before)
    const clean=event("independent"), saved=observer.before(clean)
    expect(observer.after(finish(clean))?.data.start_id).toBe(saved.id)
    const completed=event("completed"), prior=observer.before(completed), done=observer.after(finish(completed))!
    expect(done.data.start_id).toBe(prior.id)
    affect(db,done)
    const count=rows(db)
    expect(()=>observer.after(finish(completed))).toThrow(/unavailable/i)
    expect(rows(db)).toEqual(count)
  } finally {db.close();rmSync(root,{recursive:true,force:true})}
})

test("R1.2-02 pinned earlier start admits matching finish before learning-purpose exclusion",()=>{
  const root=mkdtempSync(join(tmpdir(),"loom-purpose-admission-")), state=openState(root)
  try {
    const observer=new Observer(state.store), e=event("purpose"), start=observer.before(e)
    const sources=state.learning.automatic.sources
    const upper=sources.captureFrontier(actor.session_id)
    const original=sources.retrospectiveOriginal("ledger-record",start.id,actor.session_id,actor.session_id)!
    const after={ledger:0,objectives:0,objective_links:0,review_requests:0,review_relationships:0}
    expect(sources.isEvaluation(original.ref)).toBe(false)
    expect(observer.noteLearningInvocation(e)).toBe(true)
    const done=observer.after(finish(e))!
    expect(sources.isEvaluation(original.ref)).toBe(true)
    ambiguous(state.ledger,done,{...done.data,start_id:"other-start",learning_purpose:null})
    expect(()=>sources.isEvaluation(original.ref)).toThrow(/unavailable/i)
    expect(()=>sources.resolve(original.ref,sources.namespace)).toThrow(/unavailable/i)
    expect(()=>sources.selectIncrement(actor.session_id,after,upper)).toThrow(/unavailable/i)
    const independent=observer.before(event("different"))
    const allowed=sources.retrospectiveOriginal("ledger-record",independent.id,actor.session_id,actor.session_id)!
    expect(sources.isEvaluation(allowed.ref)).toBe(false)
    state.ledger.query("UPDATE ledger SET data=? WHERE id=?").run(canonical(done),done.id)
    expect(sources.isEvaluation(original.ref)).toBe(true)
  } finally {state.close();rmSync(root,{recursive:true,force:true})}
})

test("R1.2-03 binding and prior-answer dependencies are admitted before mutation; unrelated threads remain readable",()=>{
  const db=new Database(":memory:"),store=new Store(db),c=store.collaboration
  try {
    const q=c.ask(actor,undefined,{recipient:{kind:"agent",id:respondent.agent},question:"Typed question",blocking:true},{expected_agent:respondent.agent})
    const binding=c.bindRespondent(q.id,respondent.session_id,respondent.agent)
    affect(db,binding)
    const before=rows(db)
    expect(()=>c.bindRespondent(q.id,respondent.session_id,respondent.agent)).toThrow(/unavailable/i)
    expect(()=>c.answer({...respondent,agent:"wrong"},{question_id:q.id,answer:"Denied"})).toThrow(/agent does not match/)
    expect(()=>c.answer(respondent,{question_id:q.id,answer:"Affected"})).toThrow(/unavailable/i)
    expect(rows(db)).toEqual(before)
    db.query("UPDATE ledger SET data=? WHERE id=?").run(canonical(binding),binding.id)
    const answer=c.answer(respondent,{question_id:q.id,answer:"Legacy answer"}).record
    affect(db,answer)
    const prior=rows(db)
    expect(()=>c.answer(respondent,{question_id:q.id,answer:"No derived continuation"})).toThrow(/unavailable/i)
    expect(rows(db)).toEqual(prior)
    const independent=c.ask(actor,undefined,{session_id:"independent",question:"Independent?",blocking:false},{expected_session:"independent"})
    expect(c.inbox("independent").items.map(item=>item.question_id)).toEqual([independent.id])
    expect(c.thread(independent.id).answers).toEqual([])
    const accepted=c.answer({session_id:"independent",agent:"author"},{question_id:independent.id,answer:"Yes"})
    expect(c.thread(independent.id).answers[0]?.id).toBe(accepted.record.id)
  }finally{db.close()}
})

test("R1.2-04 objective continuation and correction cannot extend an affected existing basis",()=>{
  const root=mkdtempSync(join(tmpdir(),"loom-objective-mutation-")),state=openState(root)
  try {
    const index=state.learning.objectives
    const anchor=state.store.record(actor,undefined,{kind:"result",statement:"Anchor"})
    const other=state.store.record(actor,undefined,{kind:"result",statement:"Independent"})
    const objective=index.create(actor,index.ledgerSource(anchor.id),"Goal")
    const related=index.read(objective.id).entries[0]!.sequence
    const source=index.ledgerSource(other.id)
    affect(state.ledger,anchor)
    const before=state.derived.query("SELECT * FROM learning_objective_links ORDER BY sequence").all()
    expect(()=>index.link(actor,{objective_id:objective.id,phase:"continuation",source,related_sequence:related})).toThrow(/unavailable/i)
    expect(()=>index.link(actor,{objective_id:objective.id,phase:"link-correction",source,related_sequence:related,assessment:"confirm"})).toThrow(/unavailable/i)
    expect(()=>index.link(actor,{objective_id:objective.id,phase:"coordination",source,related_sequence:related,relation:"addresses"})).toThrow(/unavailable/i)
    expect(state.derived.query("SELECT * FROM learning_objective_links ORDER BY sequence").all()).toEqual(before)
    state.ledger.query("UPDATE ledger SET data=? WHERE id=?").run(canonical(anchor),anchor.id)
    expect(index.link(actor,{objective_id:objective.id,phase:"continuation",source,related_sequence:related}).existing).toBe(false)
  }finally{state.close();rmSync(root,{recursive:true,force:true})}
})

test("R1.2-05 objective original metadata does not mix admission with a competing affected revision",()=>{
  const root=mkdtempSync(join(tmpdir(),"loom-original-snapshot-")),path=join(root,"ledger.sqlite")
  const db=new Database(path), peer=new Database(path), derived=new Database(":memory:")
  try {
    const store=new Store(db), record=store.record(actor,undefined,{kind:"result",statement:"Original"})
    let changed=false
    const sql:SQL={exec:s=>db.exec(s),prepare(s){
      const stmt=db.prepare(s)
      return {get(...args){
        if(!changed && s.includes("WITH bounded AS (") && s.includes("FROM ledger WHERE id=?")){
          changed=true
          peer.query("UPDATE ledger SET data=? WHERE id=?").run(canonical({...record,created_at:"2000-01-01T00:00:00Z",data:{...record.data,semantic_v1:null}}),record.id)
        }
        return stmt.get(...args)
      },all:(...args)=>stmt.all(...args),run:(...args)=>stmt.run(...args)}
    }}
    const index=new ObjectiveIndex(derived,sql)
    expect(index.ledgerSource(record.id).occurred_at_ms).toBe(Date.parse(record.created_at))
    expect(changed).toBe(true)
    expect(()=>index.ledgerSource(record.id)).toThrow(/unavailable/i)
  }finally{derived.close();peer.close();db.close();rmSync(root,{recursive:true,force:true})}
})
