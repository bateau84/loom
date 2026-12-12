"""Synthetic controls for the routing report, without an installed host."""
import json
import subprocess
import tempfile
import unittest
from contextlib import contextmanager, nullcontext
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import installed_model_routing as routing


class Host:
    def __init__(self, cli, project, env, output, name):
        self.name = name

    def get(self, *_):
        return json.dumps({'version': routing.HOST_VERSION})

    def wait_roster(self, *_):
        pass

    def close(self):
        pass


class PublicReportTest(unittest.TestCase):
    def exercise(self, output, *, public=True, bad_request=False, audit_failure=False, wrong_root=False, package=None):
        active = {}

        class FakeHost(Host):
            def __init__(self, *args):
                super().__init__(*args)
                active['host'] = self

            def wait_roster(self, *_):
                return ([{'id': 'loom', 'state': {'status': 'active'},
                          'source': {'type': 'local', 'path': str(Path('wrong').resolve() if wrong_root else plugin.resolve())}}], 1)

        def request(host, method, path, data=None):
            if path == '/api/session':
                return {'id': 'private-session'}
            if path.endswith('/prompt'):
                return {}
            return {'outcome': 'failed' if host.name == 'routing-enabled' else 'succeeded'}

        def final_events(_):
            events = [{'type': 'ready'}]
            if active['host'].name == 'routing-disabled' or bad_request:
                events.append({'type': 'provider-request', 'data': {'role': 'reader', 'secret': 'SECRET'}})
            return events

        @contextmanager
        def audit_session(_):
            class Audit:
                def finalize(self, _):
                    if audit_failure:
                        raise RuntimeError('SECRET audit path')
                    return SimpleNamespace(sha256='private-hash', events=[], byte_count=0)
            yield Audit()

        def environment(root):
            directory = root / 'config'
            directory.mkdir()
            return {'OPENCODE_CONFIG_DIR': str(directory)}

        repo, plugin, artifact, revision, digest = package or (Path('repo'), Path('plugin'), Path('artifact'), 'a' * 40, 'b' * 64)
        real_check_output = subprocess.check_output
        real_run = subprocess.run

        def check_output(command, **kwargs):
            return real_check_output(command, **kwargs) if command[0] == 'git' else routing.HOST_VERSION

        def run(command, **kwargs):
            if command[:2] == ['git', 'init']:
                return None
            return real_run(command, **kwargs)

        verification = nullcontext() if package else patch.object(routing, 'verify_package')
        with (patch.object(routing, 'installed_plugin_inventory', return_value={'secret': 'SECRET'}),
              patch.object(routing, 'audit_session', audit_session),
              patch.object(routing, 'isolated_environment', environment),
              patch.object(routing, 'PrivateHost', FakeHost),
              patch.object(routing, 'request', request),
              patch.object(routing, 'events', return_value=[]),
              patch.object(routing, 'final_events', final_events),
              patch.object(routing, 'idle'),
              verification,
              patch.object(routing.subprocess, 'run', side_effect=run),
              patch.object(routing.subprocess, 'check_output', side_effect=check_output)):
            return routing.run(Path('cli'), repo, plugin, artifact,
                               output, 'version', public_report=public, revision=revision,
                               archive_sha256=digest)

    def test_success_and_default_are_separate(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            self.exercise(root / 'default', public=False)
            self.assertFalse((root / 'default' / 'public-report.json').exists())
            self.exercise(root / 'public')
            text = (root / 'public' / 'public-report.json').read_text()
            report = json.loads(text)
            self.assertNotIn('SECRET', text)
            self.assertNotIn(str(root), text)
            self.assertEqual(report['status'], 'PASS')
            self.assertEqual(report['audit_finalization'], 'PASS')
            self.assertEqual([(c['status'], c['provider_requests'], c['outcome']) for c in report['cases']],
                             [('PASS', 0, 'failed'), ('PASS', 1, 'succeeded')])

    def test_failure_preserves_unreached_case_and_finalizes_audit(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with self.assertRaises(RuntimeError):
                self.exercise(root, bad_request=True)
            text = (root / 'public-report.json').read_text()
            report = json.loads(text)
            self.assertNotIn('SECRET', text)
            self.assertEqual((report['status'], report['failure_stage'], report['failure_reason']),
                             ('FAIL', 'case_assertions', 'check_failed'))
            self.assertEqual(report['cases'][0]['provider_requests'], 1)
            self.assertEqual(report['cases'][1]['status'], 'NOT_REACHED')
            self.assertEqual(report['audit_finalization'], 'PASS')

    def test_audit_failure_is_distinct(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with self.assertRaises(RuntimeError):
                self.exercise(root, audit_failure=True)
            text = (root / 'public-report.json').read_text()
            report = json.loads(text)
            self.assertNotIn('SECRET', text)
            self.assertEqual(report['failure_stage'], 'audit_finalization')
            self.assertEqual(report['audit_finalization'], 'FAIL')
            self.assertEqual([case['status'] for case in report['cases']], ['PASS', 'PASS'])

    def test_inventory_failure_leaves_cases_and_audit_unreached(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with (patch.object(routing, 'verify_package'),
                  patch.object(routing, 'installed_plugin_inventory', side_effect=RuntimeError('SECRET'))):
                with self.assertRaises(RuntimeError):
                    routing.run(Path('cli'), Path('repo'), Path('plugin'), Path('artifact'),
                                root, 'version', public_report=True, revision='a' * 40,
                                archive_sha256='b' * 64)
            self.assertFalse((root / 'public-report.json').exists())

    def test_wrong_active_root_withholds_public_report(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with self.assertRaises(RuntimeError):
                self.exercise(root, wrong_root=True)
            self.assertFalse((root / 'public-report.json').exists())

    def test_primary_failure_survives_audit_failure(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with self.assertRaisesRegex(RuntimeError, 'Unknown-billing'):
                self.exercise(root, bad_request=True, audit_failure=True)
            report = json.loads((root / 'public-report.json').read_text())
            self.assertEqual(report['failure_stage'], 'case_assertions')
            self.assertEqual(report['audit_finalization'], 'FAIL')


if __name__ == '__main__':
    unittest.main()
