import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { reconnect } from '../players.ts';
import { startParty } from '../start-party.ts';

test.use({ trace: 'off', screenshot: 'off', video: 'off', hasTouch: true });
test('Signal Runs previews and undoes on a narrow keyboard or touch board and runs offline', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Signal Runs' }).tap();
    await page.getByText('How to play').click();
    await expect(page.getByText(/Junction/)).toBeVisible();
    await page.getByRole('button', { name: '4 players' }).tap();
    await page.getByRole('button', { name: 'Expert' }).tap();
    // None of the Expert seats can empty its rack on the first turn with this deal.
    await controlLocalDeal(page, Math.floor(0.48 * 2 ** 32));
    await page.getByRole('button', { name: /Start game/ }).tap();
    const rack = page.getByRole('group', { name: 'Your rack' });
    await expect(rack.getByRole('button')).toHaveCount(5);
    await rack.getByRole('button').first().press('Space');
    await page.getByRole('button', { name: 'New route' }).tap();
    await expect(page.getByRole('button', { name: 'Commit table' })).toBeDisabled();
    await page.getByRole('button', { name: 'Undo' }).press('Enter');
    await expect(rack.getByRole('button')).toHaveCount(5);
    await expect(page.getByText('No moves yet')).toBeVisible();
    await page.context().setOffline(true);
    await page.getByRole('button', { name: 'Draw tile' }).tap();
    await expect(page.getByRole('listitem')).toHaveCount(4);
    await expect(rack.getByRole('button')).toHaveCount(6);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.context().setOffline(false);
    await page.reload();
    await page.getByRole('region', { name: 'Play again' }).getByRole('link', { name: 'Signal Runs' }).click();
    await expect(page.getByRole('button', { name: 'Expert', pressed: true })).toBeVisible();
});
test('Signal Runs hides on handover, visibility loss and rotating rematch', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Signal Runs' }).click();
    await page.getByRole('button', { name: 'Same Screen' }).click();
    await page.getByLabel(/Player 1 · Red/).fill('Ada');
    await page.getByLabel(/Player 2 · Blue/).fill('Bea');
    await page.getByRole('button', { name: /Start game/ }).click();
    const rack = page.getByRole('group', { name: 'Your rack' });
    await expect(rack).toHaveCount(0);
    await page.getByRole('button', { name: 'Ready · Ada' }).click();
    await expect(rack).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await expect(rack).toHaveCount(0);
    await page.getByRole('button', { name: 'Ready · Ada' }).click();
    await page.getByRole('button', { name: 'Draw tile' }).click();
    await expect(rack).toHaveCount(0);
    await page.getByRole('button', { name: 'Ready · Bea' }).click();
    await page.getByRole('button', { name: 'Resign' }).click();
    await page.getByRole('button', { name: 'Confirm resignation' }).click();
    await page.getByRole('button', { name: 'Rematch' }).click();
    await expect(page.getByRole('button', { name: 'Ready · Bea' })).toBeVisible();
    await expect(rack).toHaveCount(0);
});
test('Signal Runs restores personal Friend racks and supports a unanimous switch', async ({ browser }) => {
    test.setTimeout(180000);
    const pages = await startParty(browser, /Signal Runs/, 2);
    const [host, guest] = pages;
    try {
        const rack = guest.getByRole('group', { name: 'Your rack' });
        await expect(rack.getByRole('button')).toHaveCount(5);
        await host.getByRole('button', { name: 'Draw tile' }).click();
        await expect(guest.getByRole('listitem')).toHaveText('Red drew a tile');
        await reconnect(guest);
        await expect(rack.getByRole('button')).toHaveCount(5);
        await guest.getByRole('button', { name: 'Resign' }).click();
        await guest.getByRole('button', { name: 'Confirm resignation' }).click();
        await host.getByRole('button', { name: 'Choose another game' }).click();
        await host.getByRole('button', { name: 'Suggest Sugoroku' }).click();
        await guest.getByRole('button', { name: 'Play Sugoroku' }).click();
        for (const page of pages) {
            await expect(page.getByRole('heading', { name: 'Sugoroku' })).toBeVisible();
        }
    }
    finally {
        await Promise.all(pages.map((page) => page.close()));
    }
});

test('Signal Runs commits a whole route from a magnified rack', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Signal Runs' }).click();
    await page.getByRole('button', { name: 'Same Screen' }).click();
    // Keep this local deal in inventory order so the opening rack contains a run.
    await controlLocalDeal(page, 0xffffffff);
    await page.getByRole('button', { name: /Start game/ }).click();
    await page.getByRole('button', { name: /Ready · Player 1/ }).click();
    const tile = page.getByRole('button', { name: 'A1', exact: true });
    const width = (await tile.boundingBox())!.width;
    await page.getByRole('button', { name: 'Zoom in' }).tap();
    expect((await tile.boundingBox())!.width).toBeGreaterThan(width);
    for (const name of ['A1', 'A2', 'A3', 'A4']) {
        await page.getByRole('button', { name, exact: true }).tap();
    }
    await page.getByRole('button', { name: 'New route' }).tap();
    await expect(page.getByText('Ready · +13 points')).toBeVisible();
    await page.getByRole('button', { name: 'Commit table' }).tap();
    await expect(page.getByRole('group', { name: 'Your rack' })).toHaveCount(0);
    await page.getByRole('button', { name: /Ready · Player 2/ }).click();
    await expect(page.getByRole('listitem')).toHaveText('Red built · A1A2A3A4');
    await expect(page.getByText(/Red · 13 pts/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

async function controlLocalDeal(page: Page, draw: number) {
    await page.evaluate((value) => {
        const source = crypto.getRandomValues.bind(crypto);
        crypto.getRandomValues = (array) => {
            if (array instanceof Uint32Array && array.length === 1) {
                array[0] = value;
                return array;
            }
            return source(array);
        };
    }, draw);
}
