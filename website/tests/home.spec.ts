import { expect, test } from '@playwright/test';

const locales = [
  {
    locale: 'zh',
    category: '通用 Agent 任务工作区',
    heading: /让 AI 在你的项目里工作/,
    workflow: '财务报告任务流程',
    provider: /运行 Agent 并完成任务前，需要提供模型凭据或配置 Provider/,
  },
  {
    locale: 'en',
    category: 'General-purpose Agent task workspace',
    heading: /Give AI a place to work/,
    workflow: 'Finance report task flow',
    provider: /running an Agent and completing a task requires model credentials or a configured Provider/,
  },
] as const;

for (const expected of locales) {
  test(`${expected.locale} compares role-specific replies and prompts with keyboard or touch`, async ({ page }) => {
    const base = `/comate/${expected.locale}/`;
    await page.setViewportSize({ width: 375, height: 760 });
    await page.goto(base);
    const section = page.locator('[data-bot-roles]');
    const options = section.getByRole('radio');
    await expect(options).toHaveCount(3);
    await expect(options.first()).toBeChecked();
    const height = await section.evaluate(el => el.clientHeight);
    for (const [index, role] of ['owner', 'admin', 'normal'].entries()) {
      if (index === 1) await options.first().press('ArrowRight');
      if (index === 2) await options.last().click();
      await expect(options.nth(index)).toBeChecked();
      await expect(section.locator('.answer:visible')).toHaveId('answer-' + role);
      const image = section.locator('.screen:visible img');
      await expect(image).toHaveAttribute('src', new RegExp(`/${expected.locale}-persona-${role}\\.`));
      await image.evaluate((img: HTMLImageElement) => { img.loading = 'eager'; return img.decode(); });
      expect(await section.evaluate(el => el.clientHeight)).toBe(height);
    }
    await section.getByRole('button').click();
    await expect(page.locator('.screen-viewer img')).toHaveAttribute('src', /persona-normal/);
    await page.keyboard.press('Escape');
    await section.locator(`a[href="${base}usage/bot-persona/"]`).click();
    await expect(page.locator('.lesson pre button')).toHaveCount(5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  });

  test(`${expected.locale} Feishu menus preview member and owner actions and link to setup`, async ({ page }) => {
    const base = `/comate/${expected.locale}/`;
    await page.setViewportSize({ width: 375, height: 760 });
    await page.goto(base);
    const section = page.locator('[data-feishu-spotlight]');
    const member = section.getByRole('radio', { name: /陈浩|Chen Hao/ });
    const ownerAction = section.getByText(expected.locale === 'zh' ? '切换工作空间' : 'Workspaces', { exact: true });
    await expect(member).toBeChecked();
    await expect(section.locator('dd').last()).toHaveText(/版本发布计划|Release plan/);
    await expect(ownerAction).toBeHidden();
    const height = await section.evaluate(el => el.clientHeight);
    await member.press('ArrowRight');
    await expect(section.getByRole('radio', { name: /Owner/ })).toBeChecked();
    await expect(ownerAction).toBeVisible();
    expect(await section.evaluate(el => el.clientHeight)).toBe(height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await member.click();
    await expect(ownerAction).toBeHidden();
    await section.locator(`a[href="${base}usage/bot-feishu/"]`).click();
    await expect(page.locator('.lesson h2').first()).toHaveText(/扫码创建并自动接入|Scan to create and connect/);
  });

  test(`${expected.locale} WeCom examples switch with mouse and keyboard and lead to local guides`, async ({ page }) => {
    const base = `/comate/${expected.locale}/`;
    await page.goto(base);
    const section = page.locator('[data-wecom-spotlight]');
    const examples = section.getByRole('radio');
    await expect(examples).toHaveCount(4);
    await expect(section.getByRole('radio', { name: /独立会话|Sessions/ })).toBeChecked();
    const sessions = section.locator('#wecom-sessions');
    await expect(sessions).toBeVisible();
    await expect(sessions.getByRole('listitem')).toContainText(
      expected.locale === 'zh' ? ['林悦 · 项目周报', '陈浩 · 版本发布'] : ['Lin · Weekly report', 'Chen · Release planning'],
    );
    await examples.nth(1).click();
    await expect(sessions).toBeHidden();
    const draft = section.getByText(/消息预览|Awaiting confirmation/);
    await expect(draft).toBeVisible();
    await expect(section.getByText(/^(收件人|To) · linyue/)).toBeVisible();
    await examples.nth(2).click();
    await expect(draft).toBeHidden();
    await expect(section.getByText(/定时任务已完成|Task complete/)).toBeVisible();
    await examples.nth(2).press('ArrowRight');
    await expect(section.getByText(/Excel (工作簿|workbook) · 3/)).toBeVisible();
    await expect(section.locator(`a[href="${base}usage/bot-wecom/"]`)).toBeVisible();
    await section.locator(`a[href="${base}usage/bot-send/"]`).click();
    await expect(page.locator('.lesson pre button')).toHaveCount(3);
    await expect(page.locator('.lesson pre')).toContainText(['/send-wecom-msg', 'reports/weekly.md', '/send-wecom-file']);
    await expect(page.locator('.lesson')).toContainText(/已排队|Queued/);
    await expect(page.locator('.lesson')).toContainText('comate-wecom');
    await expect(page.locator('.lesson')).toContainText('OpenCode');
    await page.locator(`.lesson a[href="${base}usage/wecom-tools/"]`).click();
    await expect(page.locator('.lesson pre button')).toHaveCount(3);
  });

  test(`${expected.locale} shared bot example links to per-member session controls`, async ({ page }) => {
    const base = `/comate/${expected.locale}/`;
    await page.setViewportSize({ width: 320, height: 760 });
    await page.goto(base);
    await expect(page.locator('#wecom-sessions')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.locator(`[data-wecom-spotlight] a[href="${base}usage/bot-chat/"]`).click();
    await expect(page.locator('.lesson')).toContainText(/林悦|Lin/);
    await expect(page.locator('.lesson')).toContainText(/陈浩|Chen/);
    await expect(page.locator('.lesson')).toContainText('/new');
    await expect(page.locator('.lesson')).toContainText('/resume');
    await expect(page.locator('.lesson')).toContainText('/status');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  });

  test(`${expected.locale} home communicates category, control, and asynchronous delivery`, async ({ page }) => {
    await page.goto(`/comate/${expected.locale}/`);

    await expect(page.getByText(expected.category, { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: expected.heading })).toBeVisible();

    const heroCta = page.locator('a[data-analytics-location="home_hero"]');
    const workflow = page.locator('[data-finance-workflow]');
    await expect(heroCta).toBeVisible();
    await expect(workflow).toBeVisible();
    expect(await heroCta.evaluate((node) => node.compareDocumentPosition(document.querySelector('[data-finance-workflow]')!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();

    await expect(page.locator('[data-control-pillar]')).toHaveCount(5);
    await expect(page.getByRole('list', { name: expected.workflow }).locator('[data-finance-stage]')).toHaveCount(7);
    await expect(page.locator('[data-provider-disclosure="home_hero"]')).toContainText(expected.provider);
    await expect(page.locator('[data-provider-disclosure="home_closing"]')).toContainText(expected.provider);

    await expect(heroCta).toHaveAttribute('data-analytics-event', 'download_cta_click');
    await expect(heroCta).toHaveAttribute('data-analytics-locale', expected.locale);
    await expect(heroCta).toHaveAttribute('data-analytics-location', 'home_hero');
    await expect(page.locator('a[data-analytics-location="home_closing"]')).toHaveAttribute('data-analytics-locale', expected.locale);
  });
}

test('home remains readable on mobile and in dark theme', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('comate-website-theme', 'light'));
  await page.goto('/comate/en/');

  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('[data-finance-workflow]')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await page.locator('#mobile-nav-toggle').click();
  await page.locator('[data-theme-toggle]:visible').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('[data-control-pillars]')).toBeVisible();
});
