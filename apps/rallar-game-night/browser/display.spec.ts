import { expect, test } from '@playwright/test';

import { host, join, pairTelevision, takeSeat } from './evening.ts';

test('only the host pairs a seatless TV, which clears on disconnect, offline and handover', async ({ browser, page }) => {
    const tv = await browser.newPage();
    const guest = await browser.newPage();
    await host(page);
    await page.getByText('Invite players').click();
    const invitation = await page.getByLabel('Private link').inputValue();
    await page.getByText('Pair TV').click();

    await tv.goto('/');
    await tv.getByRole('link', { name: 'Show on TV' }).click();
    const tile = tv.getByRole('heading', { name: 'Checkers' });
    for (const action of ['disconnect', 'handover']) {
        await pairTelevision(page, tv);
        if (action === 'disconnect') {
            await expect(tv.getByText('0 of 2 seats taken')).toBeVisible();
            await Promise.all([join(guest, invitation, 'Bea'), expect(tv.getByLabel('arrival')).toBeVisible()]);
            await expect(guest.getByText('Pair TV')).toHaveCount(0);
            await expect(tv.getByText(/\b(?:Alex|Bea)\b/)).toHaveCount(0);
            await guest.getByRole('button', { name: 'Send celebrate' }).click();
            await expect(page.getByLabel('celebrate', { exact: true })).toBeVisible();
            await expect(tv.getByLabel('celebrate')).toBeVisible();
            await takeSeat(guest, 'Checkers');
            await expect(page.getByText('Bea', { exact: true })).toBeVisible();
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

test('a shared screen opens from the mobile catalogue without registering a host', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const name = page.getByLabel('Display name');
    await page.getByRole('button', { name: 'Host Game Night' }).click();
    await expect(name).toBeFocused();
    await page.getByRole('link', { name: 'Pair a TV' }).click();
    await expect(page).toHaveURL(/\/tv$/);
    await expect(page.getByLabel('Pairing code')).toBeVisible();
});
