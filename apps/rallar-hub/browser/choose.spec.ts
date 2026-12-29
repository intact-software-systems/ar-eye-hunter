import { expect, test } from '@playwright/test';
import jsQR from 'jsqr';

test.use({ javaScriptEnabled: true });

test('choose by purpose and share only the public root', async ({ page, context, baseURL }) => {
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    await page.goto('/#invitation=private');
    const search = page.getByRole('searchbox');
    await search.fill('Share');
    await expect(page.locator('article.rallar-table')).toBeHidden();
    await search.fill('board games');
    const open = page.getByRole('link', { name: 'Open Rallar Table' });
    await expect(page.getByRole('link', { name: /^Open / })).toHaveCount(1);
    await expect(open).toBeVisible();
    await page.getByLabel('Purpose').selectOption('Create');
    await expect(page.getByRole('status')).toContainText('No apps');
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(search).toBeFocused();
    await search.fill('board games');
    const share = page.getByRole('button', { name: 'Share Rallar Table' });
    await share.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    const code = dialog.getByRole('img');
    await expect(code).toBeVisible();
    const pixels = await code.evaluate(async (image: HTMLImageElement) => {
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 400;
        const pen = canvas.getContext('2d')!;
        pen.drawImage(image, 0, 0, 400, 400);
        return [...pen.getImageData(0, 0, 400, 400).data];
    });
    const href = await open.getAttribute('href');
    expect(jsQR(new Uint8ClampedArray(pixels), 400, 400)?.data).toBe(href);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await dialog.getByText('Copy link').click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(href);
    await page.keyboard.press('Escape');
    await expect(share).toBeFocused();
    expect(requests.every((url) => url.startsWith(baseURL + '/') && !url.includes('?'))).toBe(true);
    await page.route(href!, (route) => route.fulfill({ body: 'Table' }));
    await open.click();
    await page.goBack();
    await expect(search).toHaveValue('board games');
    await expect(page.getByRole('link', { name: /^Open / })).toHaveCount(1);
});

test('learning links use the same approved inventory as the directory', async ({ page }) => {
    await page.goto('/');
    const platform = page.getByRole('link', { name: 'Open Rallar Platform' });
    const learn = page.getByLabel('Purpose').locator('option[value="Learn"]');
    if (await platform.count()) {
        await page.getByLabel('Purpose').selectOption('Learn');
        await expect(page.getByRole('link', { name: /^Open / })).toHaveCount(1);
        await expect(platform).toBeVisible();
    }
    else {
        await expect(learn).toHaveCount(0);
    }
});
