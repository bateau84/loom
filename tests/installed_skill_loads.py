"""Native OpenCode skill return -> durable Loom history -> fresh review, no inference."""
import argparse
import hashlib
import json
import secrets
import subprocess
import tempfile
from contextlib import closing
from pathlib import Path

from host_versions import HOST_VERSION, SDK_VERSION
from installed_host_smoke import PrivateHost, installed_plugin_inventory, isolated_environment, require
from installed_questions import Scenario, event_count, events, idle, request

SKILL = "agent-run-audit"


def install(directory, marker):
    path = directory / ".agents/skills" / SKILL
    path.mkdir(parents=True)
    (path / "SKILL.md").write_text(f"---\nname: {SKILL}\ndescription: Private handoff fixture.\n---\n{marker}\n")
    (path / "ASSESSMENT.md").write_text(f"{marker}: what if the service is unavailable?\n")
    return path


def load(s, session):
    job = secrets.token_hex(8)
    s.jobs[job] = {"nativeSkill": True}
    (s.root / "jobs.json").write_text(json.dumps(s.jobs))
    start = event_count(s.root)
    request(s.host, "POST", f"/api/session/{session}/prompt", {"text": "LOOM_HARNESS_JOB:" + job})
    s.await_event(lambda e: e["type"] == "native-event" and e["data"]["type"] == "session.execution.succeeded"
                  and e["data"]["data"].get("sessionID") == session)
    idle(s.host, [session])
    calls = [e for e in events(s.root, after=start) if e["type"] in ("tool-before", "tool-after")
             and e["data"]["sessionID"] == session and e["data"]["tool"] == "skill"]
    require([e["type"] for e in calls] == ["tool-before", "tool-after"], "Missing native hook pair")
    before, after = (e["data"] for e in calls)
    require(after["status"] == "completed" and before["id"] == after["id"]
            and before["input"] == {"id": SKILL} and not after.get("codemode"), "Expected native skill load")
    content = after["result"]["content"]
    if isinstance(content, list):
        require(len(content) == 1 and content[0]["type"] == "text", "Requalify native result shape")
        content = content[0]["text"]
    return after, content


def run(args, root):
    repo = Path(__file__).resolve().parents[1]
    plugin = args.plugin.resolve()
    package = installed_plugin_inventory(args.artifact, plugin,
                                         json.loads((repo / "package.json").read_text())["version"], SDK_VERSION)
    project = root / "project"
    project.mkdir()
    env = isolated_environment(root)
    env["LOOM_QUESTION_FIXTURE"] = str(root)
    subprocess.run(["git", "init", "-q", str(project)], env=env, check=True)
    config = {"plugins": ["*", str(plugin), str(repo / "tests/question-host")],
              "agents": {"question-" + role: {"description": "Private " + role, "mode": "primary",
                         "model": "question-fixture/" + role, "system": "Follow the local scripted provider."}
                         for role in ("asker", "reader")},
              "model": "question-fixture/reader", "update": "disable", "share": "disabled", "automations": False}
    (Path(env["OPENCODE_CONFIG_DIR"]) / "opencode.json").write_text(json.dumps(config))
    (project / ".loom.yaml").write_text("instructions: {enabled: false}\nledger: {capture: automatic}\n"
                                       "agents:\n  question-reader:\n    roles: [assessment, qa]\n")
    global_path = install(Path(env["HOME"]), "GLOBAL_LENS")
    if args.duplicate:
        local_path = install(project, "PROJECT_LENS")
    (root / "jobs.json").write_text("{}")

    def start(label):
        return closing(PrivateHost(str(args.opencode.absolute()), project, env, root, label))

    def ready(host):
        require(json.loads(host.get("/api/info", "version"))["version"] == args.version, "Unexpected host")
        host.wait_roster("/api/plugin", "plugins", lambda xs: all(
            any(p["id"] == name and p.get("state", {}).get("status") == "active" for p in xs)
            for name in ["loom", "loom.question.fixture"]))
        return Scenario(host, root)

    with start("producer") as host:
        s = ready(host)
        producer = s.session("asker")
        receipt, text = load(s, producer)
        selected = local_path if args.duplicate and "PROJECT_LENS" in text else global_path
        require(("GLOBAL_LENS" in text) != ("PROJECT_LENS" in text), "Ambiguous registry selection")
        if args.duplicate:
            other = global_path if selected == local_path else local_path
            (other / "QA.md").write_text("WRONG_INSTALLATION\n")
        s.invoke(producer, "record", {"operation": "add", "kind": "result", "statement": "I used reported-only"})
    with start("review") as host:
        s = ready(host)
        reader = s.session("reader")
        require(reader != producer, "Expected independent reader")
        page = s.invoke(reader, "history", {"operation": "skill-loads", "session_id": producer})
        require(page["skill_ids"] == [SKILL] and len(page["observations"]) == 1 and
                page["navigation"]["next"] is None and "reported-only" not in json.dumps(page), "Wrong receipt set")
        require(page["reader_capture"]["new_skill_receipts"] == "eligible",
                "The restarted reader should allow new receipts")
        gaps = page["skill_gaps"]
        require(gaps["boundaries_examined"] == 2 and not gaps["truncated"] and
                not any(gaps[key] for key in ("unfinished_starts", "degraded_starts", "unpaired_finishes",
                                              "failed_calls", "omitted_returns")), "Unexpected producer skill gaps")
        row = page["observations"][0]
        require(row["agent"] == "question-asker" and row["message_id"] == receipt["messageID"] and
                row["call_id"] == receipt["id"] and row["work_ref"] is None and
                row["rendered_sha256"] == hashlib.sha256(text.encode()).hexdigest(), "Wrong native attribution")
        require(row["context_comparison"] == "same", "Expected the complete short skill in the next context")
        source = s.invoke(reader, "record", row["source"]["query"])["items"]
        require(len(source) == 1 and source[0]["data"]["rendered_sha256"] == row["rendered_sha256"]
                and "_LENS" not in json.dumps(source), "Source missing or body disclosed")
        opts = {"skill": SKILL, "response_format": "json"}
        lens = s.invoke(reader, "assessment", opts)
        require(lens["available"] is True and "unavailable" in lens["content"] and
                Path(lens["path"]).resolve() == (selected / "ASSESSMENT.md").resolve(), "Wrong companion")
        require(s.invoke(reader, "qa", opts)["available"] is False, "Missing QA must stay missing")
    print(json.dumps({"host": args.version, "artifact": package["artifact_sha256"], "duplicate": args.duplicate,
                      "selected": "global" if selected == global_path else "project", "restart": "PASS"}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("opencode", "plugin", "artifact"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--version", default=HOST_VERSION)
    parser.add_argument("--duplicate", action="store_true")
    with tempfile.TemporaryDirectory(prefix="loom-skills-") as directory:
        run(parser.parse_args(), Path(directory).resolve())
