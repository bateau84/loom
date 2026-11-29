"""Read-only recomputation of retained qualification evidence; never runs Loom."""
from pathlib import Path
from collections import Counter
import hashlib
import json
import subprocess
import tarfile

BASE = Path('/workspace/scratch/572b2285fa71/qualification/major45-installed-final')
OUT = Path('/workspace/scratch/572b2285fa71/qualification/major45-evidence-final')
REPO = Path('/workspace/scratch/572b2285fa71/loom-final-qualification45')

def read(name):
    return json.loads((BASE / name).read_text())

def sha(data):
    return hashlib.sha256(data).hexdigest()

def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()

def tool_value(data):
    text = ''.join(p.get('text', '') for p in (data.get('result') or {}).get('content', []) if p.get('type') == 'text')
    try:
        value = json.loads(text)
        return value.get('result', value) if isinstance(value, dict) else value
    except (ValueError, TypeError):
        return None

def audit(name):
    return [(i + 1, json.loads(line)) for i, line in enumerate((BASE / name).read_text().splitlines()) if line.strip()]

def native(rows, kind=None, session=None):
    return [(i, e['data']['data']) for i, e in rows if e['type'] == 'native-event'
            and (kind is None or e['data']['type'] == kind)
            and (session is None or e['data']['data'].get('sessionID') == session)]

def tools(rows, name, operation=None):
    return [(i, e['data'], tool_value(e['data'])) for i, e in rows
            if e['type'] == 'tool-after' and e['data'].get('tool') == name
            and (operation is None or e['data'].get('input', {}).get('operation') == operation)]

result = {'scope': 'retained local installed evidence; no qualification replay or source correctness review', 'checks': []}

def check(name, ok, evidence):
    result['checks'].append({'name': name, 'status': 'PASS' if ok else 'FAIL', 'evidence': evidence})

report = read('run/report.json')
manifest = read('manifest.json')
baseline = json.loads((OUT / 'source-baseline.json').read_text())
rows = audit('run/audit.ndjson')
cancel_rows = audit('run/cancelled-helper/audit.ndjson')
journal = read('run/authority-journal.json')
cancel_journal = read('run/cancelled-helper/authority-journal.json')
recovery = read('run/frozen-increment-recovery.json')
cancel = read('run/cancelled-helper/cancellation-recovery.json')

evidence_inventory = read('evidence-sha256.json')
mismatched = [name for name, item in evidence_inventory.items()
              if sha((BASE / name).read_bytes()) != item['sha256'] or (BASE / name).stat().st_size != item['bytes']]
installed = Path(report['candidate']['installed_path'])
with tarfile.open(BASE / 'artifacts/loom-plugin-2.0.0-alpha.1.tgz') as archive:
    archive_hashes = {m.name.removeprefix('package/'): sha(archive.extractfile(m).read()) for m in archive.getmembers() if m.isfile()}
runtime_mismatches = [name for name, digest in baseline['runtime_sha256'].items()
                      if sha((REPO / name).read_bytes()) != digest or sha((installed / name).read_bytes()) != digest
                      or archive_hashes.get(name) != digest]
archive_mismatches = [name for name, digest in archive_hashes.items() if sha((installed / name).read_bytes()) != digest]
input_mismatches = [name for name, digest in report['input_sha256'].items() if sha((REPO / name).read_bytes()) != digest]
head = subprocess.check_output(['git', '-C', str(REPO), 'rev-parse', 'HEAD'], text=True).strip()
status = subprocess.check_output(['git', '-C', str(REPO), 'status', '--porcelain'], text=True).strip()
check('artifact-source-install-input-host-integrity', not any([mismatched, runtime_mismatches, archive_mismatches, input_mismatches, status])
      and head == report['source_head'] == baseline['source_head']
      and baseline['runtime_sha256'] == manifest['source_runtime_sha256']
      and report['input_sha256'] == baseline['input_sha256']
      and sha(Path(manifest['host']['resolved']).read_bytes()) == baseline['expected_host_sha256'],
      {'source_head': head, 'source_status': status, 'runtime_files': len(baseline['runtime_sha256']), 'archive_files': len(archive_hashes),
       'input_files': len(report['input_sha256']), 'evidence_files': len(evidence_inventory), 'mismatches': mismatched + runtime_mismatches + archive_mismatches + input_mismatches,
       'host_sha256': sha(Path(manifest['host']['resolved']).read_bytes()), 'artifact_sha256': sha((BASE / 'artifacts/loom-plugin-2.0.0-alpha.1.tgz').read_bytes()),
       'report_sha256': sha((BASE / 'run/report.json').read_bytes())})

prior_directory = OUT.parent / 'major45-evidence'
prior_baseline = json.loads((prior_directory / 'source-baseline.json').read_text())
all_archive_source_mismatches = [name for name, digest in archive_hashes.items() if sha((REPO / name).read_bytes()) != digest]
changed_runtime = [name for name, digest in baseline['runtime_sha256'].items() if digest != prior_baseline['runtime_sha256'].get(name)]
source_delta = subprocess.check_output(['git', '-C', str(REPO), 'diff', '--name-only', prior_baseline['source_head'], head], text=True).splitlines()
preserved_previous = all(sha((prior_directory / name).read_bytes()) == digest for name, digest in baseline['previous_evidence_sha256'].items())
check('corrected-source-exact-pins-shipping-delta-and-preserved-predecessor',
      head == '9cdb665081891107a3743ea95ff10276700e90d4'
      and sha((BASE / 'run/report.json').read_bytes()) == '5ace51a4d8990397c20ee5778a87616f87404b7456d390686dffe277ac051481'
      and sha((BASE / 'artifacts/loom-plugin-2.0.0-alpha.1.tgz').read_bytes()) == '08fdd0ee28c1edbb34be7f2a9ca01e2e6be8c25f8140a9bf74eee63d8ee1bb49'
      and not all_archive_source_mismatches and archive_hashes == manifest['archive_source_sha256']
      and changed_runtime == ['src/incremental-interpretation.ts']
      and source_delta == ['src/incremental-interpretation.ts', 'tests/incremental-participant-history-native.test.ts']
      and report['input_sha256'] == prior_baseline['input_sha256'] and preserved_previous,
      {'all_archive_files_matching_source': len(archive_hashes), 'archive_source_mismatches': all_archive_source_mismatches,
       'changed_runtime_files': changed_runtime, 'changed_source_files': source_delta, 'fixture_inputs_equal_predecessor': report['input_sha256'] == prior_baseline['input_sha256'],
       'previous_audit_files_unchanged': preserved_previous, 'previous_audit_sha256': baseline['previous_evidence_sha256']['audit.md']})

for profile, events, authority in [('main', rows, journal), ('cancelled', cancel_rows, cancel_journal)]:
    check(profile + '-retained-record-counts', [e['sequence'] for e in authority['events']] == list(range(1, len(authority['events']) + 1)),
          {'native_audit_rows': len(events), 'native_events': sum(e['type'] == 'native-event' for _, e in events),
           'authority_rows': len(authority['events']), 'native_audit_types': dict(Counter(e['type'] for _, e in events))})

dispatches = tools(rows, 'loom_dispatch')
created = {d['sessionID']: {'line': i, **d} for i, d in native(rows, 'session.created')}
dispatch_details = []
for line, data, value in dispatches:
    child = value['child_session_id']
    prompts = [(i, e['data']) for i, e in rows if e['type'] == 'prompt' and e['data'].get('sessionID') == child
               and e['data'].get('prompt', {}).get('text', '').endswith(data['input']['prompt'])]
    dispatch_details.append({'line': line, 'dispatch_id': value['dispatch_id'], 'child': child, 'parent': data['sessionID'],
                             'agent': created[child]['agent'], 'inner_call': data['id'], 'message': data['messageID'],
                             'prompt_lines': [i for i, _ in prompts], 'native_parent_matches': created[child].get('parentID') == data['sessionID'],
                             'native_success_lines': [i for i, _ in native(rows, 'session.execution.succeeded', child) if i > min(i for i, _ in prompts)]})
first, second = dispatch_details[:2]
outer = [(i, e['data']) for i, e in rows if e['type'] == 'tool-before' and e['data'].get('tool') == 'execute'
         and e['data'].get('messageID') == first['message'] and e['data'].get('sessionID') == first['parent']]
permission_rows = [(i, e['data']) for i, e in rows if e['type'] == 'permission-evaluate' and e['data'].get('action') == 'subagent'
                   and e['data'].get('source', {}).get('messageID') == first['message']]
check('actual-dispatch-native-parent-input-and-terminal-bindings', len(dispatch_details) == 8
      and len({d['dispatch_id'] for d in dispatch_details}) == 8
      and all(d['native_parent_matches'] and len(d['prompt_lines']) == 1 and d['native_success_lines'] for d in dispatch_details)
      and first['message'] == second['message'] and first['inner_call'] != second['inner_call']
      and len(outer) == 1 and outer[0][1]['id'] not in {first['inner_call'], second['inner_call']}
      and len(permission_rows) == 2 and all(d['source']['id'] == outer[0][1]['id'] for _, d in permission_rows),
      {'dispatches': dispatch_details, 'concurrent_outer_line': outer[0][0], 'concurrent_outer_call': outer[0][1]['id'],
       'permission_lines': [i for i, _ in permission_rows]})

freeze_line, _, frozen = tools(rows, 'loom_review', 'freeze-population')[0]
pages = [(freeze_line, frozen)]
next_query = frozen['navigation']['next']
while next_query:
    candidates = [(i, v) for i, d, v in tools(rows, 'loom_history', 'population') if d['input'] == next_query]
    assert len(candidates) == 1, candidates
    pages += candidates
    next_query = candidates[0][1]['navigation']['next']
members = [m for _, page in pages for m in page['items']]
originals = [(i, v) for i, _, v in tools(rows, 'loom_history', 'population-source')]
selected = {canonical(m['source']): m for m in members}
original_sources = {canonical(v['source']) for _, v in originals}
same_population_reads = [(i, v) for i, _, v in tools(rows, 'loom_history', 'population') if v['population_id'] == frozen['population_id']]
participants = frozen['manifest']['selection']['participation']['participants']
unknown = report['checks'][2]['unknown_session_id']
late = report['checks'][5]
selected_sessions = sorted({m['source']['session_id'] for m in members})
check('complete-frozen-pages-and-every-original-hash', len(members) == len(selected) == len(originals) == frozen['member_count'] == 25
      and original_sources == set(selected)
      and all(v['status'] == 'available' and sha(canonical(v['value'])) == v['source']['sha256'] for _, v in originals)
      and set(selected_sessions) == set(report['checks'][4]['contributors'])
      and unknown not in selected_sessions and late['later_child_session_id'] not in selected_sessions
      and late['later_record_id'] not in {m['source']['id'] for m in members}
      and all(v['manifest'] == frozen['manifest'] and v['manifest_sha256'] == frozen['manifest_sha256'] for _, v in same_population_reads),
      {'population_id': frozen['population_id'], 'manifest_sha256': frozen['manifest_sha256'], 'page_lines': [i for i, _ in pages],
       'page_lengths': [len(v['items']) for _, v in pages], 'original_reader_lines': [i for i, _ in originals],
       'member_count': len(members), 'members_per_session': dict(Counter(m['source']['session_id'] for m in members)),
       'original_record_kinds': dict(Counter(v['value']['kind'] for _, v in originals)), 'participants': participants,
       'later_population_read_lines': [i for i, _ in same_population_reads], 'coverage': frozen['manifest']['coverage']})

delivery_line, delivery_data, delivery = tools(rows, 'evaluator_evidence')[0]
delivery_text = ''.join(p.get('text', '') for p in delivery_data['result']['content'] if p.get('type') == 'text')
learning_root = delivery['recipient']['session_id']
helper = journal['enrollments'][0]['helper_session_id']
owner_reads = [e for e in journal['events'] if e['type'] == 'source-owner-read']
source_delivery_receipts = [e for e in journal['events'] if e['type'] in ['consumer-source-returned', 'native-source-tool-returned', 'provider-source-observed']]
check('standalone-same-agent-complete-owned-source-delivery', created[learning_root].get('parentID') is None
      and created[learning_root]['agent'] == first['agent'] == 'evaluator'
      and created[helper].get('parentID') == learning_root
      and len(delivery['originals']) == len(members)
      and {canonical(v['source']) for v in delivery['originals']} == set(selected)
      and all(v['status'] == 'available' and sha(canonical(v['value'])) == v['source']['sha256'] for v in delivery['originals'])
      and all(e['data']['recipient_session_id'] == learning_root and canonical(e['data']['source']) in selected for e in owner_reads)
      and all(e['data']['sha256'] == sha(delivery_text.encode()) and e['data']['bytes'] == len(delivery_text.encode()) for e in source_delivery_receipts),
      {'learning_root': learning_root, 'learning_create_line': created[learning_root]['line'], 'helper': helper,
       'helper_create_line': created[helper]['line'], 'delivery_line': delivery_line, 'bytes': len(delivery_text.encode()),
       'delivery_sha256': sha(delivery_text.encode()), 'originals': len(delivery['originals']), 'owner_reads': len(owner_reads),
       'source_delivery_journal_sequences': [e['sequence'] for e in source_delivery_receipts]})

def observations(events, sessions, start, stop):
    found = []
    for i, e in events:
        if i < start or i >= stop:
            continue
        d = e['data']
        session = d.get('sessionID')
        kind = e['type']
        if kind == 'provider-request':
            session = d.get('headers', {}).get('x-opencode-session-id')
        if kind == 'native-event':
            if d['type'] not in ['session.inbox.enqueued', 'session.inbox.delivered']:
                continue
            session = d['data'].get('sessionID')
        if kind in ['prompt', 'context', 'model-request', 'provider-request', 'tool-before', 'tool-after', 'native-event'] and session in sessions:
            found.append({'line': i, 'type': kind, 'session': session})
    return found

engineering = set(report['checks'][8]['engineering_foundation'])
public_prompt = min(i for i, e in rows if i > created[learning_root]['line'] and e['type'] == 'prompt' and e['data'].get('sessionID') in engineering)
extra_start = min(i for i, e in rows if e['type'] == 'prompt' and e['data'].get('messageID') == 'msg_fixture_extra_root')
before_s5 = observations(rows, engineering, created[learning_root]['line'], public_prompt)
after_restore = observations(rows, engineering, extra_start, len(rows) + 1)
learning_handbacks = [(i, d) for i, d in native(rows, 'session.inbox.enqueued') if d.get('item', {}).get('payload', {}).get('metadata', {}).get('childID') == helper]
check('native-engineering-isolation-census', not before_s5 and not after_restore
      and len(learning_handbacks) == 2 and all(d['sessionID'] == learning_root for _, d in learning_handbacks),
      {'census_sessions': sorted(engineering), 'learning_interval_lines': [created[learning_root]['line'], public_prompt - 1],
       'learning_interval_observations': before_s5, 'post_restore_extra_probe_lines': [extra_start, len(rows)],
       'post_restore_engineering_observations': after_restore,
       'learning_handbacks': [{'line': i, 'recipient': d['sessionID'], **d['item']['payload']['metadata']} for i, d in learning_handbacks],
       'explicit_s5_reader_prompt_line': public_prompt})

failed_reads = [(i, d) for i, d, _ in tools(rows, 'loom_insights', 'learning-source') if d['status'] == 'error']
retrieval_rows = report['checks'][8]['failed_retrieval_audit']
check('failed-helper-retrieval-attribution', len(failed_reads) == 2 and len({d['id'] for _, d in failed_reads}) == 2
      and all(d['sessionID'] == helper for _, d in failed_reads)
      and {d['id'] for _, d in failed_reads} == {d['invocation']['call_id'] for d in retrieval_rows}
      and all(d['returned_bytes'] == 0 and d['actor']['session_id'] == helper and d['invocation']['session_id'] == helper for d in retrieval_rows),
      {'native_failed_read_lines': [i for i, _ in failed_reads], 'native_call_ids': [d['id'] for _, d in failed_reads],
       'retained_activity_rows': retrieval_rows})

for profile, events, authority in [('main', rows, journal), ('cancelled', cancel_rows, cancel_journal)]:
    enrollment = authority['enrollments'][0]
    admitted = [e for e in authority['events'] if e['type'] == 'provider-admitted']
    denied = [e for e in authority['events'] if e['type'] == 'provider-attempt' and not e['data']['admitted']]
    pool = authority['pools'][0]
    check(profile + '-all-provider-requests-remain-in-one-owned-reservation', len(authority['enrollments']) == len(authority['pools']) == 1
          and len(admitted) == 4 and sorted(e['data']['request_number'] for e in admitted) == [1, 2, 3, 4]
          and Counter(e['data']['recipient_kind'] for e in admitted) == {'root': 2, 'helper': 2}
          and all(e['data']['pool_id'] == enrollment['pool_key'] and e['data']['admission_sha256'] == enrollment['binding_sha256'] for e in admitted + denied)
          and pool['capacity'] == pool['reserved'] == pool['consumed'] == 4
          and enrollment['sends'] == enrollment['helper_sends'] == 2,
          {'admitted_sequences': [e['sequence'] for e in admitted], 'denied_sequences': [e['sequence'] for e in denied],
           'admitted_by_recipient': dict(Counter(e['data']['recipient_kind'] for e in admitted)),
           'denied_by_recipient': dict(Counter(e['data']['recipient_kind'] for e in denied)), 'pool': pool,
           'enrollment_enabled': enrollment['enabled'], 'enrollment_revoked': enrollment['revoked'],
           'admission_sha256': enrollment['binding_sha256']})

receipt = report['checks'][7]['recovered_receipt']
result_events = [(i, d) for i, d in native(rows, 'session.text.ended', learning_root) if d['assistantMessageID'] == receipt['result']['result_id']]
result_readbacks = [e for e in journal['events'] if e['type'] == 'original-result-read']
check('native-result-and-recovery-receipt-identity', len(result_events) == 1
      and sha(result_events[0][1]['text'].encode()) == receipt['result']['sha256']
      and report['checks'][7]['original_uncertain_receipt']['budget'] == 'uncertain'
      and report['checks'][11]['original_receipt'] == receipt
      and receipt['usage']['requests'] == 4
      and len(result_readbacks) == 3 and all(e['data']['result_id'] == receipt['result']['result_id']
                                           and e['data']['result_sha256'] == receipt['result']['sha256'] for e in result_readbacks),
      {'native_result_line': result_events[0][0], 'native_result_sha256': sha(result_events[0][1]['text'].encode()),
       'result_readback_journal_sequences': [e['sequence'] for e in result_readbacks], 'recovered_receipt': receipt,
       'immediate_paired_restore_exclusion': report['checks'][11]['isolation'], 'after_reconstruction_exclusion': report['checks'][12]['isolation']})

s5_line, _, s5 = tools(rows, 'loom_insights', 'evaluation-interpretation')[0]
publication = report['checks'][9]['publication']
check('s5-publication-native-reader-binding', s5['report_id'] == publication['report_id']
      and s5['report_sha256'] == publication['report_sha256']
      and s5['binding']['result'] == receipt['result']
      and s5['binding']['subject']['source']['population_id'] == frozen['population_id']
      and report['checks'][10]['publication'] == report['checks'][11]['publication'] == publication,
      {'native_reader_line': s5_line, 'publication': publication, 'native_reader_section': s5['section'],
       'has_more_pages': s5['navigation']['next'] is not None, 'qualification': s5['qualifications']})

base_frozen = {k: v for k, v in recovery['interrupted']['frozen'].items() if k != 'published_state'}
states = ['denied_owner_state', 'recovered_owner_state', 'fresh_denied_owner_state', 'final_owner_state']
permission_names = ['selected_source_revoked', 'selected_source_restored', 'later_source_still_denied', 'later_source_denied_after_retry']
permissions_match = all(recovery[k]['event'] in journal['events'] for k in permission_names)
check('frozen-retry-state-and-current-native-grants', all({k: v for k, v in recovery[name]['frozen'].items() if k != 'published_state'} == base_frozen
                                                      and recovery[name]['subject'] == recovery['interrupted']['subject'] for name in states)
      and recovery['denied_owner_state']['head']['state'] == 'pending'
      and recovery['recovered_owner_state']['head']['state'] == 'complete'
      and recovery['fresh_denied_owner_state']['opportunity']['reason'] == 'native-authorization-unavailable'
      and permissions_match and [recovery[k]['status'] for k in permission_names] == [403, 200, 403, 403],
      {'frozen_batch_id': base_frozen['id'], 'subject_sha256': recovery['interrupted']['subject']['sha256'],
       'retained_member_checkpoint_count': recovery['interrupted']['member_checkpoint_count'], 'unchanged_boundary': base_frozen['boundary'],
       'permission_sequences': {k: recovery[k]['event']['sequence'] for k in permission_names},
       'states': {name: {'frozen_state': recovery[name]['frozen']['published_state'], 'opportunity': recovery[name]['opportunity']} for name in states}})

c_enrollment = cancel_journal['enrollments'][0]
c_root, c_helper = c_enrollment['session_id'], c_enrollment['helper_session_id']
c_created = {d['sessionID']: {'line': i, **d} for i, d in native(cancel_rows, 'session.created')}
c_engineering = set(c_created) - {c_root, c_helper}
interruptions = [e for e in cancel_journal['events'] if e['type'] == 'native-event' and e['data'].get('session_id') == c_helper and e['data'].get('type') == 'session.execution.interrupted']
late_returns = [e for e in cancel_journal['events'] if e['type'] == 'provider-helper-returned' and e['data'].get('session_id') == c_helper and e['data'].get('stage') == 'completed']
c_handbacks = [(i, d) for i, d in native(cancel_rows, 'session.inbox.enqueued') if d.get('item', {}).get('payload', {}).get('metadata', {}).get('childID') == c_helper]
c_observations = observations(cancel_rows, c_engineering, c_created[c_root]['line'], len(cancel_rows) + 1)
check('cancelled-late-producer-output-restart-and-isolation', len(interruptions) == len(late_returns) == 1
      and interruptions[0]['sequence'] < late_returns[0]['sequence']
      and not native(cancel_rows, 'session.execution.succeeded', c_helper)
      and not any('SCRIPTED_HELPER_RESULT' in d.get('text', '') for _, d in native(cancel_rows, 'session.text.ended', c_helper))
      and cancel['cancelled_receipt'] == cancel['recovered_receipt'] == cancel['replayed_receipt']
      and cancel['cancelled_receipt']['usage'] is None and cancel['cancelled_receipt']['budget'] == 'uncertain'
      and cancel['native_helper_before_late_reply']['outcome'] == cancel['native_helper_after_restart']['outcome'] == 'interrupted'
      and c_enrollment['revoked'] == 1 and not c_observations
      and len(c_handbacks) == 2 and all(d['sessionID'] == c_root for _, d in c_handbacks),
      {'engineering_sessions': sorted(c_engineering), 'engineering_observations': c_observations,
       'learning_interval_lines': [c_created[c_root]['line'], len(cancel_rows)], 'interruption_journal_sequence': interruptions[0]['sequence'],
       'late_provider_return_journal_sequence': late_returns[0]['sequence'],
       'native_interruption_lines': [i for i, _ in native(cancel_rows, 'session.execution.interrupted', c_helper)],
       'handbacks': [{'line': i, 'recipient': d['sessionID'], **d['item']['payload']['metadata']} for i, d in c_handbacks],
       'cancelled_receipt': cancel['cancelled_receipt'], 'pre_extra_probe_native_messages': len(cancel['native_helper_messages'])})

result['status'] = 'PASS' if all(c['status'] == 'PASS' for c in result['checks']) else 'FAIL'
(OUT / 'independent-observations.json').write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps({'status': result['status'], 'checks': [{'name': c['name'], 'status': c['status']} for c in result['checks']]}, indent=2))
