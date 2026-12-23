"""Two real OpenCode processes, unrelated Git roots and a local scripted provider.

Only the first sender is prompted. The idle peer reads and replies through Code
Mode, and the idle sender retrieves the reply on its next native turn.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import tempfile
from contextlib import ExitStack
from pathlib import Path

from host_versions import HOST_VERSION, SDK_VERSION
from installed_host_smoke import PrivateHost, installed_plugin_inventory, isolated_environment, require
from installed_questions import Scenario, call, events, idle, request, result_value

CHANNEL = 'pr-123'
REPO = Path(__file__).resolve().parents[1]


def window(stack, root, state, args):
    env = isolated_environment(root)
    env.update(XDG_STATE_HOME=str(state), LOOM_QUESTION_FIXTURE=str(root))
    project = root / 'project'
    subprocess.run(['git', 'init', '-q', str(project)], check=True, env=env, timeout=10)
    config = {
        'plugins': ['*', str(args.plugin.resolve()), str(REPO / 'tests/question-host')],
        'agents': {'question-reader': {'description': 'Local channel fixture', 'mode': 'primary',
                                      'model': 'question-fixture/reader', 'system': 'Follow the local script.'}},
        'model': 'question-fixture/reader', 'update': 'disable', 'share': 'disabled', 'automations': False,
    }
    (Path(env['OPENCODE_CONFIG_DIR']) / 'opencode.json').write_text(json.dumps(config))
    (project / '.loom.yaml').write_text('instructions: {enabled: false}\nledger: {capture: off}\n')
    (root / 'jobs.json').write_text('{}')
    host = PrivateHost(str(args.opencode.resolve()), project, env, args.report_directory, root.name)
    stack.callback(host.close)
    host.wait_roster('/api/plugin', 'plugins', lambda plugins: all(any(
        p['id'] == name and p.get('state', {}).get('status') == 'active' for p in plugins
    ) for name in ('loom', 'loom.question.fixture')))
    scenario = Scenario(host, root)
    session = scenario.session('reader')
    joined = scenario.invoke(session, 'channel', {'operation': 'join', 'channel': CHANNEL})
    require(joined['state'] in ('waiting', 'paired'), 'Session could not join the shared channel')
    return scenario, session


def denied_send(sender, receiver):
    source, author = sender
    endpoint = f'/api/session/{author}'
    rule = {'action': 'loom.question.deliver', 'resource': 'session:' + receiver[1], 'effect': 'deny'}
    request(source.host, 'PATCH', endpoint, {'permissions': [rule]})
    denied = json.dumps({'operation': 'send', 'channel': CHANNEL, 'message': 'denied'})
    observed = source.command(author, 'try {await tools.loom.channel(' + denied + ')} catch {return true} '
                              'throw new Error("Denied message accepted")')
    failures = [e['data']['error'].get('error', {}) for e in observed if e['type'] == 'tool-after'
                and e['data']['tool'] in ('loom.channel', 'loom_channel') and e['data']['sessionID'] == author
                and e['data']['status'] == 'error']
    require(len(failures) == 1 and failures[0].get('_tag') == 'Permission.BlockedError'
            and failures[0]['permission'] == rule['action'] and failures[0]['resources'] == [rule['resource']],
            'Expected native denial for the exact destination Session')
    request(source.host, 'PATCH', endpoint, {'permissions': []})
    # The recipient's first read below must contain only the subsequent allowed message.


def arm(scenario, code, hold=None):
    # Update only the scripted provider. No Session input is submitted here.
    job = next(reversed(scenario.jobs))
    scenario.jobs[job].update(followupCode=code, hold=hold)
    (scenario.root / 'jobs.json').write_text(json.dumps(scenario.jobs))
    return job


def round_trip(consumer, producer):
    source, author = consumer
    target, recipient = producer
    question = 'Which revision of PR #123 should I test?'
    reply = 'PR #123 is ready at abc1234.'
    read = {'operation': 'read', 'channel': CHANNEL}
    answer = {'operation': 'send', 'channel': CHANNEL, 'message': reply}
    script = f"""
        const page = JSON.parse(await tools.loom.channel({json.dumps(read)})).result
        if (page.items.length !== 1 || page.items[0].message !== {json.dumps(question)})
            throw new Error("Unexpected peer question")
        return await tools.loom.channel({json.dumps(answer)})
    """
    idle(target.host, [recipient])
    before_question = len(events(target.root))
    # Hold the provider's reply until the sender has gone idle as well.
    job = arm(target, script, hold='before')
    source.invoke(author, 'channel', {'operation': 'send', 'channel': CHANNEL, 'message': question})
    target.await_event(lambda e: e['type'] == 'provider-held' and e['data']['job'] == job)
    before_reply = len(events(source.root))
    arm(source, call('channel', read))
    target.release(job)
    verify_wake(target, recipient, author, question, before_question)
    verify_wake(source, author, recipient, reply, before_reply)


def verify_wake(target, recipient, author, message, start):
    def read(event):
        return (event['type'] == 'tool-after' and event['data']['sessionID'] == recipient
                and event['data']['tool'] in ('loom.channel', 'loom_channel')
                and event['data']['input']['operation'] == 'read')

    target.await_event(read)
    idle(target.host, [recipient])
    observed = events(target.root, after=start)
    notices = [e['data']['data'] for e in observed if e['type'] == 'native-event'
               and e['data']['type'] == 'session.inbox.enqueued']
    require(len(notices) == 1 and notices[0]['sessionID'] == recipient
            and notices[0]['item']['type'] == 'synthetic'
            and notices[0]['item']['payload']['metadata']['format'] == 'loom-channel-notice/v1'
            and message not in json.dumps(notices, ensure_ascii=False),
            'Expected exactly one native channel wake without the peer text')
    reads = [e for e in observed if read(e)]
    require(len(reads) == 1 and reads[0]['data']['status'] == 'completed',
            'Expected one successful channel read from the idle peer')
    items = result_value(reads[0])['items']
    require([item['message'] for item in items if item['session_id'] == author] == [message],
            'Expected only the allowed message from this peer in the channel')


def run(args):
    args.report_directory.mkdir(mode=0o700, parents=True, exist_ok=False)
    version = json.loads((REPO / 'package.json').read_text())['version']
    candidate = installed_plugin_inventory(args.artifact.resolve(), args.plugin.resolve(), version, SDK_VERSION)
    with tempfile.TemporaryDirectory(prefix='loom-channels-') as tmp, ExitStack() as stack:
        root = Path(tmp).resolve()
        state = root / 'state'
        state.mkdir(mode=0o700)
        host = subprocess.check_output([args.opencode, '--version'], text=True, timeout=15,
                                       env=isolated_environment(root)).strip()
        expected = args.expect_version
        require(host in (expected, 'opencode v' + expected), f'Expected OpenCode {expected}, found {host}')
        a = window(stack, root / 'consumer', state, args)
        b = window(stack, root / 'producer', state, args)
        require(len(list((state / 'loom/actions-v1').glob('*/ledger.sqlite'))) == 2,
                'Expected separate project ledgers')
        denied_send(a, b)
        round_trip(a, b)
        a[0].invoke(a[1], 'channel', {'operation': 'close', 'channel': CHANNEL})
    report = {'status': 'PASS', 'host': host, 'candidate': candidate,
              'idle_peer_reads': 2, 'automatic_reply': True, 'exact_destination_denied': True}
    (args.report_directory / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('opencode', 'plugin', 'artifact', 'report-directory'):
        parser.add_argument('--' + name, type=Path, required=True)
    parser.add_argument('--expect-version', default=HOST_VERSION)
    run(parser.parse_args())
