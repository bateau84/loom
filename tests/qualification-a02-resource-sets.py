"""Installed native resource-set probe; synthetic identities/rules only.
Does not implement or qualify semantic discovery, source matching, or retention."""
from __future__ import annotations
import argparse, hashlib, json, subprocess, tempfile, time
from pathlib import Path
from installed_host_smoke import PrivateHost, isolated_environment, require
from installed_instruction_variants import verify_host_version
from installed_native_review import ReviewScenario
from installed_questions import audit_session, events, event_count, idle, request, result_value

def run(args):
    out=args.report_directory.resolve()
    out.mkdir(parents=True,exist_ok=False)
    repo=Path(__file__).resolve().parent.parent
    head=subprocess.check_output(["git","-C",str(repo),"rev-parse","HEAD"],text=True).strip()
    require(head==args.expect_head,"Unexpected probe revision")
    report={"head":head,"status":"UNPROVEN","cases":[],"limitations":[
        "Synthetic permissions, no private policies or source contents inspected.",
        "Actual registered Promise adapter / Code Mode; scripted API replies, not human consent.",
        "No semantic matching or product noninterference exercised. Resource-set admission only."]}
    host=None
    try:
        with tempfile.TemporaryDirectory(prefix="loom-a02-resource-sets-") as temporary:
            root=Path(temporary).resolve(); project=root/"project";project.mkdir()
            env=isolated_environment(root);env["LOOM_QUESTION_FIXTURE"]=str(root)
            report["version"]=subprocess.check_output([str(args.opencode.resolve()),"--version"],env=env,text=True,timeout=15).strip()
            verify_host_version(report["version"])
            config={"plugins":["*",str(repo/"tests/question-host"),str(repo/"tests/qualification-a02-resource-sets")],
                "agents":{"general":{"description":"Synthetic permission probe","mode":"primary",
                    "system":"Execute only the local scripted fixture job.","model":"question-fixture/reader",
                    "permissions":[{"action":"*","resource":"*","effect":"allow"}]}},
                "model":"question-fixture/reader","update":"disable","share":"disabled","automations":False}
            (Path(env["OPENCODE_CONFIG_DIR"])/"opencode.json").write_text(json.dumps(config))
            (root/"jobs.json").write_text("{}")
            (root/"synthetic-ledger").write_text("Synthetic inventory placeholder; never read for matching.")
            subprocess.run(["git","init","-q",str(project)],env=env,check=True,timeout=10)
            def trace():
                p=root/"resource-probe.ndjson"
                return [json.loads(line) for line in p.read_text().splitlines() if line] if p.exists() else []
            with audit_session(root):
                try:
                    host=PrivateHost(str(args.opencode.resolve()),project,env,out,"a02")
                    require(json.loads(host.get("/api/info","info")).get("version")=="2.4.2","Wrong host")
                    host.wait_roster("/api/plugin","plugins",lambda rows:all(any(r.get("id")==n and r.get("state",{}).get("status")=="active" for r in rows) for n in ("loom.question.fixture","loom.qualification.resource-sets")))
                    s=ReviewScenario(host,root)
                    reader=s.create(); ids=[s.create() for _ in range(300)]
                    require(len(set(ids+[reader]))==301,"Native inventory identities not distinct")
                    (root/"resource-fixture.json").write_text(json.dumps({"reader":reader,"ids":ids}))
                    report["native_sessions"]=len(ids)
                    b=f"loom:evidence:inspect:session:{ids[1]}:view:engineering-history"
                    ask=f"loom:evidence:discover:session:{ids[0]}"
                    allow=[{"action":"*","resource":"*","effect":"allow"}]
                    def policy(resource=None,effect=None):
                        rules=allow+([{"action":"read","resource":resource,"effect":effect}] if resource else [])
                        # Only set this owned synthetic Session's rules. Never read policies.
                        request(host,"PATCH",f"/api/session/{reader}",{"permissions":rules})
                    def perform(name,resource=None,effect=None,decision=None,feedback=None):
                        policy(resource,effect)
                        start=event_count(root);begin=len(trace())
                        job=s.add(code="return await tools.qualification.resource_sets("+json.dumps({"scenario":name})+")")
                        s.submit(reader,job)
                        replies=[]
                        if decision:
                            expected_asks=2 if name=="ask300" else 1
                            deadline=time.monotonic()+30
                            while time.monotonic()<deadline and len(replies)<expected_asks:
                                pending=request(host,"GET",f"/api/session/{reader}/permission")
                                match=[p for p in pending if p.get("metadata",{}).get("purpose")=="a02-resource-sets"]
                                if match:
                                    require(len(match)==1,"Parallel probe requests")
                                    item=match[0]
                                    replies.append({"request_id":item["id"],"resources":len(item["resources"]),"stage":item["metadata"]["stage"]})
                                    reply={"decision":decision}
                                    if feedback: reply["message"]=feedback
                                    request(host,"POST",f"/api/session/{reader}/permission/{item['id']}/reply",reply)
                                time.sleep(.05)
                            require(len(replies)==expected_asks,"Expected real pending permission request(s)")
                        if name=="revoke300":
                            deadline=time.monotonic()+30
                            while time.monotonic()<deadline and not any(x.get("scenario")==name and x.get("event")=="before-final" for x in trace()):
                                time.sleep(.05)
                            require(any(x.get("scenario")==name and x.get("event")=="before-final" for x in trace()),"Final barrier missing")
                            policy(b,"deny");(root/"allow-final").write_text("go")
                        idle(host,[reader],timeout=90)
                        receipts=events(root,after=start)
                        own=[e for e in receipts if e["type"]=="tool-after" and e["data"].get("sessionID")==reader and "resource_sets" in e["data"].get("tool","")]
                        calls=trace()[begin:]
                        actual=[x for x in calls if x.get("event")=="assert"]
                        asked=[e["data"] for e in receipts if e["type"]=="native-event" and e["data"].get("type")=="permission.asked" and e["data"].get("data",{}).get("metadata",{}).get("purpose")=="a02-resource-sets"]
                        # The public pending requests are the primary observed
                        # ask witness; event envelope is retained independently.
                        require(len(asked)==len(replies),"Native asked-event / actual pending-request mismatch")
                        value=None
                        if name!="terminal":
                            require(len(own)==1 and own[0]["data"]["status"]=="completed","No successful registered probe result")
                            value=result_value(own[0])
                            require(value["asserted"]==len(actual),"Assertion receipt mismatch")
                        else:
                            require(not any(x.get("stage")=="final" for x in actual),"Terminal decline reached final assertion")
                            require(not any(e["data"].get("status")=="completed" for e in own),"Terminal decline became tool success")
                        case={"name":name,"assertions":len(actual),"asks":len(asked),"replies":replies,"result":value,
                            "stages":actual,"refusals":[x for x in calls if x.get("event")=="refusal"]}
                        report["cases"].append(case)
                        print("CASE "+json.dumps(case,sort_keys=True),flush=True)
                        return case
                    for n in (25,300):
                        c=perform(f"allow{n}")
                        require(c["assertions"]==4 and c["asks"]==0 and c["result"]["checked"]==n and c["result"]["selected"]==n and c["result"]["outcome"]=="available","All-allow group did not complete")
                        require(c["stages"][-1]["count"]==3*n+2,"Final exact resource union wrong")
                    c=perform("mixed300",b,"deny")
                    require(c["assertions"]==3 and c["asks"]==0 and c["result"]["outcome"]=="unavailable" and c["result"]["selected"]==0,"Denied group inferred partial allowance")
                    c=perform("independent",b,"deny")
                    require(c["assertions"]==8 and c["asks"]==0 and c["result"]["selected"]==2 and c["stages"][-1]["count"]==9,"Independent selected union mismatch")
                    c=perform("ask300",ask,"ask","once")
                    # Allow-once does not necessarily cover final recheck. Use
                    # an ask on a separate stage instead of asserting zero later asks.
                    require(c["assertions"]==4 and c["asks"]==2 and c["result"]["selected"]==300,"Grouped asks/rechecks not observed")
                    c=perform("feedback",b,"ask","reject","Synthetic refusal")
                    require(c["result"]["selected"]==2 and c["assertions"]==8 and c["asks"]==1,"Recoverable feedback did not preserve independent units")
                    c=perform("terminal",b,"ask","reject")
                    require(c["assertions"]==5 and c["asks"]==1,"Plain decline did not terminate independent admission")
                    c=perform("revoke300")
                    require(c["assertions"]==4 and c["asks"]==0 and c["result"]["outcome"]=="invalidated","Final revocation not enforced")
                    report["status"]="PASS"
                finally:
                    if host: host.close();host=None
                    for name in ("resource-probe.ndjson","audit.ndjson"):
                        p=root/name
                        if p.exists():(out/name).write_bytes(p.read_bytes())
    finally:
        (out/"report.json").write_text(json.dumps(report,indent=2))
    return report
if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("--opencode",type=Path,required=True);p.add_argument("--report-directory",type=Path,required=True);p.add_argument("--expect-head",required=True)
    run(p.parse_args())
