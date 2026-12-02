"""Installed T04 product-owned admission witness. Controlled synthetic
authority and local provider only; not production foreground/retention approval."""
from __future__ import annotations
import argparse, hashlib, json, shutil, subprocess, tempfile, time
from pathlib import Path
from installed_host_smoke import PrivateHost, isolated_environment, require
from installed_instruction_variants import verify_host_version
from installed_historical_evidence import verify_candidate
from installed_questions import request, idle, events, event_count, result_value

QUESTION = "What retained evidence is available for the synthetic engineering question?"

def run(args):
    repo, output = args.repository.resolve(), args.report_directory.resolve()
    output.mkdir(parents=True, exist_ok=False)
    report = {"status": "UNPROVEN", "cases": [], "production_authority": "UNAVAILABLE"}
    host = None
    try:
        report["identity"] = verify_candidate(args, repo)
        with tempfile.TemporaryDirectory(prefix="loom-t04-") as tmp:
            root = Path(tmp).resolve()
            try:
                env = isolated_environment(root)
                env.update({"LOOM_T04_FIXTURE": str(root), "LOOM_T04_PACKAGE": str(args.plugin.resolve()),
                            "OPENCODE_FILEWATCHER_DISABLE": "1", "OPENCODE_DISABLE_MODELS_FETCH": "1",
                            "OPENCODE_FLAGS": "sqlite_fts,-media_blob,-full_codemode"})
                version = subprocess.check_output([str(args.opencode.resolve()), "--version"], env=env, text=True, timeout=15).strip()
                verify_host_version(version)
                project = root / "project"; project.mkdir()
                subprocess.run(["git", "init", "-q", str(project)], env=env, check=True)
                subprocess.run(["git", "-C", str(project), "-c", "user.name=T04 fixture", "-c", "user.email=t04@example.invalid",
                                "commit", "--allow-empty", "-qm", "synthetic T04 project"], env=env, check=True)
                def rule(action, resource, effect):
                    return {"action": action, "resource": resource, "effect": effect}
                def agent(role):
                    return {"description": "Synthetic T04 only", "mode": "primary", "model": "question-fixture/"+role,
                            "system": "Only the controlled local read fixture; no other work.",
                            "permissions": [rule("execute", "*", "deny" if role == "direct" else "allow"),
                                            rule("qualification_read", "*", "allow"), rule("read", "*", "allow")]}
                config = {"plugins": ["*", str(repo/"tests/t04-host")],
                          "agents": {"t04-reader": agent("reader"), "t04-direct": agent("direct")},
                          "model": "question-fixture/reader", "update": "disable", "share": "disabled", "automations": False,
                          "compaction": {"auto": False, "background": False, "keep": {"tokens": 0}}}
                (Path(env["OPENCODE_CONFIG_DIR"])/"opencode.json").write_text(json.dumps(config))
                host = PrivateHost(str(args.opencode.resolve()), project, env, output, "t04")
                require(json.loads(host.get("/api/info", "info"))["version"] == "2.4.2", "Wrong running host")
                host.wait_roster("/api/plugin", "plugins", lambda rows: any(p["id"]=="loom.t04.fixture" and p.get("state",{}).get("status")=="active" for p in rows))
                def session(role="reader"):
                    return request(host,"POST","/api/session",{"agent":"t04-"+role,"title":"Synthetic T04",
                        "model":{"providerID":"question-fixture","id":role},"location":{"directory":str(project)}})["id"]
                ids=[session() for _ in range(300)]
                require(len(set(ids))==300,"Native Session identities must be distinct")
                manifest={"ids":ids,"readers":{}}
                deny_b="loom:evidence:inspect:session:"+ids[1]+":view:engineering-history"
                ask_a="loom:evidence:discover:session:"+ids[0]
                def policy(sid, role, resource=None, effect=None):
                    rules=[rule("execute","*","deny" if role=="direct" else "allow"),rule("qualification_read","*","allow"),rule("read","*","allow")]
                    if resource: rules.append(rule("read",resource,effect))
                    request(host,"PATCH",f"/api/session/{sid}",{"permissions":rules})
                def perform(name,size,role="reader",resource=None,effect=None,decision=None,feedback=None,**options):
                    sid=session(role); manifest["readers"][sid]={"size":size,**options}
                    (root/"manifest.json").write_text(json.dumps(manifest))
                    policy(sid,role,resource,effect)
                    start=event_count(root)
                    request(host,"POST",f"/api/session/{sid}/prompt",{"text":QUESTION})
                    replies=[]
                    if decision:
                        expected=2 if name=="ask" else 1
                        deadline=time.monotonic()+45
                        while time.monotonic()<deadline and len(replies)<expected:
                            pending=request(host,"GET",f"/api/session/{sid}/permission")
                            match=[p for p in pending if p.get("metadata",{}).get("purpose")=="historical-engineering-evidence"]
                            if match:
                                require(len(match)==1,"Multiple in-flight read assertions")
                                item=match[0]; replies.append(item)
                                reply={"decision":decision}
                                if feedback:reply["message"]=feedback
                                request(host,"POST",f"/api/session/{sid}/permission/{item['id']}/reply",reply)
                            time.sleep(.05)
                        require(len(replies)==expected,"Expected native read asks not observed")
                    if options.get("revoke"):
                        deadline=time.monotonic()+45
                        while time.monotonic()<deadline and not any(x["type"]=="final-ready" and x["data"]["sessionID"]==sid for x in events(root,after=start)):
                            time.sleep(.05)
                        require(any(x["type"]=="final-ready" and x["data"]["sessionID"]==sid for x in events(root,after=start)),"Missing final barrier")
                        policy(sid,role,deny_b,"deny");(root/"release-final").write_text("release")
                    idle(host,[sid],timeout=120)
                    rows=events(root,after=start)
                    contexts=[e["data"] for e in rows if e["type"]=="actual-context" and e["data"]["sessionID"]==sid]
                    require(len(contexts)==1 and contexts[0]["codemode"]==(role=="reader"),"Actual native invocation route not observed")
                    asserted=[e["data"] for e in rows if e["type"]=="assertion" and e["data"]["sessionID"]==sid]
                    require(len(asserted)<=24 and all(x["messageID"]==contexts[0]["messageID"] and x["callID"]==contexts[0]["id"] for x in asserted),"Wrong native assertion identity or budget")
                    own=[e for e in rows if e["type"]=="tool-after" and e["data"].get("sessionID")==sid and e["data"].get("tool")=="qualification_read"]
                    final=[a for a in asserted if a["metadata"].get("view_sha256")]
                    value=None
                    if name=="terminal":
                        require(not final and not any(e["data"]["status"]=="completed" for e in own),"Terminal refusal became success")
                    else:
                        require(len(own)==1 and own[0]["data"]["status"]=="completed","No actual controlled read tool result")
                        value=result_value(own[0])
                        if value["status"]=="available":
                            require(len(final)==1,"Missing final exact assertion")
                            content=own[0]["data"]["result"]["content"]
                            if not isinstance(content,str):content="\\n".join(p["text"] for p in content if p["type"]=="text")
                            require(hashlib.sha256(content.encode()).hexdigest()==final[0]["metadata"]["view_sha256"],"Returned bytes differ from final digest")
                    require(request(host,"GET",f"/api/session/{sid}/permission")==[],"Native pending requests were not settled")
                    normalized=[x.replace(":recipient:"+sid,":recipient:READER") for x in (final[0]["resources"] if final else [])]
                    record={"name":name,"value":value,"assertions":len(asserted),"asks":len(replies),"final_resources":normalized,
                            "native_context":contexts[0]}
                    report["cases"].append(record); print("T04 "+json.dumps(record),flush=True)
                    return record
                for n in (25,300):
                    case=perform("positive"+str(n),n,role="direct" if n==25 else "reader")
                    require(case["value"]["selected"]==n and case["value"]["material"]==n and case["assertions"]==4 and case["asks"]==0
                            and len(case["final_resources"])==1+3*n,"Complete native exact group not admitted")
                mixed=perform("mixed300",300,resource=deny_b,effect="deny")
                require(mixed["value"]=={"status":"unavailable"} and mixed["assertions"]==3 and not mixed["final_resources"],"Refused group inferred partial allow")
                small=perform("small",3,resource=deny_b,effect="deny")
                oracle=perform("oracle",3,oracle=True)
                varied=perform("hidden-variation",3,resource=deny_b,effect="deny",vary=True)
                for case in (small,oracle,varied):
                    value=case["value"]
                    require(value["status"]=="available" and sorted(c["statement"] for c in value["candidates"])==
                            ["A independently admitted","C independently admitted"],"Denied dependent material influenced candidates")
                    require(len(value["tokens"])==2 and all(t.startswith("sk1_") for t in value["tokens"]),"Missing real action bindings")
                require(small["value"]["candidates"]==oracle["value"]["candidates"]==varied["value"]["candidates"] and
                        small["final_resources"]==oracle["final_resources"]==varied["final_resources"],"Permitted-only/hidden-variation oracle mismatch")
                exact_root=next(c for c in small["value"]["candidates"] if c["statement"]=="C independently admitted")
                shared=next(p["id"] for p in exact_root["basis"] if p["id"]!=exact_root["pin"])
                exact=perform("exact-root",3,exact=True)
                require(exact["value"]["selected"]==[exact_root["pin"]] and exact["value"]["material"]==sorted([exact_root["pin"],shared])
                        and exact["assertions"]==6 and len(exact["final_resources"])==7,"Actual exact-root closure was not admitted")
                denied=perform("exact-required-refusal",3,exact=True,resource="loom:evidence:discover:session:"+ids[0]+":record:"+shared,effect="deny")
                require(denied["value"]=={"status":"unavailable"} and denied["assertions"]==4 and not denied["final_resources"],
                        "Denied exact required dependency became a partial or retried read")
                ask=perform("ask",25,resource=ask_a,effect="ask",decision="once")
                require(ask["asks"]==2 and ask["value"]["selected"]==25,"Distinct actual stage and final asks not observed")
                feedback=perform("feedback",3,resource=deny_b,effect="ask",decision="reject",feedback="Synthetic independent refusal")
                require(feedback["value"]["candidates"]==small["value"]["candidates"],"Recoverable feedback changed admitted material")
                perform("terminal",3,resource=deny_b,effect="ask",decision="reject")
                revoked=perform("revoked",25,revoke=True)
                require(revoked["value"]=={"status":"unavailable"} and revoked["assertions"]==4,"Final revocation did not withhold")
                excluded=perform("excluded-audience",3,excluded=True)
                require(excluded["value"]=={"status":"unavailable"} and excluded["assertions"]==0,"Unqualified route made a potentially asking assertion")
                report["status"]="CONTROLLED PRODUCT/NATIVE WITNESS PASS"
            finally:
                if host:host.close();host=None
                if (root/"audit.ndjson").exists():shutil.copyfile(root/"audit.ndjson",output/"audit.ndjson")
    finally:
        (output/"report.json").write_text(json.dumps(report,indent=2))
    return report

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for name in ("repository","opencode","plugin","artifact","report-directory"):p.add_argument("--"+name,type=Path,required=True)
    p.add_argument("--expect-head",required=True);p.add_argument("--expect-plugin-version",required=True)
    run(p.parse_args())
