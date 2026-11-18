"""Check packaged Office resources and run the packaged interpreter on this platform."""

import argparse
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


def verify(archive, directory):
    members = {member.name: member for member in archive.getmembers()}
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
            archive.extractall(directory, (member for name, member in members.items() if name.startswith(f"{root}/")), filter="data")
            env = {key: os.environ[key] for key in ("SystemRoot", "WINDIR", "TEMP", "TMP") if key in os.environ}
            result = subprocess.run(
                [str(directory / binary.name), "-I", "-B", "-c", "import docx,lxml,pptx,PIL,xlsxwriter,typing_extensions,sys; print(sys.version.split()[0])"],
                env=env, capture_output=True, text=True, check=True, timeout=30,
            )
            assert result.stdout.strip() == "3.12.14", result.stdout
    assert members["package/office/assets/office_engine.py"].isfile()
    return {"payloads": list(TARGETS), "interpreterExecutedFromTarball": selected}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package", type=Path)
    options = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="office-package-") as directory:
        with tarfile.open(options.package, "r:gz") as archive:
            print(json.dumps(verify(archive, Path(directory))))


if __name__ == "__main__":
    main()
