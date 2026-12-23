"""Independent OpenCode processes and Git roots with a local scripted provider.

Direct messages and blocking Open Questions must work before either side joins
a channel. In each exchange only the sender receives a prompt. Its idle peer
reads and replies through Code Mode, then the idle sender retrieves the reply.
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import subprocess
import tempfile
from contextlib import ExitStack, closing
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
    # An ordinary initial turn, without any Loom tool calls.
    scenario.command(session, 'return "ready"')
    return scenario, session


def denied_send(sender, receiver, tool, payload):
    source, author = sender
    endpoint = f'/api/session/{author}'
    rule = {'action': 'loom.question.deliver', 'resource': 'session:' + receiver[1], 'effect': 'deny'}
    request(source.host, 'PATCH', endpoint, {'permissions': [rule]})
    observed = source.command(author, f'try {{await tools.loom.{tool}({json.dumps(payload)})}} catch {{return true}} '
                              'throw new Error("Denied delivery accepted")')
    failures = [e['data']['error'].get('error', {}) for e in observed if e['type'] == 'tool-after'
                and e['data']['tool'] in ('loom.' + tool, 'loom_' + tool) and e['data']['sessionID'] == author
                and e['data']['status'] == 'error']
    require(len(failures) == 1 and failures[0].get('_tag') == 'Permission.BlockedError'
            and failures[0]['permission'] == rule['action'] and failures[0]['resources'] == [rule['resource']],
            'Expected native denial for the exact destination Session')
    request(source.host, 'PATCH', endpoint, {'permissions': []})


def arm(scenario, code, hold=None):
    # Update only the scripted provider. No Session input is submitted here.
    job = next(reversed(scenario.jobs))
    scenario.jobs[job].update(followupCode=code, hold=hold)
    (scenario.root / 'jobs.json').write_text(json.dumps(scenario.jobs))
    return job


def exchange(consumer, producer, tool, payload, respond, retrieve):
    source, author = consumer
    target, recipient = producer
    idle(target.host, [recipient])
    before_question = len(events(target.root))
    # Hold the provider's reply until the sender has gone idle as well.
    job = arm(target, respond, hold='before')
    sent = source.invoke(author, tool, payload)
    target.await_event(lambda e: e['type'] == 'provider-held' and e['data']['job'] == job)
    before_reply = len(events(source.root))
    arm(source, call(tool, retrieve(sent)))
    target.release(job)
    return sent, before_question, before_reply


def verify_wake(window, start, tool, expected, notice_format, text):
    scenario, session = window

    def matches(event):
        return (event['type'] == 'tool-after' and event['data']['sessionID'] == session
                and event['data']['tool'] in ('loom.' + tool, 'loom_' + tool)
                and expected.items() <= event['data']['input'].items())

    scenario.await_event(matches)
    idle(scenario.host, [session])
    observed = events(scenario.root, after=start)
    notices = [e['data']['data'] for e in observed if e['type'] == 'native-event'
               and e['data']['type'] == 'session.inbox.enqueued']
    require(len(notices) == 1 and notices[0]['sessionID'] == session
            and notices[0]['item']['type'] == 'synthetic'
            and notices[0]['item']['payload']['metadata']['format'] == notice_format
            and text not in json.dumps(notices, ensure_ascii=False),
            f'Expected exactly one native {notice_format} wake without the peer text')
    calls = [e for e in observed if matches(e)]
    require(len(calls) == 1 and calls[0]['data']['status'] == 'completed',
            f'Expected one successful {tool} {expected} from the idle peer')
    return result_value(calls[0]), notices[0]['item']['payload']['metadata']


def message_round_trip(consumer, producer, *, named=False):
    question = 'Which revision of PR #123 should I test?'
    reply = 'PR #123 is ready at abc1234.'
    outbound = {'channel': CHANNEL} if named else {'session_id': producer[1]}
    inbound = {'channel': CHANNEL} if named else {'session_id': consumer[1]}
    read = {'operation': 'read', **inbound}
    answer = {'operation': 'send', **inbound, 'message': reply}
    script = f"""
        const page = JSON.parse(await tools.loom.channel({json.dumps(read)})).result
        if (page.items.length !== 1 || page.items[0].message !== {json.dumps(question)})
            throw new Error("Unexpected peer question")
        return await tools.loom.channel({json.dumps(answer)})
    """
    denied_send(consumer, producer, 'channel', {'operation': 'send', **outbound, 'message': 'denied'})
    retrieve = {'operation': 'read', **outbound}
    _, start, resume = exchange(consumer, producer, 'channel', {'operation': 'send', **outbound, 'message': question},
                                script, lambda _: retrieve)
    for window, offset, query, author, message in ((producer, start, read, consumer[1], question),
                                                   (consumer, resume, retrieve, producer[1], reply)):
        page, notice = verify_wake(window, offset, 'channel', query, 'loom-channel-notice/v1', message)
        if not named:
            require(notice.get('session_id') == author and notice.get('after') == ('0' if author == consumer[1] else '1'),
                    'Direct wake must identify the sender and read cursor without a prior pairing')
        require([item['message'] for item in page['items'] if item['session_id'] == author] == [message],
                'Expected only the allowed message from this peer')


def question_round_trip(consumer, producer):
    question = 'Is PR #123 merged?'
    answer = 'Merged at def5678.'
    ask = {'operation': 'ask', 'session_id': producer[1], 'question': question, 'blocking': True}
    # New ordinary turn supplies a fresh provider job after the DM exchange.
    producer[0].command(producer[1], 'return "ready"')
    denied_send(consumer, producer, 'record', {**ask, 'question': 'denied'})
    # The receiving model must discover the ID in its own inbox. No shared
    # prompt, copied ID, direct SQL lookup or provider-to-provider message.
    script = f"""
        const record = async input => JSON.parse(await tools.loom.record(input)).result
        const inbox = await record({{operation: "query", view: "inbox"}})
        if (inbox.items.length !== 1) throw new Error("Unexpected inbox contents")
        const question_id = inbox.items[0].question_id
        const thread = await record({{operation: "query", view: "thread", question_id}})
        if (thread.question.data.question !== {json.dumps(question)} || thread.answers.length)
            throw new Error("Unexpected Open Question")
        return await record({{operation: "answer", question_id, answer: {json.dumps(answer)}}})
    """
    sent, start, resume = exchange(consumer, producer, 'record', ask, script,
                                   lambda q: {'operation': 'query', 'view': 'thread', 'question_id': q['id']})
    qid = sent['id']
    require(sent['session_id'] == consumer[1] and sent['data']['expected_session'] == producer[1],
            'The Open Question must bind the original caller and exact destination')
    saved, notice = verify_wake(producer, start, 'record', {'operation': 'answer', 'question_id': qid},
                                'loom-question-notice/v1', question)
    thread, resumed = verify_wake(consumer, resume, 'record', {'view': 'thread', 'question_id': qid},
                                  'loom-answer-notice/v1', answer)
    require(notice['question_id'] == resumed['question_id'] == thread['question']['id'] == qid
            and len(thread['answers']) == 1 and resumed['answer_id'] == saved['id'] == thread['answers'][0]['id']
            and thread['answers'][0]['session_id'] == producer[1] and thread['answers'][0]['data']['answer'] == answer,
            'The resumed asker must read the exact peer answer on the original thread')
    return qid, saved['id']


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
        origin, = (state / 'loom/actions-v1').glob('*/ledger.sqlite')
        b = window(stack, root / 'producer', state, args)
        require(a[0].host.proc.pid != b[0].host.proc.pid and a[0].host.project != b[0].host.project
                and len(list((state / 'loom/actions-v1').glob('*/ledger.sqlite'))) == 2,
                'Expected separate host processes, working directories and project ledgers')
        message_round_trip(a, b)
        question_id, answer_id = question_round_trip(a, b)
        for scenario, _ in (a, b):
            require(not any(e['type'] == 'tool-before' and e['data']['tool'] in ('loom.channel', 'loom_channel')
                            and e['data']['input']['operation'] == 'join' for e in events(scenario.root)),
                    'A direct round trip depended on an explicit join')

        # An optional named channel remains independent of addressed delivery.
        for scenario, session in (a, b):
            joined = scenario.invoke(session, 'channel', {'operation': 'join', 'channel': CHANNEL})
            require(joined['state'] in ('waiting', 'paired'), 'Session could not join the shared channel')
        message_round_trip(a, b, named=True)
        a[0].invoke(a[1], 'channel', {'operation': 'close', 'channel': CHANNEL})
        with closing(sqlite3.connect(origin.as_uri() + '?mode=ro', uri=True)) as db:
            rows = db.execute("SELECT id FROM ledger WHERE kind IN ('question','answer') ORDER BY seq").fetchall()
            require(rows == [(question_id,), (answer_id,)], 'Expected only the allowed question and answer in the original ledger')
        # Count the entire run, including denied operations and the intervals
        # between exchanges. A one-shot provider script can hide extra wakes.
        for (scenario, session), kind in ((a, 'answer'), (b, 'question')):
            observed = events(scenario.root)
            require(not any(e['type'] == 'observer-failure' for e in observed), 'Native event observer failed')
            notices = [e['data']['data'] for e in observed if e['type'] == 'native-event'
                       and e['data']['type'] == 'session.inbox.enqueued' and e['data']['data']['item']['type'] == 'synthetic']
            require([(n['sessionID'], n['item']['payload']['metadata']['format']) for n in notices] ==
                    [(session, f'loom-{name}-notice/v1') for name in ('channel', kind, 'channel')],
                    'Duplicate, denied or misdirected wake observed')
    report = {'status': 'PASS', 'host': host, 'candidate': candidate,
              'idle_peer_reads': 4, 'automatic_reply': True, 'exact_destination_denied': True,
              'join_free_direct_messages': True, 'join_free_blocking_question': True, 'blocking_resumes': 1}
    (args.report_directory / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('opencode', 'plugin', 'artifact', 'report-directory'):
        parser.add_argument('--' + name, type=Path, required=True)
    parser.add_argument('--expect-version', default=HOST_VERSION)
    run(parser.parse_args())
