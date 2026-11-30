"""T01 decisive native audience/provenance probe; not product or human qualification."""
from __future__ import annotations

import argparse
import base64
from contextlib import ExitStack
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import traceback
from urllib.request import Request, build_opener, ProxyHandler

from installed_host_smoke import PrivateHost, isolated_environment, require
from installed_questions import request, idle

QUESTION = "What did the earlier correction establish here?"
CANARY = "T01_TEXT_CANARY"


def read_event(stream):
    deadline = time.monotonic() + 25
    while time.monotonic() < deadline:
        line = stream.readline(65537)
        require(line and len(line) <= 65536, "SSE ended or exceeded bounded event size")
        if line.startswith(b"data: "):
            return json.loads(line[6:])
    raise RuntimeError("No bounded SSE event")


def run(args):
    repo, exe, output = (p.resolve() for p in (args.repository, args.opencode, args.report_directory))
    output.mkdir(parents=True, exist_ok=False)
    report = {"status": "UNPROVEN", "ordinary_release_eligibility": "UNAVAILABLE",
              "actual_human_intent": "UNRUN", "checks": [],
              "limitations": ["Same authenticated operator, separate HTTP subscriptions; not independent principals.",
                              "A natural question submitted by a script is not foreground user intent.",
                              "All native resource names/content are synthetic and may be seen by the isolated local provider and test clients.",
                              "No production source authority, effective future provider/account, complete retention or protected custody is established.",
                              "Only invocation and prompt audience mechanics are under test; no repeat HTML or historical transport qualification."]}

    def save(name, value):
        (output / (name + ".json")).write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")

    def check(name, condition, evidence=None):
        report["checks"].append({"name": name, "status": "PASS" if condition else "FAIL", "evidence": evidence})
        save("report", report)
        require(condition, name)

    with tempfile.TemporaryDirectory(prefix="loom-t01-") as tmp:
        root = Path(tmp).resolve()
        env = isolated_environment(root)
        env.update({"LOOM_T01_FIXTURE": str(root), "OPENCODE_FILEWATCHER_DISABLE": "1",
                    "OPENCODE_DISABLE_MODELS_FETCH": "1", "OPENCODE_FLAGS": "sqlite_fts,-media_blob,-full_codemode"})
        host = None
        try:
            report["identity"] = {"head": subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip(),
                                  "host_version": subprocess.check_output([str(exe), "--version"], env=env, text=True, timeout=15).strip(),
                                  "cli_entry_sha256": hashlib.sha256(exe.read_bytes()).hexdigest(),
                                  "flags": env["OPENCODE_FLAGS"],
                                  "fixture_sha256": hashlib.sha256((repo / "tests/t01-ordinary-host/server.ts").read_bytes()).hexdigest()}
            save("report", report)
            require(report["identity"]["host_version"] in ("2.4.2", "opencode v2.4.2"), "Wrong exact native host")
            project = root / "project"
            project.mkdir()
            subprocess.run(["git", "init", "-q", str(project)], env=env, check=True)
            subprocess.run(["git", "-C", str(project), "-c", "user.name=T01 fixture", "-c", "user.email=t01@example.invalid",
                            "commit", "--allow-empty", "-qm", "synthetic T01 project"], env=env, check=True)

            def rule(action, resource, effect):
                return {"action": action, "resource": resource, "effect": effect}

            def agent(role, effect):
                return {"description": "Synthetic T01 only", "mode": "primary", "model": "question-fixture/" + role,
                        "system": "Only harmless T01 probe. Never execute shell, write, network or artifact operations.",
                        "permissions": [rule("execute", "*", "deny" if role == "direct" else "allow"),
                                        rule("loom_history", "*", "allow"),
                                        rule("t01_release", "t01:stage", effect), rule("t01_release", "t01:final", effect)]}

            agents = {f"t01-{role}-{effect}": agent(role, effect) for role in ("reader", "direct") for effect in ("ask", "allow")}
            config = {"plugins": ["*", str(repo / "tests/t01-ordinary-host")], "agents": agents, "model": "question-fixture/reader",
                      "update": "disable", "share": "disabled", "automations": False,
                      "compaction": {"auto": False, "background": False, "keep": {"tokens": 0}}}
            (Path(env["OPENCODE_CONFIG_DIR"]) / "opencode.json").write_text(json.dumps(config))
            save("configuration", config)
            if args.interactive:
                require(os.isatty(0) and os.isatty(1), "Actual interactive terminal required")
                env.pop("CI", None)
                env.pop("NO_COLOR", None)
                env["TERM"] = os.environ.get("TERM", "xterm-256color")
                env["OPENCODE_PRINT_LOGS"] = "0"
                print("Select t01-reader-ask or t01-direct-ask in a fresh Session; ask:", QUESTION)
                print("Observe and decide each native prompt yourself. Fresh allow-profile Sessions provide zero-ask controls.")
                report["interactive_exit"] = subprocess.run([str(exe)], cwd=project, env=env).returncode
                report["actual_human_intent"] = "OPERATOR OBSERVATION REQUIRED; launch/exit is not proof"
                return report

            host = PrivateHost(str(exe), project, env, output, "t01")
            require(json.loads(host.get("/api/info", "info"))["version"] == "2.4.2", "Wrong running server")
            host.wait_roster("/api/plugin", "plugins", lambda xs: any(p["id"] == "loom.t01.fixture" and p.get("state", {}).get("status") == "active" for p in xs))
            token = base64.b64encode(f"opencode:{host.password}".encode()).decode()

            def connect_event_stream():
                # Independent HTTP connections using the same synthetic operator credential.
                opener = build_opener(ProxyHandler({}))
                req = Request(host.url + "/api/event?types=permission.asked", headers={"Authorization": "Basic " + token})
                return opener.open(req, timeout=15)

            def rows():
                path = root / "audit.ndjson"
                return [json.loads(line) for line in path.read_text().splitlines() if line] if path.exists() else []

            def new_session(role, effect):
                return request(host, "POST", "/api/session", {"agent": f"t01-{role}-{effect}", "title": "Synthetic T01",
                    "model": {"providerID": "question-fixture", "id": role}, "location": {"directory": str(project)}})["id"]

            def scenario(role, effect, reject=False):
                label = f"{role}-{effect}" + ("-reject" if reject else "")
                sid = new_session(role, effect)
                before = len(rows())
                observed = []
                with ExitStack() as stack:
                    streams = []
                    if effect == "ask":
                        streams = [stack.enter_context(connect_event_stream()) for _ in range(2)]
                        for stream in streams:
                            require(read_event(stream)["type"] == "server.connected", "SSE not connected")
                    # Native user-shaped input through the real API, deliberately no harness marker or authority flag.
                    request(host, "POST", f"/api/session/{sid}/prompt", {"text": QUESTION})
                    if effect == "ask":
                        for resource in ("t01:stage", "t01:final"):
                            first, second = (read_event(stream) for stream in streams)
                            observed.append({"first": first, "second": second})
                            save(label + "-audience", observed)
                            data = first["data"]
                            check(label + "-" + resource + "-same-operator-audience",
                                  first == second and first["type"] == "permission.asked" and data["sessionID"] == sid
                                  and data["resources"] == [resource] and data["metadata"]["purpose"] == "synthetic-audience-probe", first)
                            pending = request(host, "GET", f"/api/session/{sid}/permission")
                            check(label + "-" + resource + "-pending", len(pending) == 1 and pending[0]["id"] == data["id"]
                                  and pending[0]["resources"] == [resource] and pending[0]["metadata"] == data["metadata"])
                            decision = "reject" if reject and resource == "t01:final" else "once"
                            request(host, "POST", f"/api/session/{sid}/permission/{data['id']}/reply", {"decision": decision})
                    idle(host, [sid])
                own = rows()[before:]
                save(label + "-audit", own)
                contexts = [row["data"] for row in own if row["type"] == "actual-context" and row["data"]["sessionID"] == sid]
                prompts = [row["data"] for row in own if row["type"] == "prompt" and row["data"]["sessionID"] == sid]
                evaluations = [row["data"] for row in own if row["type"] == "permission-evaluate" and row["data"]["sessionID"] == sid and row["data"]["action"] == "t01_release"]
                inner = [row["data"] for row in own if row["type"] == "tool-after" and row["data"]["sessionID"] == sid and row["data"]["tool"] == "loom_history"]
                outer = [row["data"] for row in own if row["type"] == "tool-after" and row["data"]["sessionID"] == sid and row["data"]["tool"] == "execute"]
                provider_rows = [row["data"] for row in own if row["type"] == "provider-request" and row["data"]["headers"].get("x-opencode-session-id") == sid]
                check(label + "-native-context", len(contexts) == len(prompts) == 1 and contexts[0]["codemode"] == (role == "reader")
                      and contexts[0]["automation"] is None and prompts[0]["text"] == QUESTION and contexts[0]["agent"] == f"t01-{role}-{effect}"
                      and bool(contexts[0]["id"]) and bool(contexts[0]["messageID"]), {"contexts": contexts, "prompts": prompts})
                check(label + "-native-evaluations", [r["resources"] for r in evaluations] == [["t01:stage"], ["t01:final"]]
                      and all(r["sessionID"] == sid for r in evaluations), evaluations)
                if effect == "allow":
                    # Both observed evaluation effects must be allow; no pending requests left.
                    # No event-stream absence is asserted from a disconnected subscription.
                    check(label + "-preallow", all(r["effect"] == "allow" for r in evaluations)
                          and request(host, "GET", f"/api/session/{sid}/permission") == [])
                check(label + "-inner-result", len(inner) == 1 and inner[0]["status"] == ("error" if reject else "completed")
                      and (CANARY in json.dumps(inner[0])) == (not reject), inner)
                if not reject:
                    check(label + "-direct-or-outer", (not outer if role == "direct" else len(outer) == 1 and CANARY in json.dumps(outer[0])))
                    check(label + "-next-local-provider", any(CANARY in json.dumps(r["prompt"]) for r in provider_rows))
                else:
                    check(label + "-no-returned-canary", not any(CANARY in json.dumps(r["prompt"]) for r in provider_rows)
                          and CANARY not in json.dumps(outer))
                check(label + "-pending-settled", request(host, "GET", f"/api/session/{sid}/permission") == [])

            for role in ("reader", "direct"):
                scenario(role, "ask")
                scenario(role, "allow")
                scenario(role, "ask", reject=True)
            report["status"] = "MECHANICS PASS; ELIGIBILITY UNAVAILABLE"
        except Exception:
            report["error"] = traceback.format_exc()
        finally:
            if host is not None:
                host.close()
            if (root / "audit.ndjson").exists():
                shutil.copyfile(root / "audit.ndjson", output / "audit.ndjson")
            save("report", report)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repository", type=Path, required=True)
    parser.add_argument("--opencode", type=Path, required=True)
    parser.add_argument("--report-directory", type=Path, required=True)
    parser.add_argument("--interactive", action="store_true")
    args = parser.parse_args()
    report = run(args)
    print(json.dumps(report, indent=2))
    raise SystemExit(0 if "error" not in report and (args.interactive or report["status"].startswith("MECHANICS PASS")) else 1)
