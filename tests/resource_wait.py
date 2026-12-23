"""Measure a pending native tool on an isolated host and a scripted model."""
import argparse
import json
import time
from pathlib import Path

from installed_host_smoke import require
from installed_questions import events, target_requests
from resource_probe import probe


def verify(rows, session, receipt):
    models = [e for e in rows if e["type"] == "model-request" and e["data"]["sessionID"] == session]
    calls = [e for e in rows if e["type"] == "provider-request" and e["data"]["role"] == "asker"]
    require(len(models) == len(calls) == 2, "Expected one initial and one post-grant request")
    require(receipt and receipt in json.dumps(calls[-1]["data"]["prompt"]),
            "The resumed provider did not receive the actual grant result")
    require(receipt not in json.dumps(calls[0]), "Unexpected receipt before the grant")


def run(seconds):
    with probe("wait", Path(__file__).with_name("resource-wait")) as (scenario, root):
        gate = root / "gate"
        gate.mkdir()
        waiter, reader = scenario.session("asker"), scenario.session("reader")
        job, offset = scenario.begin(waiter, "return await tools.reservation.wait({})")
        limit = time.monotonic() + 30
        while not (gate / "waiting").exists() or not (gate / "waiting").read_text():
            require(time.monotonic() < limit, "Wait tool did not reach its barrier")
            time.sleep(0.05)
        require((gate / "waiting").read_text() == waiter, "Wrong session at barrier")
        start = time.monotonic()
        scenario.command(reader, "return 42")
        require(len(target_requests(root, reader)) == 2, "Peer session did not complete")
        time.sleep(max(0, seconds - (time.monotonic() - start)))
        require(len(target_requests(root, waiter)) == 1, "Waiter requested another turn before grant")
        held = time.monotonic() - start
        (gate / "grant").touch()
        scenario.finish(waiter, job, offset)
        verify(events(root), waiter, (gate / "receipt").read_text())
        print(json.dumps({"status": "PASS", "mode": "pending tool", "held_seconds": round(held, 2),
                          "peer_completed": True, "model_requests_during_hold": 0,
                          "post_grant_requests_with_receipt": 1}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds", type=int, default=10, help="minimum hold, in seconds")
    args = parser.parse_args()
    if not 1 <= args.seconds <= 86400:
        parser.error("--seconds must be between 1 and 86400")
    run(args.seconds)
