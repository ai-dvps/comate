import { z } from 'zod';
import { releaseDestination, type PlatformKey } from './site-facts';

// Only installer formats appear here. The updater's .blockmap and .yml files
// continue to use its existing release channel.
const packages = [
  ['macos', 'mac-arm64.zip', 'Apple 芯片 · ZIP', 'Apple silicon · ZIP'],
  ['macos', 'mac-x64.zip', 'Intel · ZIP', 'Intel · ZIP'],
  ['macos', 'mac-arm64.dmg', 'Apple 芯片 · DMG', 'Apple silicon · DMG'],
  ['macos', 'mac-x64.dmg', 'Intel · DMG', 'Intel · DMG'],
  ['windows', 'win-x64.exe', 'x64 安装包 · EXE', 'x64 installer · EXE'],
  ['windows', 'win-x64.zip', 'x64 压缩包 · ZIP', 'x64 archive · ZIP'],
  ['linux', 'linux-x86_64.AppImage', 'x64 · AppImage', 'x64 · AppImage'],
  ['linux', 'linux-amd64.deb', 'Debian · DEB', 'Debian · DEB'],
] as const satisfies readonly [PlatformKey, string, string, string][];

const releaseSchema = z.object({
  tagName: z.string().regex(/^v\d+\.\d+\.\d+$/),
  isDraft: z.literal(false),
  isPrerelease: z.literal(false),
  assets: z.array(z.object({
    name: z.string(),
    url: z.string(),
    state: z.string(),
    digest: z.string().nullable(),
    size: z.number().int().positive(),
  })),
});

export function downloadRelease(manifest: unknown, origin: string) {
  const { tagName, assets } = releaseSchema.parse(manifest);
  if (new URL(origin).protocol !== 'https:') throw new Error('Downloads require HTTPS');
  const base = `${origin}/downloads/${tagName}`;
  const files = packages.map(([platform, suffix, zh, en]) => {
    const name = `Comate-${tagName.slice(1)}-${suffix}`;
    const asset = assets.find((item) => item.name === name);
    if (asset?.state !== 'uploaded' || !asset.digest?.match(/^sha256:[a-f0-9]{64}$/)
      || asset.url !== `${releaseDestination.url}/download/${tagName}/${name}`) {
      throw new Error(`Missing or invalid official installer: ${name}`);
    }
    return {
      platform, name, label: { zh, en }, href: `${base}/${name}`,
      alternative: platform === 'macos' && suffix.endsWith('.zip'),
      size: `${Math.round(asset.size / 1_000_000)} MB`,
    };
  });
  return { tagName, files, checksums: `${base}/SHA256SUMS` };
}
