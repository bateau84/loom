"""Installed controlled T05 vertical witness. Not production qualification.

Use the exact packed core and real existing loom.record/loom.history tools,
not a fixture semantic tool or directly inserted semantic ledger rows.
"""
from __future__ import annotations
import argparse, hashlib, json, secrets, shutil, subprocess, tempfile
from pathlib import Path
from installed_host_smoke import PrivateHost, isolated_environment, require
from installed_instruction_variants import verify_host_version
from installed_historical_evidence import verify_candidate
from installed_questions import request, idle, events, event_count, result_value

QUESTION = "What do we know about watcher teardown and icon loss?"

def run(args):
    repo, output = args.repository.resolve(), args.report_directory.resolve()
    output.mkdir(parents=True, exist_ok=False)
    report = {"status":"UNPROVEN", "production_authority":"UNAVAILABLE", "cases":[]}
    host = None
    try:
        report["identity"] = verify_candidate(args, repo)
        with tempfile.TemporaryDirectory(prefix="loom-t05-") as tmp:
            root = Path(tmp).resolve()
            try:
                env = isolated_environment(root)
                env.update({"LOOM_T05_FIXTURE":str(root), "LOOM_T05_PACKAGE":str(args.plugin.resolve()),
                            "OPENCODE_FILEWATCHER_DISABLE":"1", "OPENCODE_DISABLE_MODELS_FETCH":"1",
                            "OPENCODE_FLAGS":"sqlite_fts,-media_blob,-full_codemode"})
                verify_host_version(subprocess.check_output([str(args.opencode.resolve()),"--version"],env=env,text=True,timeout=15).strip())
                project = root/"project"; project.mkdir()
                subprocess.run(["git","init","-q",str(project)],env=env,check=True)
                subprocess.run(["git","-C",str(project),"-c","user.name=T05 fixture","-c","user.email=t05@example.invalid",
                                "commit","--allow-empty","-qm","synthetic T05"],env=env,check=True)
                (project/".loom.yaml").write_text("agents: {}\ninstructions: {enabled: false}\nledger: {capture: off}\n")
                def rule(action,resource,effect): return {"action":action,"resource":resource,"effect":effect}
                def agent(role):
                    return {"description":"Controlled T05 only","mode":"primary","model":"question-fixture/"+role,
                            "system":"Use only the controlled local witness.",
                            "permissions":[rule("execute","*","deny" if role=="direct" else "allow"),
                                           rule("loom_record","*","allow"),rule("loom_history","*","allow"),rule("read","*","allow")]}
                config = {"plugins":["*",str(repo/"tests/t05-host")],
                          "agents":{f"t05-{role}":agent(role) for role in ("reader","direct")},
                          "model":"question-fixture/reader","update":"disable","share":"disabled","automations":False,
                          "compaction":{"auto":False,"background":False,"keep":{"tokens":0}}}
                (Path(env["OPENCODE_CONFIG_DIR"])/"opencode.json").write_text(json.dumps(config))
                def boot(label, extra):
                    h=PrivateHost(str(args.opencode.resolve()),project,{**env,**extra},output,label)
                    try:
                        require(json.loads(h.get("/api/info","info"))["version"]=="2.4.2","Wrong running host")
                        h.wait_roster("/api/plugin","plugins",lambda rows:any(p["id"]=="loom.t05.fixture" and p.get("state",{}).get("status")=="active" for p in rows))
                        return h
                    except Exception:
                        h.close();raise
                host=boot("t05-location",{"LOOM_T05_PROBE":"1"})
                require((root/"location.json").is_file(),"Actual project identity missing")
                host.close();host=None
                subprocess.run([str(args.bun.resolve()),str(repo/"tests/t05-host/prepare.ts"),str(root),env["XDG_STATE_HOME"]],
                               cwd=repo,env=env,check=True,timeout=90)
                jobs={}
                (root/"jobs.json").write_text("{}")
                host=boot("t05",{})
                def session(role):
                    return request(host,"POST","/api/session",{"agent":"t05-"+role,"title":"Synthetic T05",
                        "model":{"providerID":"question-fixture","id":role},"location":{"directory":str(project)}})["id"]
                def invoke(sid,role,name,value,prompt=None):
                    nonce=secrets.token_hex(8)
                    jobs[sid]={"nonce":nonce,"name":name,"role":role,"input":value,"prompt":prompt or "Controlled T05 action "+nonce}
                    (root/"jobs.json").write_text(json.dumps(jobs))
                    start=event_count(root)
                    request(host,"POST",f"/api/session/{sid}/prompt",{"text":jobs[sid]["prompt"]})
                    idle(host,[sid],timeout=120)
                    rows=events(root,after=start)
                    own=[e for e in rows if e["type"]=="tool-after" and e["data"].get("sessionID")==sid]
                    nested=[e for e in own if e["data"].get("tool") in ("loom_"+name,"loom."+name)]
                    require(len(nested)==1 and nested[0]["data"]["status"]=="completed","No actual registered Loom "+name+" result: "+str([(e["data"].get("tool"),e["data"].get("status"),e["data"].get("error")) for e in own]))
                    if role=="reader":
                        outer=[e for e in own if e["data"].get("tool")=="execute"]
                        require(len(outer)==1 and outer[0]["data"]["status"]=="completed","Missing outer Code Mode result")
                        require(outer[0]["data"].get("result",{}).get("metadata",{}).get("error") is not True,"Code Mode error")
                    result=result_value(nested[0])
                    if name=="history" and result.get("status")=="available":
                        finals=[e for e in rows if e["type"]=="assertion" and e["data"].get("sessionID")==sid and e["data"]["metadata"].get("view_sha256")]
                        content=nested[0]["data"]["result"]["content"]
                        if not isinstance(content,str):content="\n".join(p["text"] for p in content if p["type"]=="text")
                        require(len(finals)==1 and finals[0]["data"]["metadata"]["view_sha256"]==hashlib.sha256(content.encode()).hexdigest(),
                                "Actual released bytes do not match final native assertion")
                    report["cases"].append({"name":name,"role":role,"operation":value["operation"],"result":result})
                    return result
                a,b,c,noise=[session("reader") for _ in range(4)]
                def add(sid,statement,semantic,kind="concern",**extra):
                    r=invoke(sid,"reader","record",{"operation":"add","kind":kind,"statement":statement,"semantic":{"version":1,**semantic},**extra})
                    require(r["format"]=="loom-semantic-record/v1","Missing actual ordinary producer acknowledgement")
                    return r
                support=add(a,"Isolated trace sample: "+"🚲 x "*2600,{},kind="result")
                observed={"kind":"known","ref":{"kind":"pin","pin":support["record"]}}
                diagnosis=add(a,"Watcher teardown could explain icon loss.",{"subjects":[{"kind":"described","description":"Watcher teardown"}],
                    "evidence":[{"ref":observed,"role":"support","stage":"cited","scope":"Isolated reproduction only"}],
                    "open_questions":["Does the installed subscription close before icon loss?"],
                    "next_discriminating_check":"Trace the installed subscription lifecycle."})
                claim={"kind":"claim","claim":diagnosis["claims"][0]["id"]}
                add(b,"Contrary reproduction leaves the subscription active.",{"relations":[{"kind":"challenges","target":claim,"scope":"Isolated reproduction only"}]})
                # Same actual recipient consumes the acknowledgement's separate typed claim offer.
                claim_offer=next(r["reference"] for r in diagnosis["record_references"] if r["target"]["kind"]=="claim")
                correction=add(a,"Partial correction excludes one teardown path.",{"relations":[{"kind":"addresses","target":claim_offer,"scope":"Only the mock subscription"}]})
                add(a,"Scoped A check: watcher teardown absent under the mocked lifecycle.",{"relations":[{"kind":"assesses","target":claim,"scope":"Mocked lifecycle only"}],
                    "checks":[{"proposition":"Watcher teardown in mock","subject":{"kind":"described","description":"mock lifecycle"},
                               "result":"pass","method":"isolated check","coverage":"A only"}]},kind="assessment",verdict="pass")
                add(noise,"Unrelated fixture package cache cleanup.",{},kind="result")
                views=[]
                page_ref=None
                page_reader=None
                for role in ("direct","reader"):
                    sid=session(role)
                    foundation=invoke(sid,role,"history",{"operation":"discover","question":QUESTION},QUESTION)
                    require(foundation["kind"]=="foundation" and foundation["status"]=="available","Natural question did not yield an authored foundation")
                    view=foundation["view"]; props=view["propositions"]
                    if role=="reader":
                        page_reader=sid
                        page_ref=next(r["reference"] for r in view["record_references"] if r["target"]["kind"]=="claim" and r["target"]["claim"]==diagnosis["claims"][0]["id"])
                    require(any("Watcher teardown could" in p["text"] for p in props),"Missing diagnosis")
                    require(any("Contrary reproduction" in p["text"] for p in props),"Missing contrary evidence")
                    require(any("Partial correction" in p["text"] for p in props),"Missing scoped correction")
                    require(any(p["next_discriminating_check"]=="Trace the installed subscription lifecycle." for p in props),"Missing discriminating check")
                    require(not any("Unrelated fixture" in p["text"] for p in props),"Unrelated noise selected")
                    action=next(n for n in view["navigation"] if n["purpose"]=="inspect" and n["target"]==support["record"])
                    original=invoke(sid,role,"history",action["input"])
                    parts=[]; offset=0; digest=None
                    while True:
                        require(original["kind"]=="original" and original["status"]=="available","Exact original unavailable")
                        fragment=original["fragment"]
                        require(fragment["from"]==offset and fragment["to"]-offset==len(fragment["content_json"].encode("utf-16-le"))//2 and 0<fragment["to"]-offset<=8192,"Original fragments did not advance exactly")
                        require(digest is None or digest==fragment["content_json_sha256"],"Stream changed")
                        digest=fragment["content_json_sha256"];parts.append(fragment["content_json"]);offset=fragment["to"]
                        if offset==fragment["total_characters"]:break
                        next_action=next(n for n in original["navigation"] if n["purpose"]=="continue")
                        original=invoke(sid,role,"history",next_action["input"])
                    encoded="".join(parts)
                    require(hashlib.sha256(encoded.encode()).hexdigest()==digest,"Reconstructed canonical stream mismatch")
                    decoded=json.loads(encoded)
                    require(hashlib.sha256(decoded["value"].encode()).hexdigest()==support["record"]["revision"],"Wrong owner original")
                    require(json.loads(decoded["value"])["data"]["statement"].startswith("Isolated trace sample:"),"Wrong original text")
                    views.append(props)
                require(views[0]==views[1],"Direct and Code Mode propositions differ")
                require(page_reader and page_ref,"Missing eligible page-bound claim reference")
                add(page_reader,"A new scoped challenge from the recovered page.",{"relations":[{"kind":"challenges","target":page_ref,"scope":"Recovery follow-up only"}]})
                expanded=invoke(a,"reader","history",next(n["input"] for n in diagnosis["navigation"] if n["purpose"]=="expand"))
                require(expanded["status"]=="available" and any("Partial correction" in p["text"] for p in expanded["view"]["propositions"]),"Acknowledgement inverse did not recover ordinary typed correction")
                known=invoke(a,"reader","history",{"operation":"inspect","ref":{"kind":"pin","pin":diagnosis["record"]},"representation":"ledger-original"})
                require(known["status"]=="available","Independent original unavailable")
                related=invoke(a,"reader","history",next(n["input"] for n in known["navigation"] if n["purpose"]=="expand"))
                require(related["status"]=="available" and any("Contrary reproduction" in p["text"] for p in related["view"]["propositions"]),"Exact-origin association unavailable")
                ref=next(r["reference"] for r in known["record_references"] if r["target"]["kind"]=="source")
                add(a,"Follow-up citing the retained diagnosis.",{"evidence":[{"ref":ref,"role":"citation"}]},kind="claim")
                report["status"]="CONTROLLED INSTALLED LOCAL JOURNEY PASS"
            finally:
                if host:host.close();host=None
                if (root/"audit.ndjson").exists():shutil.copyfile(root/"audit.ndjson",output/"audit.ndjson")
    finally:
        (output/"report.json").write_text(json.dumps(report,indent=2))
if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for name in ("repository","opencode","plugin","artifact","report-directory","bun"):p.add_argument("--"+name,type=Path,required=True)
    p.add_argument("--expect-head",required=True);p.add_argument("--expect-plugin-version",required=True)
    run(p.parse_args())
