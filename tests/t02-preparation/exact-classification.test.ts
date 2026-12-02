import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Store, type SQL } from "../../src/store.js"
import { canonical } from "../../src/model.js"

const table="ledger_semantic_classification"
const legacy='{"data":{"statement":"ordinary","legacy_note":"literal \\\\u0041","nested":{"semantic_v1":null}}}'
const affected='{"data":{"semantic_v1":null}}'
const query="SELECT seq,id,action_id,session_id FROM "+table+" ORDER BY seq"
const tool=new URL("../../tools/learning-state-backup.py",import.meta.url).pathname
function python(path:string, body:string){
  const result=Bun.spawnSync(["python3","-c",`import importlib.util,sqlite3,sys,json
spec=importlib.util.spec_from_file_location("verifier",sys.argv[1])
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
db=sqlite3.connect(sys.argv[2])
${body}
db.close()
`,tool,path],{stdout:"pipe",stderr:"pipe"})
  if(result.exitCode!==0)throw new Error(result.stderr.toString())
  return result.stdout.toString()
}
function fixture(run:(db:Database,path:string,store:Store)=>void){
  const root=mkdtempSync(join(tmpdir(),"loom-exact-classification-")),path=join(root,"ledger.sqlite"),db=new Database(path)
  try{run(db,path,new Store(db))}finally{db.close();rmSync(root,{recursive:true,force:true})}
}
const row=(seq:number,id:string,action_id:string|null,session_id:string)=>({seq,id,action_id,session_id})
const insert="INSERT INTO ledger(seq,id,action_id,session_id,kind,data) VALUES(?,?,?,?,?,?)"
const insertArgs=(seq:number,id:string,data:string,action:string|null="a",session="s")=>[seq,id,action,session,"result",data] as const

test("M05-02 independent decoded-name oracle agrees with sparse relation in Bun and Python",()=>fixture((db,path,store)=>{
  const cases:[string,boolean][]=[
    [legacy,false],
    ['{"data":{"semantic_v":1,"semantic_vX":2,"semantic_v９":3,"SEMANTIC_v1":4}}',false],
    ['{"data":{"statement":"semantic_v1","legacy_note":"data","nested":[{"semantic_v1":1}]},"semantic_v1":1}',false],
    ['{"data":{"\\u0073emantic_v1":null}}',true],
    ['{"d\\u0061ta":{"semantic_v9suffix":false}}',true],
    ['{"data":{"semantic_v0":[]}}',true],
    ['{"data":{"semantic_v1":null,"semantic_v1":{}}}',true],
    ['{"data":null,"data":false}',true],
    ['{"data":[],"d\\u0061ta":"legacy"}',true],
    ['{"data":{},"d\\u0061ta":{"statement":"legacy"}}',true],
    ['{"data":{"semantic_v999":true}}',true],
    ['{"data":{"semantic_v1":{"version":"invalid"}}}',true],
    ['{"data":{"nested":{"semantic_v9":0}}}',false],
    ['{"data":{"legacy_capture_note":"\\\\u0073emantic_v1"}}',false],
    ['{"data":null}',false], ['[]',false], ['null',false]
  ]
  db.exec("BEGIN")
  for(let i=0;i<2101;i++)db.query(insert).run(...insertArgs(i+1,"clean-"+i,legacy))
  for(const [index,[body]] of cases.entries())db.query(insert).run(...insertArgs(3000+index,"case-"+index,body,"oracle"))
  db.exec("COMMIT")
  const expected=cases.flatMap(([,yes],i)=>yes?[row(3000+i,"case-"+i,"oracle","s")]:[])
  expect(db.query(query).all()).toEqual(expected)
  const result=python(path,"assert m.validate_classification(db)\nprint(json.dumps(db.execute("+JSON.stringify(query)+").fetchall()))")
  expect(JSON.parse(result)).toEqual(expected.map(r=>[r.seq,r.id,r.action_id,r.session_id]))
  // Negative classification of corrupt legacy is not a successful record view.
  expect(()=>store.records({session_id:"s",record_id:"case-14",projection:"metadata"})).toThrow()
  expect(()=>store.records({session_id:"s",record_id:"case-7",projection:"metadata"})).toThrow(/unavailable/i)
}))

test("M05-03 persistent trigger conflict identities, independent Python writes and rollback",()=>fixture((db,path,store)=>{
  const peer=new Database(path)
  try{
    peer.exec("PRAGMA recursive_triggers=OFF")
    expect(peer.query("PRAGMA recursive_triggers").get()).toEqual({recursive_triggers:0})
    const put=(seq:number,id:string,body=affected,action:string|null="a",session="s")=>peer.query(insert).run(...insertArgs(seq,id,body,action,session))
    const check=(expected:unknown[])=>expect(db.query(query).all()).toEqual(expected)
    put(1,"one");put(2,"two");put(3,"three",legacy)
    check([row(1,"one","a","s"),row(2,"two","a","s")])
    peer.query(insert.replace("INSERT","INSERT OR IGNORE")).run(...insertArgs(3,"two",affected))
    expect(()=>put(3,"two")).toThrow()
    check([row(1,"one","a","s"),row(2,"two","a","s")])
    // One replacement can remove two different originals; delete triggers
    // are disabled for implicit REPLACE deletes. Both derived identities
    // must be removed even when NEW is legacy.
    peer.query(insert.replace("INSERT","INSERT OR REPLACE")).run(...insertArgs(1,"two",legacy))
    check([])
    expect(peer.query("SELECT seq,id FROM ledger ORDER BY seq").all()).toEqual([{seq:1,id:"two"},{seq:3,id:"three"}])
    peer.query(insert+" ON CONFLICT(id) DO UPDATE SET data=excluded.data, action_id=excluded.action_id, session_id=excluded.session_id")
      .run(...insertArgs(10,"two",affected,null,"other"))
    check([row(1,"two",null,"other")])
    put(4,"four")
    peer.query("UPDATE OR REPLACE ledger SET seq=4,id='four',action_id='changed',session_id='third' WHERE seq=1").run()
    check([row(4,"four","changed","third")])
    peer.exec("BEGIN; SAVEPOINT change")
    peer.query("UPDATE ledger SET data=? WHERE seq=4").run(legacy)
    expect(peer.query(query).all()).toEqual([])
    peer.exec("ROLLBACK TO change; RELEASE change; ROLLBACK")
    check([row(4,"four","changed","third")])
    peer.exec("BEGIN")
    peer.query("DELETE FROM ledger WHERE seq=4").run()
    peer.exec("ROLLBACK")
    check([row(4,"four","changed","third")])
    const result=python(path,`db.execute("PRAGMA recursive_triggers=OFF")
db.execute(${JSON.stringify(insert)},(20,"python-original",None,"py","result",${JSON.stringify(affected)}))
db.commit()
assert m.validate_classification(db)
db.execute("UPDATE ledger SET action_id='py-action',session_id='py-moved' WHERE seq=20")
db.commit()
assert m.validate_classification(db)
print(json.dumps(db.execute("SELECT seq,id,action_id,session_id FROM ledger_semantic_classification WHERE seq=20").fetchone()))
db.execute("DELETE FROM ledger WHERE seq=20")
db.commit()
assert m.validate_classification(db)`)
    expect(JSON.parse(result)).toEqual([20,"python-original","py-action","py-moved"])
    check([row(4,"four","changed","third")])
    expect(()=>store.records({session_id:"third",projection:"metadata"})).toThrow(/unavailable/i)
    peer.query("DELETE FROM ledger WHERE seq=4").run()
    check([])
    expect(new Store(peer).records({session_id:"third"}).items).toEqual([])
  }finally{peer.close()}
}))

test("M05-04 missing, incorrect and orphan derivation cannot be trusted on independent open",()=>fixture((db,path,store)=>{
  const first=store.record({session_id:"s",agent:"author"},undefined,{kind:"result",statement:"Ordinary original"})
  const raw=db.query("SELECT * FROM ledger WHERE id=?").get(first.id)
  const peer=new Database(path)
  try{
    peer.query(insert).run(...insertArgs(20,"affected",affected,null,"affected-session"))
    peer.query("DELETE FROM "+table+" WHERE seq=20").run()
    expect(()=>new Store(peer)).toThrow(/unavailable/i)
    expect(python(path,`try: m.validate_classification(db)
except ValueError: print("invalid")
else: raise AssertionError("missing affected binding accepted")`).trim()).toBe("invalid")
    peer.query("INSERT INTO "+table+" VALUES(?,?,?,?)").run(20,"affected",null,"wrong-scope")
    expect(()=>new Store(peer)).toThrow(/unavailable/i)
    peer.query("UPDATE "+table+" SET session_id='affected-session' WHERE seq=20").run()
    peer.query("INSERT INTO "+table+" VALUES(?,?,?,?)").run(21,"orphan",null,"s")
    expect(()=>new Store(peer)).toThrow(/unavailable/i)
    peer.query("DELETE FROM "+table+" WHERE seq=21").run()
    expect(new Store(peer).records({session_id:"s",record_id:first.id}).items[0]?.id).toBe(first.id)
    peer.exec("DROP TRIGGER "+table+"_insert")
    expect(()=>store.records({session_id:"s",record_id:first.id})).toThrow(/unavailable/i)
    expect(()=>new Store(peer)).toThrow(/unavailable/i)
    expect(db.query("SELECT * FROM ledger WHERE id=?").get(first.id)).toEqual(raw)
  }finally{peer.close()}
}))

test("M05-04 failed atomic installation rolls back derived objects, never rewrites originals",()=>{
  const root=mkdtempSync(join(tmpdir(),"loom-classification-install-")),db=new Database(join(root,"ledger.sqlite"))
  try{
    db.exec("CREATE TABLE ledger(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,action_id TEXT,session_id TEXT NOT NULL,kind TEXT NOT NULL,data TEXT NOT NULL)")
    db.query(insert).run(...insertArgs(1,"first",legacy))
    const before=db.query("SELECT * FROM ledger").all()
    const sql:SQL={exec(text){
      if(text.startsWith("INSERT INTO "+table))throw new Error("controlled backfill interruption")
      return db.exec(text)
    },prepare(text){const s=db.prepare(text);return {get:(...args)=>s.get(...args),all:(...args)=>s.all(...args),run:(...args)=>s.run(...args)}}}
    expect(()=>new Store(sql)).toThrow("controlled backfill interruption")
    expect(db.query("SELECT name FROM sqlite_schema WHERE name GLOB 'ledger_semantic_*'").all()).toEqual([])
    expect(db.query("SELECT * FROM ledger").all()).toEqual(before)
    new Store(db)
    expect(db.query("SELECT * FROM ledger").all()).toEqual(before)
    expect(db.query(query).all()).toEqual([])
  }finally{db.close();rmSync(root,{recursive:true,force:true})}
})

test("M05-04 explicitly isolated rebuild reconstructs only derived objects",()=>fixture((db,path,store)=>{
  const clean=store.record({session_id:"s",agent:"author"},undefined,{kind:"result",statement:"Historical original"})
  db.query(insert).run(...insertArgs(50,"affected",affected,null,"foreign"))
  const originals=db.query("SELECT * FROM ledger ORDER BY seq").all(), before=db.query(query).all()
  const peer=new Database(path)
  try{
    // An explicit disposal of the approved objects in a qualification copy,
    // not an implicit repair of incomplete production state.
    peer.exec("BEGIN IMMEDIATE")
    for(const name of ["insert","update","delete"])peer.exec("DROP TRIGGER "+table+"_"+name)
    peer.exec("DROP TABLE "+table)
    peer.exec("COMMIT")
    expect(()=>store.records({session_id:"s",record_id:clean.id})).toThrow(/unavailable/i)
    const rebuilt=new Store(peer)
    expect(peer.query("SELECT * FROM ledger ORDER BY seq").all()).toEqual(originals)
    expect(peer.query(query).all()).toEqual(before)
    expect(rebuilt.records({session_id:"s",record_id:clean.id}).items[0]?.id).toBe(clean.id)
    expect(()=>rebuilt.records({session_id:"foreign",record_id:"affected"})).toThrow(/unavailable/i)
  }finally{peer.close()}
}))
