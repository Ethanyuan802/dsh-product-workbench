"""Self-contained manifest and baseline-negative tests, no external release needed."""
import hashlib
import io
import json
from pathlib import Path
import runpy
import tarfile
import tempfile
source = Path(__file__).resolve().parents[2]
builder = next(p for p in [source / 'tools/package_desktop.py', source / 'package_desktop.py',
                           source.parent / 'package_desktop.py'] if p.is_file())
mod = runpy.run_path(str(builder))
def pack(path,mapping):
    with tarfile.open(path,'x:gz') as archive:
        for name,body in mapping.items():
            info=tarfile.TarInfo('package/'+name)
            info.size=len(body)
            archive.addfile(info,io.BytesIO(body))
with tempfile.TemporaryDirectory() as directory:
    base,source,result=(Path(directory)/f for f in ('base.tgz','current.tgz','result.tgz'))
    fake={'package.json':b'{"name":"bad","version":"1","engines":{"dsh":"wrong"}}','removed.js':b'gone','old.js':b'renamed','index.js':b'was','office/runtime/mac-arm64/bin/python3':b'locked'}
    pack(base,fake)
    current={'added.js':b'new','new.js':b'renamed','index.js':b'now','office/runtime/mac-arm64/bin/python3':b'not allowed'}
    pack(source,current)
    for override in (False, True):
        if override:
            mod['BASELINES'][mod['sha256'](base)] = ('0.1.0-alpha.21', '0.2.2-rc.1')
        try:mod['check_base'](base)
        except ValueError:pass
        else:raise AssertionError('invalid baseline accepted')
    assert not result.exists()
    mod['assemble'](base,source,result)
    with tarfile.open(result) as archive:
        manifest=json.load(archive.extractfile('package/integrity.json'))
        assert set(manifest)=={'package/'+s for s in current}
        for key,data in current.items():
            expected=fake[key] if key.startswith('office/runtime/') else data
            assert archive.extractfile('package/'+key).read()==expected
            assert manifest['package/'+key]==hashlib.sha256(expected).hexdigest()
    print('PASS current release list, rename/add/remove/update, runtime-only inheritance and wrong baseline')
