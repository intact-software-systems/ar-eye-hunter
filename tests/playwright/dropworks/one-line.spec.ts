import { expect, test } from '@playwright/test';

import { drawBoardPath } from './board-browser.ts';
import { workshopTest } from './workshop-test.ts';

workshopTest('a returning pen holder leaves the author able to undo the team line', async ({ player }) => {
    workshopTest.setTimeout(65000);
    const host = await player('/');
    const invite = await host.locator('#invite').inputValue();
    const guest = await player(invite);
    await host.locator('#challenge').selectOption('observatory');
    await host.getByLabel('Difficulty').selectOption('hard');
    await expect(guest.getByLabel('Difficulty')).toHaveValue('hard');
    await expect(host.locator('#room-status')).toContainText('2/4');
    if ((await guest.locator('#status').innerText()).includes('teammate has the pen')) {
        await host.locator('#challenge').selectOption('pancake');
        await expect(guest.locator('h1')).toHaveText('The Emergency Pancake');
    }
    await expect(guest.locator('#status')).toContainText('Your turn with the pen');
    const guestContext = guest.context();
    await guest.close();
    await expect(host.locator('#room-status')).toContainText('1/4', { timeout: 25000 });
    await drawBoardPath(host, [[1, 1], [2, 1]], 4);
    await expect(host.locator('#count')).toHaveText('1 shape');
    const returningGuest = await guestContext.newPage();
    await returningGuest.goto(invite);
    await returningGuest.getByRole('button', { name: 'Join game' }).click();
    await expect(returningGuest.locator('#count')).toHaveText('1 shape');
    await expect(host.locator('#room-status')).toContainText('2/4');
    await expect(host.getByRole('button', { name: 'Undo' })).toBeEnabled();
    await host.getByRole('button', { name: 'Undo' }).click();
    await expect(returningGuest.locator('#count')).toHaveText('0 shapes');
    await expect(returningGuest.locator('#status')).toContainText('Your turn with the pen');
});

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
