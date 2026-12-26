#!/usr/bin/env python3
"""Build a submission ZIP and compare the exact archive with a Git candidate."""
import argparse
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import sys
import unicodedata
import zipfile


def git(repo, *args):
    return subprocess.check_output(['git', '-C', repo, *args])


def safe_name(name):
    path = PurePosixPath(name)
    if (path.is_absolute() or path.as_posix() != name or name == '.'
            or '..' in path.parts or re.search(r'[\\:\x00-\x1f\x7f]', name)):
        raise ValueError(f'ugyldig ZIP-sti: {name!r}')
    return path


def candidate(repo, sha, version):
    if not re.fullmatch(r'[0-9a-f]{40}', sha):
        raise ValueError('kilde-SHA skal være en fuld commit-SHA')
    if git(repo, 'rev-parse', '--verify', f'{sha}^{{commit}}').decode().strip() != sha:
        raise ValueError('kilde-SHA er ikke kandidatens commit')
    if not re.fullmatch(r'(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)', version):
        raise ValueError('ugyldig version')
    files = {}
    folded = set()
    tree = git(repo, 'ls-tree', '-rz', sha, '--', 'extension/')
    for record in tree.split(b'\0')[:-1]:
        info, path = record.split(b'\t', 1)
        mode, kind, oid = info.split()
        name = path.decode('utf-8').removeprefix('extension/')
        if safe_name(name).name == '.DS_Store':
            continue
        if kind != b'blob' or mode not in (b'100644', b'100755'):
            raise ValueError(f'forventede almindelig kildefil: {name!r}')
        canonical = unicodedata.normalize('NFC', name).casefold()
        if canonical in folded:
            raise ValueError(f'kolliderende kildefil: {name!r}')
        folded.add(canonical)
        files[name] = git(repo, 'cat-file', 'blob', oid.decode())
    for name in folded:
        if any(str(parent) in folded for parent in PurePosixPath(name).parents):
            raise ValueError(f'kolliderende kildesti: {name!r}')
    manifest = json.loads(files.get('manifest.json', b'{}'))
    if not isinstance(manifest, dict) or manifest.get('version') != version:
        raise ValueError('kandidatens manifestversion afviger')
    return files


def verify(args, files):
    content = args.zip.read_bytes()
    digest = hashlib.sha256(content).hexdigest()
    if digest != args.sha256:
        raise ValueError(f'ZIP SHA-256 afviger ({digest})')
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        seen = set()
        directories = {str(parent) for name in files for parent in PurePosixPath(name).parents}
        for entry in archive.infolist():
            name = entry.orig_filename
            path = safe_name(name.removesuffix('/') if entry.is_dir() else name)
            if path in seen or name != entry.filename:
                raise ValueError(f'dubleret eller ugyldig ZIP-post: {name!r}')
            seen.add(path)
            mode = stat.S_IFMT(entry.external_attr >> 16)
            if entry.is_dir():
                if mode not in (0, stat.S_IFDIR) or str(path) not in directories:
                    raise ValueError(f'ekstra eller ugyldig ZIP-mappe: {name!r}')
                continue
            if mode not in (0, stat.S_IFREG) or name not in files:
                raise ValueError(f'ekstra eller ugyldig ZIP-fil: {name!r}')
            if entry.file_size != len(files[name]) or archive.read(entry) != files[name]:
                raise ValueError(f'ZIP-fil afviger fra kilden: {name!r}')
        missing = set(files) - {str(path) for path in seen if str(path) in files}
        if missing:
            raise ValueError(f'manglende ZIP-filer: {sorted(missing)!r}')
        # Write the matched archive into a fresh directory, never over an existing profile or tree.
        if args.extract:
            args.extract.mkdir(mode=0o700)
            try:
                for name in files:
                    dest = args.extract / name
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    dest.write_bytes(archive.read(name))
            except BaseException:
                shutil.rmtree(args.extract)
                raise
    print(json.dumps({
        'artifact': args.artifact, 'version': args.version, 'source_sha': args.source_sha,
        'zip': args.zip.name, 'bytes': len(content), 'sha256': digest,
        'extract': str(args.extract.resolve()) if args.extract else None,
        'file_parity': 'verified', 'live': 'unmeasured',
    }, sort_keys=True))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('build', 'verify'))
    parser.add_argument('--repo', required=True, type=Path)
    parser.add_argument('--source-sha', required=True)
    parser.add_argument('--version', required=True)
    parser.add_argument('--zip', required=True, type=Path)
    parser.add_argument('--sha256')
    parser.add_argument('--artifact')
    parser.add_argument('--extract', type=Path)
    args = parser.parse_args()
    if args.action == 'verify' and (not args.artifact or not re.fullmatch(r'[0-9a-f]{64}', args.sha256 or '')):
        parser.error('verify kræver --artifact og --sha256')
    if args.action == 'build' and (args.artifact or args.sha256 or args.extract):
        parser.error('--artifact, --sha256 og --extract gælder verify')
    try:
        files = candidate(args.repo, args.source_sha, args.version)
        if args.action == 'verify':
            verify(args, files)
        else:
            with zipfile.ZipFile(args.zip, 'x') as archive:
                for name in sorted(files):
                    entry = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
                    entry.create_system = 3  # Stable Unix metadata on every builder.
                    entry.external_attr = (stat.S_IFREG | 0o644) << 16
                    archive.writestr(entry, files[name])
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        print(f'ZIP STOP: {error}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
