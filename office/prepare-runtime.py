"""Build the two offline Office runtimes from the pinned DSH release inputs."""

import argparse
import hashlib
import json
import os
import shutil
import tarfile
import tempfile
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath

OFFICE = Path(__file__).resolve().parent
LOCK = json.loads((OFFICE / "runtime-lock.json").read_text(encoding="utf8"))


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def fetch(url, expected, cache):
    cache.mkdir(parents=True, exist_ok=True)
    path = cache / expected
    if path.is_file():
        if digest(path) != expected:
            raise ValueError(f"Cache checksum mismatch for {url}")
        return path
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=cache, delete=False) as temp:
            temporary = Path(temp.name)
            request = urllib.request.Request(url, headers={"User-Agent": "Workbench-Cloud-Office-builder"})
            with urllib.request.urlopen(request, timeout=120) as response:
                shutil.copyfileobj(response, temp)
        if digest(temporary) != expected:
            raise ValueError(f"Download checksum mismatch for {url}")
        os.replace(temporary, path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
    return path


def unpack_wheel(archive, site):
    with zipfile.ZipFile(archive) as wheel:
        for name in wheel.namelist():
            parts = PurePosixPath(name).parts
            if not parts or "\\" in name or name.startswith("/") or ".." in parts:
                raise ValueError(f"Invalid wheel path: {name}")
            # Wheel-only build scripts are unnecessary. dist-info includes licences.
            if parts[0].endswith(".data"):
                continue
            wheel.extract(name, site)


def regularize_file_links(root):
    # npm intentionally omits symlinks from packages. Preserve portable
    # interpreter aliases as real files while retaining their executable mode.
    for entry in root.rglob("*"):
        if not entry.is_symlink():
            continue
        target = entry.resolve(strict=True)
        if not target.is_relative_to(root) or not target.is_file():
            raise ValueError(f"Invalid Python archive link: {entry.relative_to(root)}")
        entry.unlink()
        shutil.copy2(target, entry)


def prepare(target, destination, cache):
    details = LOCK["targets"][target]
    release = LOCK["pythonRelease"]
    version = LOCK["pythonVersion"]
    artifact = f"cpython-{version}+{release}-{details['pythonTarget']}-install_only_stripped.tar.gz"
    url = f"https://github.com/astral-sh/python-build-standalone/releases/download/{release}/{urllib.parse.quote(artifact)}"
    interpreter = fetch(url, details["pythonSha256"], cache)
    with tempfile.TemporaryDirectory(prefix=f"{target}-", dir=destination.parent) as stage:
        stage = Path(stage)
        with tarfile.open(interpreter, "r:gz") as archive:
            archive.extractall(stage, filter="data")
        python = stage / "python"
        regularize_file_links(python)
        if target == "win-x64":
            executable = python / "python.exe"
            site = python / "Lib" / "site-packages"
        else:
            executable = python / "bin" / "python3"
            site = python / "lib" / f"python{'.'.join(version.split('.')[:2])}" / "site-packages"
        if not executable.is_file():
            raise ValueError(f"Python executable missing for {target}")
        for wheel in LOCK["wheels"] + details["wheels"]:
            unpack_wheel(fetch(wheel["url"], wheel["sha256"], cache), site)
        if destination.exists():
            shutil.rmtree(destination)
        python.replace(destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", required=True, type=Path)
    parser.add_argument("--target", choices=LOCK["targets"], action="append")
    options = parser.parse_args()
    output = OFFICE / "runtime"
    output.mkdir(exist_ok=True)
    for target in options.target or LOCK["targets"]:
        prepare(target, output / target, options.cache.resolve())
        print(f"Prepared Office runtime {target}")


if __name__ == "__main__":
    main()
