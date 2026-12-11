import { expect, test } from '@playwright/test';

import { drawBoardPath } from './board-browser.ts';
import { workshopTest } from './workshop-test.ts';

test('one-line hard allows a redraw before drop and clears only hard attempts on retry', async ({ page }) => {
    await page.goto('/');
    await page.locator('#challenge').selectOption('observatory');
    await page.getByLabel('Difficulty').selectOption('hard');
    await drawBoardPath(page, [[1, 1], [2, 1]], 4);
    await drawBoardPath(page, [[4, 5], [6, 5]], 4);
    await expect(page.locator('#count')).toHaveText('1 shape');
    await page.getByRole('button', { name: 'Undo' }).click();
    await drawBoardPath(page, [[2.2, 6.24], [5.65, 4.83]], 4);
    await page.getByRole('button', { name: 'Drop shapes' }).click();
    await expect(page.locator('#outcome')).toContainText('A new moon!', { timeout: 20000 });
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(page.locator('#count')).toHaveText('0 shapes');
    await expect(page.getByLabel('Difficulty')).toHaveValue('hard');
});

workshopTest('hard retry hands the shared pen to the next player on an empty board', async ({ player }) => {
    const host = await player('/');
    const guest = await player(await host.locator('#invite').inputValue());
    await host.locator('#challenge').selectOption('observatory');
    await host.getByLabel('Difficulty').selectOption('hard');
    await expect(guest.getByLabel('Difficulty')).toHaveValue('hard');
    const holder = (await host.locator('#status').innerText()).includes('Your turn') ? host : guest;
    const other = holder === host ? guest : host;
    await expect(other.locator('#status')).toContainText('teammate has the pen');
    await drawBoardPath(other, [[1, 1], [2, 1]], 3);
    await expect(host.locator('#count')).toHaveText('0 shapes');
    await drawBoardPath(holder, [[2.2, 6.24], [5.65, 4.83]], 4);
    await expect(other.locator('#count')).toHaveText('1 shape');
    await drawBoardPath(holder, [[1, 1], [2, 1]], 3);
    await other.getByRole('button', { name: 'Ready to drop' }).click();
    await holder.getByRole('button', { name: 'Ready to drop' }).click();
    await expect(guest.locator('#outcome')).toContainText('A new moon!', { timeout: 20000 });
    await host.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(other.locator('#status')).toContainText('Your turn with the pen');
    await expect(holder.locator('#count')).toHaveText('0 shapes');
    await drawBoardPath(other, [[1, 1], [2, 1]], 3);
    await expect(holder.locator('#count')).toHaveText('1 shape');
});
