import { expect, test } from '@playwright/test';

import { register } from '../players.ts';

test('new accounts can become friends and join the same party', async ({ browser, page }) => {
    test.skip(process.env.TABLE_PARTIES === 'false', 'Requires account parties');
    test.setTimeout(60000);
    const guest = await browser.newPage();
    try {
        for (const player of [page, guest]) {
            await player.goto('/');
            await player.getByRole('button', { name: 'Play with friends' }).click();
            await register(player);
        }
        await page.getByRole('button', { name: 'Create party' }).click();
        await expect(page.getByText(/Leader/)).toBeVisible();

        const username = (await guest.getByText(/Signed in as/).innerText()).match(/Signed in as (\w+)/)?.[1];
        if (!username) {
            throw new Error('Missing guest username');
        }
        for (const player of [page, guest]) {
            await player.getByText('Friends and invitations', { exact: true }).click();
        }
        await expect(page.getByText('No friends or pending requests yet.')).toBeVisible();
        await expect(page.getByRole('combobox', { name: 'Invitation destination' })).toHaveCount(0);
        await page.getByLabel('Friend username').fill(username);
        await page.getByRole('button', { name: 'Send friend request' }).click();
        await expect(page.getByText('Friend request sent')).toBeVisible();
        await guest.getByRole('button', { name: 'Refresh friends' }).click();
        await guest.getByRole('button', { name: 'Accept request' }).click();
        await expect(guest.getByRole('button', { name: 'Remove friend' })).toBeVisible();

        await page.getByRole('button', { name: 'Refresh friends' }).click();
        await page.getByRole('button', { name: 'Invite ' + username + ' to party' }).click();
        await expect(page.getByRole('button', { name: 'Invite to destination' })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Revoke party invitation' })).toBeVisible();
        await guest.getByRole('button', { name: 'Refresh party' }).click();
        await guest.getByRole('button', { name: 'Accept party invitation' }).click();
        await expect(guest.getByRole('region', { name: 'Party', exact: true }).getByRole('listitem')).toHaveCount(2);
    }
    finally {
        await guest.close();
    }
});
