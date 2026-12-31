# Private download reports

The Guangzhou server runs the collector as the unprivileged `comate-stats` user every ten minutes. Use SSH with existing server access to retrieve the HTML files. Keep them outside the document root.

```sh
umask 077
for file in index.html requests.html; do
  ssh "$COMATE_SSH_HOST" "cat /var/lib/comate-stats/$file" > "$file"
done
```

- `index.html` groups the public GitHub release counts and mirrored transfers by date and installer. The initial GitHub snapshot establishes a baseline. Polling uses the public API without credentials, keeps per-package high-water marks and carries the last good snapshot through failures. Counts include automated and mirror requests. Replacing assets under the same name or deleting releases invalidates comparisons.
- Domestic counts estimate full transfers. A single full response counts once. Interrupted responses and HTTP ranges only count when their union covers the file. Matching uses a truncated network, browser family and package with a six-hour gap limit. Shared networks, network changes, cache hits, tiny ranges and bots can affect estimates.
- `requests.html` uses GoAccess for recent request volume and bytes, including partial transfers. Ignore visitor numbers because the collector substitutes a constant address. A placeholder appears before the first qualifying request.
- Preserve `history.json` when upgrading. It contains aggregate counts, timestamps and filenames. The log directory contains the current log and three daily rotations. Do not publish logs or copy them into the repository.

## Configuration on the mirror

1. Install Python 3.6+ and GoAccess (tested with 1.13.1) on the server. Create a system account `comate-stats` with no login shell, owning `/var/lib/comate-stats` (0700). Create `/var/log/comate` as root with group `comate-stats` (0750), and `packages.log` owned by nginx with that group (0640).
2. Install `downloads.nginx` under `/etc/nginx/comate-downloads.nginx` and include it once at HTTP scope before the Comate virtual hosts. Inside the Comate HTTPS installer location only, add `access_log /var/log/comate/packages.log comate_packages if=$comate_download;`. Keep its single-range limit. Check `nginx -t -c /etc/nginx/comate-only.conf` before reloading `comate-web`. This host uses IPv4 and China standard time.
3. Install `downloads.logrotate` as `/etc/logrotate.d/comate-packages` (daily date suffixes as configured on this server), `downloads.py` as `/usr/local/libexec/comate-downloads.py` and `comate-downloads.cron` as `/etc/cron.d/comate-downloads`. All three are root-owned. Run the job from the cron file as the collector and verify both update timestamps. Deploy these files independently of site content. The restricted mirror publishing account has no authority to install server configuration.
4. Run `python3 -B -m unittest discover -s website/ops` in the repo. Check that HEAD, localhost release probes and small probes do not increase counts. To stop collection, disable this cron job, remove the installer log and include directives, validate and reload Comate's Nginx. Retain the historical summaries privately.
