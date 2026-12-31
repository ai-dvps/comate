"""Aggregate Comate installer transfers. Run privately on the mirror, in China time."""
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from html import escape
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.request import urlopen

LOGS = Path('/var/log/comate')
PACKAGES = re.compile(r'/downloads/(v\d+\.\d+\.\d+)/(Comate-[\w.-]+\.(?:AppImage|deb|dmg|exe|zip))')
STATE = Path('history.json')


def github_counts():
    counts = {}
    page = 1
    while True:
        url = 'https://api.github.com/repos/ai-dvps/comate/releases?per_page=100&page={}'.format(page)
        with urlopen(url, timeout=30) as response:
            releases = json.load(response)
        for release in releases:
            tag = release['tag_name']
            if release['draft'] or release['prerelease'] or not re.fullmatch(r'v\d+\.\d+\.\d+', tag):
                continue
            for item in release['assets']:
                name = item['name']
                # Includes the old MSI packages. Exclude signatures, blockmaps,
                # automatic updater tarballs, checksums and feed metadata.
                if re.fullmatch(r'Comate[-_][\w.-]+\.(?:AppImage|deb|dmg|exe|msi|zip)', name):
                    counts[tag + '/' + name] = item['download_count']
        if len(releases) < 100:
            break
        page += 1
    if not counts:
        raise ValueError('No GitHub release packages found')
    return counts


def add_range(ranges, start, end):
    merged = []
    for left, right in sorted(ranges + [(start, end)]):
        if merged and merged[-1][1] >= left:
            merged[-1] = (merged[-1][0], max(right, merged[-1][1]))
        else:
            merged.append((left, right))
    return merged


def aggregate(lines):
    daily = defaultdict(Counter)
    pending = {}
    traffic = []
    for line in lines:
        fields = line.rstrip().split(' ', 7)
        if len(fields) != 8:
            continue
        stamp, network, browser, path, status, sent, length, content_range = fields
        match = PACKAGES.fullmatch(path)
        if not match or browser == 'Robot' or not sent.isdigit() or not length.isdigit():
            continue
        size = int(length)
        start = 0
        if status == '206':
            interval = re.fullmatch(r'bytes (\d+)-(\d+)/(\d+)', content_range)
            if not interval:
                continue
            start, end, size = map(int, interval.groups())
            if end - start + 1 != int(length) or end >= size or int(length) <= 16:
                continue
        elif status != '200':
            continue
        if not 0 < int(sent) <= int(length):
            continue
        when = datetime.strptime(stamp[:19], '%Y-%m-%dT%H:%M:%S')
        package = '/'.join(match.groups())
        # Feed GoAccess request/byte data without the network grouping key.
        traffic.append('{} {} 0.0.0.0 GET {} {} {}'.format(
            stamp[:10], stamp[11:19], path, status, sent))
        key = (network, browser, package, size)
        if int(sent) != size:
            last, ranges = pending.get(key, (when, []))
            if when - last > timedelta(hours=6):
                ranges = []
            ranges = add_range(ranges, start, start + int(sent))
            pending[key] = (when, ranges)
            if ranges != [(0, size)]:
                continue
        pending.pop(key, None)
        daily[stamp[:10]][package] += 1
    return daily, traffic


def save(path, data):
    tmp = path.with_suffix('.tmp')
    tmp.write_text(data, encoding='utf-8')
    os.replace(str(tmp), str(path))


def report(state):
    github = state.get('github', {})
    mirror = Counter()
    for counts in state['mirror'].values():
        mirror.update(counts)
    days = sorted(set(state['mirror']) | set(state['changes']), reverse=True)
    packages = sorted(set(github) | set(mirror),
                      key=lambda p: (tuple(map(int, p.split('/')[0][1:].split('.'))), p),
                      reverse=True)
    def table(headers, rows):
        return ('<table><thead><tr>' + ''.join('<th>' + title + '</th>' for title in headers)
                + '</tr></thead><tbody>' + ''.join('<tr>' + ''.join(
                    '<td>' + escape(str(cell)) + '</td>' for cell in row) + '</tr>'
                    for row in rows) + '</tbody></table>')
    body = '''<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Comate · 下载统计</title><style>
body{font:15px/1.6 system-ui;color:#202b29;max-width:960px;margin:auto;padding:4vw}
h1{letter-spacing:-1px}h2{margin-top:2em;font-size:18px}p{color:#566765}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
th,td{text-align:right;border-bottom:1px solid #e4ebe9;padding:9px 12px}
th{background:#eef6f3;color:#175c4c;position:sticky;top:0}
td:first-child,th:first-child{text-align:left;overflow-wrap:anywhere}
strong{color:#106851;font-size:1.6em}a{color:#106851}
</style><h1>Comate · 下载统计</h1>'''
    body += '<p>北京时间 {} 更新 · GitHub 最近同步 {}</p>'.format(
        state['updated'], state.get('synced', '等待首次同步'))
    body += '<strong>国内镜像 {:,}　 GitHub {}</strong>'.format(
        sum(mirror.values()), format(sum(github.values()), ',') if github else '—')
    body += '<p>国内镜像从 {} 起估算完整传输，分段按网段、浏览器和文件合并，可能存在误差。GitHub 展示公开安装包累计计数，含自动请求。两项均不能推算安装人数。</p>'.format(state['start'])
    body += '<h2>最近 30 个有记录的日期</h2><p>GitHub 增量按发现日期归入，每天首次同步前可能延迟。首次同步仅建立基线。</p>'
    body += table(['日期', '国内镜像', 'GitHub 新增'], [
        (day, sum(state['mirror'].get(day, {}).values()), state['changes'].get(day, '—')) for day in days[:30]])
    body += '<h2>按版本与安装包查看累计下载</h2>'
    body += table(['版本 / 文件', '国内镜像', 'GitHub'], [
        (key, mirror[key] if key in state['available'] or key in mirror else '—', github.get(key, '—'))
        for key in packages])
    return body + '<p><a href="requests.html">近期镜像请求与流量 · GoAccess</a></p></html>'


def main():
    now = datetime.now()
    stamp = now.strftime('%Y-%m-%d %H:%M')
    day = stamp[:10]
    state = json.loads(STATE.read_text()) if STATE.exists() else {
        'start': stamp, 'mirror': {}, 'changes': {}}
    state['updated'] = stamp
    state['available'] = [f.parent.name + '/' + f.name for f in
                          Path('/var/www/comate/downloads').glob('v*/Comate-*') if f.is_file()]
    # Replay rotated logs in chronological order. Recompute closed days only
    # while the preceding day's data is available for cross-midnight resumes.
    logs = sorted(LOGS.glob('packages.log-*')) + [LOGS / 'packages.log']
    daily, traffic = aggregate(line for path in logs for line in path.read_text().splitlines())
    for offset in range(2):
        date = (now - timedelta(days=offset)).strftime('%Y-%m-%d')
        if date >= state['start'][:10]:
            state['mirror'][date] = daily[date]
    try:
        current = github_counts()
    except (OSError, ValueError, KeyError) as error:
        print('GitHub snapshot failed, retaining previous counts:', error, file=sys.stderr)
    else:
        previous = state.get('github')
        if previous:
            # The public API can serve an older cached snapshot. Keep the
            # per-package high-water mark to avoid counting a rebound twice.
            for key, count in previous.items():
                current[key] = max(current.get(key, 0), count)
            delta = sum(current.values()) - sum(previous.values())
            state['changes'][day] = state['changes'].get(day, 0) + delta
        state.update(github=current, synced=stamp)
    save(STATE, json.dumps(state, sort_keys=True))
    save(Path('index.html'), report(state))
    if traffic:
        subprocess.run(['goaccess', '-', '--no-global-config', '--no-progress',
                        '--log-format=%d %t %h %m %U %s %b', '--date-format=%Y-%m-%d',
                        '--time-format=%H:%M:%S', '--ignore-panel=HOSTS',
                        '--html-report-title=Comate mirror requests and bytes (not visitors)',
                        '-o', 'requests.tmp.html'], input=('\n'.join(traffic) + '\n').encode(), check=True)
        os.replace('requests.tmp.html', 'requests.html')
    else:
        save(Path('requests.html'), '<meta charset="utf-8"><p>近期还没有安装包请求。首次传输后会自动生成 GoAccess 报表。</p>')


if __name__ == '__main__':
    main()
