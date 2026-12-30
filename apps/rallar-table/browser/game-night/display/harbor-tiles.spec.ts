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

test('Harbor Tiles sends only the committed placement to the second phone and timed TV', async ({ page: host, browser }) => {
    test.setTimeout(180000);
    await host.goto('/');
    await host.getByRole('button', { name: 'Host Game Night' }).click();
    await host.getByLabel('Display name').fill('Alex');
    await host.getByRole('combobox', { name: 'Game', exact: true }).selectOption('harbor-tiles');
    await host.getByRole('checkbox', { name: '30 seconds per turn' }).check();
    await host.getByRole('button', { name: /^Create/ }).click();
    const guest = await browser.newPage({ viewport: { width: 320, height: 680 } });
    await openInvitation(guest, await copyInvitation(host));
    await expect(guest.getByText(/Join the Harbor Tiles evening started by Alex.*30 seconds/)).toBeVisible();
    await join(guest, 'Bea');
    const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await pairDisplay(tv, host);
    await takeSeat(host);
    await expect(host.getByText('Waiting for opponent')).toBeVisible();
    await takeSeat(guest);
    await expect(host.getByText('Your turn')).toBeVisible();
    await expect(tv.getByText(/\d+s to move/)).toBeVisible();
    await host.getByRole('button', { name: /^B1 available/ }).click();
    await expect(guest.getByText('No moves yet')).toBeVisible();
    await host.getByRole('button', { name: /Place Pier/ }).click();
    await expect(guest.getByText('Your turn')).toBeVisible();
    await expect(guest.getByRole('timer', { name: 'Turn clock' })).toBeVisible();
    await expect(tv.getByText('Red · Pier 0° B1')).toBeInViewport({ ratio: 1 });
    await expect(tv.getByRole('group', { name: 'Harbor Tiles board' })).toBeInViewport({ ratio: 1 });
    await guest.getByRole('button', { name: /^D7 available/ }).click();
    await guest.getByRole('button', { name: /Place Pier/ }).click();
    await expect(host.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveText([
        'Red · Pier 0° B1',
        'Blue · Pier 0° D7'
    ]);
    await Promise.all([guest.close(), tv.close()]);
});
