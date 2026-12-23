"""Shared, disposable OpenCode host for resource feasibility probes only."""
import json
import os
import shutil
import subprocess
import tempfile
from contextlib import contextmanager
from pathlib import Path

from installed_host_smoke import PrivateHost, isolated_environment, require
from installed_questions import Scenario, audit_session


@contextmanager
def probe(label, plugin, permissions=None, *, fixture=None, pool=None):
    executable = shutil.which(os.environ.get("OPENCODE", "opencode"))
    require(bool(executable), "Install OpenCode or set OPENCODE to its executable path")
    tests = Path(__file__).resolve().parent
    with tempfile.TemporaryDirectory(prefix="loom-resource-") as temp:
        root = Path(temp).resolve()
        env = isolated_environment(root)
        env["LOOM_QUESTION_FIXTURE"] = str(root)
        if pool:
            env["LOOM_TEST_POOL"] = str(pool)
        if label in ("launch", "manager"):
            env["LOOM_OPENCODE_242_FIXTURE"] = str(root)
        project = root / "project"
        subprocess.run(["git", "init", "-q", str(project)], env=env, check=True)
        if pool:
            (Path(env["OPENCODE_CONFIG_DIR"]) / ".loom.yaml").write_text("""resources:
  enabled: true
  capacity: {cpu: 2, memory: 512MiB}
  defaults: {cpu: 2, memory: 512MiB, duration: 2m}
  reservations: {allow-exclusive: true, allow-unlimited: true}
""")
            (project / ".loom.yaml").write_text("resources: {defaults: {cpu: 1}}\n")
            (project / ".loom.local.yaml").write_text("resources: {defaults: {memory: 256MiB}}\n")
        agents = {
            "question-" + role: {
                "description": role + " resource probe",
                "mode": "primary",
                "model": "question-fixture/" + role,
                "system": "Follow the deterministic local verification script.",
            }
            for role in ("asker", "reader", "respondent", "switched")
        }
        if permissions is not None:
            agents["question-asker"]["permissions"] = permissions
        config = {
            "plugins": ["*", str(Path(plugin).resolve()), str(fixture or tests / "question-host")],
            "agents": agents,
            "model": "question-fixture/asker",
            "update": "disable",
            "share": "disabled",
            "automations": False,
        }
        (Path(env["OPENCODE_CONFIG_DIR"]) / "opencode.json").write_text(json.dumps(config))
        (root / "jobs.json").write_text("{}")
        with audit_session(root):
            host = PrivateHost(str(Path(executable).absolute()), project, env, root, label)
            try:
                version = json.loads(host.get("/api/info", "info"))["version"]
                print(f"{label}: OpenCode {version}", flush=True)
                expected = {"loom.resource." + label, "loom.question.fixture"}
                host.wait_roster("/api/plugin", "plugins", lambda xs: expected <= {
                    p["id"] for p in xs if p.get("state", {}).get("status") == "active"
                })
                yield Scenario(host, root), root
            finally:
                host.close()
