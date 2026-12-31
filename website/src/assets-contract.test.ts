import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const srcRoot = fileURLToPath(new URL('.', import.meta.url));
const websiteRoot = path.resolve(srcRoot, '..');
const productRoot = path.join(websiteRoot, 'public/images/product');
const guideRoot = path.join(websiteRoot, 'public/images/guide');

const assetContract = [
  ['finance-request.webp', 1440, 900],
  ['finance-progress.webp', 1440, 900],
  ['finance-approval.webp', 1440, 900],
  ['finance-report.webp', 1440, 900],
  ['finance-notification.webp', 1440, 900],
  ['finance-request-detail.webp', 960, 600],
  ['finance-progress-detail.webp', 960, 600],
  ['finance-approval-detail.webp', 960, 600],
  ['finance-report-detail.webp', 960, 600],
  ['finance-notification-detail.webp', 960, 600],
] as const;

function readWebpDimensions(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
  expect(bytes.subarray(8, 12).toString('ascii')).toBe('WEBP');

  const chunk = bytes.subarray(12, 16).toString('ascii');
  if (chunk === 'VP8X') {
    return {
      width: 1 + bytes.readUIntLE(24, 3),
      height: 1 + bytes.readUIntLE(27, 3),
    };
  }
  if (chunk === 'VP8L') {
    const bits = bytes.readUInt32LE(21);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
    };
  }

  expect(chunk.trim()).toBe('VP8');
  const marker = bytes.indexOf(Buffer.from([0x9d, 0x01, 0x2a]), 20);
  expect(marker).toBeGreaterThan(0);
  return {
    width: bytes.readUInt16LE(marker + 3) & 0x3fff,
    height: bytes.readUInt16LE(marker + 5) & 0x3fff,
  };
}

describe('product evidence asset contract', () => {
  it('uses the desktop app icon as the shared website brand source', async () => {
    const [brandLogo, nav, footer, layout, redirect] = await Promise.all([
      readFile(path.join(srcRoot, 'components/BrandLogo.astro'), 'utf8'),
      readFile(path.join(srcRoot, 'components/Nav.astro'), 'utf8'),
      readFile(path.join(srcRoot, 'components/Footer.astro'), 'utf8'),
      readFile(path.join(srcRoot, 'layouts/BaseLayout.astro'), 'utf8'),
      readFile(path.join(srcRoot, 'pages/index.astro'), 'utf8'),
    ]);

    expect(brandLogo).toContain("import appIcon from '../../../build/icon.png'");
    expect(nav).toContain('<BrandLogo />');
    expect(footer).toContain('<BrandLogo size={28} />');
    expect(layout).toContain("import appIcon from '../../../build/icon.png'");
    expect(layout).toContain('rel="apple-touch-icon"');
    expect(redirect).toContain("import appIcon from '../../../build/icon.png'");
    expect([nav, footer].join('\n')).not.toContain('<rect x="3" y="3"');
  });

  it('keeps optimized WebP assets within the declared dimension and byte budgets', async () => {
    await Promise.all(assetContract.map(async ([name, width, height]) => {
      const bytes = await readFile(path.join(productRoot, name));
      expect(bytes.byteLength, `${name} exceeds the 150 KB per-image budget`).toBeLessThanOrEqual(150 * 1024);
      expect(readWebpDimensions(bytes), name).toEqual({ width, height });
    }));

    const committedImages = (await readdir(productRoot)).filter((name) => /\.(?:png|jpe?g|webp)$/i.test(name));
    expect(committedImages.sort()).toEqual(assetContract.map(([name]) => name).sort());
  });

  it('ships matching optimized desktop examples in both languages', async () => {
    const shots = ['file','graph','tools','new','todos','once','skills','analytics','providers','prefs','mcp','botnew'].sort();
    for (const locale of ['zh', 'en']) {
      const folder = path.join(guideRoot, locale);
      expect((await readdir(folder)).sort()).toEqual(shots.map(name => name + '.webp'));
      for (const shot of shots) {
        const bytes = await readFile(path.join(folder, shot + '.webp'));
        expect(bytes.byteLength).toBeLessThanOrEqual(150 * 1024);
        expect(readWebpDimensions(bytes)).toEqual({width: 1680, height: 1063});
      }
    }
    const landscape = await readFile(path.join(websiteRoot, 'public/images/valley.webp'));
    expect(landscape.byteLength).toBeLessThan(350 * 1024);
    expect(readWebpDimensions(landscape)).toEqual({ width: 1942, height: 809 });
  });

  it('declares responsive evidence and translated scene descriptions', async () => {
    const [scenes, screenshot, screen] = await Promise.all(
      ['ProductEvidence', 'ProductScreenshot', 'Screen'].map(name =>
        readFile(path.join(srcRoot, 'components', name + '.astro'), 'utf8'))
    );
    for (const key of ['file', 'graph', 'todos', 'skills', 'analytics']) {
      const scene = scenes.split('\\n').find(line => line.includes("key: '" + key + "'"));
      expect(scene).toMatch(/alt: \{ zh: '[^']+', en: '[^']+' \}/);
    }
    expect(screenshot).toContain('<picture>');
    expect(screenshot).toContain('type="image/webp"');
    expect(screen).toContain('width: 1680, height: 1063');
    expect(screen).toContain('width={width} height={height}');
  });
});
