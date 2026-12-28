---
type: Architectural Specification
title: "ARS-020 — Resource reservations"
description: "How agents share a bounded Linux workload pool, wait without polling and run ordinary commands under a booking."
tags: [loom, resources, opencode, linux, specification]
timestamp: 2026-12-28T00:00:00Z
---

# ARS-020 — Resource reservations

**Draft implementation, Linux only.** The opt-in manager shares one pool per OS user across projects and OpenCode processes. The [adapter](../../../src/resources.ts) holds the native tool call while queued. The [coordinator](../../../src/resource_manager.py) serializes admission in SQLite and places approved shell commands in systemd scopes. The requirements below remain the target contract. See the limits of this increment before enabling it.

## Enable and verify

Use an executable checkout or installation containing `src/resource_manager.py`, a Linux user systemd manager, cgroup v2 with delegated CPU and memory controllers and a writable swap limit, `/usr/bin/python3` (3.11+), `busctl`, `systemctl` and `systemd-run` with `--expand-environment=no`. The installed test targets OpenCode 2.5.1. Repeat it on other hosts before relying on the hook behaviour.

Managed commands get no swap allowance. Both the shared pool and every booking must expose `memory.swap.max` set to `0`. A machine with no active swap still needs the control file. Existing slices without the cap block new admissions and launches. For an upgrade, let outstanding bookings drain, stop any remaining **empty** legacy slices and restart the participating hosts. Loom does not retune live slices. Commands outside the managed pool keep their host policy.

Put the following example in the **global** `.loom.yaml`. Loom first uses `$OPENCODE_CONFIG_DIR`, otherwise `$XDG_CONFIG_HOME/opencode` or `~/.config/opencode`. Choose capacity to leave room for other applications.

```yaml
resources:
  enabled: true
  capacity:
    cpu: 6
    memory: 10GiB
  defaults:
    cpu: 2
    memory: 3GiB
    duration: 30m
  reservations:
    allow-exclusive: true
    allow-unlimited: false
    start-grace: 2m
```

Only this layer can enable reservations, set CPU and memory limits or change reservation rules. Both limits are required when enabled. Exclusive and unlimited bookings default to disabled. Start grace defaults to two minutes. Omitted request defaults use one CPU, half the configured memory (rounded down to whole MiB, minimum 1 MiB) and 30 minutes. A request for both full limits requires exclusive permission, including numeric requests and defaults. A request can still exhaust a single dimension.

A project `.loom.yaml` can supply only request defaults under `resources`. A developer can override individual defaults again in `.loom.local.yaml`. For example, this project inherits the global duration.

```yaml
resources:
  defaults:
    cpu: 4
    memory: 6GiB
```

Each layer must fit the global budget. Use whole CPUs, positive integer MiB or GiB and durations in s, m or h. A default of `unlimited` needs global permission. Project defaults are inert without global enablement. Disallowed keys and invalid values use Loom's normal configuration errors. New reservations and inspection read current defaults. Existing grants and queued amounts stay fixed. A configuration error does not prevent status, release or cancellation.

Restart the participating OpenCode hosts. Ask an agent to call `loom_resource` with `{"operation":"inspect"}`. Check for capacity `[6,10240]` in CPU equivalents and MiB before booking. An absent tool means the feature is unavailable. Inspect startup warnings and check that the helper is executable. Do not assume ordinary commands are capped. Without enabled configuration the adapter registers no hooks or tool.

A session can book with `{"operation":"reserve","capacity":"auto"}`, then use ordinary native shell calls once the result is `granted`. Check `status` when necessary. Finish with `release`. If release reports `draining`, running descendants still own capacity. Repeat release after they exit to clear the local session binding. Use `cancel` to stop owned work. An expired binding prevents accidental unrestricted retries until explicitly released. A waiting call ends with `closed` on timeout or withdrawal. Host cancellation may instead interrupt the pending tool.

The pool uses `/run/user/<uid>/loom-resources` and transient units under `loomresources.slice`. Hosts sharing the pool must agree on capacity and reservation rules while bookings exist. Restart to change global controls. To resize or disable, drain bookings and close all participating hosts first. Check `systemctl --user status loomresources.slice`. Stop the empty slice with `systemctl --user stop loomresources.slice` before changing the budget and restarting. Stopping a populated slice terminates its workloads.

### Limits of this increment

- A live adapter associates a session with a random booking generation. The coordinator verifies its host PID and process start time. A lost host is reconciled on subsequent transactions. There is no always-running daemon. If all hosts crash, a surviving unlimited scope may need operator intervention. Idle sessions keep their bookings. Prefer finite durations.
- Queue changes wake subscribed hosts, with a bounded recheck for lost notifications. Restart does not replay commands, restore a waiting model turn or transfer a grant. Live downsizing, per-booking operator controls and durable synthetic resumption are outstanding.
- Command placement is cooperative. Shell launch failures are visible and no automatic unrestricted retry occurs. Shell calls without bookings and external workers remain outside the pool. The adapter does not diagnose every termination or establish equivalence for all shells and permission prompts.

Run `python3 -m unittest discover -s tests -p test_resource_manager.py` for accounting checks. After `bun install --frozen-lockfile`, run `python3 tests/resource_manager.py` for the isolated two-host exercise. It uses the production adapter, a private policy and a scripted provider, with no paid inference or changes to your machine configuration.

Coder, Reviewer and Debugger can run verification concurrently without each claiming the laptop's entire budget. The operator sets a ceiling below machine capacity. Agents choose how much of that pool they need and how long they need it. A waiting agent can yield until its turn without spending model turns checking availability.

## First use

Suppose the operator makes 12 CPU equivalents and 20 GiB available. Coder holds 6 and 8 GiB. Reviewer holds 4 and 6 GiB. Debugger asks for 4 and 4 GiB. Memory fits but only 2 CPUs remain. Loom queues Debugger. When Reviewer releases, Loom reserves capacity for Debugger before signalling its session. Another process cannot take the same grant.

An agent uses one proposed tool, `loom_resource`. Waiting is part of booking. There is no second call to register interest and no need to remember a command prefix.

```json
{"operation":"reserve","cpu":4,"memory":"4GiB","duration":"30m","wait":true,"wait_timeout":"1h","purpose":"Reproduce integration failure"}
```

| Operation | Contract |
| --- | --- |
| `inspect` | Return effective pool, free capacity, defaults, supported modes and enforcement availability. Inspection holds nothing. |
| `reserve` | Return a grant, a durable waiting receipt, or a reason for refusal. Bind ownership from the host. Deduplicate an identical retry of the same invocation. |
| `status` | Return the caller's booking, queue position or current grant, deadlines, active work and any delivery or cleanup problem. No promised start time. |
| `release` | Cancel a pending request or close a grant to new launches. Repeating release is harmless. Return capacity only after running work drains. |

Choose exactly one of a positive CPU and memory pair, `"capacity":"auto"` (machine defaults), or `"capacity":"all"` (exclusive use of the configured pool). Reject malformed, impossible or disallowed requests immediately with the applicable limits. CPU measures aggregate time, not pinned cores. Memory is a ceiling, not preallocated RAM. No minimum throughput is promised.

`duration` accepts positive intervals such as `30m` or `1h`, or `unlimited` if enabled. Omission uses the configured default. The clock starts at grant, including time spent resuming. Optional `wait_timeout` runs only while queued. With `wait:false` return busy without subscribing. Default to waiting. Unlimited removes the execution deadline only. Ownership, cancellation and cleanup still apply.

## One authority for the machine

Store capacity, default allocation and duration, permission for unlimited or exclusive bookings, and a finite start grace period in user-owned machine configuration. Project settings cannot enlarge the pool. Keep the feature opt-in. An enabled but unavailable provider reports a managed execution failure. Never retry an affected command outside the pool.

Use one local coordinator per user with a durable queue independent of any project or plugin lifetime. Reuse the separate-process SQLite transaction pattern in [quota-state.ts](../../../src/quota-state.ts), with separate storage and accounting. Model subscription quotas have different owners and lifetimes. All instances must resolve the same authority, even with different project config roots. Refuse conflicting budgets. A future live resize must pause new grants until existing commitments fit. This version requires draining before a resize.

- Serialize admission, cancellation, expiry and release. Count every granted, starting, active or draining booking against both dimensions. Admit only when both sums fit. Use a stable arrival order for simultaneous requests.
- Start with strict FIFO. New arrivals cannot bypass an older exclusive request. This can leave capacity idle. Show the blocking reason and permit cancellation. An unlimited holder can delay the queue indefinitely.
- Allow one outstanding booking per owning session. Return the existing receipt on retry and reject conflicting requests. Child sessions book independently. Do not wait for a child needing capacity while holding the pool it needs.
- Bind the receipt to the host instance identity, project, workspace, session and request generation. A replacement process must revalidate ownership. A receipt alone grants no execution authority. Expose aggregate availability across projects without disclosing another project's commands or purpose.

## Subscribe and resume

### What exists

At [Loom cc174ac](https://github.com/bateau84/loom/tree/cc174ac8cda231de2e2617e520b11563f39ae9d6), the [tool inventory](https://github.com/bateau84/loom/blob/cc174ac8cda231de2e2617e520b11563f39ae9d6/README.md) has no standalone resource or generic subscribe tool. Two existing paths are relevant.

1. [Question handling in the plugin](../../../src/plugin.ts) delegates direct typed questions to native foreground or background subagents. Resource availability has no respondent. Spawning a child to wait would be unnecessary.
2. [Answer resumption](../../../src/answer-resume.ts) checks the exact target, uses synthetic steer input with resume enabled, bounds the attempt and records its outcome after the answer commits. Reuse that delivery pattern and locality checks. Keep question eligibility, permissions and records separate. Current delivery is best effort and does not establish consumption or recovery.

OpenCode's [server plugin API](https://opencode.ai/docs/build/plugins/server/) exposes `ctx.event.subscribe` for server events. It can observe lifecycle changes on a connected server. It does not provide a durable cross-process queue or by itself park a model turn.

### Proposed handoff

1. Persist the request and its wait interest together. Have the owning adapter attach to the coordinator and re-read the generation after attaching. A grant between registration and yielding must be visible.
2. Prefer a cancellable pending tool result if the installed host keeps it idle without a model call, blocking unrelated sessions or hitting a shorter tool deadline. Deliver the grant as that single result. Qualify this behaviour before relying on it.
3. Where a long pending tool is unsuitable, return a waiting receipt and yield. Commit grant and pending notice atomically. Signal the owning adapter across process boundaries. It rechecks the exact local session and current delivery authority before using a synthetic resume. Never send both a result and a separate resume for the same handoff.
4. Treat a notice as a hint. Claim the live generation atomically before launch. Duplicate, stale or ambiguous delivery cannot create another grant or replay a command. Reconcile pending notices on reconnect. Show uncertain delivery in status. Never redirect to General or another session.
5. If nobody starts within the configured grace period, withdraw the unused grant and notify the owner of the missed start. Wake the next eligible waiter. If neither host path can actually yield and resume, expose that limitation and withhold automatic waiting on that host.

No model polling, synthetic user consent or new agent role is required. An idle session waiting for capacity is still an owner.

## Transparent execution on Linux

The agent issues ordinary Bash calls while its grant is active. Cover every native Bash launch in that session during the grant, including parallel calls. Do not guess which shell strings are expensive. Calls outside a booking remain ordinary OpenCode work. The operator ceiling covers managed work only. Browser servers, external container daemons, remote jobs and tools that spawn independently need their own integration. A booking is not a sandbox.

### Host integration

[Loom's package](../../../package.json) pins plugin SDK 2.4.2. The [repository compatibility notes](https://github.com/bateau84/loom/blob/cc174ac8cda231de2e2617e520b11563f39ae9d6/README.md) identify CLI 2.5.1 as a CI target. Current upstream documentation is a discovery aid, not qualification of that pair or the user's installed version.

| Candidate | Assessment |
| --- | --- |
| [Tool execute hooks](https://opencode.ai/docs/build/plugins/server/) | Use for invocation context and result observation where supported. Rewriting Bash input can change what native permissions inspect. Completion of the hook cannot prove descendants exited. |
| Shell `create.before` | The documented fields are command, cwd, timeout, shell and environment. There is no documented session or call identity there. A shell launcher is viable only if the host preserves exact call context through to spawn and native approval precedes actual launcher execution. Preparation must have no workload side effects. |
| Native launch adapter | Preferred boundary if the hooks cannot prove attribution and ordering. Ask the host to pass verified session and invocation identity plus the approved executable, argv, cwd, environment, streams and cancellation signal to a managed launcher immediately before spawn. |

For each supported host, repeat the simultaneous-call and denial controls below. Add an unrelated unmanaged call. Never correlate by command text, cwd, timing, process-global current session or an agent-supplied environment variable. Check permission prompts and remembered rules against unmodified native execution. Do not broaden permission for a generic launcher.

If a supported hook cannot bind the approved invocation, prevent an unmanaged start on failure, or preserve native semantics, mark transparent mode unavailable before accepting a booking. A dedicated managed tool would be a separate, explicitly non-transparent option. Do not silently substitute it or claim the feature shipped.

### Feasibility observations, 22 December 2026

[Installed experiments at 8e19dae](https://github.com/bateau84/loom/actions/runs/51065150860) used OpenCode 2.5.1, the repository SDK and a local scripted provider on Linux. These initial probes preceded the two-host manager test.

| Probe | Observation | Consequence |
| --- | --- | --- |
| [Pending tool](../../../tests/resource_wait.py) | In a 10-second hold the waiter made zero additional model requests, a peer session completed, and one subsequent request contained the random grant receipt. | Prefer the pending result for connected short waits. Long holds, cancellation and restart recovery need separate qualification. |
| [Native launch](../../../tests/resource_launch.py) | Three sessions submitted identical commands. Invocation-local context reached all three shell preparation hooks. Two overlapping commands returned their own tokens. Native policy blocked the third. With a launcher substituted via the shell field, only two launchers started and both workloads observed the expected per-call scopes. | Prepare only in the hook. Hook entry is neither approval nor proof of execution. Check the current booking at actual launch. |
| [Shared limits](../../../tests/resource_systemd.py) | Two simultaneous scopes shared a nested slice. The probe read back CPU and memory limits for both pool and booking, checked literal dollar handling, cwd and exit code 23, then stopped the transient slices. | Nested limits are feasible independently. The installed shell probe used individual scopes. Their integration under a shared booking remains open. |

The token is a correlation marker in a disposable fixture. It conveys no authority. The probe does not establish general async context isolation, equivalent approval prompts, resistance to shell overrides, sustained resource behaviour or support across OpenCode versions.

To repeat from a clean checkout with Bun, Python 3.11+, OpenCode on PATH and a Linux systemd user session, run the following. The OpenCode probes use isolated configuration and no paid inference. The Linux probes create transient units under the current user.

```sh
bun install --frozen-lockfile
python3 tests/resource_wait.py --seconds 10
python3 tests/resource_launch.py
python3 tests/resource_launch.py --managed
python3 tests/resource_systemd.py
```

### Enforcement contract

- Create a shared user [systemd slice](https://www.freedesktop.org/software/systemd/man/latest/systemd.resource-control.html) with operator CPUQuota and MemoryMax. Request `MemorySwapMax=0` at both levels. Verify `cpu.max`, `memory.max` and `memory.swap.max` for newly created and reused slices before granting capacity and launching work. Reject a missing, unreadable, unbounded or nonzero swap limit.
- Give each booking a subordinate slice with its own aggregate limits. Put each invocation in a fresh [transient scope](https://www.freedesktop.org/software/systemd/man/latest/systemd-run.html) under that slice before any workload code runs. Two concurrent commands share one allowance. A four-CPU allocation maps to `CPUQuota=400%`.
- A candidate launcher uses `systemd-run --user --scope --quiet --expand-environment=no` with a coordinator-selected slice and unit, followed by `--` and the host's original shell argv. Preserve quoting, dollar signs, cwd, environment, streams, exit status, signals and native timeout. Verify supported options on the installed version. Never concatenate a second shell command or move an already-running workload after spawn.
- Serialize launch claims against closure. Track starting units until their outcome is known. Bound each finite [scope lifetime](https://www.freedesktop.org/software/systemd/man/latest/systemd.scope.html) by the remaining booking time. At expiry close admission and stop all owned scopes, including descendants. A later launch never resets the deadline.
- Normal release drains existing commands. Explicit cancellation of running work, expiry and confirmed owner loss stop owned work. Never infer abandonment from silence alone. Reconcile persisted ownership, boot identity, deadlines and live units before admitting after restart. Keep uncertain capacity charged and visible until reconciliation. Provide operator cancellation for abandoned unlimited holds.
- Distinguish test failure, native permission denial, timeout, cancellation, confirmed memory-limit termination, expiration and provider failure. Preserve raw results. An exit code alone cannot identify an out-of-memory kill.

## Acceptance evidence for the first release

| Exercise | Required observation |
| --- | --- |
| Exercise pool and booking creation and reuse in `tests/test_resource_manager.py` | Request zero swap at both levels. A missing file, `max` or a positive value blocks use even if CPU and RAM match. |
| Run `python3 tests/resource_manager.py` on a delegated Linux host | During a live scope, check zero swap on both the 512 MiB booking and its pool, and on the 256 MiB default booking. |
| Race two independent OpenCode servers in different repositories for the last slot | One grant. Neither dimension exceeds capacity. An impossible request fails immediately. An exclusive request eventually runs when earlier holders drain. |
| Queue an agent, free capacity just before and just after yield, then duplicate or lose a wake | No model turns while waiting. Other sessions progress. One usable grant, no repeated command. Missed starts release capacity even for unlimited requests. |
| Cancel a waiter, expire a grant, release twice and restart during launch | No late launch, leaked descendant, duplicate charge or premature reuse. A live unlimited booking survives a plugin reconnect with verified ownership. |
| Run concurrent identical commands plus a denied command | Observe correct per-process cgroup membership from first workload instruction, unchanged native decisions and zero workload starts on denial. |
| Run parallel CPU and memory workloads inside one booking and across bookings | Inspect cgroup limits, usage and events at both levels. Confirm sharing, throttling and distinct reporting of a controlled memory termination on a disposable test host. |
| Compare native and managed shell fixtures | Matching quoting, pipelines, environment, output, exit and interruption behaviour. Missing controllers, ambiguous identity or failed placement never cause an unrestricted retry. |

Qualify the launch and wait boundaries before building the full queue. Ship booking, waiting and enforcement together. Historical sizing, remote placement, priority scheduling and automatic detection of expensive commands are deferred.
