import hashlib
import io
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch
import zipfile

import tencent_mirror as mirror


class MirrorTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.directory = self.root / "published"
        self.directory.mkdir()
        (self.root / "downloads").mkdir()
        self.current = self.directory / "current"
        self.current.symlink_to("previous")
        self.tag = "v1.2.3"
        self.final = self.root / "downloads" / self.tag
        self.packages = {"Comate-1.2.3-" + suffix: suffix.encode() for suffix in mirror.SUFFIXES}
        self.data = b"".join(self.packages.values())
        self.release = {
            "tagName": self.tag, "isDraft": False, "isPrerelease": False,
            "assets": [
                {"name": name, "state": "uploaded", "size": len(data),
                 "digest": "sha256:" + hashlib.sha256(data).hexdigest(),
                 "url": "https://github.com/ai-dvps/comate/releases/download/v1.2.3/" + name}
                for name, data in self.packages.items()
            ],
        }
        self.info = mirror.manifest(self.release)
        self.prefix = "/downloads/v1.2.3/"
        self.html = "".join(
            'href="https://{}{}{}"'.format(mirror.HOST, self.prefix, name)
            for name in list(self.packages) + ["SHA256SUMS"]
        )
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as site:
            for lang in ("zh", "en"):
                site.writestr(lang + "/index.html", lang)
                site.writestr(lang + "/download/index.html", self.html)
        self.site = buffer.getvalue()

    def origin(self, path, *options):
        if options:
            return b"206"
        if path.startswith(self.prefix):
            return (self.root / path.lstrip("/")).read_bytes()
        return (self.current / path.lstrip("/") / "index.html").read_bytes()

    def receive(self, data, origin=None, latest=None):
        output = io.StringIO()
        with patch.object(mirror, "origin", side_effect=origin or self.origin), \
             patch.object(mirror, "latest", side_effect=latest or [self.info, self.info]):
            mirror.receive(self.root, io.BytesIO(data), output)
        return json.loads(output.getvalue())["offsets"]

    def test_interrupted_transfer_resumes_and_rerun_reuses_verified_files(self):
        with self.assertRaisesRegex(ValueError, "interrupted"):
            self.receive(self.data[:5])
        self.assertFalse(self.final.exists())
        self.assertEqual(os.readlink(self.current), "previous")
        offsets = self.receive(self.data[5:] + self.site)
        self.assertEqual(sum(offsets.values()), 5)
        self.assertEqual(len((self.final / "SHA256SUMS").read_text().splitlines()), 8)
        self.assertEqual(sum(self.receive(self.site).values()), len(self.data))
        for name, data in self.packages.items():
            self.assertEqual((self.final / name).read_bytes(), data)

    def test_sender_and_receiver_agree_on_byte_offsets_and_site_layout(self):
        dist = self.root / "dist"
        with zipfile.ZipFile(io.BytesIO(self.site)) as site:
            site.extractall(dist)
        release = self.root / "release.json"
        release.write_text(json.dumps(self.release))
        partial = self.directory / ("incoming-" + self.tag)
        partial.mkdir()
        offsets = {}
        for i, (name, data) in enumerate(self.packages.items()):
            (self.root / name).write_bytes(data)
            offsets[name] = len(data) if i == 0 else i
            (partial / name).write_bytes(data[:offsets[name]])
        connection = Mock()
        connection.stdout.readline.return_value = json.dumps({"tag": self.tag, "offsets": offsets})
        connection.wait.return_value = 0
        sent = io.BytesIO()
        connection.stdin.write.side_effect = sent.write
        with patch.dict(os.environ, COMATE_DOWNLOAD_MANIFEST=str(release)):
            mirror.send(dist, self.root, connection)
        self.assertEqual(self.receive(sent.getvalue()), offsets)
        self.assertEqual((self.current / "comate/zh/download/index.html").read_text(), self.html)

    def test_corrupt_package_never_goes_live(self):
        with self.assertRaisesRegex(ValueError, "Checksum failed"):
            self.receive(b"!" + self.data[1:] + self.site)
        self.assertFalse(self.final.exists())
        self.assertEqual(os.readlink(self.current), "previous")

    def test_replaced_release_does_not_overwrite_a_public_file(self):
        self.receive(self.data + self.site)
        original = os.readlink(self.current)
        self.release["assets"][0]["digest"] = "sha256:" + "0" * 64
        self.info = mirror.manifest(self.release)
        with self.assertRaisesRegex(ValueError, "Published installer differs"):
            self.receive(self.site)
        self.assertEqual(os.readlink(self.current), original)

    def test_superseded_release_is_not_published(self):
        with self.assertRaisesRegex(ValueError, "changed during transfer"):
            self.receive(self.data + self.site, latest=[self.info, ("v1.2.4", {})])
        self.assertEqual(os.readlink(self.current), "previous")
        self.assertFalse(self.final.exists())

    def test_live_check_failure_rolls_back(self):
        def broken(path, *options):
            return b"old page" if path == "/comate/en/download/" else self.origin(path, *options)
        with self.assertRaisesRegex(ValueError, "Live page mismatch"):
            self.receive(self.data + self.site, origin=broken)
        self.assertEqual(os.readlink(self.current), "previous")

    def test_rejects_unsafe_paths_and_nonstable_versions(self):
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as site:
            site.writestr("../outside", "bad")
        with self.assertRaisesRegex(ValueError, "Unsafe website path"):
            self.receive(self.data + archive.getvalue())
        for key in ("isDraft", "isPrerelease"):
            with self.assertRaises(ValueError):
                mirror.manifest(dict(self.release, **{key: True}))
