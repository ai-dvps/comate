import { describe, expect, it } from 'vitest';
import { downloadRelease } from './downloads';

const origin = 'https://downloads.example.org';
const tagName = 'v1.2.3';
const assets = [
  'mac-arm64.dmg', 'mac-x64.dmg', 'mac-arm64.zip', 'mac-x64.zip',
  'win-x64.exe', 'win-x64.zip', 'linux-x86_64.AppImage', 'linux-amd64.deb',
  'win-x64.exe.blockmap',
].map(suffix => {
  const name = `Comate-1.2.3-${suffix}`;
  return {
    name, size: 432150837, state: 'uploaded', digest: 'sha256:' + 'f'.repeat(64),
    url: `https://github.com/ai-dvps/comate/releases/download/${tagName}/${name}`,
  };
});
const manifest = { tagName, isDraft: false, isPrerelease: false, assets };

describe('installer mirror', () => {
  it('matches the architecture and pins all eight packages to one HTTPS release', () => {
    const { files, checksums } = downloadRelease(manifest, origin);
    expect(checksums).toBe(`${origin}/downloads/v1.2.3/SHA256SUMS`);
    expect(files.map(file => file.name).sort()).toEqual(assets.slice(0, 8).map(a => a.name).sort());
    for (const file of files) {
      expect(file.href).toBe(`${origin}/downloads/v1.2.3/${file.name}`);
      expect(file.size).toBe('432 MB');
      if (file.name.includes('mac-arm64')) expect(file.label.en).toContain('Apple silicon');
      if (file.name.includes('mac-x64')) expect(file.label.zh).toContain('Intel');
    }
  });

  it.each([
    { isDraft: true }, { isPrerelease: true }, { tagName: '../v1.2.3' },
    { assets: assets.slice(1) },
    ...[{ state: 'new' }, { digest: null }, { url: 'https://example.org/app.dmg' }].map(patch => ({
      assets: [{ ...assets[0], ...patch }, ...assets.slice(1)],
    })),
  ])('rejects unpublished or incomplete releases (#%#)', patch => {
    expect(() => downloadRelease({ ...manifest, ...patch }, origin)).toThrow();
  });
});
