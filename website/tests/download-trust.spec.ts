import { expect, test, type Browser, type Page } from '@playwright/test';

const consentKey = 'comate-analytics-consent';
const releaseUrl = 'https://github.com/ai-dvps/comate/releases';
const direct = !!process.env.COMATE_DOWNLOAD_MANIFEST;

test('both languages offer every platform without JavaScript', async ({ browser }) => {
  const page = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 360, height: 800 } });
  for (const locale of ['zh', 'en']) {
    await page.goto(`/comate/${locale}/download/`);
    const links = page.locator('[data-platform-download]');
    await expect(links).toHaveCount(direct ? 8 : 3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    if (direct) {
      await expect(page.locator('[data-analytics-location="download_backup"]')).toHaveAttribute('href', /^https:\/\/github\.com\/ai-dvps\/comate\/releases\/tag\/v/);
      for (const [platform, target] of [['macos', 'mac-'], ['windows', 'win-'], ['linux', 'linux-']]) {
        const files = page.locator(`[data-platform-download="${platform}"]`);
        await expect(files).toHaveCount(platform === 'macos' ? 4 : 2);
        for (const file of await files.all()) {
          expect(await file.getAttribute('download')).toContain(target);
        }
      }
    } else {
      for (const link of await links.all()) await expect(link).toHaveAttribute('href', releaseUrl);
    }
  }
  await page.close();
});

async function clickPackage(page: Page, platform: string) {
  const link = page.locator(`[data-platform-download="${platform}"]`).first();
  if (!direct) {
    await Promise.all([page.waitForURL(releaseUrl), link.click()]);
    return;
  }
  const href = (await link.getAttribute('href'))!;
  await page.route(href, route => route.fulfill({
    headers: { 'Content-Disposition': 'attachment' },
    contentType: 'application/octet-stream',
    body: 'test installer',
  }));
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  expect(download.suggestedFilename()).toBe(href.split('/').pop());
  expect(await download.failure()).toBeNull();
}

async function platformState(browser: Browser, userAgent: string) {
  const context = await browser.newContext({ userAgent });
  if (userAgent.startsWith('ComateTrustTest')) {
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: { platform: '' } });
    });
  }
  const page = await context.newPage();
  await page.goto('/comate/en/download/');
  const order = await page.locator('[data-platform-card]').evaluateAll((cards) =>
    cards.map((card) => card.getAttribute('data-platform-card'))
  );
  const recommended = await page.locator('[data-platform-card][data-recommended="true"]').evaluateAll((cards) =>
    cards[0]?.getAttribute('data-platform-card') ?? null
  );
  await context.close();
  return { order, recommended };
}

test('every platform stays visible in stable order while detection only highlights', async ({ browser }) => {
  const cases = [
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 13_0)', 'macos'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'windows'],
    ['Mozilla/5.0 (X11; Linux x86_64)', 'linux'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', null],
    ['ComateTrustTest/1.0', null],
  ] as const;

  for (const [userAgent, expected] of cases) {
    const state = await platformState(browser, userAgent);
    expect(state.order).toEqual(['macos', 'windows', 'linux']);
    expect(state.recommended).toBe(expected);
  }
});

for (const choice of ['granted', 'denied'] as const) {
  test(`package click with ${choice} consent keeps native navigation`, async ({ context, page }) => {
    await context.addInitScript(({ key, choice }) => {
      localStorage.setItem(key, JSON.stringify({ version: 2, choice }));
      const observer = new MutationObserver(() => {
        const consent = document.querySelector<HTMLElement>('#analytics-consent');
        if (!consent) return;
        consent.dataset.clarityId = 'mock123xyz';
        observer.disconnect();
      });
      observer.observe(document, { childList: true, subtree: true });
    }, { key: consentKey, choice });
    const commands: string[][] = [];
    page.on('console', message => {
      if (message.text().startsWith('TEST_CLARITY:')) {
        commands.push(JSON.parse(message.text().slice('TEST_CLARITY:'.length)));
      }
    });
    await context.route('https://www.clarity.ms/**', route => route.fulfill({
      contentType: 'application/javascript',
      body: `const queue = window.clarity.q;
        window.clarity = (...args) => console.log("TEST_CLARITY:" + JSON.stringify(args));
        for (const args of queue) window.clarity(...args);`,
    }));
    await context.route(releaseUrl, route => route.fulfill({ contentType: 'text/html', body: '<title>Releases</title>' }));
    await page.goto('/comate/en/download/');
    if (choice === 'granted') await expect.poll(() => commands.length).toBeGreaterThan(0);
    await clickPackage(page, 'linux');
    if (choice === 'denied') {
      expect(commands).toEqual([]);
      return;
    }
    expect(commands[0]).toEqual(['consentv2', { analytics_Storage: 'granted', ad_Storage: 'denied' }]);
    expect(commands.filter(([name]) => name === 'event')).toEqual([
      ['event', direct ? 'installer_download_click' : 'github_release_click'],
    ]);
    expect(commands).toContainEqual(['set', 'platform', 'linux']);
    expect(commands).toContainEqual(['set', 'destination_stage', direct ? 'direct_download' : 'github_releases']);
    if (direct) expect(commands).toContainEqual(['set', 'package', 'linux-x86_64.AppImage']);
  });
}

test('Provider disclosure is adjacent and trust answers remain paired with privacy controls', async ({ page }) => {
  await page.goto('/comate/en/download/');
  await expect(page.locator('[data-platform-options] + #provider-prerequisite')).toBeVisible();
  await expect(page.locator('#provider-prerequisite')).toContainText('does not include free inference');
  await expect(page.locator('#provider-prerequisite a')).toHaveAttribute('href', '/comate/en/usage/#provider-setup');

  for (const locale of ['zh', 'en']) {
    await page.goto(`/comate/${locale}/faq/`);
    await expect(page.locator('main details')).toHaveCount(10);
    await expect(page.locator('#analytics-privacy')).toBeAttached();
    await expect(page.locator('#change-analytics-preference')).toBeAttached();
    await expect(page.locator('[data-analytics-preferences]')).toBeVisible();
  }

  await page.goto('/comate/en/about/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('real work');
  await expect(page.getByText('programming', { exact: false })).toHaveCount(0);
});
