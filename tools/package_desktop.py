"""Build the workbench for supported versions of DSH. A pinned release supplies only the two Python runtimes."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request

HERE = Path(__file__).resolve().parent
SOURCE = next((p for p in [HERE, HERE.parent, HERE / 'dsh-product-workbench']
               if (p / 'office/runtime-lock.json').is_file() and (p / 'package.json').is_file()),
              HERE / 'dsh-product-workbench')
PUBLIC_SHA256 = '070d645aa5da294fe2dfc90bef646c641467e2cac9cce302d1c874f0bd3cf4fc'
PUBLIC_URL = ('https://github.com/Ethanyuan802/dsh-product-workbench/releases/download/'
              'v0.1.0-alpha.21/dsh-product-workbench-0.1.0-alpha.21.tgz')
BASE_SHA256 = '8c7c8a31fbb2259f955faf476c1048ca3aa3310b64deed26a7867cf56aec50f3'
BASELINES = {
    PUBLIC_SHA256: ('0.1.0-alpha.21', '0.2.2-rc.1'),
    BASE_SHA256: ('0.1.0-alpha.23', '0.2.2-rc.5'),
}
DSH_VERSIONS = ('0.2.2-rc.5', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4')
RUNTIME = 'package/office/runtime/'
TARGETS = ('mac-arm64/bin/python3', 'win-x64/python.exe')


def sha256(source):
    with open(source, 'rb') as handle:
        return hashlib.file_digest(handle, 'sha256').hexdigest()


def files(archive):
    entries = {}
    for entry in archive:
        path = PurePosixPath(entry.name)
        if not path.is_relative_to('package') or '..' in path.parts or str(path) != entry.name or '\\' in entry.name:
            raise ValueError('Invalid archive path')
        if entry.isdir():
            continue
        if not entry.isfile() or entry.name in entries:
            raise ValueError('Invalid or duplicate file ' + entry.name)
        entries[entry.name] = entry
    return entries


def download_public(destination):
    with urllib.request.urlopen(PUBLIC_URL, timeout=120) as response, destination.open('xb') as out:
        if not response.geturl().startswith('https://'):
            raise ValueError('HTTPS is required for release downloads')
        remaining = 81769865
        while remaining:
            chunk = response.read(min(remaining, 1024 * 1024))
            if not chunk:
                raise ValueError('Truncated public baseline')
            out.write(chunk)
            remaining -= len(chunk)
        if response.read(1):
            raise ValueError('Unexpected public baseline size')
    if sha256(destination) != PUBLIC_SHA256:
        raise ValueError('Public release checksum mismatch')
    return destination


def check_base(base):
    digest = sha256(base)
    if digest not in BASELINES:
        raise ValueError('Expected an original alpha.21 or alpha.23 archive. Integrity check failed.')
    with tarfile.open(base) as archive:
        entries = files(archive)
        info = json.load(archive.extractfile(entries['package/package.json']))
        if (info['name'], info['version'], info['engines']['dsh']) != ('dsh-product-workbench', *BASELINES[digest]):
            raise ValueError('Unexpected baseline identity')
        for target in TARGETS:
            if not entries[RUNTIME + target].size:
                raise ValueError('Empty runtime')
        lock = archive.extractfile(entries['package/office/runtime-lock.json']).read()
        if lock != (SOURCE / 'office/runtime-lock.json').read_bytes():
            raise ValueError('Runtime lock differs from the pinned archive')
    return digest


def assemble(original, current, output):
    with tarfile.open(original) as base, tarfile.open(current) as product:
        components = {name:(base,item) for name,item in files(base).items() if name.startswith(RUNTIME)}
        components.update({name:(product,item) for name,item in files(product).items() if not name.startswith(RUNTIME)})
        contents = {}
        with output.open('xb') as raw, gzip.GzipFile(filename='', mode='wb', fileobj=raw, compresslevel=2, mtime=0) as stream, tarfile.open(fileobj=stream, mode='w') as release:
            for name, (archive,entry) in components.items():
                data = archive.extractfile(entry).read()
                contents[name] = hashlib.sha256(data).hexdigest()
                info = tarfile.TarInfo(name)
                info.size, info.mode = len(data), entry.mode & 0o777
                release.addfile(info, io.BytesIO(data))
            data = json.dumps(contents,indent=1,sort_keys=True).encode()
            info = tarfile.TarInfo('package/integrity.json')
            info.size = len(data)
            release.addfile(info, io.BytesIO(data))


def build(base, output):
    if output.exists() or Path(str(output)+'.sha256').exists():
        raise FileExistsError(output)
    meta=json.loads((SOURCE/'package.json').read_text(encoding='utf-8'))
    if meta['engines']['dsh'] != ' || '.join(DSH_VERSIONS):
        raise ValueError('The release must target the supported DSH versions')
    lock = json.loads((SOURCE / 'package-lock.json').read_text(encoding='utf-8'))['packages']['']
    if any(lock[field] != meta[field] for field in ('name', 'version', 'engines', 'peerDependencies')):
        raise ValueError('Package and lockfile must agree on release identity and peer requirements')
    guides = [SOURCE / 'README.md']
    if SOURCE.parent == HERE:
        guides.append(HERE / 'README.md')
    for guide in guides:
        text=guide.read_text(encoding='utf-8')
        for token in (meta['name'], meta['version'], *DSH_VERSIONS):
            if token not in text: raise ValueError(f'Update {guide.name} for {token} before packing')
    npm = shutil.which('npm')
    if not npm:
        raise RuntimeError('npm is required')
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent,prefix='pm-build-') as tmp:
        if base is None:
            base = download_public(Path(tmp) / 'public.tgz')
        digest = check_base(base)
        print('Verified Office resource baseline', BASELINES[digest][0], digest, flush=True)
        subprocess.run([sys.executable,'-IB',str(SOURCE/'office/tests/package-regression.py')],check=True)
        subprocess.run([npm,'run','verify'],cwd=SOURCE,check=True)
        packed = subprocess.check_output([npm,'pack','--json','--ignore-scripts','--pack-destination',str(tmp)],cwd=SOURCE)
        current = Path(tmp)/json.loads(packed)[0]['filename']
        candidate = Path(tmp)/'candidate.tgz'
        if sha256(base) != digest:
            raise ValueError('Baseline changed during build')
        assemble(base,current,candidate)
        subprocess.run([sys.executable,'-IB',str(SOURCE/'office/tests/verify-archive.py'),str(candidate),'--require-execution'],check=True)
        with candidate.open('rb') as inp, output.open('xb') as out:
            shutil.copyfileobj(inp,out)
        checksum = sha256(output)
        with open(str(output)+'.sha256','x') as digest:
            digest.write(f'{checksum}  {output.name}\n')
        print(checksum,output)


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base',nargs='?',type=Path,help='Original alpha.21 or alpha.23 tgz. Omit to fetch public alpha.21.')
    parser.add_argument('output',type=Path,help='New, non-existing release path')
    args=parser.parse_args()
    build(args.base.resolve() if args.base else None,args.output.resolve())
