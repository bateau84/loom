import io
import json
import hashlib
import os
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest

from routing_package_comparison import compare_package
from installed_model_routing import active_local_loom, verify_package
from test_installed_model_routing_public import PublicReportTest as ReportHarness


class PackageComparisonTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.repo = self.root / "repo"
        self.repo.mkdir()
        self.files = {
            "README.md": b"readme", "package.json": b"{}", "server.ts": b"server",
            "src/index.ts": b"source", "docs/guide.md": b"guide",
        }
        for name, data in self.files.items():
            path = self.repo / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        def git(*args):
            return subprocess.check_output(["git", "-C", str(self.repo), *args])
        git("init", "-q")
        git("add", ".")
        git("-c", "user.name=Test", "-c", "user.email=test@example.invalid",
            "commit", "-qm", "fixture")
        self.revision = git("rev-parse", "HEAD").decode().strip()
        self.installed = self.root / "installed"
        for name, data in self.files.items():
            path = self.installed / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        self.archive = self.root / "package.tgz"

    def pack(self, entries):
        with tarfile.open(self.archive, "w:gz") as tar:
            for name, data, kind in entries:
                member = tarfile.TarInfo(name)
                member.type = kind
                member.size = len(data)
                tar.addfile(member, io.BytesIO(data))

    def entries(self):
        return [("package/" + name, data, tarfile.REGTYPE)
                for name, data in self.files.items()]

    def compare(self):
        return compare_package(self.repo, self.revision, self.archive, self.installed)

    def test_matching_and_dirty_checkout(self):
        self.pack(self.entries())
        (self.repo / "server.ts").write_bytes(b"dirty")
        self.assertEqual(self.compare(), set(self.files))

    def test_archive_rejections(self):
        cases = [
            self.entries() + [self.entries()[0]],
            self.entries() + [("package/extra", b"x", tarfile.REGTYPE)],
            self.entries() + [("package/../escape", b"x", tarfile.REGTYPE)],
            self.entries() + [("package/src/link", b"", tarfile.SYMTYPE)],
            [("package/server.ts", b"changed", tarfile.REGTYPE)] + self.entries()[1:],
            self.entries()[1:],
        ]
        for entries in cases:
            with self.subTest(entries=entries):
                self.pack(entries)
                with self.assertRaises(ValueError):
                    self.compare()

    def test_installed_rejections(self):
        self.pack(self.entries())
        path = self.installed / "src/index.ts"
        for mutation in ("changed", "missing", "symlink"):
            with self.subTest(mutation=mutation):
                if path.exists() or path.is_symlink():
                    path.unlink()
                if mutation == "changed":
                    path.write_bytes(b"changed")
                elif mutation == "symlink":
                    os.symlink(self.repo / "src/index.ts", path)
                with self.assertRaises(ValueError):
                    self.compare()
        path.unlink()
        path.write_bytes(self.files["src/index.ts"])
        (self.installed / "extra").write_bytes(b"unexpected")
        with self.assertRaises(ValueError):
            self.compare()

    def test_revision_must_be_exact(self):
        self.pack(self.entries())
        with self.assertRaises(ValueError):
            compare_package(self.repo, "HEAD", self.archive, self.installed)

    def test_provenance_requires_stable_archive_and_clean_exact_checkout(self):
        self.pack(self.entries())
        digest = hashlib.sha256(self.archive.read_bytes()).hexdigest()
        verify_package(self.repo, self.revision, self.archive, self.installed, digest)
        with self.archive.open("ab") as stream:
            stream.write(b"changed")
        with self.assertRaises(Exception):
            verify_package(self.repo, self.revision, self.archive, self.installed, digest)
        self.pack(self.entries())
        digest = hashlib.sha256(self.archive.read_bytes()).hexdigest()
        (self.repo / "server.ts").write_bytes(b"dirty")
        with self.assertRaises(Exception):
            verify_package(self.repo, self.revision, self.archive, self.installed, digest)

    def test_public_producer_uses_real_package_comparison(self):
        self.pack(self.entries())
        digest = hashlib.sha256(self.archive.read_bytes()).hexdigest()
        package = (self.repo, self.installed, self.archive, self.revision, digest)
        exercise = ReportHarness().exercise
        output = self.root / "report"
        exercise(output, package=package)
        report = json.loads((output / "public-report.json").read_text())
        self.assertEqual(report["status"], "PASS")
        self.assertEqual(report["archive_sha256"], digest)

        entries = self.entries()
        entries[2] = (entries[2][0], b"altered", tarfile.REGTYPE)
        self.pack(entries)
        altered_digest = hashlib.sha256(self.archive.read_bytes()).hexdigest()
        with self.assertRaisesRegex(ValueError, "Git"):
            exercise(output, package=(*package[:4], altered_digest))
        self.assertFalse((output / "public-report.json").exists())

        with self.assertRaisesRegex(RuntimeError, "Archive digest changed"):
            exercise(output, package=package)
        self.assertFalse((output / "public-report.json").exists())

    def test_native_source_requires_exact_active_local_root(self):
        row = {"id": "loom", "state": {"status": "active"},
               "source": {"type": "local", "path": str(self.installed.resolve())}}
        self.assertTrue(active_local_loom([row], self.installed))
        row["source"]["path"] = str(self.repo.resolve())
        self.assertFalse(active_local_loom([row], self.installed))
        row["source"]["path"] = str(self.installed.resolve())
        self.assertFalse(active_local_loom([row, row], self.installed))


if __name__ == "__main__":
    unittest.main()
