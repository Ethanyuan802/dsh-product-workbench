"""Stage a Git-installable package from a trusted release, without git or network actions."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import tarfile
import tempfile


def digest(handle):
    return hashlib.file_digest(handle, 'sha256').hexdigest()


def inspect(archive):
    rows = {}
    for entry in archive:
        name = PurePosixPath(entry.name)
        if (not entry.isfile() or len(name.parts) < 2 or name.parts[0] != 'package'
                or str(name) != entry.name or '..' in name.parts or '\\' in entry.name
                or ':' in entry.name or entry.name in rows or '.git' in name.parts):
            raise ValueError('Unexpected archive entry: ' + entry.name)
        rows[entry.name] = (digest(archive.extractfile(entry)), bool(entry.mode & 0o111))
    return rows


def stage(release, checksum, output):
    if output.exists() or output.is_symlink():
        raise FileExistsError(output)
    npm = shutil.which('npm')
    if not npm:
        raise RuntimeError('npm is required')
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='stage-', dir=output.parent) as temp:
        root = Path(temp) / 'package'
        with release.open('rb') as handle:
            if digest(handle) != checksum:
                raise ValueError('Release checksum mismatch')
            handle.seek(0)
            with tarfile.open(fileobj=handle, mode='r:gz') as archive:
                rows = inspect(archive)
                manifest = json.load(archive.extractfile('package/integrity.json'))
                meta = json.load(archive.extractfile('package/package.json'))
                rows.pop('package/integrity.json')
                if {k: v[0] for k, v in rows.items()} != manifest:
                    raise ValueError('Release manifest mismatch')
                if meta['name'] != 'dsh-product-workbench' or meta['engines']['dsh'] != '0.2.2-rc.5 || 0.3.0-rc.2 || 0.3.0-rc.3 || 0.3.0-rc.4':
                    raise ValueError('Expected a workbench release for the declared DSH versions')
                if {'prepare', 'preinstall', 'install', 'postinstall', 'prepack'} & set(meta.get('scripts', {})):
                    raise ValueError('Git package must work without install scripts')
                for target in ('mac-arm64/bin/python3', 'win-x64/python.exe'):
                    if not archive.getmember('package/office/runtime/' + target).size:
                        raise ValueError('Empty runtime')
                if not rows['package/office/runtime/mac-arm64/bin/python3'][1]:
                    raise ValueError('macOS executable missing its mode')
                archive.extractall(temp, filter='data')
        # npm excludes integrity.json for this package. Keep it in the Git tree for auditing.
        (root / '.gitattributes').write_text('* -text\n', encoding='utf-8')
        result = subprocess.check_output([npm, 'pack', '--json', '--ignore-scripts', '--pack-destination', temp], cwd=root)
        with tarfile.open(Path(temp) / json.loads(result)[0]['filename'], 'r:gz') as repacked:
            packed = inspect(repacked)
        packed.pop('package/integrity.json', None)
        if rows != packed:
            changed = sorted(k for k in set(rows) | set(packed) if rows.get(k) != packed.get(k))
            raise ValueError(f'Packaging changed {len(changed)} entries: {changed[:8]}')
        if output.exists() or output.is_symlink():
            raise FileExistsError(output)
        root.rename(output)
        print(json.dumps({'name': meta['name'], 'version': meta['version'], 'sha256': checksum,
                          'filesChecked': len(rows), 'output': str(output)}, ensure_ascii=False))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('release', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--sha256', required=True)
    args = parser.parse_args()
    stage(args.release.resolve(), args.sha256, args.output.absolute())
