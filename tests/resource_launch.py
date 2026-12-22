"""Probe OpenCode native shell identity propagation. Requires the disposable question fixture."""
import argparse
import os
import json
import sys
import secrets
import shutil
import tempfile
import time
from pathlib import Path

from installed_host_smoke import require
from installed_questions import events, idle, request
from resource_probe import probe

TESTS = Path(__file__).resolve().parent
# All calls receive byte-identical input. Only the hook can supply the token.
COMMAND = """cat /proc/self/cgroup > ".group-${LOOM_PROBE_TOKEN:-missing}"
printf '%s\\n' "${LOOM_PROBE_TOKEN:-missing}" >> .starts
for i in $(seq 1 200); do
  if [ -e .release ]; then printf 'COMPAT_SHELL_FINISHED:%s\\n' "${LOOM_PROBE_TOKEN:-missing}"; exit 0; fi
  sleep 0.05
done
exit 1"""


def provider(directory):
    """Use a private copy so the compatibility fixture itself is unchanged."""
    target = Path(directory) / "question-host"
    shutil.copytree(TESTS / "question-host", target, ignore=shutil.ignore_patterns("node_modules"))
    source = target / "server.ts"
    lines = source.read_text().splitlines()
    indices = [i for i, line in enumerate(lines) if "COMPAT_SHELL_FINISHED" in line and "command:" in line]
    require(len(indices) == 1, "Check upstream compatibility shell fixture before running")
    i, = indices
    require(lines[i+1].strip() == "timeout: 100,", "Recheck native shell timeout")
    lines[i] = "            command: " + json.dumps(COMMAND) + ","
    lines[i+1] = "            timeout: 20000,"
    source.write_text("\n".join(lines) + "\n")
    return target


def install_launcher(root):
    # Only the short-lived systemd client uses the real user manager.
    # Restore the disposable host runtime directory for the approved shell.
    runtime = os.environ["XDG_RUNTIME_DIR"]
    launcher = root / "launcher"
    launcher.write_text("#!" + sys.executable + "\n" + f"runtime = {runtime!r}\n" + r"""
import os, uuid
from pathlib import Path
import sys
token = str(uuid.UUID(os.environ["LOOM_PROBE_TOKEN"]))
shell = os.environ.pop("LOOM_ORIGINAL_SHELL")
with (Path(__file__).parent / "launches").open("a") as log:
    print(token, file=log)
private = os.environ["XDG_RUNTIME_DIR"]
os.environ["XDG_RUNTIME_DIR"] = runtime
os.execvp("systemd-run", ["systemd-run", "--user", "--scope", "--quiet",
    "--unit=loomprobe" + token.replace("-", "") + ".scope", "--expand-environment=no",
    "-p", "CPUQuota=100%", "-p", "MemoryMax=256M", "-p", "RuntimeMaxSec=15s",
    "--", "env", "XDG_RUNTIME_DIR=" + private, shell, *sys.argv[1:]])
""")
    launcher.chmod(0o700)


def run(s, root, managed=False):
    if managed:
        install_launcher(root)
    project = root / "project"
    started = project / ".starts"
    sessions = [s.session("asker") for _ in range(3)]
    jobs = {}
    for session, effect in zip(sessions, ("allow", "allow", "deny")):
        permissions = [{"action": "*", "resource": "*", "effect": effect}]
        if effect == "deny":
            # Keep the tool visible while denying the command under test.
            permissions.extend({"action": action, "resource": "echo harmless", "effect": "allow"}
                               for action in ("shell", "bash"))
        request(s.host, "PATCH", f"/api/session/{session}", {"permissions": permissions})
        jobs[session] = secrets.token_hex(8)
    (root / "jobs.json").write_text(json.dumps({job: {"compatibilityShell": True} for job in jobs.values()}))
    try:
        for session, job in jobs.items():
            request(s.host, "POST", f"/api/session/{session}/prompt", {"text": "LOOM_HARNESS_JOB:" + job})
        end = time.monotonic() + 8
        while time.monotonic() < end:
            if started.exists() and len(started.read_text().splitlines()) >= 2:
                break
            time.sleep(.05)
        overlap = started.exists() and len(started.read_text().splitlines()) == 2
    finally:
        (project / ".release").touch()
    idle(s.host, sessions)
    rows = [json.loads(line) for line in (root / "launch.jsonl").read_text().splitlines()]
    after = [e["data"] for e in events(root) if e["type"] == "tool-after" and e["data"]["tool"] == "shell"]
    trace = events(root)
    print(json.dumps({"denied_session_shell_visible": any(
        e["type"] == "provider-request" and e["data"].get("headers", {}).get("x-opencode-session-id") == sessions[2]
        and any(t["name"] == "shell" for t in e["data"].get("tools", [])) for e in trace),
        "permission_checks": [e["data"].get("action") for e in trace if e["type"] == "permission-evaluate"],
        "denied_before": any(r.get("session") == sessions[2] for r in rows)}), flush=True)
    starts = started.read_text().splitlines() if started.exists() else []
    result = assess(sessions, rows, after, starts, overlap)
    if managed:
        launches = (root / "launches").read_text().splitlines() if (root / "launches").exists() else []
        groups = [(project / (".group-" + token)).read_text().strip() for token in starts]
        scopes = ["loomprobe" + token.replace("-", "") + ".scope" for token in starts]
        print(json.dumps({"launcher_count": len(launches), "scope_count": sum(
            g.split("/")[-1] in scopes for g in groups)}), flush=True)
        require(sorted(launches) == sorted(starts) and [g.split("/")[-1] for g in groups] == scopes
                and result["before_hook_to_shell_identity"] == "OBSERVED",
                "UNPROVEN: no verified session-to-scope match")
        result["scope"] = "Two matched systemd scopes and zero denied launches. No aggregate or expiry claim."
    print(json.dumps(result))


def assess(sessions, rows, after, starts, overlap):
    hooks = [r for r in rows if r["kind"] == "shell"]
    calls = [r for r in rows if r["kind"] == "before" and r["session"] in sessions[:2]]
    tokens = {r["session"]: r["token"] for r in calls}
    terminal = {r["sessionID"]: r for r in after}
    deny = terminal.get(sessions[2], {})
    error = deny.get("error", {}).get("error", {})
    denied = deny.get("status") == "error" and error.get("_tag") == "Permission.BlockedError"
    print(json.dumps({"starts": len(starts), "overlap": overlap, "shell_hooks": len(hooks),
                      "hook_fields": hooks[0]["keys"] if hooks else [], "denied": denied,
                      "native_status": [terminal.get(s, {}).get("status") for s in sessions],
                      "allowed_results_match": [bool(tokens.get(s)) and "COMPAT_SHELL_FINISHED:" + tokens[s] in
                                                json.dumps(terminal.get(s, {}).get("result")) for s in sessions[:2]],
                      "context_present": [bool(h["token"]) for h in hooks]}), flush=True)
    require(denied and len(after) == 3 and len(starts) == 2, "UNPROVEN: check native denial and start count")
    require(overlap and len(calls) == 2 and len(set(tokens.values())) == 2, "UNPROVEN: simultaneous shell calls required")
    for session in sessions[:2]:
        entry = terminal[session]
        require(entry["status"] == "completed" and "COMPAT_SHELL_FINISHED:" in json.dumps(entry["result"]),
                "UNPROVEN: shell result missing")
    # A pre-launch preparation hook can also fire on the denied session.
    # Match real starts and session-specific results, not hook count.
    matched = all(sum(h["token"] == token for h in hooks) == 1 for token in tokens.values()) and (
        sorted(starts) == sorted(tokens.values())) and all(
        "COMPAT_SHELL_FINISHED:" + tokens[s] in json.dumps(terminal[s]["result"]) for s in sessions[:2])
    return {"before_hook_to_shell_identity": "OBSERVED" if matched else "NOT ESTABLISHED",
            "scope": "One concurrent pair and one denial. No cgroup placement or general permission ordering claim."}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--managed", action="store_true", help="test native shell launcher on Linux with user systemd")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(dir=TESTS, prefix=".launch-") as temp:
        with probe("launch", TESTS / "resource-launch", fixture=provider(temp)) as pair:
            run(*pair, managed=args.managed)
