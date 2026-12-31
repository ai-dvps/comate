import { expect, test } from '@playwright/test';

test('the Chinese footer and About page share a dismissible WeChat contact card', async ({ page }) => {
  await page.goto('/comate/zh/about/');
  const card = page.getByRole('group', { name: 'Comate 微信交流群' });
  await expect(card).toBeHidden();
  await page.getByRole('button', { name: '添加群管理员' }).click();
  await expect(card).toBeInViewport({ ratio: 1 });
  await expect(card).toContainText('管理员会邀请你入群');
  const code = card.getByRole('img', { name: 'Comate 微信群管理员的个人二维码' });
  await expect.poll(() => code.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await expect(card.getByRole('link', { name: '保存二维码' })).toHaveAttribute('href', (await code.getAttribute('src'))!);
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();

  await page.getByRole('contentinfo').getByRole('button', { name: '微信交流群', exact: true }).click();
  await expect(card).toBeInViewport({ ratio: 1 });
  await card.getByRole('button', { name: '关闭微信交流群' }).click();
  await expect(card).toBeHidden();
  await page.goto('/comate/en/about/');
  await expect(page.locator('[popovertarget="wechat-community"], #wechat-community')).toHaveCount(0);
});

test('the contact QR stays on screen without JavaScript on a small phone', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 320, height: 568 }, javaScriptEnabled: false });
  await page.goto('/comate/zh/download/');
  await page.getByRole('button', { name: '微信交流群', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Comate 微信交流群' })).toBeInViewport({ ratio: 1 });
  await page.mouse.click(2, 2);
  await expect(page.locator('#wechat-community')).toBeHidden();
  await page.close();
});
