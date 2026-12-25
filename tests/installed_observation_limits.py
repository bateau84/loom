"""Probe hook, provider and history boundaries with an isolated OpenCode host."""
import argparse
from contextlib import closing
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

from host_versions import SDK_VERSION
from installed_host_smoke import PrivateHost, installed_plugin_inventory, isolated_environment, require
from installed_questions import Scenario, events
from installed_skill_loads import install, load

# The two adjacent payloads straddle the 1,048,576-character hook limit on OpenCode 2.6.7.
CASES = {"small": 56626, "below": 524261, "above": 524262, "large": 550911, "recovery": 56626}
YUHAUL = "d8ec06d9c2a037a18872c503a45e3df9cf28b184"


def peer():
    """Fixed test MCP over stdio. No production services."""
    for line in sys.stdin:
        msg = json.loads(line)
        if "id" not in msg:
            continue
        method = msg["method"]
        if method == "initialize":
            result = {"protocolVersion": msg["params"]["protocolVersion"], "capabilities": {"tools": {}},
                      "serverInfo": {"name": "bounded", "version": "1"}}
        elif method == "tools/list":
            result = {"tools": [{"name": key, "description": "Synthetic bounded return.",
                                 "inputSchema": {"type": "object", "properties": {}}} for key in CASES]}
        elif method == "tools/call":
            size = CASES[msg["params"]["name"]]
            body = {"value": "X" * (size - len('{"value":""}'))}
            result = {"content": [{"type": "text", "text": json.dumps(body, separators=(",", ":"))}],
                      "structuredContent": body}
        else:
            result = {}
        print(json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": result}), flush=True)


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def context_probe(s):
    producer = s.session("asker")
    hook, text = load(s, producer)
    audit = events(s.root)
    # Match the same native invocation at the following context and provider boundaries.
    context, = [p["result"]["value"] for e in audit if e["type"] == "context"
                and e["data"]["sessionID"] == producer for m in e["data"]["messages"]
                for p in m["content"] if p.get("type") == "tool-result"
                and p["id"] == hook["id"] and p["name"] == "skill"]
    provider, = [p["output"]["value"] for e in audit if e["type"] == "provider-request"
                 for m in e["data"]["prompt"] if isinstance(m.get("content"), list)
                 for p in m["content"] if p.get("type") == "tool-result"
                 and p["toolCallId"] == hook["id"] and p["toolName"] == "skill"]
    reader = s.session("reader")
    page = s.invoke(reader, "history", {"operation": "skill-loads", "session_id": producer})
    row, = page["observations"]
    require(row["call_id"] == hook["id"] and row["message_id"] == hook["messageID"]
            and row["rendered_sha256"] == digest(text), "Wrong hook receipt")
    require(row["context_comparison"] == "changed", "Shortened context was not reported")
    snapshot, = s.invoke(reader, "record", row["context_source"]["query"])["items"]
    require(snapshot["data"]["receipt_id"] == row["source"]["record_id"]
            and snapshot["data"]["content_sha256"] == digest(context)
            and "yyyyyyyyyy" not in json.dumps(snapshot), "Wrong context sample or body retained")
    require(context == provider and len(provider.encode()) < len(text.encode())
            and "full output saved to" in provider, "Requalify host shortening behaviour")
    return reader, {"context_comparison": row["context_comparison"], "hook_bytes": len(text.encode()), "context_bytes": len(context.encode()),
                    "provider_bytes": len(provider.encode()), "receipt_matches_hook": True,
                    "receipt_matches_provider": digest(provider) == row["rendered_sha256"],
                    "context_matches_provider": True}


def envelope_probe(s, reader, key):
    owner = s.session("asker")
    params = '{type:"all"}' if key == "validate_doc" else "{}"
    seen = s.command(owner, f"const r=await tools.bounded.{key}({params}); return JSON.stringify(r).length")
    calls = [e["data"] for e in seen if e["type"] == "tool-after" and e["data"]["sessionID"] == owner]
    call, = [c for c in calls if c["tool"] == "bounded_" + key]
    outer, = [c for c in calls if c["tool"] == "execute"]
    require(call["status"] == outer["status"] == "completed", "A native call failed")
    size = int(outer["result"]["output"]["output"])
    if key in CASES:
        require(size == CASES[key], "Unexpected Code Mode result size")
    result = call["result"]
    require("content" in result and "output" in result, "Requalify the native envelope")
    # Compare with JS string length, not UTF-8 file length.
    compact = json.dumps(result, ensure_ascii=False, separators=(",", ":"))
    chars = len(compact.encode("utf-16-le")) // 2
    history = s.invoke(reader, "history", {"operation": "read", "session_id": owner,
                       "record_kinds": ["observation"], "match": "bounded"})
    items = [r["observation"] for r in history["records"] if r["observation"]["call_id"] == call["id"]]
    phases = [r["phase"] for r in items]
    require(phases.count("started") == 1, "Missing or ambiguous start")
    start, = [r for r in history["records"] if r["observation"]["phase"] == "started" and r["observation"]["call_id"] == call["id"]]
    finish, = [r for r in items if r["phase"] == "finished"]
    require(finish["finish_pairing"] == "paired" and finish["start_id"] == start["source"]["record_id"]
            and finish["status"] == "completed", "Lost native finish or wrong attribution")
    if key in ("below", "above"):
        expected = 1048575 if key == "below" else 1048577
        require(chars == expected, "Requalify the boundary fixture")
    flagged = key in ("above", "large", "validate_doc")
    if flagged:
        require(finish["capture_gap"] is True and finish["capture_gap_reason"] == "result-processing-limit"
                and finish["result_digest"] is None, "Missing explicit bounded gap")
        gaps = s.invoke(reader, "history", {"operation": "read", "session_id": owner,
                        "record_kinds": ["observation"], "has_gaps": True})
        require(any(r["observation"]["start_id"] == finish["start_id"] for r in gaps["records"]),
                "Reader cannot find the terminal gap")
    else:
        require(not finish["capture_gap"] and "capture_gap_reason" not in finish and finish["result_digest"],
                "Small-result control failed")
    return {"code_mode_chars": size, "hook_chars": chars, "phases": phases,
            "capture_gap": flagged, "reason": finish.get("capture_gap_reason")}


def run(args, root):
    repo = Path(__file__).resolve().parents[1]
    plugin = args.plugin.resolve()
    package = installed_plugin_inventory(args.artifact, plugin,
                                         json.loads((repo / "package.json").read_text())["version"], SDK_VERSION)
    env = isolated_environment(root)
    env["LOOM_QUESTION_FIXTURE"] = str(root)
    project = root / "project"
    command = [sys.executable, "-B", str(Path(__file__).resolve()), "--stdio"]
    cases = CASES
    if args.yuhaul:
        subprocess.run(["git", "clone", "-q", "--no-checkout", "--no-hardlinks", str(args.yuhaul.resolve()),
                        str(project)], env=env, check=True)
        subprocess.run(["git", "checkout", "-q", "--detach", YUHAUL], cwd=project, env=env, check=True)
        command = [str(args.okf.resolve())]
        cases = ("get_index", "validate_doc")
    else:
        subprocess.run(["git", "init", "-q", str(project)], env=env, check=True)
    config = {"plugins": ["*", str(plugin), str(repo / "tests/question-host")],
              "agents": {"question-" + role: {"description": "Private " + role, "mode": "primary",
                         "model": "question-fixture/" + role, "system": "Follow the local scripted provider."}
                         for role in ("asker", "reader")},
              "mcp": {"servers": {"bounded": {"type": "local", "command": command}}},
              "model": "question-fixture/reader", "update": "disable", "share": "disabled", "automations": False}
    (Path(env["OPENCODE_CONFIG_DIR"]) / "opencode.json").write_text(json.dumps(config))
    (project / ".loom.yaml").write_text("instructions: {enabled: false}\nledger: {capture: automatic}\n")
    install(Path(env["HOME"]), ("y" * 99 + "\n") * 800)
    (root / "jobs.json").write_text("{}")
    with closing(PrivateHost(str(args.opencode.absolute()), project, env, root, "probe")) as host:
        version = json.loads(host.get("/api/info", "version"))["version"]
        host.wait_roster("/api/plugin", "plugins", lambda xs: all(
            any(p["id"] == name and p.get("state", {}).get("status") == "active" for p in xs)
            for name in ["loom", "loom.question.fixture"]))
        s = Scenario(host, root)
        reader, skill = context_probe(s)
        reports = {key: envelope_probe(s, reader, key) for key in cases}
    print(json.dumps({"host": version, "artifact": package["artifact_sha256"], "skill": skill,
                      "calls": reports}, indent=2))


if __name__ == "__main__":
    if sys.argv[1:] == ["--stdio"]:
        peer()
    else:
        parser = argparse.ArgumentParser(description=__doc__)
        for name in ("opencode", "plugin", "artifact"):
            parser.add_argument("--" + name, type=Path, required=True)
        parser.add_argument("--yuhaul", type=Path, help="Trusted local YuHaul repository, cloned at the tested revision")
        parser.add_argument("--okf", type=Path, help="Trusted okf-mcp executable for the YuHaul probe")
        args = parser.parse_args()
        if bool(args.yuhaul) != bool(args.okf):
            parser.error("Supply --yuhaul and --okf together")
        with tempfile.TemporaryDirectory(prefix="loom-limits-") as directory:
            run(args, Path(directory).resolve())
