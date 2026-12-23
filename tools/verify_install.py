"""Compare an installed package with the exact release, without loading plugin code."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import tarfile

def verify(release, installed, checksum):
    with release.open('rb') as handle:
        if hashlib.file_digest(handle, 'sha256').hexdigest() != checksum:
            raise ValueError('Release SHA-256 mismatch')
        handle.seek(0)
        with tarfile.open(fileobj=handle, mode='r:gz') as archive:
            manifest = json.load(archive.extractfile('package/integrity.json'))
            if len(archive.getmembers()) != len(manifest) + 1 or set(archive.getnames()) != set(manifest) | {'package/integrity.json'}:
                raise ValueError('Bad release manifest')
    actual = installed.resolve(strict=True)
    for name, expected in manifest.items():
        path = PurePosixPath(name)
        if (len(path.parts) < 2 or path.parts[0] != 'package' or '..' in path.parts
                or str(path) != name or '\\' in name or ':' in name):
            raise ValueError('Unsafe path')
        file = actual.joinpath(*path.parts[1:])
        if not file.is_file() or not file.resolve(strict=True).is_relative_to(actual):
            raise ValueError('Missing or unsafe installed file: ' + name)
        with file.open('rb') as handle:
            if hashlib.file_digest(handle, 'sha256').hexdigest() != expected:
                raise ValueError('Installed file mismatch: ' + name)
    meta = json.loads((actual/'package.json').read_text(encoding='utf-8'))
    if meta['name'] != 'dsh-product-workbench' or meta['engines']['dsh'] != '0.2.2-rc.5 || 0.3.0-rc.2 || 0.3.0-rc.3 || 0.3.0-rc.4':
        raise ValueError('Unexpected plugin identity or DSH range')
    if os.name == 'posix' and not os.access(actual/'office/runtime/mac-arm64/bin/python3', os.X_OK):
        raise ValueError('Installed interpreter lost its executable bit')
    print(json.dumps({'name': meta['name'], 'version': meta['version'], 'dsh': meta['engines']['dsh'],
                      'filesVerified': len(manifest), 'releaseSha256': checksum}))

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('release', type=Path)
    parser.add_argument('installed', type=Path)
    parser.add_argument('--sha256', required=True)
    args = parser.parse_args()
    verify(args.release, args.installed, args.sha256)
