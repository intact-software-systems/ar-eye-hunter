import { expect, test } from '@playwright/test';

import {
    copyInvitation,
    join,
    openInvitation,
    takeSeat
} from '../guest-lobby.ts';
import { pairDisplay } from '../pair-display.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

test('Signal Runs shows public draws and the timeout result on the paired TV', async ({ page: host, browser }) => {
    test.setTimeout(180000);
    await host.goto('/');
    await host.getByRole('button', { name: 'Host Game Night' }).click();
    await host.getByLabel('Display name').fill('Alex');
    await host.getByRole('combobox', { name: 'Game', exact: true }).selectOption('signal-runs');
    await host.getByRole('checkbox', { name: '30 seconds per turn' }).check();
    await host.getByRole('button', { name: /^Create/ }).click();
    const guest = await browser.newPage({ viewport: { width: 320, height: 680 } });
    await openInvitation(guest, await copyInvitation(host));
    await expect(guest.getByText(/Join the Signal Runs evening started by Alex.*30 seconds/)).toBeVisible();
    await join(guest, 'Bea');
    const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await pairDisplay(tv, host);
    await takeSeat(host);
    await expect(host.getByText('Waiting for opponent')).toBeVisible();
    await takeSeat(guest);
    await expect(host.getByText('Your turn')).toBeVisible();
    await expect(tv.getByText(/\d+s to move/)).toBeVisible();
    await host.getByRole('button', { name: 'Draw tile' }).click();
    await expect(guest.getByText('Your turn')).toBeVisible();
    await expect(tv.getByText('Red drew a tile')).toBeInViewport();
    await expect(tv.getByRole('group', { name: 'Your rack' })).toHaveCount(0);
    await guest.getByRole('button', { name: 'Draw tile' }).click();
    await expect(host.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveText([
        'Red drew a tile',
        'Blue drew a tile'
    ]);
    await expect(tv.getByText('Blue won')).toBeVisible({ timeout: 45000 });
    await expect(tv.getByText('Time expired')).toBeInViewport({ timeout: 5000 });
    await Promise.all([guest.close(), tv.close()]);
});
