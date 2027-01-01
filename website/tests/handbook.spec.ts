import { expect, test } from '@playwright/test';
import { steps, topics } from '../src/lib/handbook';

for (const lang of ['zh', 'en']) {
  test(lang + ' shows localized bot setup examples and copies a role prompt', async ({page, context}) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width: 375, height: 760 });
    for (const [topic, names] of Object.entries({
      members: ['members'], permissions: ['permissions', 'skills'], persona: ['persona-owner'],
    })) {
      await page.goto('/comate/' + lang + '/usage/bot-' + topic + '/');
      const images = page.locator('.lesson figure img');
      await expect(images).toHaveCount(names.length);
      for (const [i, name] of names.entries()) {
        await expect(images.nth(i)).toHaveAttribute('src', new RegExp(`/${lang}-${name}\\.`));
        await images.nth(i).evaluate((img: HTMLImageElement) => { img.loading = 'eager'; return img.decode(); });
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    }
    await page.locator('.lesson pre').last().getByRole('button').click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('release.md');
  });

  test(lang + ' links every chapter, heading, screen and next step', async ({ page }) => {
    const base = '/comate/' + lang + '/usage/';
    await page.goto(base);
    await expect(page.locator('#book-index [data-section]')).toHaveCount(steps.length + topics.length);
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
  test(lang + ' opens both bot guides and their local, attributed screenshots', async ({ page }) => {
    const base = '/comate/' + lang + '/usage/';
    await page.setViewportSize({ width: 375, height: 760 });
    for (const platform of ['wecom', 'feishu']) {
      await page.goto(base + 'bot-setup/');
      await expect(page.locator('.lesson figure img')).toHaveAttribute('src', '/comate/images/guide/' + lang + '/botnew.webp');
      await expect(page.locator('.lesson')).toContainText(lang === 'zh' ? '扫码创建企微机器人' : 'Scan to create a WeCom bot');
      await expect(page.locator('.lesson')).toContainText(lang === 'zh' ? '扫码创建飞书机器人' : 'Scan to create a Feishu bot');
      await page.locator('.lesson a[href="' + base + 'bot-' + platform + '/"]').click();
      const wecom = platform === 'wecom';
      const sources = page.locator('.lesson figcaption a');
      await expect(sources).toHaveCount(wecom ? 4 : 6);
      for (const source of await sources.all()) {
        await expect(source).toHaveAttribute('href', wecom ? /^https:\/\/work\.weixin\.qq\.com\// : /^https:\/\/open\.feishu\.cn\//);
      }
      const images = page.locator('.lesson figure img');
      await expect(images).toHaveCount(wecom ? 5 : 9);
      await expect(page.locator('.lesson h2').first()).toHaveText(/扫码创建并自动接入|Scan to create and connect a bot/);
      await expect(page.locator('.lesson')).not.toContainText(/Bots → Create Bot|设置 → 机器人 → 创建机器人/);
      await expect(images.first()).toHaveAttribute('src', new RegExp(`/comate/_astro/${lang}-${platform}-scan\\.`));
      for (const image of await images.all()) {
        await image.evaluate((img: HTMLImageElement) => { img.loading = 'eager'; return img.decode(); });
        expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth === Number(img.getAttribute('width')))).toBe(true);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
      await images.first().click();
      await expect(page.locator('.screen-viewer img')).toHaveAttribute('src', (await images.first().getAttribute('src'))!);
      await page.keyboard.press('Escape');
      if (!wecom) {
        await expect(page.locator('.lesson td code')).toHaveText([
          'im:message.p2p_msg:readonly', 'im:message:send_as_bot', 'cardkit:card:write',
          'application:bot.menu:readonly', 'application:bot.menu:write',
          'contact:user.basic_profile:readonly', 'directory:employee:read', 'directory:employee.base.base:read',
          'directory:employee.base.department:read', 'directory:department.name:read',
          'directory:employee.work.job_title:read', 'directory:job_title.base:read', 'application:application:self_manage',
        ]);
        await expect(page.locator('.lesson td button')).toHaveCount(13);
        await expect(page.locator('.lesson pre code')).toHaveText(['im.message.receive_v1', 'application.bot.menu_v6', 'card.action.trigger']);
        await page.goto(base + 'bot-chat/');
        await page.locator('.lesson a[href*="bot-feishu/#"]').click();
        await expect(page.locator(':target')).toHaveText(lang === 'zh' ? '发布千人千面菜单' : 'Publish personalized menus');
      }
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
  const copyMessage = page.locator('.lesson pre').filter({ hasText: '/send-wecom-msg' }).getByRole('button');
  await copyMessage.click();
  await expect(copyMessage).toHaveText('已复制');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('/send-wecom-msg');
  await input.fill('application:bot.menu:write');
  await input.press('Enter');
  await expect(page).toHaveURL(/usage\/bot-feishu\/$/);
  await page.getByRole('button', { name: '复制 application:bot.menu:write' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('application:bot.menu:write');
  await page.locator('.book-toc').getByRole('link', { name: '配置卡片回调' }).click();
  await page.locator('[data-language-picker]:visible').click();
  await page.getByRole('link', { name: 'English', exact: true }).click();
  await expect(page).toHaveURL(/en\/usage\/bot-feishu\/#enable-card-callbacks$/);
  await expect(page.locator(':target')).toHaveText('Enable card callbacks');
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
  await page.locator('[data-language-picker]:visible').click();
  await page.getByRole('link', { name: 'English', exact: true }).click();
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
