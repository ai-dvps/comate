import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const srcRoot = fileURLToPath(new URL('.', import.meta.url));

describe('website color roles', () => {
  it('uses paper and deep green in light mode with contrasting night actions', async () => {
    const styles = await readFile(path.join(srcRoot, 'styles/global.css'), 'utf8');

    expect(styles).toContain('--color-accent-hsl: 168 64% 25%');
    expect(styles).toContain('--color-accent-secondary-hsl: 154 39% 45%');
    expect(styles).toContain('--color-conversion-hsl: 169 59% 19%');
    expect(styles).toContain('--color-bg-hsl: 170 21% 9%');
    expect(styles).toContain('--color-conversion-hsl: 158 48% 76%');
  });

  it('reserves conversion color for primary download actions', async () => {
    const downloadSurfaces = await Promise.all([
      'Nav.astro',
      'MobileNav.astro',
      'HeroSection.astro',
      'CTASection.astro',
      'FeaturesContent.astro',
      'UsageContent.astro',
      'DownloadPanel.astro',
    ].map((name) => readFile(path.join(srcRoot, 'components', name), 'utf8')));

    for (const source of downloadSurfaces) {
      expect(source).toContain('bg-conversion');
      expect(source).toContain('hover:bg-conversion-hover');
    }
  });
});
