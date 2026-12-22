import { expect, test } from '@playwright/test';

test('play by keyboard, recover the board, resign and swap sides', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Checkers/ }).click();
    await page.getByRole('button', { name: 'Easy' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    const square = (name: string) => page.getByRole('button', { name: new RegExp('^' + name + ' ') });
    await square('c3').press('Enter');
    await square('d4').press('Space');
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await expect(page.getByText('Your turn')).toBeVisible();
    const canvas = page.locator('canvas');
    await expect(canvas).toBeVisible();
    await canvas.evaluate((node) => node.dispatchEvent(new Event('webglcontextlost', { cancelable: true })));
    await expect(canvas).toBeHidden();
    await canvas.evaluate((node) => node.dispatchEvent(new Event('webglcontextrestored')));
    await expect(canvas).toBeVisible();
    await page.getByRole('button', { name: 'Resign', exact: true }).click();
    await page.getByText('Confirm resignation').click();
    await page.getByText('Rematch').click();
    await expect(page.getByRole('listitem')).toHaveCount(1);
    await expect(page.getByText('You · Ivory')).toBeVisible();
});
test('touch play and leaving during computer search', async ({ browser }) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    await page.goto('/');
    await page.getByRole('button', { name: /Checkers/ }).tap();
    await page.getByText('Hard', { exact: true }).tap();
    await page.getByText('Ivory', { exact: true }).tap();
    await page.getByRole('button', { name: /Start game/ }).tap();
    await page.getByRole('button', { name: 'Game library' }).tap();
    await page.getByRole('button', { name: /Checkers/ }).tap();
    await page.getByRole('button', { name: /Start game/ }).tap();
    await page.getByRole('button', { name: /^a3 / }).tap();
    await page.getByRole('button', { name: /^b4 / }).tap();
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await expect(page.locator('canvas')).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await page.close();
});

test('finish a full game with only the accessible board', async ({ page }) => {
    test.setTimeout(120000);
    await page.route('**/checkers-scene.ts*', (route) => route.abort());
    await page.goto('/');
    await page.getByRole('button', { name: /Checkers/ }).click();
    await page.getByRole('button', { name: 'Easy' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    const available = page.getByRole('button', { name: / available$/ });
    const result = page.getByRole('button', { name: 'Rematch' });
    await expect(page.locator('.flat .piece')).toHaveCount(24);
    for (let step = 0; step < 500; step++) {
        await expect(available.first().or(result)).toBeVisible();
        if (await result.isVisible()) {
            break;
        }
        await available.first().click();
    }
    await expect(result).toBeVisible();
    await expect(page.getByRole('status')).toContainText(/You won|You lost|Draw/);
});
