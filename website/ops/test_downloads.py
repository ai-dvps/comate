import unittest
from unittest.mock import patch
from io import BytesIO
import json

from downloads import aggregate, github_counts


FILE = 'v1.0.2/Comate-1.0.2-win-x64.exe'


def request(start=0, end=999, sent=None, client='Chrome', date='2026-12-31T23:59:30', partial=True):
    total = end - start + 1
    span = 'bytes {}-{}/1000'.format(start, end) if partial else '-'
    return '{}+08:00 192.0.2.0 {} /downloads/{} {} {} {} {}'.format(
        date, client, FILE, 206 if partial else 200, total if sent is None else sent, total, span)


class Downloads(unittest.TestCase):
    def test_exclusions(self):
        daily, traffic = aggregate([
            request(client='Robot'), request(end=0), request(end=15), request(sent=0),
            request().replace('.exe', '.blockmap'), request().replace('206', '404'), 'incomplete'])
        self.assertFalse(daily)
        self.assertFalse(traffic)

    def test_full_and_cancelled(self):
        daily, traffic = aggregate([request(partial=False), request(), request(sent=800, partial=False)])
        self.assertEqual(daily['2026-12-31'][FILE], 2)
        self.assertNotIn('192.0.2.', str(traffic))

    def test_parallel_resumes(self):
        daily, _ = aggregate([request(600), request(600), request(0, 400), request(400, 650)])
        self.assertEqual(daily['2026-12-31'][FILE], 1)
        self.assertFalse(aggregate([request(600), request(0, 598)])[0])
        self.assertFalse(aggregate([request(600), request(0, 599, client='Firefox')])[0])

    def test_cross_day(self):
        first = request(partial=False, sent=400)
        self.assertEqual(aggregate([first, request(400, date='2027-01-01T00:02:03')])[0]['2027-01-01'][FILE], 1)
        self.assertFalse(aggregate([first, request(400, date='2027-01-01T12:02:03')])[0])

    def test_release_assets(self):
        assets = [{'name': 'Comate-1.0.2-win-x64.' + ext, 'download_count': 5}
                  for ext in ('exe', 'exe.blockmap', 'yml', 'sig', 'app.tar.gz')]
        release = dict(tag_name='v1.0.2', draft=False, prerelease=False, assets=assets)
        data = [release, dict(release, tag_name='v1.0.3', prerelease=True)]
        with patch('downloads.urlopen', return_value=BytesIO(json.dumps(data).encode())):
            self.assertEqual(github_counts(), {FILE: 5})
