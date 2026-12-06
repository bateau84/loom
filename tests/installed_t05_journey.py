"""Installed controlled T05 vertical witness. Not production qualification.

Use the exact packed core and real existing loom.record/loom.history tools,
not a fixture semantic tool or directly inserted semantic ledger rows.
"""
from __future__ import annotations
import argparse, errno, hashlib, json, os, secrets, shutil, subprocess, tempfile, time
from pathlib import Path
from contextlib import nullcontext
from installed_host_smoke import PrivateHost, isolated_environment, require
from installed_instruction_variants import verify_host_version
from installed_historical_evidence import verify_candidate
from installed_questions import request, idle, events, event_count, result_value
from installed_t08_observations import Capture, composed_journey, dump, owner_inputs
from t08_stopped_gate import abandon, claim, digest, inventory, private_directory, seal
from t08_fixture_support import VARIANTS, fixture_inputs, install_owner_probe

QUESTION = "What do we know about watcher teardown and icon loss?"

T08_BASE = "8cc119b22be74ce9be884f85478c443302c8650a"
T08_PATHS = {
    "tests/T08-H1.md", "tests/installed_t05_journey.py",
    "tests/installed_t08_observations.py", "tests/t05-host/server.ts",
    "tests/t08_fixture_support.py", "tests/test_t08_fixture_support.py",
    "tests/t08_stopped_gate.py", "tests/test_t08_stopped_gate.py",
}


def t08_context(args, repo, config, identity):
    """Bind the actual executable/install/overlay and source inputs, no credentials."""
    def git(*argv):
        return subprocess.check_output(["git", "-C", str(repo), *argv], text=True)
    subprocess.run(["git", "-C", str(repo), "merge-base", "--is-ancestor",
                    T08_BASE, args.expect_head], check=True)
    changed = set(git("diff", "--name-only", "-z", T08_BASE, args.expect_head).split("\0")) - {""}
    require(changed <= T08_PATHS, "Candidate exceeds test-only T08 allowlist")
    require(os.getpid() == 1, "T08 requires the private PID namespace operator invocation")
    require(bool(args.t08_authority_confirmed and os.environ.get("GH_TOKEN")),
            "Current scoped read-only authority and eligible private profile not confirmed")

    def executable(path):
        resolved = Path(path).resolve(strict=True)
        return {"path": str(resolved), "sha256": digest(resolved)}

    node, gh = shutil.which("node"), shutil.which("gh")
    require(node and gh, "Pinned host prerequisites unavailable")
    require(subprocess.check_output([node, "--version"], text=True).strip().startswith("v22."),
            "Node 22 required")
    require(subprocess.check_output([str(args.bun.resolve()), "--version"], text=True).strip() == "1.4.2",
            "Bun 1.4.2 required")
    roots = [repo / "node_modules", args.plugin.resolve().parent,
             args.opencode.absolute().parent.parent]
    require(all(p.name == "node_modules" and p.is_dir() for p in roots),
            "Expected pinned operator dependency layout unavailable")
    dependency_trees = {}
    for root in roots:
        encoded = json.dumps(inventory(root), sort_keys=True, separators=(",", ":")).encode()
        dependency_trees[str(root.resolve())] = hashlib.sha256(encoded).hexdigest()
    return {"identity": identity, "source_tree": git("rev-parse", "HEAD^{tree}").strip(),
            "base": T08_BASE, "overlay": sorted(changed), "repository": str(repo),
            "variant": args.t08_variant, "fixture_inputs": config,
            "input_file": ({"path": str(args.t08_inputs.resolve()), "sha256": digest(args.t08_inputs)}
                           if args.t08_inputs else None),
            "owner_inputs": owner_inputs(), "profile": "controlled-installed-T08/private-namespace",
            "uid": os.geteuid(), "path": os.environ.get("PATH"),
            "executables": {"node": executable(node), "gh": executable(gh),
                            "bun": executable(args.bun), "opencode": executable(args.opencode),
                            "python": executable(shutil.which("python3"))},
            "dependency_trees": dependency_trees}


def t08_gate_failure(output, error):
    # Never rewrite the sealed receipts for a rejected attempt. No error text,
    # credentials, or approval contents are written into this append-only log.
    private_directory(output)
    path = output / "fixture-gate-attempts.ndjson"
    flags = os.O_WRONLY | os.O_CREAT | os.O_APPEND | os.O_NOFOLLOW
    with os.fdopen(os.open(path, flags, 0o600), "a", encoding="utf-8") as stream:
        stream.write(json.dumps({"event": "resume-rejected", "error_type": type(error).__name__,
                                 "at_ns": time.time_ns()}) + "\n")

CREDENTIAL_ENV = ("GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN")


def mount_options(text, mountpoint):
    """Options of the topmost mount at exactly `mountpoint` in /proc/self/mountinfo text, or None."""
    found = None
    for line in text.splitlines():
        fields = line.split()
        if len(fields) > 5:
            point = fields[4].replace("\\040", " ").replace("\\011", "\t").replace("\\012", "\n").replace("\\134", "\\")
            if point == mountpoint:
                found = fields[5].split(",")
    return found


def preflight_identity():
    return {"pid": os.getpid(), "euid": os.geteuid(), "egid": os.getegid(), "groups": sorted(os.getgroups())}


def preflight_write_probe(directory):
    """Try to create a file in the approved payload; a kernel-enforced read-only mount must refuse with EROFS."""
    probe = Path(directory) / ".t08-preflight-write-probe"
    try:
        fd = os.open(probe, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except OSError as error:
        return {"refused": True, "errno": error.errno}
    os.close(fd)
    os.unlink(probe)
    return {"refused": False, "errno": None}


ACTIVATION_PROBE_HANDLE = "sk1_preflight_activation_probe"      # never issued by any record: the real core must answer, not a store


def preflight_boot(args, root, output):
    """Boot the exact host with the actual plugin and initialize the real Loom core; local state only, no fixture store.

    Exactly the journey's own two-step launch: the legacy location probe, the disposable store preparation (the real paired
    backup/promotion, nothing sealed, no producer or owner), then the normal composition that creates the real core. Initialization
    of that core needs the prepared state (it fails at its own `state-directory` stage without it), so reaching the tool call is
    itself evidence. The proof that the core initialized and its registration is usable is then taken from the host's own tool path: one scripted session calls the
    registered `loom_history` tool with a handle nothing ever issued, and the core itself must answer with its public result
    format. A host that booted a wrapper without the core produces no such result (the legacy probe branch returns before it).
    """
    repo = args.repository.resolve()
    env = isolated_environment(root)
    env.update({"LOOM_T05_FIXTURE": str(root), "LOOM_T05_PACKAGE": str(args.plugin.resolve()), "OPENCODE_FILEWATCHER_DISABLE": "1",
                "OPENCODE_DISABLE_MODELS_FETCH": "1", "OPENCODE_FLAGS": "sqlite_fts,-media_blob,-full_codemode"})
    evidence = root / "host-evidence"
    evidence.mkdir()
    verify_host_version(subprocess.check_output([str(args.opencode.resolve()), "--version"], env=env, text=True, timeout=15).strip())
    project = root / "project"
    project.mkdir()
    subprocess.run(["git", "init", "-q", str(project)], env=env, check=True)
    subprocess.run(["git", "-C", str(project), "-c", "user.name=T05 fixture", "-c", "user.email=t05@example.invalid",
                    "commit", "--allow-empty", "-qm", "synthetic T05"], env=env, check=True)
    (project / ".loom.yaml").write_text("agents: {}\ninstructions: {enabled: false}\nledger: {capture: off}\n"
                                       "learning: {incremental: false, interpretation: {enabled: false}}\n")
    def rule(action, resource, effect): return {"action": action, "resource": resource, "effect": effect}
    def agent(role):
        return {"description": "Controlled T05 only", "mode": "primary", "model": "question-fixture/" + role,
                "system": "Use only the controlled local witness.",
                "permissions": [rule("execute", "*", "deny" if role == "direct" else "allow"), rule("loom_record", "*", "allow"),
                                rule("loom_history", "*", "allow"), rule("read", "*", "allow")]}
    config = {"plugins": ["*", str(repo / "tests/t05-host")], "agents": {f"t05-{role}": agent(role) for role in ("reader", "direct")},
              "model": "question-fixture/reader", "update": "disable", "share": "disabled", "automations": False,
              "compaction": {"auto": False, "background": False, "keep": {"tokens": 0}}}
    (Path(env["OPENCODE_CONFIG_DIR"]) / "opencode.json").write_text(json.dumps(config))
    (root / "jobs.json").write_text("{}")
    def boot(label, extra):
        started = PrivateHost(str(args.opencode.resolve()), project, {**env, **extra}, evidence, label)
        try:
            started.wait_roster("/api/plugin", "plugins", lambda rows: any(p["id"] == "loom.t05.fixture" and p.get("state", {}).get("status") == "active" for p in rows))
            return started
        except Exception:
            started.close()
            raise
    probe = boot("t05-preflight-location", {"LOOM_T05_PROBE": "1"})
    probe.close()
    require((root / "location.json").is_file(), "Actual project identity missing")
    subprocess.run([str(args.bun.resolve()), str(repo / "tests/t05-host/prepare.ts"), str(root), env["XDG_STATE_HOME"]],
                   cwd=repo, env=env, check=True, timeout=90, stdin=subprocess.DEVNULL)
    (root / "jobs.json").write_text("{}")
    host = boot("t05-preflight", {})
    try:
        version = json.loads(host.get("/api/info", "info"))["version"]
        package = json.loads((args.plugin.resolve() / "package.json").read_text())
        sid = request(host, "POST", "/api/session", {"agent": "t05-direct", "title": "Synthetic T05 preflight",
                                                      "model": {"providerID": "question-fixture", "id": "direct"}, "location": {"directory": str(project)}})["id"]
        nonce = secrets.token_hex(8)
        job = {"nonce": nonce, "name": "history", "role": "direct", "prompt": "Preflight activation probe " + nonce,
               "input": {"operation": "inspect", "handle": ACTIVATION_PROBE_HANDLE}}
        (root / "jobs.json").write_text(json.dumps({sid: job}))
        start = event_count(root)
        request(host, "POST", f"/api/session/{sid}/prompt", {"text": job["prompt"]})
        idle(host, [sid], timeout=60)
        activation = activation_evidence(events(root, after=start), sid)
        return {"host": host, "opencode_version": version, "plugin_active": True, "plugin_version": package["version"],
                "location_identity": (root / "location.json").is_file(), "core_activation": activation}
    except Exception:
        host.close()
        raise


def activation_evidence(rows, sid):
    """Reduce the audited host events of the one probe call to bounded facts about the real core's answer; no body is kept."""
    ours = [e for e in rows if (e.get("data") or {}).get("sessionID") == sid and e.get("type") in ("tool-before", "tool-after")]
    called = [e for e in ours if (e["data"] or {}).get("tool") in ("loom_history", "loom.history")]
    after = [e for e in called if e["type"] == "tool-after"]
    result = {"tool_calls": len([e for e in called if e["type"] == "tool-before"]), "completions": len(after), "core_answered": False}
    if len(after) != 1:
        return result
    data = after[0]["data"]
    result["status"] = data.get("status")
    content = ((data.get("result") or {}).get("content"))
    text = content if isinstance(content, str) else "\n".join(p.get("text", "") for p in (content or []) if isinstance(p, dict) and p.get("type") == "text")
    result["public_format"] = next((f for f in ("loom-semantic-history/v1", "loom-semantic-record/v1") if f in text), None)
    result["public_failure"] = '"kind": "failure"' in text or '"kind":"failure"' in text
    result["core_answered"] = result["public_format"] is not None or result["public_failure"]
    result["result_utf8_bytes"] = len(text.encode("utf-8"))
    return result


def bring_up_loopback():
    """Bring `lo` up in the current network namespace (a fresh namespace starts with it down); no external tool needed."""
    import fcntl, socket, struct
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        flags = struct.unpack("16sH", fcntl.ioctl(sock, 0x8913, struct.pack("16sH", b"lo", 0)))[1]      # SIOCGIFFLAGS
        fcntl.ioctl(sock, 0x8914, struct.pack("16sH", b"lo", flags | 0x1))                              # SIOCSIFFLAGS: IFF_UP


def preflight_network(connect=None, proc=Path("/proc/net")):
    """What the kernel says about this namespace's reachability, and one refused attempt at a reserved documentation address.

    The address is TEST-NET-1 (RFC 5737), never assigned to a host; with no route the kernel refuses the connect locally (ENETUNREACH)
    and nothing is sent. The evidence is the interface list, the routing table and that refusal, not a configuration flag.
    """
    import socket
    interfaces = sorted(line.split(":", 1)[0].strip() for line in (proc / "dev").read_text().splitlines()[2:] if ":" in line)
    routes = [line for line in (proc / "route").read_text().splitlines()[1:] if line.strip()]
    def attempt(address):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
                sock.settimeout(3)
                sock.connect(address)
            return {"refused": False, "errno": None}
        except OSError as error:
            return {"refused": True, "errno": error.errno}
    external = (connect or attempt)(("192.0.2.1", 9))
    loopback = (connect or attempt)(("127.0.0.1", 9))          # nothing listens there: refused locally, proves lo is usable and fast-fails
    return {"interfaces": interfaces, "routes": len(routes), "external_connect": external, "loopback_connect": loopback}


def preflight_tool_versions(args, root=None):
    """Run each snapshot tool's own `--version` HERE, inside the preflight namespaces, and record what ran (version and digest).

    The host binary needs a private writable HOME and state directories (the same isolated environment the host boot uses)."""
    found = {}
    env = isolated_environment(Path(root) if root is not None else Path(args.report_directory) / "scratch" / "tools-env")
    for name, path in (("node", getattr(args, "node", None)), ("bun", args.bun), ("opencode", args.opencode)):
        if path is None:
            continue
        real = Path(path).resolve()
        result = subprocess.run([str(real), "--version"], env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=30)
        found[name] = {"exit": result.returncode, "version": result.stdout.strip().splitlines()[-1] if result.stdout.strip() else "",
                       "sha256": digest(real)}
    return found


def run_preflight(args, boot=None, *, identity=None, write_probe=None, mounts=None, candidate=None, environ=None, network=None, loopback=None,
                  versions=None):
    """Credential-free host compatibility check: no token, owner call, fixture, producer, marker or claim is involved.

    Run inside the intended mount and PID namespace from the protected read-only snapshot. Every check is recorded in
    preflight.json (PASS or FAIL); a failed check fails the phase. Nothing outside the disposable report directory is written.
    """
    environ = os.environ if environ is None else environ
    if any(k in environ for k in CREDENTIAL_ENV):
        raise RuntimeError("Preflight is credential-free; a token is present in the environment")
    if getattr(args, "t08_inputs", None) is not None or getattr(args, "t08_authority_confirmed", False):
        raise RuntimeError("Preflight takes no fixture input and carries no fixture or authority flag")
    identity, write_probe = identity or preflight_identity, write_probe or preflight_write_probe
    mounts = mounts or (lambda: Path("/proc/self/mountinfo").read_text())
    candidate, boot = candidate or verify_candidate, boot or preflight_boot
    repo, output = args.repository.resolve(), args.report_directory.resolve()
    output.mkdir(parents=True, exist_ok=False, mode=0o700)
    snapshot = repo.parent
    reasons = []
    receipt = {"format": "loom-t08-preflight/v1", "status": "FAIL", "time_ns": time.time_ns(), "reasons": reasons,
                            "credentials": {"GH_TOKEN_present": False, "refused_names": list(CREDENTIAL_ENV)},
                            "fixture_created": False, "owner_calls": 0}
    host = None
    try:
        who = identity()
        receipt["namespace"] = who
        if who.get("pid") != 1:
            reasons.append("not PID 1 of a private PID namespace")
        if who.get("euid") != 0 or who.get("egid") != 0:
            reasons.append("unexpected effective identity (the fixture phases run as root inside the namespace)")
        options = mount_options(mounts(), str(snapshot))
        probe = write_probe(snapshot / "repo")
        receipt["read_only"] = {"snapshot_mount": str(snapshot), "mount_options": options, "write_probe": probe}
        if options is None or "ro" not in options:
            reasons.append("the approved snapshot is not a read-only mount of its own")
        if probe.get("refused") is not True or probe.get("errno") != errno.EROFS:
            reasons.append("a write into the approved payload was not refused by a read-only filesystem (EROFS)")
        try:
            (loopback or bring_up_loopback)()
        except OSError as error:
            reasons.append(f"loopback could not be brought up: {error.strerror}")
        seen_network = (network or preflight_network)()
        receipt["network"] = seen_network
        if seen_network["interfaces"] != ["lo"] or seen_network["routes"] != 0:
            reasons.append("the namespace has network interfaces or routes beyond private loopback")
        if seen_network["external_connect"].get("refused") is not True or seen_network["external_connect"].get("errno") != errno.ENETUNREACH:
            reasons.append("an external address was not refused by the kernel (ENETUNREACH)")
        if seen_network["loopback_connect"].get("refused") is not True or seen_network["loopback_connect"].get("errno") != errno.ECONNREFUSED:
            reasons.append("private loopback is not usable")
        if reasons:       # identity, mount and network are proven BEFORE anything of the snapshot is executed or the host is started
            raise RuntimeError("isolation, mount or identity facts failed; no snapshot tool and no host was started")
        scratch = output / "scratch"
        scratch.mkdir(mode=0o700)
        receipt["tools"] = (versions or preflight_tool_versions)(args)
        if any(t.get("exit") != 0 for t in receipt["tools"].values()):
            reasons.append("a snapshot tool could not report its version inside the namespace")
        identity_check = candidate(args, repo)
        receipt["candidate"] = {"source_head": identity_check.get("source_head"), "runtime_files_checked": identity_check.get("runtime_files_checked"),
                                "runtime_sha256_digest": hashlib.sha256(json.dumps(identity_check.get("runtime_sha256"), sort_keys=True).encode()).hexdigest()}
        if identity_check.get("source_head") != args.expect_head:
            reasons.append("the executed snapshot is not the expected candidate head")
        booted = boot(args, scratch / "host", output)
        host = booted["host"]
        receipt["host"] = {"opencode_version": booted["opencode_version"], "plugin_active": booted["plugin_active"],
                           "plugin_version": booted["plugin_version"], "location_identity": booted["location_identity"],
                           "opencode_sha256": digest(args.opencode.resolve()), "bun_sha256": digest(args.bun.resolve())}
        receipt["core_activation"] = booted.get("core_activation")
        activation = booted.get("core_activation") or {}
        if not (activation.get("core_answered") is True and activation.get("tool_calls") == 1 and activation.get("completions") == 1 and
                activation.get("status") == "completed" and activation.get("public_format") == "loom-semantic-history/v1"):
            reasons.append("the real Loom core did not answer through its registered tool in the host")
        if not (booted["plugin_active"] and booted["location_identity"]):
            reasons.append("the host booted without the active plugin or its project identity")
        if booted["plugin_version"] != args.expect_plugin_version:
            reasons.append("the booted plugin is not the expected version")
    except Exception as error:
        reasons.append(f"{type(error).__name__}: {error}")
    finally:
        if host is not None:
            host.close()
    receipt["status"] = "FAIL" if reasons else "PASS"
    dump(output / "preflight.json", receipt)
    if reasons:
        raise RuntimeError("Preflight failed: " + "; ".join(reasons))
    return receipt


def run(args):
    if getattr(args, "t08_phase", None) == "preflight":
        return run_preflight(args)
    repo, output = args.repository.resolve(), args.report_directory.resolve()
    t08 = getattr(args, "t08_variant", None)
    phase = getattr(args, "t08_phase", None)
    resume = phase == "resume"
    external = bool(t08 or args.t06_github or args.t07_document or args.t07_continuity)
    if t08:
        os.umask(0o077)
        require(phase in ("prepare", "resume", "abandon"), "T08 requires an explicit phase")
        if phase == "abandon":
            abandon(output)
            return
    else:
        require(phase is None and not getattr(args, "t08_authority_confirmed", False),
                "T08 flags require a T08 variant")
    if not resume:
        output.mkdir(parents=True, exist_ok=False, mode=0o700 if t08 else 0o777)
    capture = Capture(output) if t08 and not resume else None
    report = {"status":"UNPROVEN", "production_authority":"UNAVAILABLE", "cases":[]}
    if t08:
        report.update(status="INCOMPLETE OBSERVATIONS", variant=t08, acceptance="NOT ASSESSED",
                      host_profile="existing controlled installed T05/T06/T07; scripted engineering only")
    host = None
    claimed = False
    context = None
    try:
        identity = verify_candidate(args, repo)
        fixture_config = fixture_inputs(t08, getattr(args, "t08_inputs", None)) if t08 else None
        if t08:
            context = t08_context(args, repo, fixture_config, identity)
            if resume:
                approved = claim(output, context, args.t08_authority_confirmed)
                claimed = True
                report = json.loads((output/"report.json").read_bytes())
                require(report["status"] == "STOPPED FIXTURE PREPARED"
                        and report["variant"] == t08
                        and report["owner_inputs"] == context["owner_inputs"]
                        and report["identity"] == identity
                        and report["stopped_store"] == report["final_store"],
                        "Stopped fixture receipt is not the exact prepared input")
                capture = Capture(output, resume=True)
                capture.note("fixture-resume-claimed", sha256=approved)
                report["fixture_gate"] = "VERIFIED BEFORE REOPEN"
                report["fixture_ready_sha256"] = approved
                report["status"] = "INCOMPLETE OBSERVATIONS"
            else:
                dump(output/"fixture-inputs.json", fixture_config)
                report["fixture_input_sha256"] = digest(output/"fixture-inputs.json")
        report["identity"] = identity
        with (nullcontext(output/"fixture") if t08 else tempfile.TemporaryDirectory(prefix="loom-t05-")) as tmp:
            root = Path(tmp).resolve()
            if t08 and not resume:
                root.mkdir(mode=0o700)
            try:
                env = isolated_environment(root)
                host_output=output
                if external:
                    require(bool(os.environ.get("GH_TOKEN")), "Scoped read-only GitHub Actions token unavailable")
                    env.update({"GH_TOKEN":os.environ["GH_TOKEN"],"GH_HOST":"github.com","LOOM_T06_GITHUB":"1" if (args.t06_github or t08) else "0","LOOM_T07_DOCUMENT":"1" if (args.t07_document or t08) else "0",
                                "LOOM_T07_CONTINUITY":"1" if args.t07_continuity else "0", "LOOM_T08_COMPOSED":"1" if t08 else "0"})
                    host_output=root/"host-evidence"
                    if not resume:
                        host_output.mkdir()
                    if capture:
                        if resume:
                            # Existing sealed shim and its original trace are retained.
                            # Revalidate current read access using the existing allowed
                            # repository and completed run endpoints, before host boot.
                            gh = context["executables"]["gh"]["path"]
                            for endpoint, expected in (
                                ("/repos/bateau84/loom", 1378151150),
                                ("/repos/bateau84/loom/actions/runs/47153775923/attempts/1", 47153775923),
                            ):
                                raw = subprocess.check_output([gh, "api", "--method", "GET", endpoint,
                                                               "--jq", ".id"], env=env, timeout=30,
                                                              stderr=subprocess.DEVNULL, text=True)
                                require(raw.strip() == str(expected), "Current owner identity/read access unavailable")
                                capture.note("resume-owner-read-check", endpoint=endpoint, id=expected)
                            env["PATH"] = str(root/"observed-bin") + os.pathsep + env["PATH"]
                        else:
                            report["owner_probe"] = install_owner_probe(root, env, output)
                env.update({"LOOM_T05_FIXTURE":str(root), "LOOM_T05_PACKAGE":str(args.plugin.resolve()),
                            "OPENCODE_FILEWATCHER_DISABLE":"1", "OPENCODE_DISABLE_MODELS_FETCH":"1",
                            "OPENCODE_FLAGS":"sqlite_fts,-media_blob,-full_codemode"})
                verify_host_version(subprocess.check_output([str(args.opencode.resolve()),"--version"],env=env,text=True,timeout=15).strip())
                project = root/"project"
                if not resume:
                    project.mkdir()
                    subprocess.run(["git","init","-q",str(project)],env=env,check=True)
                    subprocess.run(["git","-C",str(project),"-c","user.name=T05 fixture","-c","user.email=t05@example.invalid",
                                    "commit","--allow-empty","-qm","synthetic T05"],env=env,check=True)
                fixture_yaml="agents: {}\ninstructions: {enabled: false}\nledger: {capture: off}\n"
                if capture: fixture_yaml+="learning: {incremental: false, interpretation: {enabled: false}}\n"
                if not resume:
                    (project/".loom.yaml").write_text(fixture_yaml)
                    if capture: (output/"fixture-loom.yaml").write_text(fixture_yaml)
                else:
                    require((project/".loom.yaml").read_text() == fixture_yaml, "Stopped Loom profile changed")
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
                config_path = Path(env["OPENCODE_CONFIG_DIR"])/"opencode.json"
                if not resume:
                    config_path.write_text(json.dumps(config))
                else:
                    require(json.loads(config_path.read_bytes()) == config, "Stopped host profile changed")
                def boot(label, extra):
                    h=PrivateHost(str(args.opencode.resolve()),project,{**env,**extra},host_output,label)
                    try:
                        require(json.loads(h.get("/api/info","info"))["version"]=="2.4.2","Wrong running host")
                        h.wait_roster("/api/plugin","plugins",lambda rows:any(p["id"]=="loom.t05.fixture" and p.get("state",{}).get("status")=="active" for p in rows))
                        return h
                    except Exception:
                        h.close();raise
                if not resume:
                    host=boot("t05-location",{"LOOM_T05_PROBE":"1"})
                    require((root/"location.json").is_file(),"Actual project identity missing")
                    host.close();host=None
                    subprocess.run([str(args.bun.resolve()),str(repo/"tests/t05-host/prepare.ts"),str(root),env["XDG_STATE_HOME"]],
                                   cwd=repo,env=env,check=True,timeout=90)
                    jobs={}
                    (root/"jobs.json").write_text("{}")
                else:
                    jobs = json.loads((root/"jobs.json").read_bytes())
                host=boot("t08-resumed" if resume else "t05",{})
                if resume:
                    reopened = capture.snapshot(root,"ordinary-fixture-reopened")
                    require(reopened == report["stopped_store"], "Reopened Store identity/rows changed before consumer")
                def session(role):
                    return request(host,"POST","/api/session",{"agent":"t05-"+role,"title":"Synthetic T05",
                        "model":{"providerID":"question-fixture","id":role},"location":{"directory":str(project)}})["id"]
                def drive_native(sid, decision):
                    require(decision in ("once", "reject"), "Unsupported controlled reply")
                    deadline=time.monotonic()+60
                    replied=set()
                    while time.monotonic()<deadline:
                        pending=request(host,"GET",f"/api/session/{sid}/permission")
                        if pending:
                            require(len(pending)==1, "Multiple pending native assertions")
                            item=pending[0]
                            metadata=item.get("metadata",{})
                            require(metadata.get("purpose")=="historical-engineering-evidence" and metadata.get("recipient_session_id")==sid,
                                    "Unexpected native permission audience")
                            if item["id"] not in replied:
                                require(len(replied)<24 and (decision!="reject" or not replied), "Unexpected repeated native prompt")
                                capture.note("native-asked", session=sid, request=item)
                                reply={"decision":decision}
                                result=request(host,"POST",f"/api/session/{sid}/permission/{item['id']}/reply",reply)
                                capture.note("native-reply", session=sid, request_id=item["id"], reply=reply, result=result)
                                replied.add(item["id"])
                        elif sid not in request(host,"GET","/api/session/active"):
                            break
                        time.sleep(.05)
                    else:
                        raise RuntimeError("Controlled permission observation deadline")
                    capture.note("native-prompt-count", session=sid, replies=len(replied))

                def invoke(sid,role,name,value,prompt=None,final_action=None,cancelled=False,permission_reply=None):
                    nonce=secrets.token_hex(8)
                    jobs[sid]={"nonce":nonce,"name":name,"role":role,"input":value,"prompt":prompt or "Controlled T05 action "+nonce,"pauseFinal":bool(final_action)}
                    (root/"jobs.json").write_text(json.dumps(jobs))
                    start=event_count(root)
                    observation = capture.begin(sid, jobs[sid], start) if capture else None
                    if capture:
                        try:
                            request(host,"POST",f"/api/session/{sid}/prompt",{"text":jobs[sid]["prompt"]})
                            if permission_reply is not None:
                                drive_native(sid,permission_reply)
                            if final_action:
                                deadline=time.monotonic()+30
                                def at_barrier():
                                    return any(e["type"]=="final-ready" and e["data"]["sessionID"]==sid for e in events(root,after=start))
                                while time.monotonic()<deadline and not at_barrier():
                                    if any(e["type"]=="tool-after" and e["data"].get("sessionID")==sid for e in events(root,after=start)):break
                                    time.sleep(.05)
                                ready=at_barrier()
                                capture.note("final-barrier",session=sid,reached=ready,invocation=observation)
                                if ready:
                                    try: final_action()
                                    finally: (root/("release-"+nonce)).write_text("release")
                            idle(host,[sid],timeout=120)
                        finally:
                            rows=events(root,after=start)
                            own=[e for e in rows if e["type"]=="tool-after" and e["data"].get("sessionID")==sid]
                            nested=[e for e in own if e["data"].get("tool") in ("loom_"+name,"loom."+name)]
                            captured=capture.finish(observation,rows,nested)
                            try: capture.note("native-pending-after",session=sid,requests=request(host,"GET",f"/api/session/{sid}/permission"))
                            except Exception as error: capture.note("native-pending-observation-error",session=sid,error_type=type(error).__name__)
                        return captured
                    request(host,"POST",f"/api/session/{sid}/prompt",{"text":jobs[sid]["prompt"]})
                    if final_action:
                        deadline=time.monotonic()+30
                        while time.monotonic()<deadline and not any(e["type"]=="final-ready" and e["data"]["sessionID"]==sid for e in events(root,after=start)):
                            time.sleep(.05)
                        ready=any(e["type"]=="final-ready" and e["data"]["sessionID"]==sid for e in events(root,after=start))
                        require(ready,"Missing consumer final barrier")
                        if ready:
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
                    if external:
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
                if resume:
                    roles = report["fixture_roles"]
                    a,b,c,noise = (roles[key] for key in ("A","B","C","noise"))
                else:
                    a,b,c,noise=[session("reader") for _ in range(4)]
                def add(sid,statement,semantic,kind="concern",**extra):
                    r=invoke(sid,"reader","record",{"operation":"add","kind":kind,"statement":statement,"semantic":{"version":1,**semantic},**extra})
                    require(r is not None and r.get("format")=="loom-semantic-record/v1","Missing actual ordinary producer acknowledgement")
                    return r
                if external:
                    def restart(label="restart", review=False):
                        nonlocal host
                        host.close();host=None
                        if capture:
                            snapshot=capture.snapshot(root,label+"-stopped")
                            if review:
                                require(phase == "prepare", "Unexpected producer-phase restart")
                                for name in ("location.json","prepared.json"):
                                    shutil.copyfile(root/name,output/name)
                                report["stopped_store"] = snapshot
                                report["fixture_gate"] = "STOPPED; INDEPENDENT APPROVAL PENDING"
                                capture.note("fixture-stopped", store=snapshot)
                                return
                        host=boot("t06-restart",{})
                        if capture: capture.snapshot(root,label+"-reopened")
                    if t08:
                        def set_permissions(sid, role, extra):
                            permissions=agent(role)["permissions"]+extra
                            capture.note("native-policy", session=sid, rules=permissions)
                            result=request(host,"PATCH",f"/api/session/{sid}",{"permissions":permissions})
                            capture.note("native-policy-response", session=sid, result=result)
                            return result
                        def interrupt(sid):
                            result=request(host,"POST",f"/api/session/{sid}/interrupt?resume=false")
                            capture.note("native-interrupt",session=sid,result=result)
                            return result
                        composed_journey(root, report, capture, t08, fixture_config, (a,b,c,noise), session, add, invoke, restart, set_permissions, interrupt, resume=resume)
                    elif args.t07_document:run_t07_document(root,report,a,add,invoke,restart)
                    elif args.t07_continuity:run_t07_continuity(root,report,a,add,invoke,restart)
                    else:run_t06_github(root,report,a,add,invoke,restart)
                    return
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
                diagnosis_claim={"kind":"claim","claim":diagnosis["claims"][0]["id"]}
                contrary=add(b,"Contrary reproduction leaves the subscription active.",{"relations":[{"kind":"challenges","target":diagnosis_claim,"scope":"Isolated reproduction only"}]})
                # Same actual recipient consumes the acknowledgement's separate typed claim offer.
                claim_offer=next(r["reference"] for r in diagnosis["record_references"] if r["target"]["kind"]=="claim")
                correction=add(a,"Partial correction excludes one teardown path.",{"relations":[{"kind":"addresses","target":claim_offer,"scope":"Only the mock subscription"}]})
                add(a,"Scoped A check: watcher teardown absent under the mocked lifecycle.",{"relations":[{"kind":"assesses","target":diagnosis_claim,"scope":"Mocked lifecycle only"}],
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
                    parts=[]; offset=0; stream_digest=None
                    while True:
                        require(original["kind"]=="original" and original["status"]=="available","Exact original unavailable")
                        fragment=original["fragment"]
                        require(fragment["from"]==offset and fragment["to"]-offset==len(fragment["content_json"].encode("utf-16-le"))//2 and 0<fragment["to"]-offset<=8192,"Original fragments did not advance exactly")
                        require(stream_digest is None or stream_digest==fragment["content_json_sha256"],"Stream changed")
                        stream_digest=fragment["content_json_sha256"];parts.append(fragment["content_json"]);offset=fragment["to"]
                        if offset==fragment["total_characters"]:break
                        next_action=next(n for n in original["navigation"] if n["purpose"]=="continue")
                        original=invoke(sid,role,"history",next_action["input"])
                    encoded="".join(parts)
                    require(hashlib.sha256(encoded.encode()).hexdigest()==stream_digest,"Reconstructed canonical stream mismatch")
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
                independent=add(c,"Watcher teardown: separate C observation remains unresolved.",{})
                dependent=add(c,"Watcher teardown: B-dependent interpretation must not leak.",{"evidence":[{"ref":{"kind":"known","ref":{"kind":"pin","pin":contrary["record"]}},"role":"support"}]})
                revoke_sid=session("direct")
                before=invoke(revoke_sid,"direct","history",{"operation":"discover","question":QUESTION})
                require(before["status"]=="available" and before["view"]["selection"],"Missing original selection for revocation")
                deny="loom:evidence:inspect:session:"+b+":view:engineering-history"
                def revoke_b():
                    rules=agent("direct")["permissions"]+[rule("read",deny,"deny")]
                    request(host,"PATCH",f"/api/session/{revoke_sid}",{"permissions":rules})
                revoked=invoke(revoke_sid,"direct","history",{"operation":"open-report","handle":before["view"]["selection"]},final_action=revoke_b)
                require(revoked["kind"]=="failure" and revoked["status"]=="invalidated" and "view" not in revoked,"Final revocation released previous page")
                fresh=invoke(revoke_sid,"direct","history",{"operation":"discover","question":QUESTION})
                require(fresh["status"]=="available","Fresh independent A/C recovery unavailable")
                words=json.dumps(fresh,ensure_ascii=False)
                require("Watcher teardown could" in words and "separate C observation" in words and "B-dependent interpretation" not in words and "Contrary reproduction" not in words,"Fresh query leaked B-dependent material or lost independent A/C")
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
                if (capture or not external) and (root/"audit.ndjson").exists():
                    shutil.copyfile(root/"audit.ndjson",output/("audit-resumed.ndjson" if resume else "audit.ndjson"))
                if capture:
                    if not resume:
                        for name in ("location.json","prepared.json"):
                            if (root/name).is_file(): shutil.copyfile(root/name,output/name)
                    if (root/"prepared.json").is_file():
                        try: report["final_store"]=capture.snapshot(root,"resumed-final-stopped" if resume else "final-stopped")
                        except Exception as error:
                            capture.note("final-snapshot-error",error_type=type(error).__name__)
                            if t08 and not resume: raise
    except BaseException as error:
        if t08: report["status"] = "INCOMPLETE OBSERVATIONS"
        if capture: capture.note("runner-error", error_type=type(error).__name__, error=str(error))
        elif resume and output.is_dir(): t08_gate_failure(output, error)
        raise
    finally:
        if not resume or claimed:
            (output/("report-resumed.json" if resume else "report.json")).write_text(json.dumps(report,indent=2))
        if t08 and phase == "prepare" and report.get("status") == "STOPPED FIXTURE PREPARED":
            # All host shutdown, diagnostics, and receipt writes precede the
            # manifest. No approval marker is produced by this driver.
            try:
                require(report["stopped_store"] == report["final_store"], "Stopped Store changed while preparing receipts")
                require(t08_context(args, repo, fixture_config, verify_candidate(args, repo)) == context,
                        "Candidate or installed dependencies changed during preparation")
                seal(output, context)
            except BaseException as error:
                report["status"] = "STOPPED FIXTURE UNSEALED"
                capture.note("fixture-seal-error", error_type=type(error).__name__)
                (output/"report.json").write_text(json.dumps(report,indent=2))
                raise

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
    report["status"]="CONTROLLED INSTALLED ACTUAL DOCUMENT CONTINUITY JOURNEY PASS"

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for name in ("repository","opencode","plugin","artifact","report-directory","bun"):p.add_argument("--"+name,type=Path,required=True)
    p.add_argument("--node",type=Path,default=None)
    p.add_argument("--expect-head",required=True);p.add_argument("--expect-plugin-version",required=True)
    mode=p.add_mutually_exclusive_group()
    mode.add_argument("--t06-github",action="store_true")
    mode.add_argument("--t07-document",action="store_true")
    mode.add_argument("--t07-continuity",action="store_true")
    mode.add_argument("--t08-variant", choices=tuple(VARIANTS))
    p.add_argument("--t08-inputs", type=Path, help="Bounded synthetic fixture parameter JSON")
    p.add_argument("--t08-phase", choices=("prepare","resume","abandon","preflight"))
    p.add_argument("--t08-authority-confirmed", action="store_true",
                   help="Operator confirms current eligible private profile and existing scoped read-only token; not Reviewer approval")
    run(p.parse_args())
