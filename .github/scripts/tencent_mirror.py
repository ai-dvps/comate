"""Send the static site over SSH and mirror official installers in parallel on the origin."""

from concurrent.futures import ThreadPoolExecutor
import fcntl
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import zipfile


HOST = "comate.syintelli.cn"
REPO = "ai-dvps/comate"
ROOT = Path("/var/www/comate")
SUFFIXES = (
    "linux-amd64.deb", "linux-x86_64.AppImage", "mac-arm64.dmg", "mac-arm64.zip",
    "mac-x64.dmg", "mac-x64.zip", "win-x64.exe", "win-x64.zip",
)
MIB = 1024 * 1024
CHUNK = 8 * MIB


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(MIB), b""):
            digest.update(block)
    return digest.hexdigest()


def manifest(release):
    # gh release view uses camelCase. The origin reads the REST API independently.
    tag = release.get("tagName") or release["tag_name"]
    require(re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", tag), "Invalid release tag")
    require(release.get("isDraft", release.get("draft")) is False and
            release.get("isPrerelease", release.get("prerelease")) is False, "Not a stable release")
    assets = {a["name"]: a for a in release["assets"]}
    files = {}
    for suffix in SUFFIXES:
        name = "Comate-{}-{}".format(tag[1:], suffix)
        item = assets[name]
        url = "https://github.com/{}/releases/download/{}/{}".format(REPO, tag, name)
        require((item.get("browser_download_url") or item["url"]) == url, "Unexpected release source")
        require(item["state"] == "uploaded" and 0 < item["size"] <= 2 * 1024 * MIB,
                "Unusable installer: " + name)
        require(re.fullmatch("sha256:[a-f0-9]{64}", item.get("digest") or ""), "Missing SHA-256: " + name)
        api = item.get("apiUrl") or item["url"]
        require(re.fullmatch(r"https://api\.github\.com/repos/ai-dvps/comate/releases/assets/[0-9]+", api),
                "Unexpected asset API endpoint")
        files[name] = (item["size"], item["digest"][7:], api)
    return tag, files


def latest():
    data = subprocess.check_output([
        "curl", "-fsS", "--retry", "3", "--connect-timeout", "10", "--max-time", "30",
        "https://api.github.com/repos/{}/releases/latest".format(REPO),
    ])
    return manifest(json.loads(data))


def send(dist, cache, connection):
    tag, files = manifest(json.loads(Path(os.environ["COMATE_DOWNLOAD_MANIFEST"]).read_text()))
    plan = json.loads(connection.stdout.readline())
    require(plan == {"tag": tag, "digests": digests(files)}, "Release changed before upload")
    archive = cache / "site.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as site:
        for path in dist.rglob("*"):
            require(not path.is_symlink(), "Unexpected website symlink")
            if path.is_file():
                site.write(path, path.relative_to(dist))
    with archive.open("rb") as stream:
        shutil.copyfileobj(stream, connection.stdin, MIB)
    connection.stdin.close()
    require(connection.wait() == 0, "Server rejected the deployment")


def digests(files):
    return {name: info[1] for name, info in files.items()}


class AssetURL:
    """Share a short-lived GitHub CDN redirect between range workers for one file."""

    def __init__(self, api):
        self.api = api
        self.lock = threading.Lock()
        self.refresh_at = 0

    def get(self):
        with self.lock:
            if time.monotonic() >= self.refresh_at:
                url = subprocess.check_output([
                    "curl", "-fsS", "--connect-timeout", "10", "--max-time", "30", "--retry", "3",
                    "-H", "Accept: application/octet-stream", "--range", "0-0", "-o", "/dev/null",
                    "-w", "%{redirect_url}", self.api,
                ]).decode()
                require(re.fullmatch(r'https://release-assets\.githubusercontent\.com/[^"\\\s]+', url),
                        "Unexpected release asset redirect")
                self.url = url
                self.refresh_at = time.monotonic() + 1800
            return self.url


def fetch_range(task):
    path, source, start, stop = task
    for attempt in range(6):
        offset = start + (path.stat().st_size if path.exists() else 0)
        if offset == stop:
            return
        require(offset < stop, "Unexpected cached segment size")
        # Feed the temporary redirect through stdin to keep it out of process lists and logs.
        config = ('url = "' + source.get() + '"\n').encode()
        with path.open("ab") as out:
            subprocess.run([
                "curl", "-fsSL", "--proto", "=https", "--connect-timeout", "15",
                "--max-time", "720", "--speed-limit", "8192", "--speed-time", "60",
                "--max-filesize", str(stop - offset), "--range", "{}-{}".format(offset, stop - 1),
                "--config", "-",
            ], input=config, stdout=out)
        if path.stat().st_size == stop - start:
            return
        if path.stat().st_size > stop - start:
            path.unlink()
        if attempt < 5:
            time.sleep(2 ** attempt)
    raise RuntimeError("Could not fetch " + path.name)


def mirror_packages(packages, files, published):
    missing = []
    for name, (size, expected, api) in files.items():
        path = packages / name
        if path.exists() and path.stat().st_size == size and sha256(path) == expected:
            print("Already verified:", name, file=sys.stderr, flush=True)
            continue
        require(not published, "Published installer differs: " + name)
        missing.append((path, size, expected, AssetURL(api)))

    needed = sum(size for _, size, _, _ in missing)
    require(shutil.disk_usage(packages).free >= needed + 2048 * MIB, "Insufficient server disk space")
    # Queue the whole release so a slow last range cannot idle the other workers.
    with ThreadPoolExecutor(max_workers=16) as pool:
        pending = {}
        for path, size, expected, source in missing:
            print("Mirroring:", path.name, file=sys.stderr, flush=True)
            pending[path] = []
            for start in range(0, size, CHUNK):
                part = packages.parent / (path.name + ".part-" + str(start))
                task = (part, source, start, min(size, start + CHUNK))
                pending[path].append((part, pool.submit(fetch_range, task)))
        for path, size, expected, _ in missing:
            for _, future in pending[path]:
                future.result()
            with path.open("wb") as dest:
                for part, _ in pending[path]:
                    with part.open("rb") as source:
                        shutil.copyfileobj(source, dest, MIB)
            valid = path.stat().st_size == size and sha256(path) == expected
            for part, _ in pending[path]:
                part.unlink()
            if not valid:
                path.unlink()
                raise ValueError("Checksum failed: " + path.name)
            print("Verified:", path.name, file=sys.stderr, flush=True)
    sums = "".join("{}  {}\n".format(item[1], name) for name, item in files.items())
    if not published:
        (packages / "SHA256SUMS").write_text(sums)
    require(sorted((packages / "SHA256SUMS").read_text().splitlines()) == sorted(sums.splitlines()),
            "Published checksums differ")
    require({p.name for p in packages.iterdir()} == set(files) | {"SHA256SUMS"}, "Unexpected release files")


def unpack_site(stream, target):
    data = stream.read(32 * MIB + 1)
    require(0 < len(data) <= 32 * MIB, "Invalid website archive size")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        members = archive.infolist()
        require(len(members) <= 4096 and sum(m.file_size for m in members) <= 128 * MIB,
                "Website exceeds size limit")
        for member in members:
            path = Path(member.filename)
            require(not path.is_absolute() and ".." not in path.parts, "Unsafe website path")
            dest = target / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            # Only create regular files. Never restore archive links, owner or mode.
            with dest.open("xb") as out, archive.open(member) as source:
                shutil.copyfileobj(source, out, MIB)


def origin(path, *options):
    return subprocess.check_output([
        "curl", "-fsS", "--max-time", "15", "--resolve", HOST + ":443:127.0.0.1",
        *options, "https://" + HOST + path,
    ])


def switch(directory, target):
    new = directory / ".next"
    if new.is_symlink():
        new.unlink()
    new.symlink_to(target)
    new.replace(directory / "current")


def publish(root, tag, files, packages, site):
    directory = root / "published"
    prefix = "/downloads/" + tag + "/"
    pages = {}
    for lang in ("zh", "en"):
        home = "/comate/" + lang + "/"
        download = home + "download/"
        for path in (home, download):
            pages[path] = (site / path.lstrip("/") / "index.html").read_bytes()
        html = pages[download].decode()
        for name in list(files) + ["SHA256SUMS"]:
            require('href="https://' + HOST + prefix + name + '"' in html, "Missing link: " + name)
    require(latest() == (tag, files), "Release changed during transfer")
    final = root / "downloads" / tag
    if packages != final:
        packages.rename(final)
    for name in files:
        result = origin(prefix + name, "--range", "0-0", "-o", "/dev/null", "-w", "%{http_code}")
        require(result == b"206", "Range check failed: " + name)
    require(origin(prefix + "SHA256SUMS") == (final / "SHA256SUMS").read_bytes(), "Checksum URL failed")
    previous = os.readlink(str(directory / "current"))
    site.chmod(0o755)
    switch(directory, site.name)
    try:
        for path, expected in pages.items():
            require(origin(path) == expected, "Live page mismatch: " + path)
    except Exception:
        switch(directory, previous)
        raise


def receive(root, stream, output):
    tag, files = latest()
    directory = root / "published"
    final = root / "downloads" / tag
    packages = final if final.exists() else directory / ("incoming-" + tag)
    packages.mkdir(exist_ok=True)
    print(json.dumps({"tag": tag, "digests": digests(files)}), file=output, flush=True)
    site = Path(tempfile.mkdtemp(prefix="site-" + tag + "-", dir=str(directory)))
    try:
        unpack_site(stream, site / "comate")
        mirror_packages(packages, files, packages == final)
        publish(root, tag, files, packages, site)
    except Exception:
        if (directory / "current").resolve() != site.resolve():
            shutil.rmtree(site)
        raise


if __name__ == "__main__":
    if sys.argv[1:] == ["receive"] and os.environ.get("SSH_ORIGINAL_COMMAND") == "sync":
        os.umask(0o022)
        with (ROOT / "published" / "lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            receive(ROOT, sys.stdin.buffer, sys.stdout)
    elif sys.argv[1:] == ["send"]:
        cache = Path(os.environ["RUNNER_TEMP"]) / "mirror"
        ssh = ["ssh", "-T", "-F", "/dev/null", "-i", str(cache / "key"),
               "-o", "UserKnownHostsFile=" + str(cache / "hosts"), "-o", "StrictHostKeyChecking=yes",
               "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes", "-o", "ConnectTimeout=20",
               "-o", "ServerAliveInterval=15", "comate-publish@" + HOST, "sync"]
        with subprocess.Popen(ssh, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as conn:
            send(Path("website/dist"), cache, conn)
    else:
        sys.exit("Only mirror synchronization is supported")
