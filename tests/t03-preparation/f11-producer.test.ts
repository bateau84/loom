import { test, expect } from "bun:test"
import { dlopen, FFIType } from "bun:ffi"
import { openSync, closeSync, readFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { registeredProducerJourney } from "./registered-journey.js"
import type { PreparedLocalProducer } from "./fixture.js"

test("F11 actual registered producer disable retains v3 and immutable bytes inside the enforced controlled boundary",async()=>{
  const uid=process.getuid?.()
  expect(uid).toBe(62002)
  const lib=dlopen("libc.so.6",{prctl:{args:[FFIType.i32,FFIType.u64,FFIType.u64,FFIType.u64,FFIType.u64],returns:FFIType.i32}})
  const lines=createInterface({input:process.stdin,terminal:false})
  const input=lines[Symbol.asyncIterator]()
  try{
    // The controller still owns the private mount and all fixture files.
    // Make the actual admitted process non-dumpable BEFORE access is granted.
    expect(lib.symbols.prctl(4,0n,0n,0n,0n)).toBe(0)
    expect(lib.symbols.prctl(3,0n,0n,0n,0n)).toBe(0)
    console.log("WRITER_READY "+JSON.stringify({pid:process.pid,uid}))
    expect((await input.next()).value).toBe("go")
    const manifest=process.env.LOOM_T03_F11_FIXTURE
    if(!manifest)throw new Error("Missing controller-prepared fixture path")
    const prepared=JSON.parse(readFileSync(manifest,"utf8")) as PreparedLocalProducer
    await registeredProducerJourney(prepared,async path=>{
      const fd=openSync(path,"r")
      try{
        // This callback runs only after actual registered enriched appends and
        // writer refusal, while the original is still held by the admitted owner.
        console.log("F11_ADMITTED "+JSON.stringify({pid:process.pid,uid,fd,path}))
        expect((await input.next()).value).toBe("checked")
      }finally{closeSync(fd)}
    })
    console.log("F11_WRITER_VERIFIED")
  }finally{lines.close();lib.close()}
},30000)
