"""Isolated OpenCode 2.4.2 model-routing negative control.

Actual packed Loom plugin and unmodified native 2.4.2 host. A separate,
local-only provider script proves unqualified managed routing never reaches doStream.
This does not prove real ChatGPT OAuth, real quotas, or live failover.
"""
from __future__ import annotations

from host_versions import HOST_VERSION, SDK_VERSION
import argparse
import hashlib
import json
import subprocess
import tempfile
import time
from pathlib import Path

from installed_host_smoke import PrivateHost, installed_plugin_inventory, isolated_environment, require
from installed_questions import audit_session, request, idle, events, final_events
from routing_package_comparison import compare_package


def verify_package(repo: Path, revision: str, artifact: Path, plugin: Path, digest: str) -> None:
    """Bind the actual archive and installed package to the supplied reviewed revision."""
    require(subprocess.check_output(['git', '-C', str(repo), 'rev-parse', 'HEAD'], text=True).strip()
            == revision, 'Checkout is not the supplied revision')
    require(not subprocess.check_output(
        ['git', '-C', str(repo), 'status', '--porcelain', '--untracked-files=all'],
        text=True), 'Checkout is not clean')
    require(hashlib.sha256(artifact.read_bytes()).hexdigest() == digest, 'Archive digest changed')
    compare_package(repo, revision, artifact, plugin)
    require(hashlib.sha256(artifact.read_bytes()).hexdigest() == digest, 'Archive digest changed')


def active_local_loom(plugins: list[dict], plugin: Path) -> bool:
    active = [p for p in plugins if p.get('id') == 'loom'
              and p.get('state', {}).get('status') == 'active']
    return (len(active) == 1 and active[0].get('source', {}).get('type') == 'local'
            and active[0].get('source', {}).get('path') == str(plugin.resolve()))


def run(cli: Path, repo: Path, plugin: Path, artifact: Path, output: Path, version: str,
        public_report: bool = False, revision: str | None = None,
        archive_sha256: str | None = None) -> dict:
    output.mkdir(parents=True, exist_ok=True)
    report = {'status': 'UNPROVEN', 'kind': 'installed-routing-negative', 'host': HOST_VERSION,
              'sdk': SDK_VERSION, 'checks': [], 'limits': [
                  'No live subscription or genuine billing attestation',
                  'No real same-model provider fallback or tool-side-effect replay acceptance',
                  'Only host-unqualified pre-dispatch refusal is tested, not individual billing policy decisions',
              ]}
    public = {'kind': 'installed-routing-negative', 'status': 'FAIL',
              'failure_stage': None, 'failure_reason': None,
              'cases': [{'name': name, 'status': 'NOT_REACHED',
                         'provider_requests': None, 'outcome': None}
                        for name in ('routing-enabled', 'routing-disabled')],
              'audit_finalization': 'NOT_REACHED'}
    stage = 'inventory'
    current_case = None
    source_verified = False
    provenance_started = False
    public_path = output / 'public-report.json'
    if public_report:
        public_path.unlink(missing_ok=True)
    try:
        if public_report:
            require(revision is not None and archive_sha256 is not None,
                    'Public report requires revision and pre-install archive digest')
            verify_package(repo, revision, artifact, plugin, archive_sha256)
            provenance_started = True
        report['candidate'] = installed_plugin_inventory(artifact, plugin, version, SDK_VERSION)
        stage = 'setup'
        with (tempfile.TemporaryDirectory(prefix='loom-model-route-v220-') as temp,
              audit_session(Path(temp).resolve()) as audit):
            try:
                root = Path(temp).resolve()
                project = root / 'project'
                project.mkdir()
                env = isolated_environment(root)
                env['LOOM_QUESTION_FIXTURE'] = str(root)
                subprocess.run(['git', 'init', '-q', str(project)], env=env, check=True)
                observed = subprocess.check_output([str(cli), '--version'], env=env, text=True, timeout=20).strip()
                require(observed in (HOST_VERSION, 'opencode v' + HOST_VERSION), f'Wrong host version: {observed}')
                public['host'] = HOST_VERSION
                public['sdk'] = SDK_VERSION
                config = {'plugins': ['*', str(plugin), str(repo / 'tests/question-host')],
                          'agents': {'question-reader': {
                              'description': 'Native model routing fixture', 'mode': 'primary',
                              'system': 'Return HARNESS_IDLE.'}},
                          'model': 'question-fixture/reader', 'update': 'disable', 'share': 'disabled', 'automations': False}
                (Path(env['OPENCODE_CONFIG_DIR']) / 'opencode.json').write_text(json.dumps(config))
                (root / 'jobs.json').write_text('{}')
                for name, enabled in [('routing-enabled', True), ('routing-disabled', False)]:
                    current_case = public['cases'][0 if enabled else 1]
                    source_verified = False
                    current_case['status'] = 'FAIL'
                    stage = 'case_execution'
                    (project / '.loom.yaml').write_text(json.dumps({
                        'model-routing': {'enabled': enabled, 'default-class': 'strong',
                                          'default-reasoning': 'medium', 'paid-fallback': False},
                        'model-classes': {'strong': {'models': ['reader']}},
                        'agents': {'question-reader': {'roles': ['implementation']}},
                        'roles': {'implementation': {'model-class': 'strong', 'reasoning': 'medium'}},
                    }))
                    start = len(events(root))
                    host = PrivateHost(str(cli), project, env, output, name)
                    try:
                        require(json.loads(host.get('/api/info', 'info'))['version'] == HOST_VERSION,
                                'Private native host not ' + HOST_VERSION)
                        roster_result = host.wait_roster('/api/plugin', 'plugins',
                            lambda plugins: all(any(p['id'] == x and p.get('state', {}).get('status') == 'active'
                                for p in plugins) for x in ('loom', 'loom.question.fixture')))
                        if public_report:
                            roster, _ = roster_result
                            require(active_local_loom(roster, plugin), 'Active Loom source is not the verified package')
                            source_verified = True
                        session = request(host, 'POST', '/api/session', {
                            'agent': 'question-reader', 'title': name,
                            'location': {'directory': str(project)},
                        })['id']
                        request(host, 'POST', f'/api/session/{session}/prompt', {'text': 'Native routing qualification'})
                        deadline = time.monotonic() + 30
                        result = None
                        while time.monotonic() < deadline:
                            result = request(host, 'GET', f'/api/session/{session}')
                            if result.get('outcome') in ('succeeded', 'failed', 'interrupted'):
                                break
                            time.sleep(.1)
                        idle(host, [session])
                        # Checkpoint live bytes before shutdown; assertions use the
                        # stopped writer's complete suffix, including late receipts.
                        events(root)
                    finally:
                        host.close()
                    observed = final_events(root)[start:]
                    stage = 'case_assertions'
                    require(any(e['type'] == 'ready' for e in observed),
                            'Current routing mode has no observer ready receipt')
                    produced = [e for e in observed if e['type'] == 'provider-request'
                                and e['data']['role'] == 'reader']
                    current_case['provider_requests'] = len(produced)
                    outcome = result.get('outcome') if result else None
                    current_case['outcome'] = outcome if outcome in ('succeeded', 'failed', 'interrupted') else None
                    if enabled:
                        require(not produced, 'Unknown-billing request reached the provider')
                        require(result and result.get('outcome') == 'failed',
                                'Expected pre-dispatch rejected Session to fail')
                    else:
                        require(len(produced) == 1,
                                'Disabling routing must restore exactly one native request')
                        require(result and result.get('outcome') == 'succeeded',
                                'Native provider request did not complete with routing disabled')
                    report['checks'].append({'name': name, 'status': 'PASS',
                        'outcome': result.get('outcome') if result else None,
                        'provider_requests': len(produced)})
                    current_case['status'] = 'PASS'
                    current_case = None
                stage = 'cleanup'
            except Exception as error:
                report['error'] = f'{type(error).__name__}: {error}'
                public['failure_stage'] = stage
                public['failure_reason'] = 'check_failed' if stage == 'case_assertions' else 'execution_failed'
                raise
            finally:
                try:
                    finalized = audit.finalize(output / 'audit.ndjson')
                except Exception as error:
                    public['audit_finalization'] = 'FAIL'
                    if public['failure_stage'] is None:
                        public['failure_stage'] = 'audit_finalization'
                        public['failure_reason'] = 'execution_failed'
                    report['status'] = 'FAIL'
                    report['audit_error'] = f'{type(error).__name__}: {error}'
                    if 'error' not in report:
                        raise
                else:
                    public['audit_finalization'] = 'PASS'
                    report['audit_sha256'] = finalized.sha256
                    report['audit_receipts'] = len(finalized.events)
                    report['audit_bytes'] = finalized.byte_count
        report['status'] = 'PASS'
        public['status'] = 'PASS'
    except Exception as error:
        report['status'] = 'FAIL'
        report['error'] = f'{type(error).__name__}: {error}'
        if public['failure_stage'] is None:
            public['failure_stage'] = stage
            public['failure_reason'] = 'check_failed' if stage == 'case_assertions' else 'execution_failed'
        raise
    finally:
        (output / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
        if public_report and provenance_started and source_verified:
            verify_package(repo, revision, artifact, plugin, archive_sha256)
            public['archive_sha256'] = archive_sha256
            public_path.write_text(json.dumps(public, indent=2) + '\n')
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--opencode', type=Path, required=True)
    parser.add_argument('--repository', type=Path, required=True)
    parser.add_argument('--plugin', type=Path, required=True)
    parser.add_argument('--artifact', type=Path, required=True)
    parser.add_argument('--expect-plugin-version', required=True)
    parser.add_argument('--report-directory', type=Path, required=True)
    parser.add_argument('--public-report', action='store_true',
                        help='also write the bounded public-report.json')
    parser.add_argument('--revision', help='dispatcher-authorized exact reviewed commit')
    parser.add_argument('--archive-sha256', help='archive digest captured before installation')
    args = parser.parse_args()
    report = run(args.opencode.resolve(), args.repository.resolve(), args.plugin.resolve(),
                 args.artifact.resolve(), args.report_directory.resolve(), args.expect_plugin_version,
                 public_report=args.public_report, revision=args.revision,
                 archive_sha256=args.archive_sha256)
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
