import { expect, test } from '@playwright/test';

const localeCases = [
  {
    locale: 'zh',
    featureGroups: ['项目与对话', '文件、网页与 Git', '模型与扩展', '待办与自动化', '团队协作与用量'],
    terms: ['Agent 后端', 'Provider', 'Skills', 'MCP', '内嵌浏览器', '定时任务', '企业 IM', 'SkillHub', 'Git 图谱'],
    steps: ['选择平台并安装', '配置并验证模型 Provider', '创建工作区', '创建并起草会话', '运行第一个任务', '处理权限与待关注请求', '复核结果与证据'],
    recovery: ['如果还没有 Provider', '如果凭据或服务地址检查失败', '如果任务需要权限或人工关注'],
  },
  {
    locale: 'en',
    featureGroups: ['Projects and chat', 'Files, browser and Git', 'Models and extensions', 'Tasks and automation', 'Teamwork and usage'],
    terms: ['Agent backend', 'Provider', 'Skills', 'MCP', 'embedded browser', 'scheduled tasks', 'enterprise IM', 'SkillHub', 'Git Graph'],
    steps: ['Choose your platform and install', 'Configure a model Provider and verify it', 'Create a Workspace', 'Create and draft a Session', 'Run the first task', 'Handle permission and attention requests', 'Review the result and evidence'],
    recovery: ['If no Provider is configured', 'If the credential or endpoint check fails', 'If the task needs permission or attention'],
  },
] as const;

for (const expected of localeCases) {
  test(`${expected.locale} features preserve semantic group order and terminology`, async ({ page }) => {
    await page.goto(`/comate/${expected.locale}/features/`);

    await expect(page.locator('[data-feature-group]')).toHaveCount(expected.featureGroups.length);
    await expect(page.locator('[data-feature-group] > h2')).toHaveText(expected.featureGroups);
    await expect(page.locator('[data-feature-card]')).toHaveCount(13);
    for (const topic of ['bot-members', 'bot-permissions', 'bot-persona']) {
      await expect(page.locator(`main a[href="/comate/${expected.locale}/usage/${topic}/"]`)).toBeVisible();
    }
    await expect(page.locator(`[data-feature-card] a[href="/comate/${expected.locale}/usage/bot-feishu/"]`)).toContainText(/扫码创建飞书机器人|Create a Feishu bot/);
    await expect(page.locator(`[data-feature-card] a[href="/comate/${expected.locale}/usage/bot-send/"]`)).toContainText(/主动发企微消息|proactive messages/);
    await expect(page.locator(`main a[href="/comate/${expected.locale}/usage/wecom-tools/"]`)).toBeVisible();
    for (const term of expected.terms) {
      await expect(page.getByText(term, { exact: false }).first()).toBeVisible();
    }

    for (const location of ['features_header', 'features_closing']) {
      const cta = page.locator(`a[data-analytics-location="${location}"]`);
      await expect(cta).toHaveAttribute('href', new RegExp(`/comate/${expected.locale}/download/$`));
      await expect(cta).toHaveAttribute('data-analytics-event', 'download_cta_click');
      await expect(cta).toHaveAttribute('data-analytics-locale', expected.locale);
      await expect(cta).toHaveAttribute('data-analytics-platform', 'all');
      await expect(cta).toHaveAttribute('data-analytics-stage', 'download_page');
    }
  });

  test(`${expected.locale} usage puts Provider setup before execution and exposes recovery`, async ({ page }) => {
    await page.goto(`/comate/${expected.locale}/usage/`);

    const steps = page.locator('[data-usage-step]');
    await expect(steps).toHaveCount(7);
    await expect(steps.locator('h2')).toHaveText(expected.steps);
    await expect(page.locator('#provider-setup')).toHaveAttribute('data-usage-step-number', '2');
    expect(await page.locator('#provider-setup').evaluate((node) =>
      Boolean(node.compareDocumentPosition(document.querySelector('[data-usage-step-number="5"]')!) & Node.DOCUMENT_POSITION_FOLLOWING)
    )).toBe(true);

    for (const branch of expected.recovery) {
      await expect(page.getByText(branch, { exact: false })).toBeVisible();
    }

    const cta = page.locator('a[data-analytics-location="usage_closing"]');
    await expect(cta).toHaveAttribute('href', new RegExp(`/comate/${expected.locale}/download/$`));
    await expect(cta).toHaveAttribute('data-analytics-event', 'download_cta_click');
    await expect(cta).toHaveAttribute('data-analytics-locale', expected.locale);
    await expect(cta).toHaveAttribute('data-analytics-platform', 'all');
    await expect(cta).toHaveAttribute('data-analytics-stage', 'download_page');
  });
}
