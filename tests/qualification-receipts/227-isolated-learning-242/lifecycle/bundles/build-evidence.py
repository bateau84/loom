#!/usr/bin/env python3
"""Package and verify completed qualification evidence without running tests."""
import gzip
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import stat
import sys
import tarfile
import tempfile
import zlib

BASE = Path('/workspace/scratch/572b2285fa71/qualification')
OUTPUT = BASE / 'major45-retention'
NAMES = (
    'major05', 'major05-authorization', 'major05-history',
    'major05-retained-scope', 'major45-review', 'major45-installed',
    'major45-installed-final',
)


def digest(path):
    result = hashlib.sha256()
    with path.open('rb') as source:
        for block in iter(lambda: source.read(1024 * 1024), b''):
            result.update(block)
    return result.hexdigest()


def inventory(root):
    files, directories, excluded = [], ['.'], []
    assert root.is_dir() and not root.is_symlink(), root
    for current, subdirs, filenames in os.walk(root, followlinks=False):
        current = Path(current)
        subdirs.sort()
        filenames.sort()
        for name in list(subdirs):
            path = current / name
            relative = path.relative_to(root).as_posix()
            if name == 'node_modules':
                excluded.append(relative)
                subdirs.remove(name)
                continue
            assert stat.S_ISDIR(path.lstat().st_mode), path
            directories.append(relative)
        for name in filenames:
            path = current / name
            relative = path.relative_to(root).as_posix()
            if name == 'node_modules':
                excluded.append(relative)
                continue
            assert stat.S_ISREG(path.lstat().st_mode), path
            files.append({'relative_path': relative, 'size': path.stat().st_size,
                          'sha256': digest(path)})
    return {'files': sorted(files, key=lambda item: item['relative_path']),
            'directories': sorted(directories), 'excluded': sorted(excluded)}


class HashSink(io.RawIOBase):
    def __init__(self):
        self.sha = hashlib.sha256()
        self.size = 0

    def writable(self):
        return True

    def write(self, value):
        self.sha.update(value)
        self.size += len(value)
        return len(value)


def write_archive(root, before, destination):
    entries = [(name, None) for name in before['directories']]
    entries.extend((item['relative_path'], item) for item in before['files'])
    with gzip.GzipFile(filename='', mode='wb', compresslevel=9, mtime=0,
                       fileobj=destination) as compressed:
        with tarfile.open(fileobj=compressed, mode='w', format=tarfile.PAX_FORMAT) as archive:
            for relative, item in sorted(entries, key=lambda entry: entry[0]):
                name = root.name if relative == '.' else root.name + '/' + relative
                info = tarfile.TarInfo(name)
                info.uid = info.gid = info.mtime = 0
                info.uname = info.gname = ''
                info.mode = 0o644 if item else 0o755
                if item is None:
                    info.type = tarfile.DIRTYPE
                    archive.addfile(info)
                else:
                    info.type = tarfile.REGTYPE
                    info.size = item['size']
                    with (root / relative).open('rb') as source:
                        archive.addfile(info, source)


def verify_archive(path, name, before):
    with path.open('rb') as source:
        header = source.read(10)
    assert header[:3] == b'\x1f\x8b\x08'
    assert int.from_bytes(header[4:8], 'little') == 0
    assert not header[3] & 8, 'gzip filename must be absent'
    expected = {name if value == '.' else name + '/' + value
                for value in before['directories']}
    expected.update(name + '/' + item['relative_path'] for item in before['files'])
    with tempfile.TemporaryDirectory(prefix='verify-' + name + '-', dir=OUTPUT) as temporary:
        with tarfile.open(path, 'r:gz') as archive:
            members = archive.getmembers()
            assert len(members) == len(expected)
            assert {member.name for member in members} == expected
            for member in members:
                relative = PurePosixPath(member.name)
                assert not relative.is_absolute() and '..' not in relative.parts
                assert relative.parts[0] == name
                assert member.isfile() or member.isdir()
                assert member.uid == member.gid == member.mtime == 0
                assert member.uname == member.gname == ''
                assert member.mode == (0o644 if member.isfile() else 0o755)
            archive.extractall(temporary, filter='data')
        extracted = inventory(Path(temporary) / name)
        assert extracted['files'] == before['files']
        assert extracted['directories'] == before['directories']
        assert not extracted['excluded']


def main():
    assert OUTPUT.is_dir()
    assert not (OUTPUT / 'manifest.json').exists()
    manifest = {
        'format': 'loom-qualification-retention/v1',
        'source_root': str(BASE),
        'normalization': {'tar_format': 'PAX', 'uid': 0, 'gid': 0,
                          'uname': '', 'gname': '', 'file_mode': '0644',
                          'directory_mode': '0755', 'tar_mtime': 0,
                          'gzip_mtime': 0, 'gzip_filename': '', 'gzip_level': 9},
        'exclusion': 'Every entry named node_modules, including directories and symlinks; no other exclusion.',
        'generator': {'path': 'build-evidence.py', 'sha256': digest(Path(__file__)),
                      'python': sys.version.split()[0], 'zlib': zlib.ZLIB_RUNTIME_VERSION},
        'archives': [],
    }
    for name in NAMES:
        root = BASE / name
        before = inventory(root)
        archive = OUTPUT / (name + '.tar.gz')
        with archive.open('xb') as destination:
            write_archive(root, before, destination)
        archive.chmod(0o644)
        archive_sha = digest(archive)
        verify_archive(archive, name, before)
        repeated = HashSink()
        write_archive(root, before, repeated)
        assert repeated.sha.hexdigest() == archive_sha
        assert repeated.size == archive.stat().st_size
        assert inventory(root) == before, 'Source directory changed: ' + name
        files = [{**item, 'original_path': str(root / item['relative_path']),
                  'archive_path': name + '/' + item['relative_path']}
                 for item in before['files']]
        entry = {
            'name': name, 'source_directory': str(root),
            'archive': archive.name, 'archive_sha256': archive_sha,
            'archive_size': archive.stat().st_size,
            'original_file_count': len(files),
            'original_file_bytes': sum(item['size'] for item in files),
            'directories': before['directories'],
            'excluded_paths': [str(root / relative) for relative in before['excluded']],
            'files': files,
            'verification': {'extracted_file_hashes': 'PASS',
                             'safe_relative_paths_and_normalized_metadata': 'PASS',
                             'repeated_build_sha256': archive_sha,
                             'source_directory_unchanged': 'PASS'},
        }
        manifest['archives'].append(entry)
        print(json.dumps({key: entry[key] for key in ['name', 'archive_sha256',
              'archive_size', 'original_file_count', 'original_file_bytes']}), flush=True)
    manifest['totals'] = {
        'archives': len(manifest['archives']),
        'original_files': sum(item['original_file_count'] for item in manifest['archives']),
        'original_file_bytes': sum(item['original_file_bytes'] for item in manifest['archives']),
        'archive_bytes': sum(item['archive_size'] for item in manifest['archives']),
    }
    path = OUTPUT / 'manifest.json'
    path.write_text(json.dumps(manifest, indent=2, sort_keys=True) + '\n')
    path.chmod(0o644)
    print(json.dumps({'totals': manifest['totals'], 'manifest_sha256': digest(path)}), flush=True)


if __name__ == '__main__':
    main()
