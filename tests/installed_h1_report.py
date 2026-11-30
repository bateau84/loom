"""H1 native tool file transport. NOT a client opening or assembled Loom acceptance test."""
from __future__ import annotations
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
import time
import traceback
from urllib.error import HTTPError

from installed_host_smoke import PrivateHost, isolated_environment, require
from installed_questions import Scenario, audit_session, events, event_count, idle, request

def digest(raw):
    return hashlib.sha256(raw).hexdigest()

def walk(value):
    if isinstance(value, dict):
        yield value
        for v in value.values():
            yield from walk(v)
    elif isinstance(value, list):
        for v in value:
            yield from walk(v)

def file_parts(value):
    return [v for v in walk(value) if v.get("type") == "file" and v.get("mime") == "text/html"]

def tool_parts(value):
    return [v for v in walk(value) if v.get("type") == "tool" and v.get("name") in ("execute", "loom_history")]

def compact(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True)

def text_envelope(receipt):
    content = receipt.get("result", {}).get("content", [])
    texts = [p["text"] for p in content if isinstance(p, dict) and p.get("type") == "text"] if isinstance(content, list) else [content]
    require(len(texts) == 1, "Expected a single text envelope")
    return json.loads(texts[0])

def scan_storage(root, expected, encoded):
    # Read only disposable storage. Do not copy database files, credentials, or any unrelated bytes.
    result = {"matches": [], "skipped": [], "scope": ["data", "state", "cache", "tmp", "run", "project", "project2", "home", "config"]}
    for directory in result["scope"]:
        for p in sorted((root / directory).rglob("*")):
            if not p.is_file() or p.is_symlink():
                continue
            name = str(p.relative_to(root))
            try:
                size = p.stat().st_size
                if size > 64 * 1024 * 1024:
                    result["skipped"].append({"path": name, "bytes": size})
                    continue
                raw = p.read_bytes()
                hits = [label for label, marker in (("exact-html", expected), ("base64-html", encoded)) if marker in raw]
                if hits:
                    result["matches"].append({"path": name, "bytes": size, "representation": hits})
            except OSError as e:
                result["skipped"].append({"path": name, "reason": type(e).__name__})
    return result

def run(args):
    repo, exe, sdk_root, output = (p.resolve() for p in (args.repository, args.opencode, args.sdk_root, args.report_directory))
    output.mkdir(parents=True, exist_ok=False)
    expected = (repo / "tests/h1-report-host/report.html").read_bytes()
    encoded = base64.b64encode(expected)
    expected_file = {"type": "file", "mime": "text/html", "name": "loom-knowledge.html", "uri": "data:text/html;base64," + encoded.decode()}
    report = {"status": "UNQUALIFIED", "transport": "UNPROVEN", "client_opening": "UNRUN", "checks": [], "observations": {},
              "limitations": ["Synthetic fixture substitutes only the future report producer; actual registered native tool execution, permissions, provider adapter and Session storage are host-owned.",
                              "SDK retrieval is an observation of retained bytes, never client opening.",
                              "All Sessions use one isolated authenticated server operator; no independently authenticated human principal or production authority is established.",
                              "No real remote provider, protected material, real Loom renderer, actual source ownership, or assembled H1/I5/QS acceptance.",
                              "Storage scan is bounded to isolated profile; it cannot establish all retention or caches, OS or client storage.",
                              "Unsupported fixture switch tests the text-only contract shape, not host detection of unsupported client.",
                              "Client opening, inert rendering, accessibility, navigation, and return require actual client observation."]}
    def save(name, value):
        (output / (name + ".json")).write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")
    def check(name, yes, evidence=None):
        report["checks"].append({"name": name, "status": "PASS" if yes else "FAIL", "evidence": evidence})
        save("report", report)
    def observe(name, value):
        report["observations"][name] = value
        save("report", report)
    host = None
    with tempfile.TemporaryDirectory(prefix="loom-h1-") as tmp, audit_session(Path(tmp).resolve()) as audit:
        root = Path(tmp).resolve()
        env = isolated_environment(root)
        env.update({"LOOM_QUESTION_FIXTURE": str(root), "OPENCODE_FILEWATCHER_DISABLE": "1",
                    "OPENCODE_DISABLE_MODELS_FETCH": "1", "OPENCODE_FLAGS": "sqlite_fts,-media_blob,-full_codemode"})
        try:
            report["identity"] = {"head": subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip(),
                "host_version": subprocess.check_output([str(exe), "--version"], env=env, text=True, timeout=15).strip(),
                "cli_entry_sha256": digest(exe.read_bytes()),
                "sdk_version": json.loads((sdk_root / "node_modules/@opencode/client/package.json").read_text())["version"],
                "bun": subprocess.check_output(["bun", "--version"], env=env, text=True).strip(),
                "node": subprocess.check_output(["node", "--version"], env=env, text=True).strip(),
                "platform": os.uname().sysname + "/" + os.uname().machine,
                "flags": env["OPENCODE_FLAGS"], "html_bytes": len(expected), "html_sha256": digest(expected),
                "source_sha256": {p: digest((repo / p).read_bytes()) for p in (
                    "tests/installed_h1_report.py", "tests/h1-report-host/server.ts", "tests/h1-report-host/report.html", "tests/h1-report-sdk.ts",
                    "tests/question-host/provider.mjs", "tests/question-host/review-script.ts", "tests/installed_host_smoke.py", "tests/installed_questions.py")}}
            binary = sdk_root / "node_modules/@opencode/cli-linux-x64/bin/opencode"
            if binary.is_file():
                report["identity"]["platform_binary_sha256"] = digest(binary.read_bytes())
            save("report", report)
            require(report["identity"]["host_version"] in ("2.4.2", "opencode v2.4.2") and report["identity"]["sdk_version"] == "2.4.2", "Wrong exact host/SDK")
            projects = [root / "project", root / "project2"]
            for i, p in enumerate(projects):
                p.mkdir()
                subprocess.run(["git", "init", "-q", str(p)], env=env, check=True)
                subprocess.run(["git", "-C", str(p), "-c", "user.name=H1 fixture", "-c", "user.email=h1@example.invalid", "commit", "--allow-empty", "-qm", "synthetic H1 project " + str(i)], env=env, check=True)
            def rule(action, resource, effect):
                return {"action": action, "resource": resource, "effect": effect}
            common = [rule("h1_release", "*", "allow"), rule("h1_inspect", "*", "allow")]
            def agent(role, rules):
                return {"description": "Synthetic H1 only", "mode": "primary", "model": "question-fixture/" + role,
                    "system": "Deterministic synthetic report fixture. Do not execute shell, write, network, or artifact operations.", "permissions": rules}
            agents = {"h1-reader": agent("reader", common),
                      "h1-direct": agent("direct", common + [rule("execute", "*", "deny")]),
                      "h1-ask": agent("reader", [rule("h1_release", "admission", "allow"), rule("h1_release", "final", "ask"), rule("h1_inspect", "*", "allow")])}
            config = {"plugins": ["*", str(repo / "tests/h1-report-host")], "agents": agents, "model": "question-fixture/reader",
                      "update": "disable", "share": "disabled", "automations": False, "compaction": {"auto": False, "background": False, "keep": {"tokens": 0}}}
            (Path(env["OPENCODE_CONFIG_DIR"]) / "opencode.json").write_text(json.dumps(config))
            save("configuration", config)
            jobs = {}
            (root / "jobs.json").write_text("{}")
            if args.interactive:
                # Launch only the actual installed client in the isolated profile. No HTML extraction or browser launch helper.
                require(os.isatty(0) and os.isatty(1), "Interactive client requires a real terminal")
                (root / "interactive").touch()
                env.pop("CI", None); env.pop("NO_COLOR", None)
                env["TERM"] = os.environ.get("TERM", "xterm-256color")
                env["OPENCODE_PRINT_LOGS"] = "0"
                print("Select h1-reader (Code Mode) or h1-direct in a new ordinary Session. Prompts:")
                print("Discover H1 synthetic report\nOpen H1 synthetic report\nInspect the correction\nInspect the verification")
                print("Use only the client's own native attachment open action. If absent, record unavailable. Return and inspect both named sources.")
                print("Capture actual client/version, screenshot/action, keyboard/focus, network/storage and byte evidence separately. Do not extract HTML.")
                result = subprocess.run([str(exe)], cwd=projects[0], env=env)
                observe("interactive-client-exit", result.returncode)
                observe("interactive-storage", scan_storage(root, expected, encoded))
                report["client_opening"] = "HUMAN OBSERVATION REQUIRED; client launch/exit is not opening evidence"
                return report

            def boot(label):
                h = PrivateHost(str(exe), projects[0], env, output, label)
                try:
                    require(json.loads(h.get("/api/info", "info"))["version"] == "2.4.2", "Wrong server")
                    h.wait_roster("/api/plugin", "plugins", lambda xs: any(p["id"] == "loom.h1.fixture" and p.get("state", {}).get("status") == "active" for p in xs))
                    return h
                except Exception:
                    h.close()
                    raise
            host = boot("initial")
            def session(role="reader", project=projects[0]):
                return request(host, "POST", "/api/session", {"agent": "h1-" + role, "title": "Synthetic H1 " + role,
                    "model": {"providerID": "question-fixture", "id": "direct" if role == "direct" else "reader"}, "location": {"directory": str(project)}})["id"]
            def sdk(sid, operation, mid=None, cursor=None):
                inp = {"url": host.url, "authorization": base64.b64encode(f"opencode:{host.password}".encode()).decode(),
                       "sdkRoot": str(sdk_root), "sessionID": sid, "operation": operation, "messageID": mid, "cursor": cursor}
                run = subprocess.run(["bun", str(repo / "tests/h1-report-sdk.ts")], input=json.dumps(inp), text=True, capture_output=True, timeout=30, env=env)
                require(run.returncode == 0, "Public SDK read failed: " + run.stderr[:1000])
                return json.loads(run.stdout)
            def history(sid, label):
                pages, messages, seen, cursor = [], [], set(), None
                for _ in range(10):
                    value = sdk(sid, "list", cursor=cursor)
                    pages.append(value)
                    save(label, {"data": messages, "pages": pages, "complete": False})
                    require(isinstance(value.get("data"), list), "Invalid SDK list representation")
                    for m in value["data"]:
                        require(m["id"] not in seen, "Duplicate SDK message across pages")
                        seen.add(m["id"])
                        messages.append(m)
                    previous, cursor = cursor, value.get("cursor", {}).get("next")
                    if not cursor:
                        break
                    require(cursor != previous, "Non-advancing SDK cursor")
                else:
                    raise RuntimeError("Fixture historical inventory exceeded 10 SDK pages")
                save(label, {"data": messages, "pages": pages, "complete": True})
                return messages
            def start(sid, payload, direct=False, native_read=False):
                key = secrets.token_hex(8)
                jobs[key] = {"direct": direct, ("nativeRead" if native_read else "request"): payload}
                (root / "jobs.json").write_text(json.dumps(jobs))
                offset = event_count(root)
                request(host, "POST", f"/api/session/{sid}/prompt", {"text": "LOOM_HARNESS_JOB:" + key})
                return offset
            def finish(sid, offset, label):
                idle(host, [sid])
                rows = events(root, after=offset)
                save(label + "-audit", rows)
                own = [e["data"] for e in rows if e["type"] == "tool-after" and e["data"].get("sessionID") == sid]
                h = history(sid, label + "-history")
                return rows, own, h
            def call(sid, payload, label, direct=False, native_read=False):
                return finish(sid, start(sid, payload, direct, native_read), label)
            def inner(own):
                values = [e for e in own if e.get("tool") == "loom_history" and e.get("status") == "completed"]
                require(len(values) == 1, "Expected one completed native registered loom_history call")
                return values[0]
            def discover(sid, label, direct=False):
                rows, own, hist = call(sid, {"operation": "discover"}, label, direct)
                i = inner(own)
                envelope = text_envelope(i)
                check(label + "-actual-native", i["codemode"] == (not direct) and len(envelope["navigation"]) == 3 and not file_parts(own))
                return {v["label"]: v["input"] for v in envelope["navigation"]}
            def no_delivery(own, hist, rows=None):
                return not file_parts(own) and not file_parts(hist) and (rows is None or encoded.decode() not in compact([e for e in rows if e["type"] == "provider-request"]))
            def open_report(sid, actions, label, direct=False):
                rows, own, hist = call(sid, actions["Open H1 synthetic report"], label, direct)
                i = inner(own)
                envelope = text_envelope(i)
                check(label + "-inner-exact", i["codemode"] == (not direct) and file_parts(i["result"]) == [expected_file]
                      and envelope["delivery"] == {"name": "loom-knowledge.html", "mime": "text/html", "bytes": len(expected), "sha256": digest(expected)})
                if not direct:
                    outer = [e for e in own if e["tool"] == "execute" and e["status"] == "completed"]
                    check(label + "-outer-exact", len(outer) == 1 and file_parts(outer[0]["result"]) == [expected_file] and text_envelope(outer[0]) == envelope)
                msg = [m for m in hist if file_parts(m)]
                check(label + "-history-exact", len(msg) == 1 and file_parts(msg[0]) == [expected_file] and sdk(sid, "get", msg[0]["id"]) == msg[0])
                require(len(msg) == 1, "No uniquely retained report message")
                provider_requests = [e["data"] for e in rows if e["type"] == "provider-request"]
                file_data = [v for v in walk(provider_requests) if v.get("type") == "file-data" and v.get("mediaType") == "text/html"]
                observe(label + "-provider", {"requests": len(provider_requests),
                    "file_data_count": len(file_data), "exact_base64_seen": encoded.decode() in compact(provider_requests),
                    "typed_exact_file_data": any(v.get("data") == encoded.decode() for v in file_data),
                    "note": "Local AI SDK provider boundary only; not external transmission or all provider adapters."})
                check(label + "-provider-request-observed", bool(provider_requests) and len(provider_requests) >= 2)
                return msg[0]

            cm = session()
            cm_actions = discover(cm, "cm-discover")
            cm_msg = open_report(cm, cm_actions, "cm-report")
            direct = session("direct")
            direct_actions = discover(direct, "direct-discover", True)
            direct_msg = open_report(direct, direct_actions, "direct-report", True)
            for label, sid, actions, is_direct in (("cm", cm, cm_actions, False), ("direct", direct, direct_actions, True)):
                for action, source in (("Inspect the correction", "correction"), ("Inspect the verification", "verification")):
                    rows, own, hist = call(sid, actions[action], label + "-inspect-" + source, is_direct)
                    answer = text_envelope(inner(own))
                    check(label + "-named-" + source, answer.get("status") == "inspected" and answer.get("source") == source
                          and bool(answer.get("exact")) and not file_parts(own))
            foreign = session()
            rows, own, hist = call(foreign, cm_actions["Open H1 synthetic report"], "foreign-handle")
            check("foreign-report-handle-refused", text_envelope(inner(own)) == {"status": "unavailable", "delivery": None} and no_delivery(own, hist, rows))
            rows, own, hist = call(foreign, cm_actions["Inspect the correction"], "foreign-inspect-handle")
            check("foreign-inspect-handle-refused", text_envelope(inner(own)) == {"status": "unavailable", "delivery": None} and no_delivery(own, hist, rows))
            rows, own, hist = call(foreign, {"sessionID": cm, "messageID": cm_msg["id"], "limit": 1, "full": True}, "foreign-native-history", native_read=True)
            native = [e for e in own if e.get("tool") == "opencode_session_read" and e.get("status") == "completed"]
            observe("foreign-native-history", {"invoked": bool(native), "exact_html_seen": encoded.decode() in compact(own),
                "file_parts": len(file_parts(own)), "filename_seen": "loom-knowledge.html" in compact(own),
                "note": "Same server, native tool projection; absence of file bytes here is not a general ACL."})
            try:
                wrong = request(host, "GET", f"/api/session/{foreign}/message/{cm_msg['id']}")
                observe("wrong-session-message", {"status": "returned", "file_parts": len(file_parts(wrong)), "exact": file_parts(wrong) == [expected_file]})
                save("wrong-session-message", wrong)
            except HTTPError as e:
                observe("wrong-session-message", {"http_status": e.code})
            # A native fork is explicitly authorized here by the disposable server operator.
            fork = request(host, "POST", f"/api/session/{cm}/fork", {})
            forked = history(fork["id"], "forked-history")
            observe("native-fork", {"source": cm, "fork": fork["id"], "exact_html_copied": expected_file in file_parts(forked), "file_parts": len(file_parts(forked))})
            sanitized = request(host, "GET", f"/api/experimental/session/{cm}/export?sanitize=true")
            save("sanitized-export", sanitized)
            observe("sanitized-export", {"exact_html_seen": encoded.decode() in compact(sanitized), "file_parts": len(file_parts(sanitized))})
            unavailable = session()
            ua = discover(unavailable, "unavailable-discover")
            rows, own, hist = call(unavailable, {**ua["Open H1 synthetic report"], "unsupported": True}, "unsupported")
            body = text_envelope(inner(own))
            check("unsupported-text-no-file", body.get("status") == "unavailable" and body.get("delivery") is None and bool(body.get("page")) and no_delivery(own, hist, rows))
            for feedback in (True, False):
                sid = session("ask")
                label = "refuse-feedback" if feedback else "refuse-terminal"
                actions = discover(sid, label + "-discover")
                offset = start(sid, actions["Open H1 synthetic report"])
                ask = Scenario(host, root).await_event(lambda e: e["type"] == "native-event" and e["data"].get("type") == "permission.asked"
                    and e["data"].get("data", {}).get("sessionID") == sid and e["data"].get("data", {}).get("action") == "h1_release")
                pending = request(host, "GET", f"/api/session/{sid}/permission")
                require(len(pending) == 1 and pending[0]["resources"] == ["final"], "Wrong actual pending permission")
                request(host, "POST", f"/api/session/{sid}/permission/{pending[0]['id']}/reply",
                        {"decision": "reject", **({"message": "Synthetic H1 refusal"} if feedback else {})})
                rows, own, hist = finish(sid, offset, label)
                check(label + "-no-file", no_delivery(own, hist, rows), {"ask": ask["data"], "pending": pending,
                      "tool_outcomes": [{"tool": e.get("tool"), "status": e.get("status"), "error": e.get("error")} for e in own]})
            sid = session()
            actions = discover(sid, "revocation-discover")
            offset = start(sid, {**actions["Open H1 synthetic report"], "hold": True})
            Scenario(host, root).await_event(lambda e: e["type"] == "release-barrier" and e["data"].get("sessionID") == sid)
            request(host, "PATCH", f"/api/session/{sid}", {"permissions": [rule("h1_release", "final", "deny"), rule("h1_inspect", "*", "deny")]})
            (root / ("release-" + sid)).touch()
            rows, own, hist = finish(sid, offset, "revoked-before-release")
            check("revoked-before-release-no-file", no_delivery(own, hist, rows) and not any(e.get("tool") == "loom_history" and e.get("status") == "completed" for e in own))
            rows, own, hist = call(sid, actions["Open H1 synthetic report"], "revoked-fresh-report")
            check("revoked-fresh-report-no-file", no_delivery(own, hist, rows) and not any(e.get("tool") == "loom_history" and e.get("status") == "completed" for e in own))
            rows, own, hist = call(sid, actions["Inspect the correction"], "revoked-fresh-inspect")
            check("revoked-fresh-inspect-denied", no_delivery(own, hist, rows) and not any(e.get("tool") == "loom_history" and e.get("status") == "completed" for e in own))
            sid = session()
            actions = discover(sid, "cancel-discover")
            offset = start(sid, {**actions["Open H1 synthetic report"], "hold": True})
            Scenario(host, root).await_event(lambda e: e["type"] == "release-barrier" and e["data"].get("sessionID") == sid)
            response = request(host, "POST", f"/api/session/{sid}/interrupt", {})
            rows, own, hist = finish(sid, offset, "cancelled")
            (root / ("release-" + sid)).touch()
            check("cancelled-no-file", no_delivery(own, hist, rows) and not any(e.get("tool") == "loom_history" and e.get("status") == "completed" for e in own), response)
            observe("live-storage", scan_storage(root, expected, encoded))
            host.close(); host = None
            observe("stopped-storage", scan_storage(root, expected, encoded))
            host = boot("restart")
            for label, sid, msg in (("cm", cm, cm_msg), ("direct", direct, direct_msg)):
                restored = sdk(sid, "get", msg["id"])
                save(label + "-restart-exact-message", restored)
                check(label + "-restart-exact", restored == msg and file_parts(restored) == [expected_file])
            rows, own, hist = call(cm, cm_actions["Open H1 synthetic report"], "restart-old-handle")
            check("restart-old-handle-invalidated", text_envelope(inner(own)) == {"status": "unavailable", "delivery": None} and not file_parts(own))
            report["transport"] = "PASS (synthetic transport checks only)" if report["checks"] and all(c["status"] == "PASS" for c in report["checks"]) else "UNPROVEN"
        except Exception:
            report["error"] = traceback.format_exc()
            report["transport"] = "UNPROVEN"
        finally:
            if host is not None:
                host.close()
            try:
                snap = audit.finalize(output / "audit.ndjson")
                report["audit"] = {"rows": len(snap.events), "sha256": snap.sha256, "bytes": snap.byte_count}
            except Exception:
                report["transport"] = "UNPROVEN"
                report["audit_error"] = traceback.format_exc()
            save("report", report)
            print(json.dumps(report, ensure_ascii=False, indent=2))
    return report

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for flag in ("repository", "opencode", "sdk-root", "report-directory"):
        parser.add_argument("--" + flag, required=True, type=Path)
    parser.add_argument("--interactive", action="store_true")
    args = parser.parse_args()
    result = run(args)
    raise SystemExit(0 if args.interactive and "error" not in result and "audit_error" not in result or result["transport"].startswith("PASS") else 1)
