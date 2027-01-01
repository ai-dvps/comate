# Comate website

The localized static site is built with Astro and published under `/comate` on GitHub Pages.

For a second host, export `PUBLIC_SITE_ORIGIN` (its HTTPS origin without a path) and, if applicable, `PUBLIC_ICP_NUMBER` before running `npm run verify`. Serve the contents of `dist/` at `/comate/` and redirect the host root to `/comate/zh/`. Without these variables, the build keeps the GitHub Pages origin and omits the ICP footer link.

## Mainland installer mirror

[Sync Tencent mirror](../.github/workflows/sync-tencent.yml) runs when a stable GitHub Release is published. Use **Actions → Sync Tencent mirror → Run workflow → main** to retry, update the website between releases, or backfill the latest release. A draft build or prerelease leaves the live site unchanged. GitHub Pages and the desktop updater keep their existing release channels.

The workflow builds the current website from `main` with `COMATE_DOWNLOAD_MANIFEST` pointing to the published GitHub metadata. Leave this variable unset for GitHub Pages. The repository variable `TENCENT_ICP_NUMBER` supplies the filing number. To verify a direct-download build locally, export `PUBLIC_SITE_ORIGIN` and `PUBLIC_ICP_NUMBER` and run these commands from `website/`.

```sh
set -eu
work=$(mktemp -d)
export COMATE_DOWNLOAD_MANIFEST="$work/release.json"
gh release view -R ai-dvps/comate --json tagName,isDraft,isPrerelease,assets > "$COMATE_DOWNLOAD_MANIFEST"
npm run verify
```

The `tencent-mirror` environment accepts `main` and `v*.*.*` tags. Its `TENCENT_DEPLOY_KEY` secret is a dedicated SSH key and `TENCENT_KNOWN_HOSTS` pins the server host key. The restricted account runs only the [receiver](../.github/scripts/tencent_mirror.py). Keep its root-owned copy at `/usr/local/libexec/comate-mirror.py` in sync when changing the transfer protocol. Run the offline tests from the repository root with `python3 -B -m unittest discover -s .github/scripts`.

Actions sends the verified site over SSH. The server checks GitHub independently and downloads missing installers from the official Release in 8 MiB ranges with up to 16 concurrent transfers. Interrupted ranges resume on retry. The server verifies all eight SHA-256 digests before exposing `/downloads/<tag>/`. It refuses to overwrite an existing version with different bytes. If checksums change, publish a new version. If available disk space falls below the required transfer plus 2 GiB, the run stops. Monitor free space and retain version directories for existing links.

The server switches `/var/www/comate/published/current` atomically and restores the previous target if either locale fails its HTTPS check. For manual recovery, repoint that symlink to a verified earlier site directory. Leave the parent `/var/www/comate/current` link pointing to `published/current`.

## Development

Run commands from this directory:

```sh
npm ci
npx playwright install --with-deps chromium
npm run check
npm run test
npm run build
npm run test:e2e
npm run test:browser
```

The Playwright installation is a one-time prerequisite on a clean machine. Browser tests start `astro preview` without rebuilding, so they inspect the same `dist` output produced by the preceding build. The deploy workflow runs this complete sequence before it can upload a Pages artifact.

After that one-time install, `npm run verify` runs the same local check-through-browser sequence. Set `PUBLIC_CLARITY_PROJECT_ID` before it only when intentionally exercising a non-secret public test or production value.

## User guide

The two languages share the same URLs below `/comate/{zh,en}/usage/`. The seven first-run steps live in `src/content/usage`. Topic pages come from `src/content/guides`, ordered and grouped in `src/lib/handbook.ts`. Keep the Chinese and English filenames and section order paired so the language switch preserves the reader’s position.

Search runs on the page without a remote service. Use only fictional data in screenshots under `public/images/guide/{zh,en}`. The current examples use the desktop UI with simulated API responses. Run `npm run verify` after edits. Set `PLAYWRIGHT_CHROME=1` to run browser checks against locally installed Chrome.

The Feishu scan, permissions and menu images in `src/assets/bots` show the Comate settings UI with fictional data. Capture the form before generating a QR code. The manual walkthroughs also use lossless WebP copies of official help screenshots. Each external screenshot links to its source through `BotScreenshot.astro`. Choose the matching language in WeCom Help Center or Feishu Open Platform when refreshing them. Both WeCom guides use the connection screenshot from the English article because it conceals the credentials. Check replacement images for exposed secrets before publishing.

The member, permission, Skills and persona screenshots use the desktop bot settings with a fictional release team. Capture both languages at 2× scale, encode the selected panel as lossless WebP and keep the prompts in `bot-persona.mdx` aligned with the screenshots. The homepage, features page, handbook and repository README share these images.

## Website analytics

Set the GitHub Actions repository variable `PUBLIC_CLARITY_PROJECT_ID` to the public Microsoft Clarity project ID. Both builds use it. Set `PUBLIC_CLARITY_CN_PROJECT_ID` to use a separate project on the mainland mirror. Run **Deploy Website** and **Sync Tencent mirror** on main after changing variables. Clear both variables and rebuild both sites to disable Clarity. Never place dashboard access tokens in a public build.

In Clarity, disable cookies by default and keep sensitive content masked. Each origin asks independently. Consent version 2 retains earlier refusals and asks again after a GA4 grant. The site queues Consent V2 with analytics granted and ad storage denied only after an explicit grant. It skips unrecognized routes and query strings. Revoking consent reloads without the SDK. The site never holds navigation for telemetry. Verify both languages in a clean browser, including rejection, returning visits, revocation, guide search masking, blocked scripts and delivery to Clarity. Run browser tests with stubbed tags before production.

Use the `site` tag (`tencent` or `github_pages`) and `locale` to segment sessions. Other tags include `platform`, `cta_location`, `destination_stage`, and for direct packages, `release` and `package`. Clarity tags describe a session and may have multiple values. Events have distinct meanings.

| Event | Action |
| --- | --- |
| `download_cta_click` | Navigate to the download page |
| `installer_download_click` | Request a direct installer |
| `github_release_click` | Open GitHub via a platform or fallback link |
| `release_list_click`, `release_notes_click` | Browse releases or notes |

Clarity counts only opted-in visits. Track file delivery separately using [private download reports](ops/README.md). Never commit visitor data. The [old GA4 experiment](../docs/operations/comate-website-release-measurement.md) documents a different consent scope and metric definition. Keep its baseline separate from Clarity data.
