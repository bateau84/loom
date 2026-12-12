"""Installed T04 product-owned admission witness. Controlled synthetic
authority and local provider only; not production foreground/retention approval."""
from __future__ import annotations
from host_versions import HOST_VERSION
import argparse, hashlib, json, shutil, subprocess, tempfile, time
from pathlib import Path
from installed_host_smoke import PrivateHost, isolated_environment, require
from installed_instruction_variants import verify_host_version
from installed_historical_evidence import verify_candidate
from installed_questions import request, idle, events, event_count, result_value

QUESTION = "What retained evidence is available for the synthetic engineering question?"

def check_interrupted_nested(aborted, messages, outer):
    """Check the same outer call's event and persisted nested terminal state."""
    def calls(metadata):
        entries = metadata.get("toolCalls") if isinstance(metadata, dict) else None
        require(isinstance(entries, list) and len(entries) == 1 and
                isinstance(entries[0], dict) and entries[0].get("tool") == "qualification.read" and
                entries[0].get("status") == "interrupted",
                "Missing or incorrect nested interrupted tool status")
        return entries

    event_calls = calls(aborted.get("metadata"))
    require(isinstance(messages, list) and len(messages) < 200, "Native message readback incomplete")
    parts = [part for msg in messages if isinstance(msg, dict) and msg.get("id") == outer["messageID"]
             for part in msg.get("content", []) if isinstance(part, dict) and part.get("type") == "tool"
             and part.get("id") == outer["id"] and part.get("name") == "execute"]
    require(len(parts) == 1, "Matching persisted execute call missing or repeated")
    state = parts[0].get("state", {})
    require(isinstance(state, dict), "Invalid persisted execute state")
    require(calls(state.get("metadata")) == event_calls, "Event and persisted nested calls differ")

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
                require(json.loads(host.get("/api/info", "info"))["version"] == HOST_VERSION, "Wrong running host")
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
                def cancel_read(mode):
                    # Two distinct boundaries: stop before the final native
                    # assertion, and stop while that assertion is pending.
                    # A native pending-wait limitation must remain explicit.
                    sid=session()
                    manifest["readers"][sid]={"size":3,"cancel":mode}
                    (root/"manifest.json").write_text(json.dumps(manifest))
                    if mode=="pending":
                        policy(sid,"reader",ask_a,"ask")
                    else:
                        policy(sid,"reader")
                    start=event_count(root)
                    request(host,"POST",f"/api/session/{sid}/prompt",{"text":QUESTION})
                    def rows():
                        return events(root,after=start)
                    def records(kind):
                        return [e["data"] for e in rows() if e["type"]==kind and e["data"].get("sessionID")==sid]
                    def native(kind):
                        return [e["data"]["data"] for e in rows() if e["type"]=="native-event" and e["data"].get("type")==kind
                                and e["data"].get("data",{}).get("sessionID")==sid]
                    def pending():
                        return request(host,"GET",f"/api/session/{sid}/permission")
                    def until(predicate,message):
                        deadline=time.monotonic()+30
                        while time.monotonic()<deadline:
                            value=predicate()
                            if value:
                                return value
                            time.sleep(.05)
                        raise RuntimeError(message)
                    def wait_pending(final):
                        def match():
                            items=[p for p in pending() if p.get("metadata",{}).get("purpose")=="historical-engineering-evidence"]
                            require(len(items)<=1,"Parallel T04 permission waits")
                            return items[0] if items and bool(items[0]["metadata"].get("view_sha256"))==final else None
                        return until(match,"Expected actual T04 "+("final" if final else "stage")+" permission wait")

                    stage=final=None
                    if mode=="pending":
                        stage=wait_pending(False)
                        request(host,"POST",f"/api/session/{sid}/permission/{stage['id']}/reply",{"decision":"once"})
                        final=wait_pending(True)
                        require(stage["id"]!=final["id"],"Final decision must be a distinct native request")
                        digest=final["metadata"]["view_sha256"]
                    else:
                        ready=until(lambda:records("cancel-ready"),"Missing pre-final audience barrier")
                        require(len(ready)==1 and not pending(),"Pre-final barrier already made a native permission request")
                        digest=ready[0]["sha256"]
                    staged=records("cancel-staged")
                    require(len(staged)==1 and len(staged[0]["tokens"])==2 and staged[0]["sha256"]==digest,
                            "Real selection was not staged before native stop")
                    receipt={"name":"native-cancellation-"+mode,"status":"UNPROVEN","stage_request":stage,
                             "final_request":final,"staged":staged[0],"interrupt":None,"cleanup_reply":None}
                    report["cases"].append(receipt)
                    interrupted=request(host,"POST",f"/api/session/{sid}/interrupt?resume=false")
                    receipt["interrupt"]=interrupted
                    require(interrupted=={"interrupted":True},"Native operator stop did not interrupt active execution")
                    until(lambda:records("cancel-signal") and native("session.execution.interrupted"),
                          "Native signal or user interruption terminal receipt missing")
                    idle(host,[sid],timeout=30)
                    # OpenCode 2.4.2 can terminate the outer call and abort
                    # ToolContext while its Promise permission.assert remains
                    # pending. The first T04.2 run observed this for 30s.
                    # Do not hide this by reporting a decline as cancellation.
                    # Record the state after native settlement, then use an
                    # explicit operator rejection only to clean up the orphan.
                    residual=pending()
                    receipt["pending_after_native_interrupt"]=residual
                    receipt["product_settled_before_cleanup"]=records("cancel-settled")
                    if mode=="pending":
                        require(len(residual)==1 and residual[0]["id"]==final["id"],
                                "Unexpected pending request after native stop")
                        require(not receipt["product_settled_before_cleanup"],
                                "Product completed while native permission still pending")
                        receipt["cleanup_reply"]={"request_id":final["id"],"decision":"reject",
                                                  "purpose":"operator cleanup after actual native user interruption"}
                        request(host,"POST",f"/api/session/{sid}/permission/{final['id']}/reply",{"decision":"reject"})
                    else:
                        require(not residual, "Unexpected pending request after pre-final stop")
                    until(lambda:records("cancel-settled") and not pending(),"Product or native permission did not settle")
                    context=records("actual-context")
                    outer=[e for e in records("tool-before") if e.get("tool")=="execute"]
                    inner=[e for e in records("tool-before") if e.get("tool")=="qualification_read"]
                    signal=records("cancel-signal")
                    settled=records("cancel-settled")
                    native_events=[e["data"] for e in rows() if e["type"]=="native-event" and e["data"].get("data",{}).get("sessionID")==sid]
                    assertions=records("assertion")
                    after=records("tool-after")
                    evaluations=[e for e in records("permission-evaluate") if e.get("metadata",{}).get("purpose")=="historical-engineering-evidence"]
                    receipt.update(context=context,outer=outer,inner=inner,signal=signal,settlement=settled,
                                   native_events=native_events,assertions=assertions,permission_evaluations=evaluations,
                                   tool_after=after,pending_after=pending())
                    require(not any(e["type"]=="observer-failure" for e in rows()),"Passive native observer failed")
                    require(len(context)==len(outer)==len(inner)==len(signal)==len(settled)==1 and context[0]["codemode"],
                            "Missing or retried actual native Code Mode invocation/cancellation/settlement")
                    actual=context[0]
                    require(inner[0]["id"]==actual["id"] and inner[0]["messageID"]==outer[0]["messageID"]==actual["messageID"],
                            "Native inner/outer invocation identity differs")
                    require(all(e["callID"]==actual["id"] and e["messageID"]==actual["messageID"] and e["agent"]==actual["agent"]
                                for e in signal+settled+assertions),"Invocation changed across the cancellation boundary")
                    source={"type":"tool","messageID":outer[0]["messageID"],"id":outer[0]["id"]}
                    require(all(e.get("source")==source for e in evaluations),"Native permission evaluation is not owned by outer invocation")
                    if mode=="pending":
                        require(final.get("source")==source and final.get("sessionID")==sid,"Native final request has foreign owner")
                        asked=[e for e in native("permission.asked") if e.get("id")==final["id"]]
                        require(len(asked)==1 and asked[0]==final,"Final wait was not observed in native asked event")
                        replies=[e for e in native("permission.replied") if e.get("requestID")==final["id"]]
                        require(not any(e.get("reply") in ("once","always") for e in replies),"Cancelled final request acquired a positive grant")
                        if residual:
                            require(len(replies)==1 and replies[0]["reply"]=="reject","Operator cleanup rejection not observed")
                        require(len(evaluations)==8 and evaluations[-1]["effect"]=="ask","Expected distinct final permission wait")
                    else:
                        require(not native("permission.asked") and len(evaluations)==7 and
                                not any(e.get("metadata",{}).get("view_sha256") for e in evaluations),
                                "Pre-final cancellation reached native final assertion")
                    terminal=native("session.execution.interrupted")
                    require(len(terminal)==1 and terminal[0]["reason"]=="user","No native user interruption terminal receipt")
                    aborted=[e for e in native("session.tool.failed") if e.get("id")==outer[0]["id"] and e.get("assistantMessageID")==outer[0]["messageID"]]
                    require(len(aborted)==1 and aborted[0].get("error",{}).get("type")=="aborted","No aborted outer tool terminal receipt")
                    messages=request(host,"GET",f"/api/session/{sid}/message?order=asc&limit=200")
                    check_interrupted_nested(aborted[0],messages,outer[0])
                    require(signal[0]["hostAborted"] and not signal[0]["lifetimeAborted"],"Actual ToolContext signal did not carry operator stop")
                    end=settled[0]
                    require(end["hostAborted"] and not end["lifetimeAborted"] and not end["productResolved"] and end["productThrewNativeReason"],
                            "Actual product path did not propagate native cancellation")
                    require(signal[0]["bindings"]==end["bindings"]==["unavailable","unavailable"],"Cancelled read published staged bindings")
                    require(signal[0]["before"]==signal[0]["atAbort"]==end["before"]==end["after"] and end["workAfterAbort"]==[],
                            "Cancelled read performed protected owner work or durable mutation")
                    require(len(assertions)==8 and assertions[-1]["metadata"].get("view_sha256")==digest,
                            "Cancellation retried admission or entered another authorization stage")
                    require(not receipt["pending_after"],"Native pending permission request did not settle")
                    require(not native("session.retry.scheduled"),"Native execution retried after stop")
                    require(not any(e.get("status")=="completed" and e.get("tool") in ("qualification_read","execute") for e in after),
                            "Cancelled inner/outer tool completed successfully")
                    require(not any(e.get("id")==outer[0]["id"] and e.get("assistantMessageID")==outer[0]["messageID"] for e in native("session.tool.success")),
                            "Cancelled outer invocation persisted native success")
                    visible=json.dumps({"after":after,"native_terminal":native("session.tool.success")+native("session.tool.failed"),
                                        "provider_prompts":[e["data"].get("prompt") for e in rows() if e["type"]=="provider-request"
                                                            and e["data"].get("headers",{}).get("x-opencode-session-id")==sid]})
                    require(not any(value in visible for value in ["A independently admitted","C independently admitted",
                                "HIDDEN_C_DEPENDS_ON_B","HIDDEN_B_RECORD",*staged[0]["tokens"]]),
                            "Cancellation leaked staged material through native result/error/provider input")
                    receipt["status"]="HOST_PENDING_SETTLEMENT_UNAVAILABLE" if residual else "PASS"
                    print("T04 native-cancellation "+json.dumps({"mode":mode,"status":receipt["status"],"sessionID":sid,
                          "inner":actual["id"],"outer":outer[0]["id"],"final_request":final["id"] if final else None,
                          "native_evaluations":len(evaluations),"bindings":end["bindings"],"native_signal":end["hostAborted"],
                          "work_after_abort":end["workAfterAbort"],"durable_unchanged":end["before"]==end["after"],
                          "pending_after_interrupt":len(residual),"pending_after_cleanup":len(receipt["pending_after"])}),flush=True)
                    return receipt["status"]

                before_final=cancel_read("before-final")
                pending_wait=cancel_read("pending")
                report["native_cancellation"]={"before_final":before_final,"pending_assertion":pending_wait}
                require(before_final=="PASS","Pre-final native cancellation not qualified")
                report["status"]="CONTROLLED PRODUCT/NATIVE WITNESS PASS" if pending_wait=="PASS" else "CONTROLLED PRODUCT/NATIVE WITNESS PASS; NATIVE PENDING ASSERTION SETTLEMENT UNAVAILABLE"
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
