import { expect, test } from '@playwright/test';

import { host, join, takeSeat } from './evening.ts';

test('only the host pairs a seatless TV, which clears on disconnect, offline and handover', async ({ browser, page }) => {
    const tv = await browser.newPage();
    const guest = await browser.newPage();
    await host(page);
    await page.getByText('Invite players').click();
    await join(guest, await page.getByLabel('Private link').inputValue(), 'Bea');
    await expect(guest.getByText('Pair TV')).toHaveCount(0);
    await page.getByText('Pair TV').click();

    await tv.goto('/');
    await tv.getByRole('link', { name: 'Show on TV' }).click();
    const tile = tv.getByRole('heading', { name: 'Checkers' });
    for (const action of ['disconnect', 'handover']) {
        const code = tv.getByLabel('Pairing code');
        await expect(code).toHaveText(/^\d{6}$/);
        await page.getByLabel('TV code').fill(await code.innerText());
        await page.getByRole('button', { name: 'Connect TV', exact: true }).click();
        await expect(tile).toBeVisible();
        await expect(tv.getByRole('button')).toHaveCount(0);
        if (action === 'disconnect') {
            await expect(tv.getByText('0 of 2 seats taken')).toBeVisible();
            await takeSeat(guest, 'Checkers');
            await expect(tv.getByText('1 of 2 seats taken')).toBeVisible();
            await tv.context().setOffline(true);
            await expect(tv.getByText('TV offline')).toBeVisible();
            await expect(tile).toHaveCount(0);
            await tv.context().setOffline(false);
            await expect(tile).toBeVisible();
            await page.getByRole('button', { name: 'Disconnect TV' }).click();
        }
        else {
            await page.getByRole('button', { name: /Offer hosting to Bea/ }).click();
            await guest.getByRole('button', { name: 'Accept hosting' }).click();
        }
        await expect(tv.getByText('TV disconnected')).toBeVisible();
        await expect(tile).toHaveCount(0);
        await tv.getByRole('button', { name: 'New code' }).click();
    }

    await guest.close();
    await tv.close();
});
