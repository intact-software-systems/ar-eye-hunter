import { expect, test } from '@playwright/test';

import { drawBoardPath } from './board-browser.ts';
import { workshopTest } from './workshop-test.ts';

workshopTest('the host deals one relay layout for both players and retry keeps it', async ({ player }) => {
    const host = await player('/');
    const guest = await player(await host.locator('#invite').inputValue());
    await host.getByRole('combobox', { name: 'Challenge', exact: true }).selectOption({ label: 'The Bell Relay' });
    await expect(guest.getByRole('heading', { name: 'The Bell Relay' })).toBeVisible();
    await expect(guest.getByRole('button', { name: 'Shuffle layout' })).toBeDisabled();
    const first = await host.locator('#challenge').inputValue();
    await host.getByRole('button', { name: 'Shuffle layout' }).click();
    await expect(host.locator('#challenge')).not.toHaveValue(first);
    const next = await host.locator('#challenge').inputValue();
    await expect(guest.locator('#challenge')).toHaveValue(next);
    await drawBoardPath(guest, [[1, 1], [2, 1]], 4);
    await expect(host.locator('#count')).toHaveText('1 shape');
    await guest.getByRole('button', { name: 'Ready to drop' }).click();
    await host.getByRole('button', { name: 'Ready to drop' }).click();
    await expect(guest.locator('#outcome')).toContainText('The bell stayed silent', { timeout: 20000 });
    await host.getByRole('button', { name: 'Edit & retry' }).click();
    for (const seat of [guest, host]) {
        await expect(seat.locator('#phase')).toHaveText('Drawing');
        await expect(seat.locator('#challenge')).toHaveValue(next);
        await expect(seat.locator('#count')).toHaveText('1 shape');
    }
});

test('a solo retry keeps the shuffled layout and its ink', async ({ page }) => {
    await page.goto('/');
    const picker = page.getByRole('combobox', { name: 'Challenge', exact: true });
    await picker.selectOption({ label: 'The Bell Relay' });
    const original = await picker.inputValue();
    await page.getByRole('button', { name: 'Shuffle layout' }).click();
    await expect(picker).not.toHaveValue(original);
    const shuffled = await picker.inputValue();
    await drawBoardPath(page, [[1, 1], [2, 1]], 4);
    await page.getByRole('button', { name: 'Drop shapes' }).click();
    await expect(page.locator('#outcome')).toContainText('The bell stayed silent', { timeout: 20000 });
    await page.getByRole('button', { name: 'Edit & retry' }).click();
    await expect(picker).toHaveValue(shuffled);
    await expect(page.locator('#count')).toHaveText('1 shape');
});
