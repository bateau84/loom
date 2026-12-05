import hashlib
import tempfile
import unittest
from pathlib import Path

from t08_stopped_gate import APPROVAL, READY, abandon, claim, custody_lock, seal, verify


class StoppedGateTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.output = Path(self.tmp.name)
        (self.output / 'fixture').mkdir(mode=0o700)
        self.store = self.output / 'fixture' / 'store.sqlite'
        self.store.write_bytes(b'stopped Store')
        self.receipt = self.output / 'producer.json'
        self.receipt.write_bytes(b'producer receipt')
        self.context = {'variant': 'permitted-only', 'artifact': 'one', 'profile': 'eligible'}
        seal(self.output, self.context)

    def approve(self, value=None):
        marker = self.output / APPROVAL
        marker.write_text(value or hashlib.sha256((self.output / READY).read_bytes()).hexdigest())
        marker.chmod(0o600)

    def test_exact_approval_claims_only_once(self):
        self.approve()
        claim(self.output, self.context, True)
        with self.assertRaises(RuntimeError):
            claim(self.output, self.context, True)

    def test_missing_wrong_and_unconfirmed(self):
        with self.assertRaises(FileNotFoundError):
            verify(self.output, self.context, True)
        self.approve('0' * 64)
        with self.assertRaises(RuntimeError):
            verify(self.output, self.context, True)
        self.approve()
        with self.assertRaises(RuntimeError):
            verify(self.output, self.context, False)

    def test_changed_context_and_bytes(self):
        self.approve()
        for key in self.context:
            with self.subTest(key=key), self.assertRaises(RuntimeError):
                verify(self.output, {**self.context, key: 'other'}, True)
        for path in (self.store, self.receipt):
            original = path.read_bytes()
            path.write_bytes(b'changed')
            with self.subTest(path=path), self.assertRaises(RuntimeError):
                verify(self.output, self.context, True)
            path.write_bytes(original)
        verify(self.output, self.context, True)

    def test_abandon_is_terminal(self):
        self.approve()
        abandon(self.output)
        with self.assertRaises(RuntimeError):
            claim(self.output, self.context, True)

    def test_approval_link_is_rejected(self):
        external = self.output / 'other'
        external.write_text(hashlib.sha256((self.output / READY).read_bytes()).hexdigest())
        (self.output / APPROVAL).symlink_to(external)
        with self.assertRaises(RuntimeError):
            verify(self.output, self.context, True)

    def test_concurrent_gate_transition_fails_closed(self):
        self.approve()
        with custody_lock(self.output), self.assertRaises(BlockingIOError):
            claim(self.output, self.context, True)
        claim(self.output, self.context, True)

    def test_other_fixture_approval_does_not_bind_this_fixture(self):
        with tempfile.TemporaryDirectory() as other:
            other = Path(other)
            (other / 'fixture').mkdir(mode=0o700)
            seal(other, self.context)
            self.approve(hashlib.sha256((other / READY).read_bytes()).hexdigest())
        with self.assertRaises(RuntimeError):
            verify(self.output, self.context, True)

    def test_unlisted_file_is_a_change(self):
        self.approve()
        (self.output / 'fixture' / 'new').write_bytes(b'unapproved')
        with self.assertRaises(RuntimeError):
            claim(self.output, self.context, True)
