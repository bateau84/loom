"""R06.1: real native search/read vs public SDK originals, synthetic profiles only."""
from __future__ import annotations
import argparse
import base64
import hashlib
import json
from pathlib import Path
import secrets
import subprocess
import tempfile
import time
import traceback

from installed_host_smoke import PrivateHost, isolated_environment, require
from installed_questions import Scenario, audit_session, events, event_count, idle, request

def packed(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False)

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def run(args):
    repo, output, exe, sdk_root = (p.resolve() for p in (args.repository, args.report_directory, args.opencode, args.sdk_root))
    output.mkdir(parents=True, exist_ok=False)
    report = {"status": "UNPROVEN", "checks": [], "limitations": [
        "Only disposable synthetic content and scripted local provider. No protected-source release qualification.",
        "Native search index internal state is not read; a transient incomplete result is reported only if observed.",
        "Native client SDK exact read is an external driver operation, not a server-plugin historical read.",
    ]}
    def save(name, value):
        (output / (name + ".json")).write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")
    def check(name, predicate, evidence=None):
        report["checks"].append({"name": name, "status": "PASS" if predicate else "FAIL", "evidence": evidence})
        save("report", report)
    host = None
    jobs = {}
    with tempfile.TemporaryDirectory(prefix="loom-r06-history-") as temp, audit_session(Path(temp).resolve()) as audit:
        root = Path(temp).resolve()
        env = isolated_environment(root)
        env["LOOM_QUESTION_FIXTURE"] = str(root)
        env["OPENCODE_FILEWATCHER_DISABLE"] = "1"
        env["OPENCODE_DISABLE_MODELS_FETCH"] = "1"
        env["OPENCODE_FLAGS"] = "-sqlite_fts"
        try:
            report["runtime"] = {
                "head": subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip(),
                "host_version": subprocess.check_output([str(exe), "--version"], env=env, text=True, timeout=15).strip(),
                "cli_entry_sha256": sha(exe),
                "sdk_version": json.loads((sdk_root / "node_modules/@opencode/client/package.json").read_text())["version"],
                "bun": subprocess.check_output(["bun", "--version"], env=env, text=True).strip(),
                "node": subprocess.check_output(["node", "--version"], env=env, text=True).strip(),
                "source_sha256": {p: sha(repo / p) for p in (
                    "tests/installed_r06_history.py", "tests/r06-history-sdk.ts",
                    "tests/r06-history-host/server.ts", "tests/question-host/server.ts",
                    "tests/question-host/review-script.ts", "tests/question-host/provider.mjs",
                    "tests/installed_questions.py", "tests/installed_host_smoke.py")},
            }
            binary = sdk_root / "node_modules/@opencode/cli-linux-x64/bin/opencode"
            if binary.is_file():
                report["runtime"]["platform_binary_sha256"] = sha(binary)
            require(report["runtime"]["host_version"] in ("2.4.2", "opencode v2.4.2"), "Wrong installed host")
            require(report["runtime"]["sdk_version"] == "2.4.2", "Wrong installed public SDK")
            inspect = subprocess.run(["bun", str(repo / "tests/r06-history-sdk.ts")],
                input=json.dumps({"sdkRoot": str(sdk_root), "operation": "inspect"}), text=True,
                capture_output=True, timeout=30, env=env)
            require(inspect.returncode == 0, "Public SDK export inspection failed: " + inspect.stderr[:1000])
            report["runtime"]["public_sdk_export"] = json.loads(inspect.stdout)
            save("sdk-export", report["runtime"]["public_sdk_export"])
            save("report", report)
            projects = [root / "project", root / "project2"]
            for i, project in enumerate(projects):
                project.mkdir()
                subprocess.run(["git", "init", "-q", str(project)], env=env, check=True)
                subprocess.run(["git", "-C", str(project), "-c", "user.name=R06 fixture",
                    "-c", "user.email=r06@example.invalid", "commit", "--allow-empty",
                    "-qm", "synthetic project " + str(i)], env=env, check=True)
            user_marker = "r06intent" + secrets.token_hex(8)
            assistant_marker = "r06assistant" + secrets.token_hex(8)
            file_marker = "r06result" + secrets.token_hex(8)
            cross_marker = "r06cross" + secrets.token_hex(8)
            (projects[0] / "evidence-a.txt").write_text(file_marker + "\n")
            agents = {
                "question-reader": {"description": "synthetic history reader", "mode": "primary",
                    "model": "question-fixture/reader", "system": "Follow deterministic fixture."},
                "question-switched": {"description": "deny-all negative control", "mode": "primary",
                    "model": "question-fixture/switched", "system": "Follow deterministic fixture.",
                    "permissions": [{"action": "*", "resource": "*", "effect": "deny"}]},
                "question-selective": {"description": "search-specific denial control", "mode": "primary",
                    "model": "question-fixture/reader", "system": "Follow deterministic fixture.",
                    "permissions": [{"action": "opencode_session_search", "resource": "*", "effect": "deny"},
                                    {"action": "opencode_session_read", "resource": "*", "effect": "deny"}]},
            }
            config = {"plugins": ["*", str(repo / "tests/r06-history-host")], "agents": agents,
                "model": "question-fixture/reader", "update": "disable", "share": "disabled",
                "automations": False, "compaction": {"auto": False, "background": False, "keep": {"tokens": 0}}}
            (Path(env["OPENCODE_CONFIG_DIR"]) / "opencode.json").write_text(json.dumps(config))
            save("configuration", config)
            (root / "jobs.json").write_text("{}")
            def boot(label, enabled):
                env["OPENCODE_FLAGS"] = "sqlite_fts" if enabled else "-sqlite_fts"
                result = PrivateHost(str(exe), projects[0], env, output, label)
                try:
                    require(json.loads(result.get("/api/info", "info"))["version"] == "2.4.2", "Wrong server")
                    result.wait_roster("/api/plugin", "plugins", lambda xs: any(
                        p["id"] == "loom.r06.fixture" and p.get("state", {}).get("status") == "active" for p in xs))
                    return result
                except Exception:
                    result.close()
                    raise
            def session(project, role="reader"):
                value = request(host, "POST", "/api/session", {"agent": "question-" + role,
                    "title": "Synthetic R06 source or reader", "model": {"providerID": "question-fixture",
                    "id": "switched" if role == "switched" else "reader"},
                    "location": {"directory": str(project)}})
                return value["id"]
            def job(sid, fields, text=""):
                key = secrets.token_hex(8)
                jobs[key] = fields
                (root / "jobs.json").write_text(json.dumps(jobs))
                start = event_count(root)
                request(host, "POST", f"/api/session/{sid}/prompt",
                    {"text": "LOOM_HARNESS_JOB:" + key + ("\n" + text if text else "")})
                return key, start
            def finish(sid, start):
                idle(host, [sid])
                return [e for e in events(root, after=start) if e.get("data", {}).get("sessionID") == sid
                        and e["type"] in ("tool-before", "tool-after")]
            def sdk(sid, operation, mid=None, cursor=None):
                arg = {"url": host.url, "authorization": base64.b64encode(
                    f"opencode:{host.password}".encode()).decode(), "sdkRoot": str(sdk_root),
                    "sessionID": sid, "operation": operation, "messageID": mid, "cursor": cursor}
                run = subprocess.run(["bun", str(repo / "tests/r06-history-sdk.ts")], input=json.dumps(arg),
                    text=True, capture_output=True, timeout=30, env=env)
                require(run.returncode == 0, "Public SDK read failed: " + run.stderr[:1000])
                return json.loads(run.stdout)
            def originals(sid, label):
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
                for m in messages:
                    require(sdk(sid, "get", m["id"]) == m, "SDK exact get differs from list: " + m["id"])
                save(label, {"data": messages, "pages": pages, "complete": True})
                return messages
            def native(sid, name, params, label):
                code = "try { return await tools.opencode.session." + name + "(" + json.dumps(params) + \
                       ") } catch (e) { return {r06Caught: String(e)} }"
                _, start = job(sid, {"code": code})
                observed = finish(sid, start)
                own = [e["data"] for e in observed if e["type"] == "tool-after" and
                       e["data"].get("tool") in ("opencode.session." + name, "opencode_session_" + name, name)]
                outer = [e["data"] for e in observed if e["type"] == "tool-after" and e["data"].get("tool") == "execute"]
                save(label, {"request": params, "observed": observed})
                good = [e for e in own if e.get("status") == "completed" and "result" in e]
                result = good[0]["result"] if len(good) == 1 else None
                return result, outer, own
            def outer_payload(outer):
                if len(outer) != 1 or outer[0].get("status") != "completed":
                    return None
                raw = outer[0].get("result", {}).get("output", {}).get("output")
                if not isinstance(raw, str):
                    return None
                try:
                    return json.loads(raw)
                except ValueError:
                    return None

            def unavailable(outer, name):
                value = outer_payload(outer)
                return isinstance(value, dict) and "Unknown tool 'opencode.session." + name + "'" in value.get("r06Caught", "")

            def result(sid, name, params, label):
                value, outer, inner = native(sid, name, params, label)
                payload = value.get("output") if isinstance(value, dict) else None
                check(label + "-native-invoked", isinstance(payload, dict) and len(inner) == 1
                      and inner[0].get("tool") == "opencode_session_" + name
                      and inner[0].get("input") == params and outer_payload(outer) == payload,
                      {"inner": [{"tool": e.get("tool"), "id": e.get("id"), "status": e.get("status")} for e in inner],
                       "outer_result_matches_inner": isinstance(payload, dict) and outer_payload(outer) == payload})
                return payload
            def contains(value, marker):
                return marker in packed(value)
            host = boot("flag-disabled", False)
            source = session(projects[0])
            reader = session(projects[0])
            _, start = job(source, {"nativeCalls": [{"tool": "read", "input": {"path": "evidence-a.txt"}},
                {"tool": "read", "input": {"path": "missing.txt"}}], "finalText": assistant_marker}, user_marker)
            seed = finish(source, start)
            save("seed-tool-observations", seed)
            before = originals(source, "source-before-compaction")
            active = sdk(source, "context")
            save("active-before-compaction", active)
            u = next(m for m in before if m["type"] == "user" and contains(m, user_marker))
            a = next(m for m in before if m["type"] == "assistant" and contains(m, assistant_marker))
            tool_messages = [m for m in before if m["type"] == "assistant" and any(
                p.get("type") == "tool" and p.get("name") == "read" for p in m.get("content", []))]
            parts = [(m["id"], p) for m in tool_messages for p in m["content"] if p.get("type") == "tool" and p.get("name") == "read"]
            check("seed-exact-originals", contains(active, user_marker) and len(parts) == 2 and
                {p["state"]["status"] for _, p in parts} == {"completed", "error"} and contains(parts, file_marker),
                {"user": u["id"], "assistant": a["id"], "tool_parts": [{"message": mid, "id": p["id"],
                    "status": p["state"]["status"]} for mid, p in parts]})
            value, outer, inner = native(reader, "search", {"query": user_marker}, "flag-disabled-search")
            check("flag-disabled-no-success", value is None and not inner and unavailable(outer, "search"),
                  {"inner_calls": len(inner), "outer_payload": outer_payload(outer)})
            host.close()
            host = boot("flag-enabled", True)
            first_results = []
            for attempt in range(8):
                v = result(reader, "search", {"query": user_marker}, "index-attempt-" + str(attempt))
                first_results.append(v)
                if contains(v, source) and contains(v, u["id"]):
                    break
                time.sleep(.25)
            check("search-index-eventual-user-match", contains(first_results[-1], source) and contains(first_results[-1], u["id"]),
                {"attempts": len(first_results), "first_matched": contains(first_results[0], u["id"]),
                 "index_build_state": "not exposed by result"})
            v = result(reader, "search", {"query": assistant_marker}, "assistant-search")
            check("assistant-discovery", contains(v, a["id"]))
            v = result(reader, "search", {"query": file_marker, "sessionID": source}, "tool-output-search")
            check("tool-output-not-indexed", not contains(v, file_marker) and not contains(v, tool_messages[0]["id"]))
            for m in [u, a, *tool_messages]:
                v = result(reader, "read", {"sessionID": source, "messageID": m["id"], "limit": 1, "full": True},
                           "before-read-" + m["id"])
                rows = v.get("messages", []) if isinstance(v, dict) else []
                expected_text = m.get("text") if m["type"] == "user" else "\n".join(
                    p["text"] for p in m.get("content", []) if p.get("type") == "text")
                check("historical-anchor-" + m["id"], len(rows) == 1
                      and rows[0].get("messageID") == m["id"] and rows[0].get("type") == m["type"]
                      and (not expected_text or rows[0].get("text") == expected_text))
            for mid, p in parts:
                v = result(reader, "read", {"sessionID": source, "messageID": mid, "limit": 1, "full": True},
                           "tool-read-" + p["id"])
                state = p["state"]
                rows = v.get("messages", []) if isinstance(v, dict) else []
                matching = [c for row in rows if row.get("messageID") == mid for c in row.get("calls", [])
                            if c.get("name") == p["name"] and c.get("status") == state["status"]
                            and json.loads(c.get("input", "null")) == state["input"]]
                expected = ("output", "\n".join(c["text"] for c in state.get("content", []) if c.get("type") == "text")) \
                    if state["status"] == "completed" else ("error", state["error"]["message"])
                check("tool-projection-" + p["id"], len(matching) == 1 and matching[0].get(expected[0]) == expected[1]
                      and not contains(v, p["id"]),
                      {"part_id_returned": contains(v, p["id"]), "exact_original": p,
                       "matching_projection": matching})
            start = event_count(root)
            request(host, "POST", f"/api/session/{source}/compact", {})
            idle(host, [source])
            Scenario(host, root).await_event(lambda e: e["type"] == "native-event" and e["data"].get("type") ==
                "session.compaction.ended" and e["data"].get("data", {}).get("sessionID") == source)
            after = originals(source, "source-after-compaction")
            postactive = sdk(source, "context")
            save("active-after-compaction", postactive)
            check("compaction-original-survives", sdk(source, "get", u["id"]) == u and
                all(sdk(source, "get", m["id"]) == m for m in [a, *tool_messages]), {"context_contains_original": contains(postactive, u["id"])})
            check("compaction-context-boundary", not contains(postactive, u["id"]))
            v = result(reader, "search", {"query": user_marker}, "post-compaction-search")
            check("post-compaction-search", contains(v, u["id"]))
            v = result(source, "read", {"sessionID": source, "messageID": u["id"], "limit": 1, "full": True},
                       "post-compaction-self-read")
            check("post-compaction-self-read-content", contains(v, user_marker) and contains(v, u["id"]))
            cross = session(projects[1])
            # Load the same local-only provider for the second owned location.
            previous = host.project
            try:
                host.project = projects[1]
                host.wait_roster("/api/plugin", "project2-plugins", lambda xs: any(
                    p["id"] == "loom.r06.fixture" and p.get("state", {}).get("status") == "active" for p in xs))
            finally:
                host.project = previous
            _, start = job(cross, {"finalText": "synthetic cross-project reply"}, cross_marker)
            finish(cross, start)
            cross_original = originals(cross, "cross-project-original")
            source_info, cross_info = [request(host, "GET", f"/api/session/{sid}") for sid in (source, cross)]
            save("project-identities", {"source": source_info, "cross": cross_info})
            check("different-native-projects", bool(source_info.get("projectID")) and
                source_info.get("projectID") != cross_info.get("projectID"))
            for scope in ("project", "all"):
                v = result(reader, "search", {"query": cross_marker, "scope": scope}, "cross-search-" + scope)
                check("cross-project-filter-" + scope, contains(v, cross) == (scope == "all"))
            v = result(reader, "read", {"sessionID": cross, "limit": 7, "full": True}, "cross-project-read")
            check("cross-project-read-content", contains(v, cross_marker),
                  "General native tool configuration only; not a source-specific release grant")
            denied = session(projects[0], "switched")
            v, outer, inner = native(denied, "read", {"sessionID": source, "messageID": u["id"], "full": True}, "deny-all-read")
            denied_history = originals(denied, "deny-all-history")
            denied_errors = [p.get("state", {}).get("error", {}).get("message", "")
                for m in denied_history for p in m.get("content", []) if p.get("type") == "tool" and p.get("name") == "execute"]
            check("deny-all-native-read", v is None and not inner and not contains(denied_history, user_marker)
                  and any('No tool named "execute" is currently available' in error for error in denied_errors),
                  {"outer": outer, "inner": inner, "persisted_errors": denied_errors})
            selective = session(projects[0], "selective")
            for name, params in (("search", {"query": user_marker}), ("read", {"sessionID": source, "messageID": u["id"], "full": True})):
                v, outer, inner = native(selective, name, params, "selective-denial-" + name)
                check("selective-tool-denial-" + name, v is None and not inner and unavailable(outer, name),
                      {"inner": inner, "outer_payload": outer_payload(outer),
                       "note": "Exact native registered action deny, not source-level ACL"})
            interrupted = session(projects[0])
            mark = "r06interrupted" + secrets.token_hex(8)
            key, start = job(interrupted, {"code": "return 1", "hold": "before"}, mark)
            Scenario(host, root).await_event(lambda e: e["type"] == "provider-held" and e["data"].get("job") == key)
            response = request(host, "POST", f"/api/session/{interrupted}/interrupt", {})
            jobs[key]["hold"] = None
            (root / "jobs.json").write_text(json.dumps(jobs))
            idle(host, [interrupted])
            interrupted_originals = originals(interrupted, "interrupted-before-restart")
            im = next(m for m in interrupted_originals if m["type"] == "user" and contains(m, mark))
            save("interruption-response", response)
            check("interrupted-native-turn", response.get("interrupted") is True or any(
                e.get("type") == "native-event" and e["data"].get("type") == "session.execution.interrupted"
                and e["data"].get("data", {}).get("sessionID") == interrupted for e in events(root, after=start)))
            host.close()
            host = boot("restart", True)
            check("restart-exact-originals", sdk(source, "get", u["id"]) == u and sdk(interrupted, "get", im["id"]) == im)
            for sid, mid, marker in ((source, u["id"], user_marker), (interrupted, im["id"], mark)):
                v = result(reader, "search", {"query": marker}, "restart-search-" + sid)
                check("restart-search-result-" + sid, contains(v, mid))
                v = result(reader, "read", {"sessionID": sid, "messageID": mid, "limit": 1, "full": True}, "restart-read-" + sid)
                check("restart-read-result-" + sid, contains(v, marker) and contains(v, mid))
            report["status"] = "PASS" if all(c["status"] == "PASS" for c in report["checks"]) else "UNPROVEN"
        except Exception:
            report["status"] = "UNPROVEN"
            report["error"] = traceback.format_exc()
        finally:
            if host is not None:
                host.close()
            try:
                snap = audit.finalize(output / "audit.ndjson")
                report["audit"] = {"rows": len(snap.events), "sha256": snap.sha256, "bytes": snap.byte_count}
            except Exception:
                report["status"] = "UNPROVEN"
                report["audit_error"] = traceback.format_exc()
            save("report", report)
            print(json.dumps(report, ensure_ascii=False, indent=2))
    return report

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for flag in ("repository", "opencode", "sdk-root", "report-directory"):
        parser.add_argument("--" + flag, required=True, type=Path)
    args = parser.parse_args()
    raise SystemExit(0 if run(args)["status"] == "PASS" else 1)
