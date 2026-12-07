import { expect, test } from '@playwright/test';

const rounds = [
    { title: 'Night Train', path: [[9.9,5.15],[9.88,6.3],[9.15,6.35],[9.12,4.1]], win: 'The suitcase stayed on the rack!' },
    { title: 'Breakfast Shift', path: [[3.65,5],[4.05,4.87],[7.7,3.51],[10.3,2.54]], win: 'Breakfast is served!' },
    { title: 'Pottery Shop', path: [[9.2,6.7],[9.7,6.9],[9.7,6.58],[9.2,6.7]], win: 'Shutter closed. Vase safe!' }
];

for (const round of rounds) {
    test(round.title + ' can be solved with a freehand stroke and revisited', async ({ page }) => {
        await page.goto('/');
        const picker = page.getByRole('combobox', { name: 'Challenge', exact: true });
        await picker.selectOption({ label: round.title });
        await expect(page.getByRole('heading', { name: round.title })).toBeVisible();
        const canvas = await page.locator('#drawing').boundingBox();
        for (const [i, [x, y]] of round.path.entries()) {
            await page.mouse.move(canvas.x + x * canvas.width / 16, canvas.y + (9 - y) * canvas.height / 9, { steps: i ? 4 : 1 });
            if (!i) {
                await page.mouse.down();
            }
        }
        await page.mouse.up();
        await page.getByRole('button', { name: 'Drop shapes' }).click();
        await expect(page.getByText(round.win, { exact: true })).toBeVisible({ timeout: 18000 });
        await picker.selectOption('drawbridge');
        await expect(page.getByText('0 shapes', { exact: true })).toBeVisible();
        await picker.selectOption({ label: round.title });
        await expect(page.getByText('1 shape', { exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Drop shapes' })).toBeEnabled();
    });
}
