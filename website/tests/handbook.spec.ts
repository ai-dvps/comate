import { expect, test } from '@playwright/test';
import { topics } from '../src/lib/handbook';

for (const lang of ['zh', 'en']) {
  test(lang + ' links every chapter, heading, screen and next step', async ({ page }) => {
    const base = '/comate/' + lang + '/usage/';
    await page.goto(base);
    await expect(page.locator('#book-index [data-section]')).toHaveCount(18);
    for (const [i, topic] of topics.entries()) {
      const path = base + topic.id + '/';
      await expect(page.locator('.turn .forward')).toHaveAttribute('href', path);
      await page.locator('.turn .forward').click();
      await expect(page).toHaveURL(new RegExp(path + '$'));
      await expect(page.locator('[aria-current="page"][data-section]')).toHaveAttribute('data-section', topic.id);
      const anchors = await page.locator('.book-toc a[href^="#"]').evaluateAll(items =>
        items.map(item => Boolean(document.getElementById(decodeURIComponent((item as HTMLAnchorElement).hash.slice(1))))));
      expect(anchors.length).toBeGreaterThanOrEqual(3);
      expect(anchors.every(Boolean)).toBe(true);
      if (topic.image) {
        await expect(page.locator('.screen img')).toHaveAttribute('src', '/comate/images/guide/' + lang + '/' + topic.image + '.webp');
        await expect(page.locator('.screen img')).toHaveJSProperty('naturalWidth', 1680);
      }
      if (i === topics.length - 1) await expect(page.locator('.turn .forward')).toHaveCount(0);
    }
  });
}

test('local full text search, empty recovery and copyable examples', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/comate/zh/usage/');
  await page.keyboard.press('/');
  const input = page.getByRole('searchbox');
  await expect(input).toBeFocused();
  await input.fill('does-not-exist');
  await expect(page.locator('#no-match')).toBeVisible();
  await input.press('Escape');
  await expect(input).toHaveValue('');
  await input.fill('recipient_no_session');
  await expect(page.locator('.chapter a:visible')).toHaveCount(1);
  await input.press('Enter');
  await expect(page).toHaveURL(/usage\/bot-send\/$/);
  await page.locator('.lesson pre button').click();
  await expect(page.locator('.lesson pre button')).toHaveText('已复制');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('/send-wecom-msg');
});

test('mobile contents, localized headings and schedule', async ({page}) => {
  await page.setViewportSize({width: 375, height: 760});
  await page.goto('/comate/zh/usage/');
  await page.getByRole('button', {name: '目录与搜索'}).click();
  await page.getByRole('searchbox').fill('Cron');
  await page.locator('[data-section="schedule"]').click();
  await expect(page.locator('#book-index')).toBeHidden();
  await expect(page.locator('.lesson pre code').last()).toHaveText('0 9 * * 1-5');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.setViewportSize({width: 1300, height: 810});
  await page.locator('.book-toc a').nth(1).click();
  await page.locator('[data-language-picker]:visible').selectOption({label:'English'});
  await expect(page).toHaveURL(/en\/usage\/schedule\/#choose-a-run-mode$/);
  await expect(page.locator(':target')).toHaveText('Choose a run mode');
});

test('home previews switch, enlarge and restore keyboard focus', async ({ page }) => {
  await page.goto('/comate/zh/');
  await page.locator('[aria-controls="view-graph"]').click();
  const active = page.locator('#view-graph button');
  await expect(active).toBeVisible();
  await expect(page.locator('#view-file')).toBeHidden();
  await active.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(active).toBeFocused();
});
