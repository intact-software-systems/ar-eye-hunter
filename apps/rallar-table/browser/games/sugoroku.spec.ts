import { expect, test } from '@playwright/test';

import { reconnect } from '../players.ts';
import { startParty } from '../start-party.ts';

test('Sugoroku shows the die before choosing and each Expert worker plays both phases offline', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Sugoroku' }).click();
    await page.getByText('How to play').click();
    await expect(page.getByText(/detour/)).toBeVisible();
    await page.getByRole('button', { name: '4 players' }).click();
    await page.getByRole('button', { name: 'Expert' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    const board = page.getByRole('group', { name: 'Sugoroku board' });
    await board.getByRole('button', { name: 'Zoom in' }).click();
    await board.getByRole('button', { name: 'Fit board' }).click();
    await board.getByRole('button', { name: 'Roll die' }).press('Enter');
    await expect(board.getByText(/Red rolled [1-6]/)).toBeVisible();
    await board.getByRole('button', { name: /River →/ }).press('Space');
    await expect(page.getByRole('listitem')).toHaveCount(8);
    await board.getByRole('button', { name: 'Roll die' }).press('Enter');
    await page.context().setOffline(true);
    await board.getByRole('button', { name: /River →/ }).press('Space');
    await expect(page.getByRole('listitem')).toHaveCount(16);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.context().setOffline(false);
    await page.reload();
    await page.getByRole('region', { name: 'Play again' }).getByRole('link', { name: 'Sugoroku' }).click();
    await expect(page.getByRole('button', { name: 'Expert', pressed: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '4 players', pressed: true })).toBeVisible();
});

test('Sugoroku hands over after the route and rotates named players on a rematch', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Sugoroku' }).click();
    await page.getByRole('button', { name: 'Same Screen' }).click();
    await page.getByLabel(/Player 1 · Red/).fill('Ada');
    await page.getByLabel(/Player 2 · Blue/).fill('Bea');
    await page.getByRole('button', { name: 'Pass and play' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    await page.context().setOffline(true);
    await page.getByRole('button', { name: 'Roll die' }).click();
    await expect(page.getByRole('status')).toContainText('Ada’s turn');
    await page.getByRole('button', { name: /Ridge →/ }).click();
    await expect(page.getByRole('status')).toContainText('Pass to Bea');
    await page.getByRole('button', { name: /Ready · Bea/ }).click();
    await page.getByRole('button', { name: 'Resign' }).click();
    await page.getByRole('button', { name: 'Confirm resignation' }).click();
    await page.getByRole('button', { name: 'Rematch' }).click();
    await expect(page.getByRole('status')).toContainText('Bea’s turn');
    await expect(page.getByText('No moves yet')).toBeVisible();
});

test('Sugoroku Friend keeps the route choices on reconnection and switches games by vote', async ({ browser }) => {
    test.setTimeout(180000);
    const pages = await startParty(browser, /Sugoroku/, 2);
    const [host, guest] = pages;
    try {
        await host.getByRole('button', { name: 'Roll die' }).click();
        const choice = host.getByRole('button', { name: /Ridge →/ });
        await expect(choice).toBeEnabled();
        const route = await choice.innerText();
        await expect(guest.getByRole('listitem')).toHaveText(/Red rolled [1-6]/);
        const die = await guest.getByRole('listitem').innerText();
        await reconnect(host);
        await expect(choice).toHaveText(route);
        await expect(host.getByRole('listitem')).toHaveText(die);
        await choice.click();
        await expect(guest.getByRole('listitem')).toHaveText([die, 'Red took ' + route]);
        await guest.getByRole('button', { name: 'Resign' }).click();
        await guest.getByRole('button', { name: 'Confirm resignation' }).click();
        await host.getByRole('button', { name: 'Choose another game' }).click();
        await host.getByRole('button', { name: 'Suggest Stigespill Classic' }).click();
        await guest.getByRole('button', { name: 'Play Stigespill Classic' }).click();
        for (const page of pages) {
            await expect(page.getByRole('heading', { name: 'Stigespill Classic' })).toBeVisible();
        }
    }
    finally {
        await Promise.all(pages.map((page) => page.close()));
    }
});
