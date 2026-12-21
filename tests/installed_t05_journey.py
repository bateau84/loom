"""Installed controlled T05 vertical witness. Not production qualification.

Use the exact packed core and real existing loom.record/loom.history tools,
not a fixture semantic tool or directly inserted semantic ledger rows.
"""
from __future__ import annotations
from host_versions import HOST_VERSION
import argparse, hashlib, html, json, os, re, secrets, shutil, subprocess, sys, tempfile, time
from pathlib import Path
from installed_host_smoke import PrivateHost, isolated_environment, require
from installed_instruction_variants import verify_host_version
from installed_historical_evidence import verify_candidate
from installed_questions import request, idle, events, event_count, result_value

QUESTION = "Do watchers’ teardowns explain lost icons?"

def assert_inert_originals(markdown, expected):
    # Check only the human guidance, never the machine appendix. Match the
    # renderer's deliberately narrow literal form, not raw JSON substrings.
    section = markdown.split("## Admitted request and current guidance\n\n", 1)
    require(len(section) == 2, "Markdown guidance section missing")
    section = section[1].split("\n\n## ", 1)[0]
    blocks = section.split("\n\n")
    marker = "Inert canonical JSON source event quotations:"
    positions = [i for i, block in enumerate(blocks) if block == marker]
    require(len(positions) == 2, "Markdown quotation groups missing or duplicated")
    def literal(value):
        value = html.escape(value, quote=False)
        return re.sub(r"[\\`*_{}\[\]()#+.!|~-]", lambda m: "\\" + m.group(), value)
    encoded = [literal(json.dumps(event, separators=(",", ":"), sort_keys=True)) for event in expected]
    for index, portion in zip(positions, ("rollback", "inventory")):
        group = [encoded[i] for i, event in enumerate(expected) if event["portion"] == portion]
        require(index > 0 and f'portion "{portion}"' in blocks[index - 1],
                "Markdown quotation group has wrong portion label")
        require(blocks[index + 1:index + 1 + len(group)] == group,
                "Markdown originals omitted, altered, reordered or active")
    quoted = [block for block in blocks if block.startswith("\\{")]
    require(quoted == encoded, "Markdown originals duplicated or outside their labelled groups")

PUBLIC_FAILURE_STAGES = {
    "candidate_validation": "Candidate validation did not complete.",
    "fixture_setup": "Controlled fixture setup did not complete.",
    "host_startup": "Private host startup did not complete.",
    "native_request": "A native request did not complete.",
    "proof": "A required journey proof check failed or did not complete.",
    "prerequisite_check": "A required journey prerequisite is unavailable.",
}


def public_report(report, journey, failed, stage="unknown", missing_prerequisite=None):
    statuses = {
        "T06": "CONTROLLED INSTALLED ACTUAL GITHUB OWNER JOURNEY PASS",
        "T07": "CONTROLLED INSTALLED ACTUAL GITHUB DOCUMENT JOURNEY PASS",
        "T07.1": "CONTROLLED INSTALLED ACTUAL DOCUMENT CONTINUITY JOURNEY PASS",
    }
    passed = not failed and report.get("status") == statuses[journey]
    public = {"journey": journey, "verdict": "PASS" if passed else ("FAIL" if failed else "UNPROVEN")}
    if not passed:
        if failed:
            stage = stage if stage in PUBLIC_FAILURE_STAGES else "unknown"
            public["failure"] = {
                "stage": stage,
                "summary": PUBLIC_FAILURE_STAGES.get(stage, "The journey stopped before a known checkpoint."),
            }
            if stage == "prerequisite_check" and missing_prerequisite == "scoped_read_only_github_token":
                public["failure"]["missing_prerequisite"] = missing_prerequisite
        return public
    repo = {"host": "github.com", "repository_id": 1378151150}
    if journey == "T06":
        expected = {"kind": "ci-job", "repo": repo, "run": 47153775923,
                    "attempt": 2, "job": 144423153854}
        recovery = report.get("retained_citation_recovery", {})
        if recovery.get("status") == "PASS" and recovery.get("target") == expected:
            public["source"] = expected
            public["coverage"] = ["retained_citation_recovery", "owner_disabled_fallback"]
    elif journey == "T07":
        expected = {"kind": "git-document", "repo": repo, "root": "",
                    "commit": "fef94a3d239d468708c2e1637c7443cd706cebc2",
                    "path": "docs/anchors/semantic-engineering.md",
                    "blob": "9f8394cf215fdedf19cb999e118cae823fd113e1"}
        if report.get("actual_owner", {}).get("key") == expected:
            public["source"] = expected
            public["coverage"] = ["retained_citation_recovery", "owner_disabled_denial"]
    else:
        continuity = report.get("actual_continuity", {})
        old = {"kind": "git-document", "repo": repo, "root": "",
               "commit": "389598a0d88645a76c6ef77b91eb060a721e7607",
               "path": "docs/retrospective-qa-b-controls.md", "blob": "1b6de020c50b375f0051547a6c95614a01d23d87"}
        new = {"kind": "git-document", "repo": repo, "root": "",
               "commit": "5b22b1b99b8cabc90d8146e2997cc50e49f77d64",
               "path": "docs/user-docs/retrospective-qa-b-controls.md", "blob": "c9bead27c2f4063e8089f4b825517fb739395f7f"}
        if continuity.get("old") == old and continuity.get("next") == new and continuity.get("basis_commit") == new["commit"]:
            public["sources"] = {"old": old, "next": new, "basis_commit": new["commit"]}
            public["coverage"] = [name for name in ("forward_reverse", "revoked_parent", "optional_continuity_disabled")
                                  if continuity.get(name) == "PASS"]
    if journey in ("T06", "T07"):
        source = report.get("fragment_reconstruction", {})
        if source.get("status") == "PASS":
            fields = ("fragments", "utf16_code_units", "utf8_bytes", "stream_sha256",
                      "representation_sha256", "log_sha256", "blob_sha256")
            checked = {}
            for field in fields:
                value = source.get(field)
                if field.endswith("_sha256"):
                    if isinstance(value, str) and len(value) == 64 and all(c in "0123456789abcdef" for c in value):
                        checked[field] = value
                elif type(value) is int and 0 < value <= 1048576:
                    checked[field] = value
            public["fragment_reconstruction"] = checked
    else:
        source = report.get("document_sha256", {})
        checked = {}
        for field in ("old", "next", "profile"):
            value = source.get(field)
            if isinstance(value, str) and len(value) == 64 and all(c in "0123456789abcdef" for c in value):
                checked[field] = value
        public["document_sha256"] = checked
    return public

def run(args):
    repo, output = args.repository.resolve(), args.report_directory.resolve()
    public_path = getattr(args,"public_report",None)
    if public_path:
        if public_path.resolve() == output/"report.json":
            raise ValueError("Public report must differ from private report")
        public_path.unlink(missing_ok=True)
    output.mkdir(parents=True, exist_ok=False)
    report = {"status":"UNPROVEN", "production_authority":"UNAVAILABLE", "cases":[]}
    host = None
    stage = "candidate_validation"
    missing_prerequisite = None
    try:
        report["identity"] = verify_candidate(args, repo)
        stage = "fixture_setup"
        with tempfile.TemporaryDirectory(prefix="loom-t05-") as tmp:
            root = Path(tmp).resolve()
            try:
                env = isolated_environment(root)
                host_output=output
                if args.t06_github or args.t07_document or args.t07_continuity:
                    stage = "prerequisite_check"
                    if not os.environ.get("GH_TOKEN"):
                        missing_prerequisite = "scoped_read_only_github_token"
                        raise RuntimeError("Missing prerequisite: scoped read-only GitHub Actions token")
                    missing_prerequisite = None
                    env.update({"GH_TOKEN":os.environ["GH_TOKEN"],"GH_HOST":"github.com","LOOM_T06_GITHUB":"1" if args.t06_github else "0","LOOM_T07_DOCUMENT":"1" if args.t07_document else "0",
                                "LOOM_T07_CONTINUITY":"1" if args.t07_continuity else "0"})
                    host_output=root/"host-evidence";host_output.mkdir()
                    stage = "fixture_setup"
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
                    nonlocal stage
                    stage = "host_startup"
                    h=PrivateHost(str(args.opencode.resolve()),project,{**env,**extra},host_output,label)
                    try:
                        require(json.loads(h.get("/api/info","info"))["version"]==HOST_VERSION,"Wrong running host")
                        h.wait_roster("/api/plugin","plugins",lambda rows:any(p["id"]=="loom.t05.fixture" and p.get("state",{}).get("status")=="active" for p in rows))
                        return h
                    except Exception:
                        h.close();raise
                host=boot("t05-location",{"LOOM_T05_PROBE":"1"})
                require((root/"location.json").is_file(),"Actual project identity missing")
                host.close();host=None
                stage = "fixture_setup"
                subprocess.run([str(args.bun.resolve()),str(repo/"tests/t05-host/prepare.ts"),str(root),env["XDG_STATE_HOME"]],
                               cwd=repo,env=env,check=True,timeout=90)
                jobs={}
                (root/"jobs.json").write_text("{}")
                host=boot("t05",{})
                def session(role):
                    nonlocal stage
                    stage = "native_request"
                    return request(host,"POST","/api/session",{"agent":"t05-"+role,"title":"Synthetic T05",
                        "model":{"providerID":"question-fixture","id":role},"location":{"directory":str(project)}})["id"]
                def invoke(sid,role,name,value,prompt=None,final_action=None,cancelled=False,readable_contains=None,capture=None):
                    nonlocal stage
                    nonce=secrets.token_hex(8)
                    jobs[sid]={"nonce":nonce,"name":name,"role":role,"input":value,"prompt":prompt or "Controlled T05 action "+nonce,"pauseFinal":bool(final_action)}
                    (root/"jobs.json").write_text(json.dumps(jobs))
                    start=event_count(root)
                    stage = "native_request"
                    request(host,"POST",f"/api/session/{sid}/prompt",{"text":jobs[sid]["prompt"]})
                    stage = "proof"
                    if final_action:
                        deadline=time.monotonic()+30
                        while time.monotonic()<deadline and not any(e["type"]=="final-ready" and e["data"]["sessionID"]==sid for e in events(root,after=start)):
                            time.sleep(.05)
                        require(any(e["type"]=="final-ready" and e["data"]["sessionID"]==sid for e in events(root,after=start)),"Missing consumer final barrier")
                        final_action()
                        (root/("release-"+nonce)).write_text("release")
                    idle(host,[sid],timeout=120)
                    rows=events(root,after=start)
                    own=[e for e in rows if e["type"]=="tool-after" and e["data"].get("sessionID")==sid]
                    nested=[e for e in own if e["data"].get("tool") in ("loom_"+name,"loom."+name)]
                    if cancelled:
                        require(not any(e["data"]["status"]=="completed" for e in nested),"Cancelled consumer released a completed result")
                        require(request(host,"GET",f"/api/session/{sid}/permission")==[],"Pre-final consumer cancellation left a pending native assertion")
                        report["cases"].append({"name":name,"role":role,"operation":value["operation"],"cancelled":True})
                        return None
                    require(len(nested)==1 and nested[0]["data"]["status"]=="completed","No actual registered Loom "+name+" result: "+str([(e["data"].get("tool"),e["data"].get("status"),e["data"].get("error")) for e in own]))
                    if role=="reader":
                        outer=[e for e in own if e["data"].get("tool")=="execute"]
                        require(len(outer)==1 and outer[0]["data"]["status"]=="completed","Missing outer Code Mode result")
                        require(outer[0]["data"].get("result",{}).get("metadata",{}).get("error") is not True,"Code Mode error")
                    content=nested[0]["data"]["result"]["content"]
                    if not isinstance(content,str):content="\n".join(p["text"] for p in content if p["type"]=="text")
                    if capture is not None:capture.append(content)
                    if readable_contains is not None:
                        require(readable_contains in content.split("\n\n## Complete machine-readable result\n\n    ")[0],"Missing readable qualification")
                    if value.get("response_format")=="markdown":
                        marker="\n\n## Complete machine-readable result\n\n    "
                        require(marker in content,"Missing complete Markdown appendix")
                        result=json.loads(content.rsplit(marker,1)[1])["result"]
                        require("# Decision foundation" in content or result["kind"]!="foundation" or result.get("view") is None,"Missing readable foundation")
                    else:result=result_value(nested[0])
                    if name=="history" and (result.get("status")=="available" or result.get("view") is not None):
                        require(len(content.encode())<=32768 and len(content.splitlines())<=1000,"Complete response exceeds budget")
                        tool_event=outer[0] if role=="reader" else nested[0]
                        if role=="reader":
                            require(tool_event["data"]["result"]["output"]["output"]==content,"Actual outer Code Mode output differs")
                        call_id=tool_event["data"]["id"]
                        delivered=[part for e in rows if e["type"]=="provider-request" and e["data"]["headers"].get("x-opencode-session-id")==sid
                                   for msg in e["data"]["prompt"] if msg.get("role")=="tool"
                                   for part in msg.get("content",[]) if part.get("toolCallId")==call_id]
                        require(any(p.get("output",{}).get("value")==content for p in delivered),"Actual local provider delivery differs")
                    if name=="history" and (result.get("status")=="available" or result.get("view") is not None):
                        finals=[e for e in rows if e["type"]=="assertion" and e["data"].get("sessionID")==sid and e["data"]["metadata"].get("view_sha256")]
                        content=nested[0]["data"]["result"]["content"]
                        if not isinstance(content,str):content="\n".join(p["text"] for p in content if p["type"]=="text")
                        require(len(finals)==1 and finals[0]["data"]["metadata"]["view_sha256"]==hashlib.sha256(content.encode()).hexdigest(),
                                "Actual released bytes do not match final native assertion")
                    assertions=[e for e in rows if e["type"]=="assertion" and e["data"]["sessionID"]==sid]
                    if args.t06_github or args.t07_document or args.t07_continuity:
                        # The controlled owner's assertion audit is emitted at
                        # assertAudience, not at the native permission boundary.
                        # Same-invocation metadata reuse can repeat that check
                        # without acquiring bytes or issuing a native assertion.
                        # Count the actual host hook and independently pair
                        # every native decision with a preceding audience check.
                        pending={}
                        native=[]
                        def decision_key(data):
                            return json.dumps([data["resources"],data["metadata"]],sort_keys=True,separators=(",",":"))
                        for event in rows:
                            data=event["data"]
                            if data.get("sessionID")!=sid:continue
                            if event["type"]=="assertion":
                                key=decision_key(data)
                                pending[key]=pending.get(key,0)+1
                            elif event["type"]=="permission-evaluate" and data.get("metadata",{}).get("purpose")=="historical-engineering-evidence":
                                key=decision_key(data)
                                require(pending.get(key,0)>0,"Native evidence assertion without preceding audience check")
                                pending[key]-=1
                                native.append(event)
                        # Preserve the final native exact-output digest oracle,
                        # rather than accepting an audience audit as the grant.
                        if name=="history" and (result.get("status")=="available" or result.get("view") is not None):
                            native_finals=[e for e in native if e["data"]["metadata"].get("view_sha256")]
                            require(len(native_finals)==1 and native_finals[0]["data"]["metadata"]["view_sha256"]==hashlib.sha256(content.encode()).hexdigest()
                                    and native_finals[0]["data"].get("effect")=="allow","Actual final native decision does not bind released bytes")
                        report["cases"].append({"name":name,"role":role,"operation":value["operation"],
                            "status":result.get("status",result.get("format")),"content_sha256":hashlib.sha256(content.encode()).hexdigest(),
                            "assertions":len(native),"audience_checks":len(assertions)})
                        require(len(native)<=24,"Consumer exceeded shared native permission call budget")
                    else:
                        require(len(assertions)<=24,"Consumer exceeded shared permission call budget")
                        report["cases"].append({"name":name,"role":role,"operation":value["operation"],
                            "result":result,"assertions":len(assertions)})
                    return result
                def add(sid,statement,semantic,kind="concern",**extra):
                    r=invoke(sid,"reader","record",{"operation":"add","kind":kind,"statement":statement,"semantic":{"version":1,**semantic},**extra})
                    require(r["format"]=="loom-semantic-record/v1","Missing actual ordinary producer acknowledgement")
                    return r
                a,b,c,noise=[session("reader") for _ in range(4)]
                if args.t06_github or args.t07_document or args.t07_continuity:
                    def restart():
                        nonlocal host
                        host.close();host=None
                        host=boot("t06-restart",{})
                    if args.t07_document:run_t07_document(root,report,a,add,invoke,restart)
                    elif args.t07_continuity:run_t07_continuity(root,report,a,add,invoke,restart)
                    else:run_t06_github(root,report,a,add,invoke,restart)
                    return
                # The controlled owner binds independently authored ordinary
                # records, not generated claim slots or a precomputed verdict.
                controlled_subject={"kind":"described","description":"Orchard controlled release"}
                request_text="For Orchard controlled release, complete the rollback drill and restore inventory."
                original_request=add(a,request_text,{"subjects":[controlled_subject]})
                request_ref={"kind":"known","ref":{"kind":"pin","pin":original_request["record"]}}
                rollback=add(a,"Orchard controlled release rollback drill is required.",{
                    "subjects":[controlled_subject],"evidence":[{"ref":request_ref,"role":"support"}]})
                inventory=add(b,"Orchard controlled release restore inventory is required.",{
                    "subjects":[controlled_subject],"evidence":[{"ref":request_ref,"role":"support"}]})
                controlled_reader=session("direct")
                controlled_config={
                    "recipient":controlled_reader,"request":original_request["claims"][0]["id"],
                    "rollback":rollback["claims"][0]["id"],"inventory":inventory["claims"][0]["id"],
                    "grantScope":"rollback"}
                controlled_question="What remains to be done for the Orchard controlled release?"
                controlled_query={"operation":"discover","question":controlled_question,"subject":controlled_subject}
                absent_controlled=invoke(controlled_reader,"direct","history",controlled_query,controlled_question)
                require(absent_controlled["status"]=="available" and absent_controlled["view"]["intent"] is None,
                        "Independent Orchard baseline unavailable without controlled source")
                (root/"controlled-task.json").write_text(json.dumps(controlled_config))
                controlled_json=invoke(controlled_reader,"direct","history",controlled_query,controlled_question)
                require(controlled_json["status"]=="available" and controlled_json["view"]["intent"] is not None,
                        "Controlled request and independently recorded criteria were not admitted")
                intent=controlled_json["view"]["intent"]
                require(intent["basis"]==original_request["claims"][0]["id"] and intent["text"]==request_text,
                        "Controlled guidance lost the exact original request")
                require("Resolved by orchard-owner" in intent["qualification"] and
                        "Admitted uncovered work remains actionable" in intent["qualification"],
                        "Controlled rollback acceptance and outstanding inventory not distinguished")
                expected=[]
                for portion,source in (("rollback",rollback),("inventory",inventory)):
                    criterion=source["claims"][0]["id"]
                    scope={"namespace":"t05","task":"orchard","criterion":criterion,"portion":portion,
                           "subjectRevision":"subject-1","conditions":"controlled"}
                    base={"namespace":"t05","task":"orchard","criterion":criterion,"portion":portion}
                    expected.append({**base,"version":1,"event":{"kind":"commitment","scope":scope}})
                    if portion=="rollback":
                        mandate={**scope,"id":"grant-rollback","version":"1","delegate":"orchard-owner","acts":["accept","dismiss"]}
                        expected.append({**base,"version":2,"event":{"kind":"mandate","mandate":mandate}})
                        expected.append({**base,"version":3,"event":{"kind":"act","act":{
                            **scope,"id":"accept-rollback","issuer":"orchard-owner",
                            "mandate":{"id":"grant-rollback","version":"1"},"kind":"accept","predecessors":[],
                            "support":{"kind":"rationale","text":"Controlled rollback evidence checked."}}}})
                quoted=[json.loads(line) for line in intent["qualification"].splitlines() if line.startswith("{")]
                require(quoted==expected,"Inline controlled originals differ from independently constructed events")
                positive_lines=intent["qualification"].splitlines()
                positive_rollback=next((line for line in positive_lines if line.startswith("Criterion ") and 'portion "rollback"' in line),None)
                positive_inventory=next((line for line in positive_lines if line.startswith("Criterion ") and 'portion "inventory"' in line),None)
                require(positive_rollback is not None and "Resolved by orchard-owner" in positive_rollback and
                        positive_inventory is not None and "Admitted uncovered work remains actionable" in positive_inventory,
                        "Positive grant did not resolve only rollback")
                # Follow the offered original while its page binding is live:
                # later discoveries can evict old handles from the registry.
                paged_input={**controlled_query,"limit":1}
                paged=[]; inspected=set(); qualified=set()
                originals=((original_request,a,request_text),
                           (rollback,a,"Orchard controlled release rollback drill is required."),
                           (inventory,b,"Orchard controlled release restore inventory is required."))
                while True:
                    page=invoke(controlled_reader,"direct","history",paged_input,controlled_question)
                    require(page["status"]=="available" and page["view"] is not None,
                            "Authoritative Orchard page unavailable")
                    paged.append(page)
                    page_intent=page["view"]["intent"]
                    if page_intent is not None:
                        require(page_intent["basis"]==intent["basis"] and page_intent["text"]==request_text,
                                "Paged Orchard guidance lost its exact request")
                        page_lines=page_intent["qualification"].splitlines()
                        page_events=[json.loads(line) for line in page_lines if line.startswith("{")]
                        portions={event["portion"] for event in page_events}
                        require(portions and page_events==[event for event in expected if event["portion"] in portions],
                                "Paged Orchard guidance lost or altered inline originals")
                        for portion,positive in (("rollback",positive_rollback),("inventory",positive_inventory)):
                            if portion in portions:
                                require(positive in page_lines,"Paged Orchard guidance changed scoped disposition")
                        qualified.update(portions)
                    for source,author,text in originals:
                        if source["record"]["key"]["record_id"] in inspected:continue
                        action=next((n["input"] for n in page["view"]["navigation"]
                                     if n["purpose"]=="inspect" and n["target"]==source["record"]),None)
                        if action is None:continue
                        original=invoke(controlled_reader,"direct","history",action)
                        require(original["status"]=="available" and original["fragment"]["complete"],
                                "Paged Orchard exact original unavailable")
                        value=json.loads(original["fragment"]["content_json"])["value"]
                        decoded=json.loads(value)
                        require(hashlib.sha256(value.encode()).hexdigest()==source["record"]["revision"] and
                                decoded["id"]==source["record"]["key"]["record_id"] and
                                decoded["session_id"]==author and decoded["data"]["statement"]==text,
                                "Paged Orchard original bytes, revision or attribution differ")
                        inspected.add(source["record"]["key"]["record_id"])
                    if not page["view"]["next"]:break
                    paged_input=next(n["input"] for n in page["view"]["navigation"] if n["purpose"]=="continue")
                require(len(paged)>1,"Authoritative Orchard did not paginate")
                require(qualified=={"rollback","inventory"},"Paged Orchard omitted scoped guidance")
                require(inspected,"Paged Orchard offered no permitted exact original")
                report["controlled_orchard_pagination"]="PASS"
                readable=[]
                md=invoke(controlled_reader,"direct","history",{**controlled_query,"response_format":"markdown"},
                          controlled_question,capture=readable)
                require(md["view"]["intent"]==intent,"Markdown controlled guidance differs from structured output")
                assert_inert_originals(readable[0], expected)
                host.close();host=None
                host=boot("t05-controlled-restart",{})
                restarted_controlled=invoke(controlled_reader,"direct","history",controlled_query,controlled_question)
                require(restarted_controlled["status"]=="available" and restarted_controlled["view"]["intent"]==intent,
                        "Controlled guidance or original history changed after restart")
                report["controlled_orchard_restart"]="PASS"
                live_selection=restarted_controlled["view"]["selection"]
                live=invoke(controlled_reader,"direct","history",{"operation":"open-report","handle":live_selection})
                require(live["kind"]=="report" and live["format"]=="loom-semantic-history/v1" and
                        live["status"]=="unavailable" and live["basis_status"]=="available" and
                        live["delivery"] is None and live["limitation"]["code"]=="delivery-unavailable" and
                        live["view"] is not None and
                        live["view"]["format"]=="loom-decision-foundation/v1" and
                        live["view"]["intent"]==restarted_controlled["view"]["intent"] and
                        live["view"]["propositions"]==restarted_controlled["view"]["propositions"] and
                        live["view"]["as_of"]==restarted_controlled["view"]["as_of"],
                        "Controlled selection did not retain its live qualified text foundation")
                report["controlled_orchard_positive"]="PASS"
                # Change only the native read rule for this same Session and
                # exact recipient resource. The synthetic owner remains intact.
                resource="loom:evidence:external:controlled-task:read:recipient:"+controlled_reader
                original_rules=agent("direct")["permissions"]
                denied_rules=original_rules+[rule("read",resource,"deny")]
                def set_controlled_rules(rules):
                    request(host,"PATCH",f"/api/session/{controlled_reader}",{"permissions":rules})
                    require(request(host,"GET",f"/api/session/{controlled_reader}").get("permissions")==rules,
                            "Controlled reader Session rules were not applied")
                def require_native_refusal(start):
                    nonce=jobs[controlled_reader]["nonce"]
                    refusals=[e["data"] for e in events(root,after=start) if e["type"]=="controlled-native-refusal"
                              and e["data"].get("sessionID")==controlled_reader and e["data"].get("nonce")==nonce
                              and e["data"].get("resource")==resource]
                    require(bool(refusals) and all(r["tag"] in ("Permission.BlockedError","Permission.CorrectedError")
                            and r["source"]["type"]=="tool" for r in refusals),
                            "No actual native controlled-resource assertion refusal for invocation")
                set_controlled_rules(denied_rules)
                start=event_count(root)
                denied_old=invoke(controlled_reader,"direct","history",
                                  {"operation":"open-report","handle":live_selection})
                require_native_refusal(start)
                require(denied_old["kind"]=="failure" and denied_old["status"]=="invalidated" and "view" not in denied_old,
                        "Native permission loss did not invalidate old controlled selection")
                start=event_count(root)
                denied_fresh=invoke(controlled_reader,"direct","history",controlled_query,controlled_question)
                require_native_refusal(start)
                require(denied_fresh["status"]=="available" and denied_fresh["view"]["intent"] is None,
                        "Native refusal displaced independent history or exposed controlled guidance")
                def comparable_foundation(result):
                    view=result["view"]
                    return {key:value for key,value in view.items()
                            if key not in ("as_of","selection","next","navigation","record_references")}
                require(comparable_foundation(denied_fresh)==comparable_foundation(absent_controlled),
                        "Native refusal differs from absent controlled source for independent history")
                set_controlled_rules(original_rules)
                restored=invoke(controlled_reader,"direct","history",controlled_query,controlled_question)
                require(restored["status"]=="available" and restored["view"]["intent"]==intent,
                        "Restoring native rules alone did not recover original guidance")
                live_selection=restored["view"]["selection"]
                report["controlled_native_permission_recovery"]="PASS"
                # Remove only the rollback source from the synthetic owner's
                # designated reads; inventory remains independently available.
                (root/"controlled-task.json").write_text(json.dumps({**controlled_config,"unavailable":"rollback"}))
                unavailable=invoke(controlled_reader,"direct","history",controlled_query,controlled_question)
                require(unavailable["status"]=="available" and unavailable["view"]["intent"] is not None,
                        "Independent guidance unavailable with rollback source unavailable")
                unavailable_intent=unavailable["view"]["intent"]
                require(unavailable_intent["basis"]==intent["basis"] and unavailable_intent["text"]==request_text,
                        "Source unavailability lost admitted request")
                unavailable_lines=unavailable_intent["qualification"].splitlines()
                require(positive_inventory in unavailable_lines and positive_rollback not in unavailable_lines and
                        [json.loads(line) for line in unavailable_lines if line.startswith("{")]==
                        [event for event in expected if event["portion"]=="inventory"],
                        "Unavailable rollback source leaked authority or displaced inventory")
                old=invoke(controlled_reader,"direct","history",
                           {"operation":"open-report","handle":live_selection})
                require(old["kind"]=="failure" and old["status"]=="invalidated",
                        "Old controlled selection survived source unavailability")
                (root/"controlled-task.json").write_text(json.dumps(controlled_config))
                recovered=invoke(controlled_reader,"direct","history",controlled_query,controlled_question)
                require(recovered["status"]=="available" and recovered["view"]["intent"]==intent,
                        "Fresh selection did not recover the newly designated source")
                live_selection=recovered["view"]["selection"]
                report["controlled_source_recovery"]="PASS"
                # Compare an actually absent rollback stream with a stream the
                # owner has withdrawn and withholds as one whole unit.
                def control_pages(fmt):
                    value={**controlled_query,"limit":1}
                    if fmt=="markdown":value["response_format"]="markdown"
                    pages=[];contents=[];original=None
                    while True:
                        page=invoke(controlled_reader,"direct","history",value,controlled_question,capture=contents)
                        require(page["status"]=="available","Controlled matched page unavailable")
                        pages.append(page)
                        if fmt=="json" and original is None:
                            action=next((n["input"] for n in page["view"]["navigation"]
                                         if n["purpose"]=="inspect" and n["target"]==original_request["record"]),None)
                            if action is not None:
                                original=invoke(controlled_reader,"direct","history",action)
                                require(original["status"]=="available" and original["fragment"]["complete"],
                                        "Controlled permitted original unavailable")
                                data=json.loads(original["fragment"]["content_json"])["value"]
                                require(hashlib.sha256(data.encode()).hexdigest()==original_request["record"]["revision"] and
                                        json.loads(data)["data"]["statement"]==request_text,
                                        "Controlled follow-up differs from exact request")
                        if not page["view"]["next"]:break
                        value=next(n["input"] for n in page["view"]["navigation"] if n["purpose"]=="continue")
                        if fmt=="markdown":value={**value,"response_format":"markdown"}
                    require(len(pages)>1,"Controlled matched result did not paginate")
                    if fmt=="json":require(original is not None,"Controlled exact request offer missing")
                    return pages,contents,original
                def check_mandate_pages(expected_intent, expected_events):
                    structured,_,_=control_pages("json")
                    readable_pages,readable_text,_=control_pages("markdown")
                    require(len(structured)==len(readable_pages),"Mandate contrast page counts differ by format")
                    for page,readable_page,text in zip(structured,readable_pages,readable_text):
                        require(page["view"]["intent"]==expected_intent and
                                readable_page["view"]["intent"]==expected_intent,
                                "Mandate contrast lost exact qualification across continuation or format")
                        assert_inert_originals(text,expected_events)
                check_mandate_pages(intent,expected)
                (root/"controlled-task.json").write_text(json.dumps({**controlled_config,"rollbackControl":"absent"}))
                absent_pages,_,absent_original=control_pages("json")
                absent_md,absent_text,_=control_pages("markdown")
                (root/"controlled-task.json").write_text(json.dumps(controlled_config))
                valid_page=invoke(controlled_reader,"direct","history",{**controlled_query,"limit":1},controlled_question)
                require(valid_page["status"]=="available" and valid_page["view"]["next"],
                        "Controlled pre-withdrawal continuation unavailable")
                stale_continue=next(n["input"] for n in valid_page["view"]["navigation"] if n["purpose"]=="continue")
                (root/"controlled-task.json").write_text(json.dumps({**controlled_config,"rollbackControl":"hidden-withdrawal"}))
                control_start=event_count(root)
                invalid=invoke(controlled_reader,"direct","history",stale_continue)
                require(any(e["type"]=="controlled-rollback-control" and
                            e["data"]=={"state":"withdrawn-and-withheld","version":4}
                            for e in events(root,after=control_start)),
                        "Owner did not hold the withdrawn rollback stream")
                require(invalid["kind"]=="failure" and invalid["status"]=="invalidated" and "view" not in invalid,
                        "Old continuation disclosed a view after hidden withdrawal")
                hidden_pages,_,hidden_original=control_pages("json")
                hidden_md,hidden_text,_=control_pages("markdown")
                import re
                times={p["view"]["as_of"] for p in absent_pages+absent_md+hidden_pages+hidden_md}
                def matched(value):
                    text=json.dumps(value,sort_keys=True,ensure_ascii=False)
                    text=re.sub(r"sk1_[A-Za-z0-9_-]+","<binding>",text)
                    for timestamp in times:
                        text=text.replace(timestamp,"<as_of>")
                        text=text.replace(json.dumps(timestamp.replace("-","\\-").replace(".","\\."))[1:-1],"<as_of>")
                    return text
                require(matched(absent_pages)==matched(hidden_pages),"Hidden withdrawal differs from absent structured pages")
                require(matched(absent_md)==matched(hidden_md) and matched(absent_text)==matched(hidden_text),
                        "Hidden withdrawal differs from absent readable pages")
                require(matched(absent_original)==matched(hidden_original),"Hidden withdrawal changed permitted follow-up")
                require(any(p["view"]["intent"] and positive_inventory in p["view"]["intent"]["qualification"]
                            for p in hidden_pages) and "withdraw-mandate" not in json.dumps(hidden_pages),
                        "Hidden withdrawal displaced sibling or disclosed withdrawal")
                report["controlled_hidden_withdrawal_absent"]="PASS"
                (root/"controlled-task.json").write_text(json.dumps(controlled_config))
                recovered=invoke(controlled_reader,"direct","history",controlled_query,controlled_question)
                live_selection=recovered["view"]["selection"]
                def withdraw_at_final():
                    nonce=jobs[controlled_reader]["nonce"]
                    (root/("withdraw-rollback-"+nonce)).write_text("withdraw")
                    deadline=time.monotonic()+30
                    receipt=None
                    while time.monotonic()<deadline:
                        receipt=next((e for e in events(root) if e["type"]=="controlled-withdrawn" and
                                      e["data"].get("nonce")==nonce),None)
                        if receipt:break
                        time.sleep(.05)
                    require(receipt is not None and receipt["data"]=={"sessionID":controlled_reader,"nonce":nonce,
                            "portion":"rollback","version":4},"Host did not commit controlled withdrawal")
                stale=invoke(controlled_reader,"direct","history",controlled_query,controlled_question,
                             final_action=withdraw_at_final)
                require(stale["kind"]=="failure" and stale["status"]=="invalidated" and "view" not in stale,
                        "Changed controlled authority released the stale view")
                stale_selection=invoke(controlled_reader,"direct","history",
                    {"operation":"open-report","handle":live_selection})
                require(stale_selection["kind"]=="failure" and stale_selection["status"]=="invalidated",
                        "Old controlled selection survived withdrawal")
                fresh=invoke(controlled_reader,"direct","history",controlled_query,controlled_question)
                require(fresh["status"]=="available" and fresh["view"]["intent"] is not None,
                        "Fresh controlled selection unavailable after withdrawal")
                fresh_intent=fresh["view"]["intent"]
                require(fresh_intent["basis"]==original_request["claims"][0]["id"] and fresh_intent["text"]==request_text,
                        "Fresh selection lost the original request")
                lines=fresh_intent["qualification"].splitlines()
                rollback_line=next((line for line in lines if line.startswith("Criterion ") and 'portion "rollback"' in line),None)
                inventory_line=next((line for line in lines if line.startswith("Criterion ") and 'portion "inventory"' in line),None)
                require(rollback_line is not None and "Current disposition is unconfirmed" in rollback_line and
                        "Resolved by" not in rollback_line,"Fresh selection retained withdrawn rollback acceptance")
                require(inventory_line is not None and "Admitted uncovered work remains actionable" in inventory_line,
                        "Withdrawal changed independent inventory guidance")
                withdrawn={"namespace":"t05","task":"orchard","criterion":rollback["claims"][0]["id"],
                           "portion":"rollback","version":4,
                           "event":{"kind":"withdraw-mandate","id":"grant-rollback","version":"1"}}
                fresh_expected=expected[:3]+[withdrawn]+expected[3:]
                require([json.loads(line) for line in lines if line.startswith("{")]==fresh_expected,
                        "Fresh selection lost or changed permitted controlled history")
                fresh_readable=[]
                fresh_md=invoke(controlled_reader,"direct","history",{**controlled_query,"response_format":"markdown"},
                                controlled_question,capture=fresh_readable)
                require(fresh_md["view"]["intent"]==fresh_intent,"Fresh withdrawal differs between Markdown and JSON")
                assert_inert_originals(fresh_readable[0],fresh_expected)
                report["controlled_final_withdrawal"]="PASS"
                # A separate source instance has the same original locations,
                # commitments and act. Only the cited grant's scope differs.
                host.close();host=None
                (root/"controlled-task.json").write_text(json.dumps({**controlled_config,"grantScope":"inventory"}))
                host=boot("t05-inventory-grant",{})
                contrast_expected=json.loads(json.dumps(expected))
                contrast_mandate=contrast_expected[1]["event"]["mandate"]
                contrast_mandate["criterion"]=inventory["claims"][0]["id"]
                contrast_mandate["portion"]="inventory"
                contrast=invoke(controlled_reader,"direct","history",controlled_query,controlled_question)
                require(contrast["status"]=="available" and contrast["view"]["intent"] is not None,
                        "Inventory-scoped grant did not produce controlled guidance")
                contrast_intent=contrast["view"]["intent"]
                require(contrast_intent["basis"]==intent["basis"] and contrast_intent["text"]==intent["text"],
                        "Grant contrast changed the original request")
                contrast_lines=contrast_intent["qualification"].splitlines()
                for portion in ("rollback","inventory"):
                    line=next((line for line in contrast_lines if line.startswith("Criterion ") and
                               ('portion "'+portion+'"') in line),None)
                    require(line is not None and "Admitted uncovered work remains actionable" in line and
                            "Resolved by" not in line and "unconfirmed" not in line,
                            "Wrong-scope grant did not leave "+portion+" actionable")
                require([json.loads(line) for line in contrast_lines if line.startswith("{")]==contrast_expected,
                        "Grant contrast changed the act, event locations, or other originals")
                contrast_readable=[]
                contrast_md=invoke(controlled_reader,"direct","history",{**controlled_query,"response_format":"markdown"},
                                   controlled_question,capture=contrast_readable)
                require(contrast_md["view"]["intent"]==contrast_intent,"Grant contrast differs between Markdown and JSON")
                assert_inert_originals(contrast_readable[0],contrast_expected)
                check_mandate_pages(contrast_intent,contrast_expected)
                report["controlled_mandate_pagination_contrast"]="PASS"
                host.close();host=None
                host=boot("t05-inventory-grant-restart",{})
                contrast_restart=invoke(controlled_reader,"direct","history",controlled_query,controlled_question)
                require(contrast_restart["status"]=="available" and contrast_restart["view"]["intent"]==contrast_intent,
                        "Grant contrast changed after restart")
                report["controlled_mandate_scope_contrast"]="PASS"
                # Each independent source retains the same request, inventory,
                # permissions and actual rollback mandate; only its act history changes.
                for variant in ("wrong-revision","missing-support","unsupported-challenger","conflict","succession"):
                    (root/"controlled-task.json").write_text(json.dumps({**controlled_config,"variant":variant}))
                    result=invoke(controlled_reader,"direct","history",controlled_query,controlled_question)
                    require(result["status"]=="available" and result["view"]["intent"] is not None,
                            variant+" did not release controlled guidance")
                    actual=result["view"]["intent"]
                    require(actual["basis"]==intent["basis"] and actual["text"]==request_text,
                            variant+" changed the request")
                    lines=actual["qualification"].splitlines()
                    rollback_line=next((line for line in lines if line.startswith("Criterion ") and
                                        'portion "rollback"' in line),None)
                    require(positive_inventory in lines and rollback_line is not None,
                            variant+" displaced independent inventory")
                    if variant in ("wrong-revision","missing-support","conflict"):
                        require("Resolved by" not in rollback_line,variant+" incorrectly retired rollback")
                    elif variant=="unsupported-challenger":
                        require(rollback_line==positive_rollback,"Unsupported challenger vetoed eligible acceptance")
                    else:
                        require("Resolved by orchard-owner, accept" in rollback_line and
                                'Predecessors ["accept-rollback","dismiss-rollback"]' in rollback_line,
                                "Scoped successor did not replace the original disposition")
                    originals=json.loads(json.dumps(expected))
                    act=originals[2]["event"]["act"]
                    if variant=="wrong-revision":act["subjectRevision"]="wrong-revision"
                    if variant=="missing-support":act["support"]={"kind":"missing"}
                    if variant in ("unsupported-challenger","conflict","succession"):
                        challenger=json.loads(json.dumps(originals[2]))
                        challenger["version"]=4
                        challenger_act=challenger["event"]["act"]
                        challenger_act.update({"id":"dismiss-rollback","kind":"dismiss","predecessors":[]})
                        if variant=="unsupported-challenger":challenger_act["support"]={"kind":"unsupported"}
                        originals.insert(3,challenger)
                        if variant=="succession":
                            successor=json.loads(json.dumps(originals[2]))
                            successor["version"]=5
                            successor["event"]["act"].update({"id":"settle-rollback",
                                "predecessors":["accept-rollback","dismiss-rollback"]})
                            originals.insert(4,successor)
                    require([json.loads(line) for line in lines if line.startswith("{")]==originals,
                            variant+" changed or omitted authorized original history")
                report["controlled_act_variants"]="PASS"
                (root/"controlled-task.json").unlink()
                # Standalone obligation and subsequent attributed report, both
                # produced through ordinary registered tools in the local store.
                subject={"kind":"described","description":"Orchard release gate"}
                evidence=add(a,"Orchard release gate synthetic check evidence.",{},kind="result")
                obligation=add(a,"Orchard release gate needs a rollback drill.",{
                    "subjects":[subject],
                    "evidence":[{"ref":{"kind":"known","ref":{"kind":"pin","pin":evidence["record"]}},"role":"support","scope":"Synthetic drill only"}],
                    "limitations":["Owner acceptance has not been established."],
                    "next_discriminating_check":"Repeat the rollback drill on the release gate.",
                    "additional":[{"statement":"Orchard release gate also needs an independent restore inventory.",
                                   "subjects":[subject]}]})
                reader=session("direct")
                question="What remains known about the orchard release gate rollback drill?"
                query={"operation":"discover","question":question,"subject":subject}
                found=invoke(reader,"direct","history",query,question)
                require(found["status"]=="available","Standalone obligation discovery unavailable")
                claim_id=obligation["claims"][0]["id"]
                sibling_id=obligation["claims"][1]["id"]
                require(claim_id["record"]==sibling_id["record"]==obligation["record"]["key"] and
                        claim_id["revision"]==sibling_id["revision"]==obligation["record"]["revision"] and
                        claim_id["slot"]!=sibling_id["slot"],"Criteria do not identify distinct slots at the exact source revision")
                require(any(p["id"]==claim_id for p in found["view"]["propositions"]),"Standalone obligation missing")
                require(any(r["target"]["kind"]=="claim" and r["target"]["claim"]==claim_id
                            for r in found["view"]["record_references"]),"Missing consumer claim offer")
                # Compare the same bounded question under the same report-author
                # denial before and after the report exists.
                deny="loom:evidence:inspect:session:"+b+":view:engineering-history"
                request(host,"PATCH",f"/api/session/{reader}",{
                    "permissions":agent("direct")["permissions"]+[rule("read",deny,"deny")]})
                def matched_pages(consumer,fmt):
                    value={**query,"limit":1}
                    if fmt=="markdown":value["response_format"]="markdown"
                    pages=[];contents=[];original=None
                    while True:
                        page=invoke(consumer,"direct","history",value,question,capture=contents)
                        require(page["status"]=="available","Matched page unavailable")
                        pages.append(page)
                        if fmt=="json" and original is None:
                            action=next((n["input"] for n in page["view"]["navigation"]
                                         if n["purpose"]=="inspect" and n["target"]==obligation["record"]),None)
                            if action is not None:
                                original=invoke(consumer,"direct","history",action)
                                require(original["status"]=="available" and original["fragment"]["complete"],
                                        "Matched arm follow-up unavailable")
                        if not page["view"]["next"]:break
                        value=next(n["input"] for n in page["view"]["navigation"] if n["purpose"]=="continue")
                        if fmt=="markdown":value={**value,"response_format":"markdown"}
                    require(len(pages)>1,"Matched control did not paginate")
                    if fmt=="json":require(original is not None,"Matched arm obligation inspect offer missing")
                    return pages,contents,original
                absent_json,unused,baseline_original=matched_pages(reader,"json")
                absent_md,absent_text,unused_original=matched_pages(reader,"markdown")
                request(host,"PATCH",f"/api/session/{reader}",{"permissions":agent("direct")["permissions"]})
                # The reporting author uses its own discovery-returned offer.
                author_found=invoke(b,"reader","history",query,question)
                author_ref=next(r["reference"] for r in author_found["view"]["record_references"]
                                if r["target"]["kind"]=="claim" and r["target"]["claim"]==claim_id)
                reported=add(b,"A scoped report says the orchard rollback drill was resolved.",{
                    "relations":[{"kind":"addresses","target":author_ref,"scope":"Synthetic drill only",
                                  "qualification":"Reported resolution on this scope."}],
                    "checks":[{"proposition":"Orchard rollback drill","subject":subject,"result":"pass",
                               "coverage":"Synthetic drill only"}]},kind="result")
                contrary=add(b,"A later scoped orchard rollback drill check failed.",{
                    "relations":[{"kind":"assesses","target":{"kind":"claim","claim":claim_id},
                                  "scope":"Later synthetic drill only","qualification":"Contrary scoped check."}],
                    "checks":[{"proposition":"Orchard rollback drill","subject":subject,"result":"fail",
                               "coverage":"Later synthetic drill only"}]},kind="assessment",verdict="fail")
                report_dependent=add(c,"Orchard rollback drill report-dependent interpretation.",{
                    "subjects":[subject],
                    "evidence":[{"ref":{"kind":"known","ref":{"kind":"pin","pin":reported["record"]}},"role":"support"}]})
                fresh=invoke(reader,"direct","history",query,question)
                def assert_scoped_positions(first,consumer):
                    pages=[];current=first
                    while True:
                        require(current["status"]=="available","Scoped continuity page unavailable")
                        pages.append(current)
                        if not current["view"]["next"]:break
                        current=invoke(consumer,"direct","history",next(n["input"] for n in current["view"]["navigation"] if n["purpose"]=="continue"))
                    props=[p for page in pages for p in page["view"]["propositions"]]
                    target=next(p for p in props if p["id"]==claim_id)
                    sibling=next(p for p in props if p["id"]==sibling_id)
                    for source,scope in ((reported,"Synthetic drill only"),(contrary,"Later synthetic drill only")):
                        require(any(pos["basis"]==source["claims"][0]["id"] and pos["scope"]==scope and
                                    pos["stance"]=="unresolved" and "owner retirement is not confirmed" in pos["qualification"]
                                    for pos in target["positions"]),"Exact target lost scoped attributed report")
                        require(not any(pos["basis"]==source["claims"][0]["id"] for pos in sibling["positions"]),
                                "Same-source sibling inherited another claim's report")
                    require("Contrary scoped check." not in json.dumps(sibling) and
                            "Reported resolution on this scope." not in json.dumps(sibling),
                            "Same-source sibling inherited another claim's qualification")
                    late=next(p for p in props if p["id"]==contrary["claims"][0]["id"])
                    require(any(r["to"].get("claim")==claim_id for r in late["relations"]) and
                            any(c["result"]=="fail" and c["coverage"]=="Later synthetic drill only" for c in late["checks"]),
                            "Late contrary check lost exact target or scope")
                assert_scoped_positions(fresh,reader)
                proposition=next(p for p in fresh["view"]["propositions"] if p["id"]==claim_id)
                require(any(p["basis"]==reported["claims"][0]["id"] and p["stance"]=="unresolved" and
                            "owner retirement is not confirmed" in p["qualification"] for p in proposition["positions"]),
                        "Attributed report was promoted to owner confirmation")
                readable=invoke(reader,"direct","history",{**query,"response_format":"markdown"},question,
                                readable_contains="owner retirement is not confirmed")
                require(any(p["id"]==claim_id and any(pos["basis"]==reported["claims"][0]["id"] and
                            "owner retirement is not confirmed" in pos["qualification"] for pos in p["positions"])
                            for p in readable["view"]["propositions"]),"Markdown appendix lost report qualification")
                for source,author,text in (
                    (obligation,a,"Orchard release gate needs a rollback drill."),
                    (evidence,a,"Orchard release gate synthetic check evidence."),
                    (reported,b,"A scoped report says the orchard rollback drill was resolved.")):
                    action=next(n["input"] for n in fresh["view"]["navigation"]
                                if n["purpose"]=="inspect" and n["target"]==source["record"])
                    original=invoke(reader,"direct","history",action)
                    require(original["status"]=="available" and original["fragment"]["complete"],"Exact local original unavailable")
                    value=json.loads(original["fragment"]["content_json"])["value"]
                    decoded=json.loads(value)
                    require(hashlib.sha256(value.encode()).hexdigest()==source["record"]["revision"] and
                            decoded["id"]==source["record"]["key"]["record_id"] and decoded["session_id"]==author and
                            decoded["data"]["statement"]==text,"Wrong exact local original or attribution")
                report["reported_continuity_slice"]="PASS"
                # Interrupt a fresh consumer before delivery, then restart the
                # host and ask again without carrying a selection or origin ID.
                interrupted=session("direct")
                def interrupt_reported_consumer():
                    require(request(host,"POST",f"/api/session/{interrupted}/interrupt?resume=false")=={"interrupted":True},
                            "Native stop did not interrupt reported-continuity consumer")
                invoke(interrupted,"direct","history",query,question,final_action=interrupt_reported_consumer,cancelled=True)
                host.close();host=None
                host=boot("t05-reported-restart",{})
                restarted=session("direct")
                recovered=invoke(restarted,"direct","history",query,question)
                require(recovered["status"]=="available","Reported continuity unavailable after restart")
                assert_scoped_positions(recovered,restarted)
                recovered_obligation=next(p for p in recovered["view"]["propositions"] if p["id"]==claim_id)
                require(any(p["basis"]==reported["claims"][0]["id"] and p["stance"]=="unresolved" and
                            "owner retirement is not confirmed" in p["qualification"] for p in recovered_obligation["positions"]),
                        "Fresh recovery lost attributed report or its owner qualification")
                report["reported_continuity_restart"]="PASS"
                require(any(p["id"]==report_dependent["claims"][0]["id"] for p in recovered["view"]["propositions"]),
                        "Report-dependent interpretation not visible before revocation")
                selection=recovered["view"]["selection"]
                require(selection is not None,"Missing report-bearing bound selection")
                report_action=next(n["input"] for n in recovered["view"]["navigation"]
                                   if n["purpose"]=="inspect" and n["target"]==reported["record"])
                def revoke_report_author():
                    deny="loom:evidence:inspect:session:"+b+":view:engineering-history"
                    request(host,"PATCH",f"/api/session/{restarted}",{
                        "permissions":agent("direct")["permissions"]+[rule("read",deny,"deny")]})
                revoked=invoke(restarted,"direct","history",{"operation":"open-report","handle":selection},
                               final_action=revoke_report_author)
                require(revoked["kind"]=="failure" and revoked["status"]=="invalidated" and "view" not in revoked,
                        "Report revocation released the old bound view")
                denied_report=invoke(restarted,"direct","history",report_action)
                require(denied_report["kind"]=="failure" and denied_report["status"]=="invalidated",
                        "Report original remained accessible after author denial")
                after=invoke(restarted,"direct","history",query,question)
                require(after["status"]=="available","Independent obligation unavailable after report revocation")
                pages=[]
                while True:
                    pages.append(after)
                    if not after["view"]["next"]:break
                    after=invoke(restarted,"direct","history",next(n["input"] for n in after["view"]["navigation"] if n["purpose"]=="continue"))
                    require(after["status"]=="available","Post-revocation continuation unavailable")
                content=json.dumps(pages,ensure_ascii=False)
                require(any(p["id"]==claim_id for page in pages for p in page["view"]["propositions"]),
                        "Independent obligation missing after report revocation")
                require("A scoped report says the orchard rollback drill was resolved." not in content and
                        "Orchard rollback drill report-dependent interpretation." not in content and
                        "Reported resolution on this scope." not in content and
                        json.dumps(reported["claims"][0]["id"],sort_keys=True) not in json.dumps(pages,sort_keys=True),
                        "Report or report-dependent material survived revocation")
                report["reported_continuity_revocation"]="PASS"
                hidden_json,unused,hidden_original=matched_pages(restarted,"json")
                hidden_md,hidden_text,unused_original=matched_pages(restarted,"markdown")
                import re
                as_of={p["view"]["as_of"] for p in absent_json+hidden_json+absent_md+hidden_md}
                def normalized(value):
                    text=json.dumps(value,sort_keys=True,ensure_ascii=False)
                    text=re.sub(r"sk1_[A-Za-z0-9_-]+","<binding>",text)
                    for timestamp in as_of:
                        text=text.replace(timestamp,"<as_of>")
                        markdown_timestamp=timestamp.replace("-","\\-").replace(".","\\.")
                        text=text.replace(json.dumps(markdown_timestamp)[1:-1],"<as_of>")
                    return text
                require(normalized(absent_json)==normalized(hidden_json),"Hidden versus absent structured pages differ")
                require(normalized(absent_md)==normalized(hidden_md) and normalized(absent_text)==normalized(hidden_text),
                        "Hidden versus absent readable pages differ")
                require(normalized(baseline_original)==normalized(hidden_original),"Permitted follow-ups differ")
                report["reported_hidden_absent"]="PASS"
                # Reset only the process registry; retained store data remains.
                host.close();host=None
                host=boot("t05-existing",{})
                a,b,c,noise=[session("reader") for _ in range(4)]
                # Capture a real native tool observation before semantic
                # production. Read it through the existing ordinary query.
                (project/".loom.yaml").write_text("agents: {}\ninstructions: {enabled: false}\nledger: {capture: automatic}\n")
                invoke(a,"reader","record",{"operation":"query","session_only":True})
                (project/".loom.yaml").write_text("agents: {}\ninstructions: {enabled: false}\nledger: {capture: off}\n")
                observations=invoke(a,"reader","record",{"operation":"query","session_only":True,"record_kinds":["observation"]})
                observation=next(x for x in observations["items"] if x["kind"]=="observation" and x["data"].get("phase")!="agent-context-snapshot")
                (root/"observation.json").write_text(json.dumps({"sessionID":a,"id":observation["id"]}))
                support=add(a,"Isolated trace sample: "+"🚲 x "*2600,{},kind="result")
                observed={"kind":"known","ref":{"kind":"pin","pin":support["record"]}}
                diagnosis=add(a,"Watcher teardown could explain icon loss.",{"subjects":[{"kind":"described","description":"Watcher teardown"}],
                    "evidence":[{"ref":observed,"role":"support","stage":"cited","scope":"Isolated reproduction only"}],
                    "open_questions":["Does the installed subscription close before icon loss?"],
                    "next_discriminating_check":"Trace the installed subscription lifecycle."},evidence_ids=[observation["id"]])
                claim={"kind":"claim","claim":diagnosis["claims"][0]["id"]}
                contrary=add(b,"Contrary reproduction leaves the subscription active.",{"relations":[{"kind":"challenges","target":claim,"scope":"Isolated reproduction only"}]})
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
                    require(not any(p["id"].get("record",{}).get("record_id")==observation["id"] or p["id"].get("key",{}).get("record_id")==observation["id"] for p in props),"Supporting observation became a ranked root")
                    obs_action=next(n for n in view["navigation"] if n["purpose"]=="inspect" and n["target"]["key"]["record_id"]==observation["id"])
                    obs_original=invoke(sid,role,"history",obs_action["input"])
                    require(obs_original["status"]=="available" and obs_original["fragment"]["complete"],"Named supporting observation inspection unavailable")
                    obs_bytes=json.loads(obs_original["fragment"]["content_json"])["value"]
                    require(json.loads(obs_bytes)["data"]==observation["data"] and hashlib.sha256(obs_bytes.encode()).hexdigest()==obs_action["target"]["revision"],"Exact observation differs from actual ordinary query")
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
                independent=add(c,"Watcher teardown: separate C observation remains unresolved.",{})
                dependent=add(c,"Watcher teardown: B-dependent interpretation must not leak.",{"evidence":[{"ref":{"kind":"known","ref":{"kind":"pin","pin":contrary["record"]}},"role":"support"}]})
                add(c,"zebrafish independently scoped exclusion",{"applicability":[{"subject":{"kind":"described","description":"zebrafish"},"standing":"does-not-apply"}]})
                hidden=add(b,"quokka inaccessible-only confidential marker",{"limitations":["B only"]})
                revoke_sid=session("direct")
                visible=invoke(revoke_sid,"direct","history",{"operation":"discover","question":"quokka","limit":1})
                require(visible["view"] is not None and "quokka inaccessible-only confidential marker" in json.dumps(visible),
                        "Inaccessible-only control was not visible before revocation")
                before=invoke(revoke_sid,"direct","history",{"operation":"discover","question":QUESTION,"limit":8})
                require(before["status"]=="available" and before["view"]["selection"],"Missing original selection for revocation")
                before_page=before
                before_props=[]
                while True:
                    before_props.extend(before_page["view"]["propositions"])
                    if not before_page["view"]["next"]:break
                    before_page=invoke(revoke_sid,"direct","history",next(n["input"] for n in before_page["view"]["navigation"] if n["purpose"]=="continue"))
                    require(before_page["status"]=="available","Pre-revocation continuation unavailable")
                require(any(p["id"]==dependent["claims"][0]["id"] and "B-dependent interpretation" in p["text"] for p in before_props),
                        "B-dependent interpretation was not visible before revocation")
                deny="loom:evidence:inspect:session:"+b+":view:engineering-history"
                def revoke_b():
                    rules=agent("direct")["permissions"]+[rule("read",deny,"deny")]
                    request(host,"PATCH",f"/api/session/{revoke_sid}",{"permissions":rules})
                revoked=invoke(revoke_sid,"direct","history",{"operation":"open-report","handle":before_page["view"]["selection"]},final_action=revoke_b)
                require(revoked["kind"]=="failure" and revoked["status"]=="invalidated" and "view" not in revoked,"Final revocation released previous page")
                fresh=invoke(revoke_sid,"direct","history",{"operation":"discover","question":QUESTION,"limit":8})
                require(fresh["status"]=="available","Fresh independent A/C recovery unavailable")
                words=json.dumps(fresh,ensure_ascii=False)
                fresh_page=fresh
                while fresh_page["view"]["next"]:
                    fresh_page=invoke(revoke_sid,"direct","history",next(n["input"] for n in fresh_page["view"]["navigation"] if n["purpose"]=="continue"))
                    require(fresh_page["status"]=="available","Fresh recovery continuation unavailable")
                    words+=json.dumps(fresh_page,ensure_ascii=False)
                require("Watcher teardown could" in words and "separate C observation" in words and "B-dependent interpretation" not in words and "Contrary reproduction" not in words,"Fresh query leaked B-dependent material or lost independent A/C")
                survivor=invoke(revoke_sid,"direct","history",{"operation":"discover","question":"zebrafish"})
                require(survivor["status"]=="insufficient" and survivor["view"] is not None and
                        "zebrafish independently scoped exclusion" in json.dumps(survivor) and
                        "does-not-apply" in json.dumps(survivor),"Independent exclusion did not survive as insufficient")
                require(b not in json.dumps(survivor) and contrary["record"]["key"]["record_id"] not in json.dumps(survivor),"Insufficient recovery disclosed denied source")
                empty=invoke(revoke_sid,"direct","history",{"operation":"discover","question":"cobalt xylophone unmatched","limit":1})
                inaccessible=invoke(revoke_sid,"direct","history",{"operation":"discover","question":"quokka","limit":1})
                require(empty["status"]=="insufficient" and empty["view"] is None and
                        inaccessible["status"]=="insufficient" and inaccessible["view"] is None,
                        "Empty and inaccessible-only queries differed under equal limits")
                require(b not in json.dumps(inaccessible) and hidden["record"]["key"]["record_id"] not in json.dumps(inaccessible) and
                        "confidential" not in json.dumps(inaccessible),"Inaccessible-only query disclosed denied source")
                # The journey above must remain in one process: its selected
                # view is revoked and recovered before any restart. Independent
                # comparison and interruption controls use a fresh host so their
                # retained offers do not consume the journey's binding capacity.
                host.close();host=None
                host=boot("t05-independent",{})
                # Same retained knowledge through an independently authorized
                # comparison and immutable pagination; compare side membership
                # is explicit, not inferred from a record title.
                sid=session("direct")
                compare={"operation":"compare","question":QUESTION,"left":{"kind":"known","ref":{"kind":"pin","pin":diagnosis["record"]}},"right":{"kind":"known","ref":{"kind":"pin","pin":contrary["record"]}},"limit":1}
                first=invoke(sid,"direct","history",compare)
                require(first["status"]=="available" and first["comparison"] and first["view"]["next"],"Scoped comparison did not page")
                left,right=set(),set()
                page=first
                while True:
                    ids={json.dumps(p["id"],sort_keys=True) for p in page["view"]["propositions"]}
                    membership=page["comparison"]
                    l={json.dumps(p,sort_keys=True) for p in membership["left_propositions"]}
                    r={json.dumps(p,sort_keys=True) for p in membership["right_propositions"]}
                    require(l<=ids and r<=ids,"Comparison membership is not page-bound")
                    left.update(l);right.update(r)
                    if not page["view"]["next"]:break
                    action=next(n["input"] for n in page["view"]["navigation"] if n["purpose"]=="continue")
                    following=invoke(sid,"direct","history",action)
                    replay=invoke(sid,"direct","history",{**action,"response_format":"markdown"})
                    require(following["status"]=="available" and following["comparison"]==replay["comparison"] and following["view"]["propositions"]==replay["view"]["propositions"] and following["view"]["as_of"]==replay["view"]["as_of"],"Pinned comparison continuation changed between JSON and Markdown")
                    page=following
                require(json.dumps(diagnosis["claims"][0]["id"],sort_keys=True) in left and json.dumps(contrary["claims"][0]["id"],sort_keys=True) in right,"Exact sides lost across continuation")
                report_view=invoke(sid,"direct","history",{"operation":"open-report","handle":page["view"]["selection"]})
                require(report_view["kind"]=="report" and report_view["status"]=="unavailable" and report_view["delivery"] is None and report_view["view"]["propositions"]==page["view"]["propositions"],"Unqualified report did not preserve exact eligible text view")
                missing={**diagnosis["record"],"key":{**diagnosis["record"]["key"],"record_id":"missing-fixture-original"}}
                unavailable=invoke(sid,"direct","history",{"operation":"inspect","ref":{"kind":"pin","pin":missing},"representation":"ledger-original"})
                require(unavailable["kind"]=="failure" and unavailable["status"]=="unavailable","Missing original was not safely unavailable")
                insufficient=invoke(sid,"direct","history",{"operation":"discover","question":"xylophone quasiparticle zeptosecond"})
                require(insufficient["kind"]=="foundation" and insufficient["status"]=="insufficient","Missing judgment was conflated with denied scope")
                foreign=invoke(sid,"direct","history",{"operation":"expand","handle":first["view"]["selection"]})
                require(foreign["kind"]=="failure" and foreign["status"]=="invalidated","Wrong-purpose page token resolved")
                cancel_sid=session("direct")
                def interrupt_consumer():
                    require(request(host,"POST",f"/api/session/{cancel_sid}/interrupt?resume=false")=={"interrupted":True},"Native stop did not interrupt the active consumer")
                invoke(cancel_sid,"direct","history",{"operation":"discover","question":QUESTION},final_action=interrupt_consumer,cancelled=True)
                # M01: a separate realistic material group with competing
                # vocabulary, an older failed B check, a partial correction
                # and a later A-only pass. Exact underlying subject pins are
                # not inferred from the author/record titles.
                va=add(a,"Exact retained subject A: release 811.",{},kind="result")
                vb=add(b,"Exact retained subject B: release 812.",{},kind="result")
                def exact_subject(v):
                    return {"kind":"source","ref":{"kind":"known","ref":{"kind":"pin","pin":v["record"]}}}
                anchor=add(a,"Manifest handoff race may cause duplicate publication.",{
                    "subjects":[{"kind":"described","description":"Manifest handoff race during rotation"}],
                    "limitations":["Installed causation remains unestablished."],
                    "open_questions":["Does the original failure persist on B?"],
                    "next_discriminating_check":"Exercise the installed B handoff."})
                anchor_claim={"kind":"claim","claim":anchor["claims"][0]["id"]}
                old=add(b,"Earlier retry left two publishers active.",{
                    "relations":[{"kind":"assesses","target":anchor_claim,"scope":"B installed retry only"}],
                    "checks":[{"proposition":"Single publisher after retry","subject":exact_subject(vb),"result":"fail",
                               "method":"Earlier installed retry","coverage":"B installed retry only"}]},kind="assessment",verdict="fail")
                fixed=add(c,"Serialize just the first state transition.",{
                    "subjects":[exact_subject(vb)],
                    "relations":[{"kind":"addresses","target":anchor_claim,"scope":"B partial correction; retry still unverified"}],
                    "limitations":["The older failure has not been retested."]})
                passed=add(a,"Later isolated retry retained one publisher.",{
                    "relations":[{"kind":"assesses","target":anchor_claim,"scope":"A isolated retry only"}],
                    "checks":[{"proposition":"Single publisher after retry","subject":exact_subject(va),"result":"pass",
                               "method":"Isolated retry","coverage":"A isolated retry only"}]},kind="assessment",verdict="pass")
                distractor=add(noise,"Manifest handoff race during rotation duplicate publication.",{
                    "subjects":[{"kind":"described","description":"Unrelated fixture with similar terminology"}],
                    "limitations":["No relationship to the installed publisher incident."]})
                q="What do we know about manifest handoff race during rotation?"
                # Reuse the independently authorized comparison recipient.
                # Earlier pages and acknowledgements occupy a bounded process registry;
                # a new recipient cannot evict any of them. Start a fresh discovery,
                # not a continuation or a reuse of earlier authorization.
                reader2=sid
                recovered=invoke(reader2,"direct","history",{"operation":"discover","question":q,"limit":4},q)
                wanted=[x["claims"][0]["id"] for x in (anchor,old,fixed,passed)]
                seen=[]
                require(recovered["status"]=="available" and recovered["view"]["propositions"][0]["id"]==wanted[0],"Material group lost to lexical competition")
                first_prop=recovered["view"]["propositions"][0]
                require(first_prop["next_discriminating_check"]=="Exercise the installed B handoff." and
                        any(p["basis"]==wanted[1] and p["scope"]=="B installed retry only" and "fail" in p["qualification"] for p in first_prop["positions"]) and
                        any(p["basis"]==wanted[2] and "partial correction" in p["scope"] for p in first_prop["positions"]),
                        "Older failure/correction not preserved in material positions")
                while True:
                    for p in recovered["view"]["propositions"]:
                        if p["id"]==distractor["claims"][0]["id"]:
                            require(all(x["id"] in wanted for x in seen) and len(seen)==4,"Lexical distractor displaced material evidence")
                        elif p["id"] in wanted:seen.append(p)
                    if len(seen)==4:break
                    require(recovered["view"]["next"],"Material group lost on constrained page")
                    recovered=invoke(reader2,"direct","history",next(n["input"] for n in recovered["view"]["navigation"] if n["purpose"]=="continue"))
                require([p["id"] for p in seen]==wanted,"Material group not recovered in anchored chronological order")
                old_check=seen[1]["checks"][0];new_check=seen[3]["checks"][0]
                require(old_check["result"]=="fail" and old_check["coverage"]=="B installed retry only" and old_check["subject"]["ref"]["pin"]==vb["record"] and
                        new_check["result"]=="pass" and new_check["coverage"]=="A isolated retry only" and new_check["subject"]["ref"]["pin"]==va["record"],
                        "Actual A/B verification scopes were merged")
                # An empty authored enrichment is not adequate judgment.
                empty_judgment=add(noise,"Isolated zeptosecond judgment marker.",{})
                empty_result=invoke(reader2,"direct","history",{"operation":"discover","question":"zeptosecond judgment marker"})
                require(empty_result["status"]=="insufficient" and empty_result["view"] and
                        any(g["kind"]=="judgment-not-established" for g in empty_result["view"]["gaps"]),"Bare enrichment promoted to adequate judgment")
                # Compare the exact engineering subject revisions, not the
                # diagnostic/contrary record IDs. Every page has explicit side
                # membership; the A pass must never be counted as B evidence.
                compared=invoke(reader2,"direct","history",{"operation":"compare","question":q,
                    "left":{"kind":"known","ref":{"kind":"pin","pin":va["record"]}},
                    "right":{"kind":"known","ref":{"kind":"pin","pin":vb["record"]}},"limit":3})
                side_a=[];side_b=[]
                for _ in range(10):
                    require(compared["status"]=="available","Exact revision comparison unavailable")
                    side_a.extend(compared["comparison"]["left_propositions"]);side_b.extend(compared["comparison"]["right_propositions"])
                    if not compared["view"]["next"]:break
                    compared=invoke(reader2,"direct","history",next(n["input"] for n in compared["view"]["navigation"] if n["purpose"]=="continue"))
                require(wanted[3] in side_a and wanted[3] not in side_b and wanted[1] in side_b and wanted[1] not in side_a and wanted[2] in side_b,
                        "Exact comparison conflated A and B verification membership")
                report["status"]="CONTROLLED INSTALLED LOCAL JOURNEY PASS"
            finally:
                if host:host.close();host=None
                if not (args.t06_github or args.t07_document or args.t07_continuity) and (root/"audit.ndjson").exists():shutil.copyfile(root/"audit.ndjson",output/"audit.ndjson")
    finally:
        (output/"report.json").write_text(json.dumps(report,indent=2))
        if public_path:
            journey = "T06" if args.t06_github else "T07" if args.t07_document else "T07.1"
            public_path.write_text(json.dumps(public_report(
                report, journey, sys.exc_info()[0] is not None, stage, missing_prerequisite
            ),indent=2))
def reconstruct_t06_original(first,history,document=False):
    """Independent reconstruction oracle. Keep owner bytes in process only."""
    def u16(s):return len(s.encode("utf-16-le"))//2
    def sha(s):return hashlib.sha256(s.encode("utf-8")).hexdigest()
    def canonical_json(v):return json.dumps(v,ensure_ascii=False,separators=(",",":"),sort_keys=True,allow_nan=False)
    initial=first["fragment"]
    representation=first["representation"]
    total,byte_total=initial["total_characters"],initial["total_utf8_bytes"]
    digest=initial["content_json_sha256"]
    require(0<total<=1048576 and 0<byte_total<=1048576,"Actual source exceeds selected reconstruction bound")
    pieces=[];offset=0;part=first
    for _ in range(256):
        require(part["status"]=="available" and part["representation"]==representation,"Fragment changed representation")
        frag=part["fragment"];piece=frag["content_json"]
        require(frag["encoding"]=="canonical-json" and frag["offset_unit"]=="utf16" and frag["from"]==offset and
                frag["total_characters"]==total and frag["total_utf8_bytes"]==byte_total and frag["content_json_sha256"]==digest,
                "Fragment identity, bounds or digest changed")
        require(0<u16(piece)<=8192 and frag["to"]==offset+u16(piece) and frag["to"]<=total and
                frag["complete"]==(offset==0 and frag["to"]==total),"Fragment interval does not cover the returned UTF-16 code units")
        pieces.append(piece);offset=frag["to"]
        next_actions=[n["input"] for n in part["navigation"] if n["purpose"]=="continue"]
        if offset==total:
            require(not next_actions,"Unexpected continuation after final fragment");break
        require(len(next_actions)==1,"Missing or duplicate exact fragment continuation")
        part=history(next_actions[0])
    require(offset==total and len(pieces)>1,"Complete multi-fragment actual original was not recovered")
    stream="".join(pieces)
    require(u16(stream)==total and len(stream.encode("utf-8"))==byte_total and sha(stream)==digest,"Reconstructed actual stream digest/length mismatch")
    content=json.loads(stream)
    require(set(content)=={"encoding","value"} and content["encoding"]=="owner-fields" and canonical_json(content)==stream,
            "Reconstructed owner stream is not the exact canonical mapping")
    owner=content["value"]
    require(sha(canonical_json(owner))==representation["representation_sha256"],"Reconstructed owner representation digest mismatch")
    if document:
        original=owner["original"];key=representation["pin"]["key"]
        data=original["content"].encode("utf-8")
        require(original["encoding"]=="utf8" and original["path"]==key["path"] and original["commit_sha"]==key["commit"] and original["blob_sha"]==key["blob"],
                "Reconstructed actual committed document identity differs")
        require(hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()==key["blob"] and
                hashlib.sha256(data).hexdigest()==original["content_sha256"] and len(data)==original["byte_length"],"Git object hash or byte digest mismatch")
        return {"status":"PASS","fragments":len(pieces),"utf8_bytes":byte_total,"stream_sha256":digest,
                "representation_sha256":representation["representation_sha256"],"blob_sha256":original["content_sha256"]}
    require(owner["original"]["job"]["job_id"]==representation["pin"]["key"]["job"],"Reconstructed owner job differs from selected pin")
    log=owner["original"]["log"]
    require(sha(log["content"])==log["content_sha256"] and len(log["content"].encode("utf-8"))==log["byte_length"],"Reconstructed owner log byte digest mismatch")
    return {"status":"PASS","fragments":len(pieces),"utf16_code_units":total,"utf8_bytes":byte_total,
            "stream_sha256":digest,"representation_sha256":representation["representation_sha256"],"log_sha256":log["content_sha256"]}

def run_t06_github(root,report,sid,add,invoke,restart):
    """Actual installed Loom + OpenCode + gh + current public GitHub owner.

    Expected identifiers are independent observations of completed CI runs,
    never injected ledger rows or a prelinked association. Raw source content
    is deliberately confined to the ephemeral controlled local profile.
    """
    repo="bateau84/loom"; repo_id=1378151150
    head="db4bb9331666edf7a9b75969a6ac04bd4160177c"
    pr_head="31e0ad1502a33c79d8960403fd2f6e3e7cd304de"
    checkout="63591037311792fec98ffd16ba9f6853d43835ca"
    base="https://github.com/"+repo
    def known(locator): return {"kind":"known","ref":{"kind":"github","locator":locator}}
    def history(value): return invoke(sid,"reader","history",value)
    question="What does the retained quorum restore assessment say?"
    subject=known(base+"/commit/"+head)
    record=add(sid,"Quorum restore assessment, reported judgment only.",
               {"subjects":[{"kind":"source","ref":subject}],"limitations":["No proposition verification established."]},
               kind="assessment",verdict="inconclusive")
    restart()
    discovered=history({"operation":"discover","question":question,"limit":1})
    require(discovered["status"]=="available","Actual registered owner discovery unavailable")
    propositions=discovered["view"]["propositions"]
    require(any(p["id"]==record["claims"][0]["id"] for p in propositions),"Persisted ordinary assessment missing")
    relations=[r for p in propositions for r in p["relations"] if r["kind"]=="workflow-head"]
    tuples={(r["from"]["pin"]["key"]["kind"],r["from"]["pin"]["key"]["attempt"],r["from"]["pin"]["key"].get("job")) for r in relations}
    require(("ci-job",1,144422090856) in tuples and ("ci-job",2,144423153854) in tuples and ("ci-attempt",3,None) in tuples,
            "Actual owner did not preserve older failed attempts and rerun")
    require(all(r["to"]["key"]=={"kind":"git-commit","repo":{"host":"github.com","repository_id":repo_id},"commit":head} for r in relations),
            "Wrong actual workflow-head relation")
    known_subject=history({"operation":"discover","question":"Different wording, exact historical revision","subject":subject,"limit":1})
    require(known_subject["status"]=="available" and known_subject["view"]["subject"]["ref"]["pin"]["key"]["commit"]==head and
            any(p["id"]==record["claims"][0]["id"] for p in known_subject["view"]["propositions"]),"Independent installed known-subject discovery unavailable")
    fresh=next(n["input"] for n in known_subject["view"]["navigation"] if n["purpose"]=="reselect")
    require(fresh["subject"]["ref"]["pin"]["key"]["commit"]==head,"Installed fresh recovery lost exact subject")
    fresh_subject=history(fresh)
    require(fresh_subject["status"]=="available" and fresh_subject["view"]["subject"]==known_subject["view"]["subject"],
            "Installed subject-preserving fresh selection failed")
    report["known_subject_recovery"]={"status":"PASS","commit":head}
    action=next(n for n in discovered["view"]["navigation"] if n["purpose"]=="inspect" and n["target"]["key"].get("job")==144423153854)
    page_reference=next(r["reference"] for r in discovered["view"]["record_references"] if r["target"].get("pin",{}).get("key",{}).get("job")==144422090856)
    before_combined=event_count(root)
    combined=add(sid,"Independently cited historical CI and separate revision",{"evidence":[
        {"ref":page_reference,"role":"citation"},{"ref":known(base+"/commit/"+pr_head),"role":"citation"}]},kind="result")
    combined_events=events(root,after=before_combined)
    combined_decisions=[e for e in combined_events if e["type"]=="combined-write" and e["data"]["sessionID"]==sid]
    require(len(combined_decisions)==1 and combined_decisions[0]["data"]["writeSources"]==2,"Missing actual combined page-bound write decision")
    finals=[e for e in combined_events if e["type"]=="assertion" and e["data"]["sessionID"]==sid and e["data"]["metadata"].get("view_sha256")]
    require(len(finals)==1 and any(pr_head in r for r in finals[0]["data"]["resources"]) and any("47153775923" in r for r in finals[0]["data"]["resources"]),
            "Actual combined write final resource union incomplete")
    original=history(action["input"])
    require(original["status"]=="available" and original["representation"]["pin"]==action["target"],"Returned actual CI inspection failed")
    require(original["fragment"]["from"]==0 and not original["fragment"]["complete"],"Expected bounded actual CI stream")
    next_action=next(n["input"] for n in original["navigation"] if n["purpose"]=="continue")
    second=history(next_action)
    require(second["status"]=="available" and second["fragment"]["from"]==original["fragment"]["to"] and
            second["fragment"]["content_json_sha256"]==original["fragment"]["content_json_sha256"],"Actual exact stream continuation changed")
    inverse=next(n["input"] for n in original["navigation"] if n["purpose"]=="expand")
    related=history(inverse)
    require(related["status"]=="available" and any(p["id"]==record["claims"][0]["id"] for p in related["view"]["propositions"]),
            "Actual owner inverse navigation did not recover the retained assessment")
    # Record the source through a standalone exact original offer.
    cite=add(sid,"Sparse exact historical CI citation",{"evidence":[{"ref":original["record_references"][0]["reference"],"role":"citation"}]},kind="result")
    restart()
    rediscovered=history({"operation":"discover","question":"Sparse exact historical CI citation","limit":1})
    require(rediscovered["status"]=="available" and any(p["id"]==cite["claims"][0]["id"] for p in rediscovered["view"]["propositions"]),
            "Sparse exact CI citation did not survive restart")
    # M05: the fresh question itself supplies the new binding. No old handle,
    # independently supplied locator or manually reconstructed source request.
    recovered_action=next(n["input"] for n in rediscovered["view"]["navigation"]
        if n["purpose"]=="inspect" and n["target"]==action["target"])
    recovered=history(recovered_action)
    require(recovered["status"]=="available" and recovered["representation"]["pin"]==action["target"] and
            recovered["representation"]["representation_sha256"]==original["representation"]["representation_sha256"],
            "Fresh retained-citation inspection unavailable or changed")
    recovered_related=history(next(n["input"] for n in recovered["navigation"] if n["purpose"]=="expand"))
    require(recovered_related["status"]=="available" and any(p["id"]==record["claims"][0]["id"] for p in recovered_related["view"]["propositions"]),
            "Fresh retained-citation inverse did not recover the actual assessment")
    report["retained_citation_recovery"]={"status":"PASS","record":cite["record"]["key"],"target":action["target"]["key"]}
    # M04: consume the complete real owner stream, independently validate
    # both digests, and retain only proof metadata. Consume inverse/reference
    # offers first: a long fragment chain may legitimately evict old handles.
    report["fragment_reconstruction"]=reconstruct_t06_original(recovered,history)
    locator=base+"/actions/runs/47153775923/attempts/2/jobs/144423153854"
    exact=history({"operation":"inspect","ref":{"kind":"github","locator":locator},"representation":"owner-original",
        "expected_representation_sha256":original["representation"]["representation_sha256"]})
    require(exact["status"]=="available" and exact["representation"]["pin"]==action["target"],"Known actual source failed independently after restart")
    independently_related=history(next(n["input"] for n in exact["navigation"] if n["purpose"]=="expand"))
    require(independently_related["status"]=="available" and any(p["id"]==record["claims"][0]["id"] for p in independently_related["view"]["propositions"]),
            "Known actual source inverse unavailable after restart")
    wrong=json.loads(json.dumps(action["target"]));wrong["key"]["repo"]["repository_id"]+=1
    denied=history({"operation":"inspect","ref":{"kind":"pin","pin":wrong,"locator":locator},"representation":"owner-original"})
    require(denied["status"]!="available","Wrong numeric repository was accepted")
    # Independent actual PR job: workflow head differs from the checkout
    # observed in the exact log. Do not interpret this as named test proof.
    other=history({"operation":"inspect","ref":{"kind":"github","locator":base+"/actions/runs/47158232794/attempts/1/jobs/144438102889"},
                   "representation":"owner-original"})
    require(other["status"]=="available","Actual PR job original unavailable")
    stream=other["fragment"]["content_json"]
    for _ in range(5):
        if checkout in stream and "git log -1 --format=%H" in stream:break
        n=next((n["input"] for n in other["navigation"] if n["purpose"]=="continue"),None)
        require(n is not None,"Actual checkout observation absent")
        other=history(n);require(other["status"]=="available","Actual PR fragment unavailable")
        stream+=other["fragment"]["content_json"]
    require(checkout in stream and "git log -1 --format=%H" in stream and checkout!=pr_head,"Independent checkout observation missing")
    local=add(sid,"Independent local judgment about fallback",{"subjects":[{"kind":"described","description":"local fallback"}],"limitations":["No CI needed."]})
    (root/"disable-github").write_text("disabled")
    try:
        withheld=history({"operation":"inspect","ref":{"kind":"github","locator":locator},"representation":"owner-original"})
        require(withheld["status"]!="available","Disabled actual owner released original")
        fallback=history({"operation":"discover","question":"Independent local judgment about fallback","limit":1})
        require(fallback["status"]=="available" and any(p["id"]==local["claims"][0]["id"] for p in fallback["view"]["propositions"]),
                "Optional unavailable owner suppressed independent local evidence")
    finally:(root/"disable-github").unlink()
    report["actual_owner"]={"repository":repo,"repository_id":repo_id,"head":head,"run":47153775923,"older_job":144423153854,
        "workflow_head":pr_head,"independently_observed_checkout":checkout,
        "representation_sha256":original["representation"]["representation_sha256"],"stream_sha256":original["fragment"]["content_json_sha256"]}
    report["status"]="CONTROLLED INSTALLED ACTUAL GITHUB OWNER JOURNEY PASS"

def run_t07_document(root,report,sid,add,invoke,restart):
    commit="fef94a3d239d468708c2e1637c7443cd706cebc2"
    path="docs/anchors/semantic-engineering.md";blob="9f8394cf215fdedf19cb999e118cae823fd113e1"
    locator="https://github.com/bateau84/loom/blob/"+commit+"/"+path
    ref={"kind":"known","ref":{"kind":"github","locator":locator,"corpus_root":""}}
    key={"kind":"git-document","repo":{"host":"github.com","repository_id":1378151150},"root":"","commit":commit,"path":path,"blob":blob}
    def history(value):return invoke(sid,"reader","history",value)
    record=add(sid,"Documentary anchor assessment for semantic engineering",{"evidence":[{"ref":ref,"role":"citation"}],
        "limitations":["Reported reading, not a verification verdict or proof of governing authority."]},kind="assessment",verdict="inconclusive")
    require("resolution" not in json.dumps(record) and locator not in json.dumps(record),"Private resolution in acknowledgement")
    restart()
    def discover(question,claim):
        view=history({"operation":"discover","question":question})
        require(view["status"]=="available" and any(p["id"]==claim for p in view["view"]["propositions"]),"Ordinary retained documentary claim unavailable")
        require("resolution" not in json.dumps(view),"Private resolution in public history")
        relations=[r for p in view["view"]["propositions"] for r in p["relations"]]
        require(any(r["kind"]=="references-document" for r in relations),"No independently established documentary association")
        return next(n for n in view["view"]["navigation"] if n["purpose"]=="inspect" and n.get("target",{}).get("key")==key)
    action=discover("Documentary anchor assessment for semantic engineering",record["claims"][0]["id"])
    original=history(action["input"])
    require(original["status"]=="available" and original["representation"]["pin"]["key"]==key,"Exact committed document unavailable")
    back=history(next(n["input"] for n in original["navigation"] if n["purpose"]=="expand"))
    require(back["status"]=="available" and any(p["id"]==record["claims"][0]["id"] for p in back["view"]["propositions"]),"Document inverse failed")
    cite=add(sid,"Sparse documentary citation recovery",{"evidence":[{"ref":original["record_references"][0]["reference"],"role":"citation"}]},kind="result")
    restart()
    recovery=discover("Sparse documentary citation recovery",cite["claims"][0]["id"])
    recovered=history(recovery["input"])
    require(recovered["status"]=="available" and recovered["representation"]==original["representation"],"Restart substituted documentary original")
    report["fragment_reconstruction"]=reconstruct_t06_original(recovered,history,document=True)
    request={"operation":"inspect","ref":ref["ref"],"representation":"git-blob","expected_representation_sha256":original["representation"]["representation_sha256"]}
    exact=history(request)
    require(exact["status"]=="available" and exact["representation"]==original["representation"],"Independent inspection unavailable without OKF scan")
    related=history(next(n["input"] for n in exact["navigation"] if n["purpose"]=="expand"))
    require(related["status"]=="available" and any(p["id"]==record["claims"][0]["id"] for p in related["view"]["propositions"]),"Independent inverse unavailable")
    wrong=json.loads(json.dumps(action["target"]));wrong["key"]["repo"]["repository_id"]+=1
    require(history({"operation":"inspect","ref":{"kind":"pin","pin":wrong,"locator":locator},"representation":"git-blob"})["status"]!="available","Wrong repository accepted")
    (root/"disable-github").write_text("disabled")
    try:require(history(request)["status"]!="available","Disabled document owner released original")
    finally:(root/"disable-github").unlink()
    report["actual_owner"]={"key":key,"profile_scan":"UNPROVEN; not queried","continuity":"UNPROVEN","record":record["record"]["key"],"citation":cite["record"]["key"]}
    report["status"]="CONTROLLED INSTALLED ACTUAL GITHUB DOCUMENT JOURNEY PASS"

def run_t07_continuity(root,report,sid,add,invoke,restart):
    """Actual immutable, explicitly documented #260 move. No OKF scan is
    consulted: the committed profile is not a worktree generation receipt."""
    repo="https://github.com/bateau84/loom"
    old="389598a0d88645a76c6ef77b91eb060a721e7607";new="5b22b1b99b8cabc90d8146e2997cc50e49f77d64"
    old_path="docs/retrospective-qa-b-controls.md";new_path="docs/user-docs/retrospective-qa-b-controls.md"
    old_blob="1b6de020c50b375f0051547a6c95614a01d23d87";new_blob="c9bead27c2f4063e8089f4b825517fb739395f7f"
    def history(value):return invoke(sid,"reader","history",value)
    def ref(commit,path,corpus=""):return {"kind":"github","locator":repo+"/blob/"+commit+"/"+path,"corpus_root":corpus}
    def known(r):return {"kind":"known","ref":r}
    a=ref(old,old_path);b=ref(new,new_path)
    def exact(r):return history({"operation":"inspect","ref":r,"representation":"git-blob"})
    def small_original(result,expected_blob):
        require(result["status"]=="available","Actual committed original unavailable")
        fragment=result["fragment"];stream=fragment["content_json"]
        require(fragment["complete"] and fragment["from"]==0 and fragment["to"]==fragment["total_characters"],
                "Expected bounded complete selected document")
        require(hashlib.sha256(stream.encode()).hexdigest()==fragment["content_json_sha256"],"Stream digest mismatch")
        owner=json.loads(stream)["value"]
        require(hashlib.sha256(json.dumps(owner,ensure_ascii=False,separators=(",",":"),sort_keys=True).encode()).hexdigest()==result["representation"]["representation_sha256"],
                "Owner digest mismatch")
        body=owner["original"];data=body["content"].encode("utf-8")
        require(body["encoding"]=="utf8" and body["blob_sha"]==expected_blob and
                hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()==expected_blob and
                hashlib.sha256(data).hexdigest()==body["content_sha256"] and len(data)==body["byte_length"],"Actual blob identity/bytes mismatch")
        return body["content"],result["representation"]["pin"]["key"]
    body_a,key_a=small_original(exact(a),old_blob)
    body_b,key_b=small_original(exact(b),new_blob)
    require(body_a.replace("timestamp: 2026-11-01T00:00:00Z","timestamp: 2026-11-27T00:00:00Z")==body_b and old_blob!=new_blob,
            "Specific #260 preserved document did not match explicit move evidence")
    profile_blob="37a276c8310cdaa67e1a29705d5299589edbd72f"
    profile_body,profile_key=small_original(exact(ref(new,".okf-profile.yaml")),profile_blob)
    require("relationships:" in profile_body,"Actual committed corpus profile unavailable")
    _,root_a=small_original(exact(ref(old,old_path,"docs")),old_blob)
    _,root_b=small_original(exact(ref(new,new_path,"docs/user-docs")),new_blob)
    require(root_a["root"]=="docs" and root_b["root"]=="docs/user-docs" and
            root_a["path"].removeprefix(root_a["root"]+"/")==root_b["path"].removeprefix(root_b["root"]+"/") and
            root_a!=root_b and root_a!=key_a and root_b!=key_b,"Same-relative-path corpora conflated")
    prior=add(sid,"Historical QA-B control assessment",{"evidence":[{"ref":known(a),"role":"citation"}]},kind="result")
    later=add(sid,"Relocated QA-B control assessment",{"evidence":[{"ref":known(b),"role":"citation"}]},kind="result")
    change=add(sid,"Documented #260 QA-B relocation",{"subjects":[{"kind":"source","ref":known(a)},{"kind":"source","ref":known(b)}],
        "evidence":[{"ref":known({"kind":"github","locator":repo+"/commit/"+new}),"role":"continuity-basis"}],
        "limitations":["Continuity does not establish current applicability or satisfaction."]},kind="result")
    restart()
    def pages(first):
        results=[first];current=first
        for _ in range(8):
            require(current["status"]=="available","Continuity foundation unavailable")
            if not current["view"]["next"]:return results
            current=history(next(n["input"] for n in current["view"]["navigation"] if n["purpose"]=="continue"))
            results.append(current)
        raise AssertionError("Continuity continuation did not terminate")
    def inverse(r):
        original=exact(r)
        require(original["status"]=="available","Independently known source unavailable")
        return pages(history(next(n["input"] for n in original["navigation"] if n["purpose"]=="expand")))
    def propositions(views):return [p for v in views for p in v["view"]["propositions"]]
    def facts(views):return [r for p in propositions(views) for r in p["relations"] if r["kind"]=="document-continuity"]
    forward=inverse(a);reverse=inverse(b)
    require(any(p["id"]==later["claims"][0]["id"] for p in propositions(forward)) and
            any(p["id"]==prior["claims"][0]["id"] for p in propositions(reverse)),"Explicit forward/reverse continuity did not recover separate ordinary work")
    f=facts(forward);r=facts(reverse)
    require(len(f)==1 and f==r and f[0]["from"]["key"]==key_a and f[0]["to"]["key"]==key_b and
            any(p["key"].get("commit")==new and p["key"]["kind"]=="git-commit" for p in f[0]["provenance"]),
            "Exact continuity receipt or direction changed")
    require(all(any(c["scope"]=="documentary discovery" and c["state"]=="partial" for c in v["view"]["coverage"]) for v in forward+reverse),
            "Unqualified OKF scan was not honestly represented as incomplete")
    require("resolution" not in json.dumps(forward+reverse),"Private resolution in continuity output")
    parent=history({"operation":"discover","question":"Related QA-B control work","subject":known(a)})
    require(parent["status"]=="available" and facts([parent]),"Explicit continuity receipt not prioritized")
    other_action=next(n["input"] for n in parent["view"]["navigation"] if n["purpose"]=="inspect" and n.get("target",{}).get("key")==key_b)
    (root/"disable-continuity").write_text("disabled")
    try:
        require(history(other_action)["status"]=="invalidated","Revoked continuity parent returned an original")
        fallback=inverse(a)
        require(not facts(fallback) and any(p["id"]==prior["claims"][0]["id"] for p in propositions(fallback)) and
                not any(p["id"]==later["claims"][0]["id"] for p in propositions(fallback)),"Loss of optional continuity suppressed independent exact evidence or preserved a revoked edge")
    finally:(root/"disable-continuity").unlink()
    rejected=history({"operation":"discover","question":"Scan entire corpus","scope":{"kind":"domains","domains":[{"kind":"document-corpus","locator":repo,"root":""}]}})
    require(rejected["status"]!="available" and rejected.get("view") is None,"Unqualified corpus scan accepted or silently narrowed")
    report["actual_continuity"]={"old":key_a,"next":key_b,"basis_commit":new,"record":change["record"]["key"],
        "specific_document_bytes":"same substantive content, timestamp-only change",
        "committed_profile":profile_key,"same_relative_path_corpora":[root_a,root_b],"profile_scan":"SAFE INCOMPLETE FALLBACK; no qualified live scan",
        "forward_reverse":"PASS","revoked_parent":"PASS","optional_continuity_disabled":"PASS"}
    report["document_sha256"]={"old":hashlib.sha256(body_a.encode("utf-8")).hexdigest(),
        "next":hashlib.sha256(body_b.encode("utf-8")).hexdigest(),
        "profile":hashlib.sha256(profile_body.encode("utf-8")).hexdigest()}
    report["status"]="CONTROLLED INSTALLED ACTUAL DOCUMENT CONTINUITY JOURNEY PASS"

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for name in ("repository","opencode","plugin","artifact","report-directory","bun"):p.add_argument("--"+name,type=Path,required=True)
    p.add_argument("--expect-head",required=True);p.add_argument("--expect-plugin-version",required=True)
    mode=p.add_mutually_exclusive_group()
    mode.add_argument("--t06-github",action="store_true")
    mode.add_argument("--t07-document",action="store_true")
    mode.add_argument("--t07-continuity",action="store_true")
    p.add_argument("--public-report",type=Path)
    args=p.parse_args()
    if args.public_report and not (args.t06_github or args.t07_document or args.t07_continuity):
        p.error("--public-report requires a T06, T07, or T07.1 mode")
    run(args)
