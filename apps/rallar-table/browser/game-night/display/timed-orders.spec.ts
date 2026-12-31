import { expect, test } from '@playwright/test';

import { placeMask } from '../../games/memory/place-mask.ts';
import { copyInvitation, join, openInvitation, takeSeat } from '../guest-lobby.ts';
import { pairDisplay } from '../pair-display.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(
    process.env.TABLE_GAME_NIGHT_API === 'false' || process.env.VITE_TABLE_CLOCK === 'false',
    'Requires timed guest events'
);

for (const title of ['Festival Faces', 'Ridge Lines']) {
    test(title + ' shows the accepted turn on two phones and a paired TV', async ({ page: host, browser }) => {
        test.setTimeout(120000);
        await host.goto('/');
        await host.getByRole('button', { name: 'Host Game Night' }).click();
        await host.getByLabel('Display name').fill('Alex');
        await host.getByRole('combobox', { name: 'Game', exact: true }).selectOption({ label: title });
        await host.getByLabel('30 seconds per turn').check();
        await host.getByRole('button', { name: /^Create/ }).click();
        const guest = await browser.newPage({ viewport: { width: 320, height: 700 } });
        const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
        try {
            await openInvitation(guest, await copyInvitation(host));
            await expect(guest.getByText(/30 seconds/)).toBeVisible();
            await join(guest, 'Bea');
            await pairDisplay(tv, host);
            await takeSeat(host);
            await expect(host.getByText('Waiting for opponent')).toBeVisible();
            await takeSeat(guest);
            await expect(host.getByText('Your turn')).toBeVisible();
            await expect(tv.getByText(/\d+s to move/)).toBeVisible();
            if (title === 'Festival Faces') {
                await host.getByRole('button', { name: 'Hide mask' }).click();
                await expect(tv.getByText('Red hid the mask')).toBeVisible();
                await placeMask(host);
                await expect(guest.getByRole('group', { name: 'Mask preview' })).toBeVisible();
                await expect(tv.getByRole('group', { name: 'Mask preview' })).toHaveCount(0);
            }
            else {
                await host.getByRole('button', { name: /^Pine pass/ }).first().click();
                await host.getByRole('button', { name: 'Send order' }).click();
                await expect(tv.getByText(/Red · Pine pass/)).toBeVisible();
            }
            await expect(guest.getByText('Your turn')).toBeVisible();
            await expect(tv.getByText('Blue to move')).toBeVisible();
            await expect(host.getByText('Opponent’s turn')).toBeVisible();
        }
        finally {
            await Promise.all([guest.close(), tv.close()]);
        }
    });
}
