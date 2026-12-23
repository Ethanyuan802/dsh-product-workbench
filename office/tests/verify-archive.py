"""Check packaged Office resources and run the packaged interpreter on this platform."""

import argparse
import hashlib
import sys
import json
import os
import platform
import subprocess
import tarfile
import tempfile
from pathlib import Path

TARGETS = {
    "mac-arm64": ("bin/python3", "lib/python3.12/site-packages"),
    "win-x64": ("python.exe", "Lib/site-packages"),
}
DISTRIBUTIONS = ("python_docx", "python_pptx", "xlsxwriter", "typing_extensions", "lxml", "pillow")


CASES=['edit-styles','native-ooxml','unicode-receipt','reject-invalid','retry-collision','race-normal','race-fallback']
ENGINE_TEST_SHA='a3562c422ad062bb30979708c168b896a1cea46271ed6f8af5ace6757d780097'
def verify_result(data, engine_sha):
    evidence=json.loads(data.decode('utf-8'))
    expected={'suite':'pm-office-v2','passed':CASES,'engineSha256':engine_sha}
    if evidence!=expected:
        raise RuntimeError('Incomplete regression or wrong engine')
    return evidence

def verify(archive, directory):
    tested=None
    helper=Path(__file__).with_name('engine-regression.py')
    if hashlib.sha256(helper.read_bytes()).hexdigest()!=ENGINE_TEST_SHA:
        raise RuntimeError('Regression script mismatch')
    members = {member.name: member for member in archive.getmembers()}
    if not __debug__:
        raise RuntimeError('Optimized Python disables release checks')
    assert len(members) == len(archive.getmembers()), "duplicate path"
    manifest=json.load(archive.extractfile('package/integrity.json'))
    assert set(manifest)==set(members)-{'package/integrity.json'}, 'unexpected or absent release files'
    for name, entry in members.items():
        assert entry.isfile() and name.startswith('package/') and '..' not in name.split('/') and chr(92) not in name
        if name in manifest:
            assert hashlib.sha256(archive.extractfile(entry).read()).hexdigest()==manifest[name],name
    meta=json.load(archive.extractfile('package/package.json'))
    assert meta['name']=='dsh-product-workbench' and meta['engines']['dsh']=='0.2.2-rc.5 || 0.3.0-rc.2 || 0.3.0-rc.3 || 0.3.0-rc.4'
    for path in [*meta['exports'].values(),meta['icon'],meta['dsh']['bundle']['patch'],'./office/lib/workbook-worker.js','./office/lib/workbook-task.js']:
        if '*' not in path: assert 'package/'+path.removeprefix('./') in members,path
    base = "package/office/runtime"
    selected = {("Darwin", "arm64"): "mac-arm64", ("Windows", "AMD64"): "win-x64"}.get(
        (platform.system(), platform.machine())
    )
    for target, (executable, site) in TARGETS.items():
        root = f"{base}/{target}"
        binary = members[f"{root}/{executable}"]
        assert binary.isfile() and binary.size > 0, binary.name
        if target == "mac-arm64":
            assert binary.mode & 0o111, f"Missing executable mode: {binary.name}"
        assert any(name.startswith(f"{root}/") and name.rsplit("/", 1)[-1] in ("LICENSE", "LICENSE.txt") for name in members)
        for distribution in DISTRIBUTIONS:
            prefix = f"{root}/{site}/{distribution}-"
            assert any(
                name.startswith(prefix) and ".dist-info/" in name and "license" in name.split(".dist-info/", 1)[1].lower()
                for name in members
            ), f"Missing {target} licence for {distribution}"
        assert not any(member.issym() or member.islnk() for name, member in members.items() if name.startswith(f"{root}/"))
        if target == selected:
            archive.extractall(directory, (member for name, member in members.items() if name.startswith((f"{root}/","package/office/assets/"))), filter="data")
            env = {key: os.environ[key] for key in ("SystemRoot", "WINDIR", "TEMP", "TMP") if key in os.environ}
            result = subprocess.run(
                [str(directory / binary.name), "-I", "-B", "-c", "import docx,lxml,pptx,PIL,xlsxwriter,typing_extensions,sys; print(sys.version.split()[0])"],
                env=env, capture_output=True, text=True, check=True, timeout=30,
            )
            assert result.stdout.strip() == "3.12.14", result.stdout
            tests=subprocess.run([str(directory/binary.name),'-I','-B','-X','utf8',str(helper),
                   str(directory/'package/office/assets/office_engine.py')],env=env,check=True,capture_output=True,timeout=240)
            tested=verify_result(tests.stdout,manifest["package/office/assets/office_engine.py"])
    assert members["package/office/assets/office_engine.py"].isfile()
    return {"regression":tested,"version":meta["version"],"verifiedFiles":len(manifest),"payloads": list(TARGETS), "interpreterExecutedFromTarball": selected}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package", type=Path)
    parser.add_argument('--require-execution',action='store_true')
    options = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="office-package-") as directory:
        with tarfile.open(options.package, "r:gz") as archive:
            result=verify(archive,Path(directory))
            if options.require_execution and not result['interpreterExecutedFromTarball']:
                raise RuntimeError('No bundled runtime for this machine')
            print(json.dumps(result))


if __name__ == "__main__":
    main()
