import { expect, test } from '@playwright/test';

for (const locale of ['zh', 'en']) {
  const zh = locale === 'zh';
  test(`${locale} footer, About and FAQ link to the same localized GitHub drafts`, async ({ page }) => {
    await page.goto(`/comate/${locale}/about/`);
    const footer = page.getByRole('contentinfo');
    const links = [
      { name: zh ? '问题反馈' : 'Report a bug', title: zh ? '[问题反馈]' : '[Bug]', prompt: zh ? '复现步骤' : 'Steps to reproduce' },
      { name: zh ? '功能建议' : 'Suggest a feature', title: zh ? '[功能建议]' : '[Feature]', prompt: zh ? '使用场景' : 'Use case' },
    ];
    for (const { name, title, prompt } of links) {
      const link = footer.getByRole('link', { name, exact: true });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute('target', '_blank');
      const href = await link.getAttribute('href');
      const url = new URL(href!);
      expect(url.origin + url.pathname).toBe('https://github.com/ai-dvps/comate/issues/new');
      expect(url.searchParams.get('title')?.trim()).toBe(title);
      expect(url.searchParams.get('body')).toContain(prompt);
      await expect(page.getByRole('main').getByRole('link', { name, exact: true })).toHaveAttribute('href', href!);
    }
    await page.goto(`/comate/${locale}/faq/#support-and-contributing`);
    for (const { name } of links) {
      const faqLink = page.getByRole('main').getByRole('link', { name, exact: true });
      await expect(faqLink).toBeVisible();
      await expect(faqLink).toHaveAttribute('href', (await footer.getByRole('link', { name, exact: true }).getAttribute('href'))!);
    }
  });
}
