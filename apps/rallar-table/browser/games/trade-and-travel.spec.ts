import { expect } from '@playwright/test';

import { test } from '../install/library-test.ts';
import { reconnect } from '../players.ts';
import { startParty } from '../start-party.ts';

test.use({ trace: 'off', screenshot: 'off', video: 'off', hasTouch: true });

for (const name of ['Night Market', 'Waypoints']) {
    const market = name === 'Night Market';
    test(name + ' completes offline and restores the level from Play again', async ({ installedPhone: page }) => {
        test.setTimeout(90000);
        await page.context().setOffline(true);
        await page.getByRole('button', { name }).tap();
        await page.getByRole('button', { name: 'Expert' }).tap();
        await page.getByRole('button', { name: /Start game/ }).tap();
        const moves = page.getByRole('list', { name: 'Moves' }).getByRole('listitem');
        const turns = market ? [3, 4, 7, 8, 11, 12] : [2, 4, 6, 8, 10, 12, 14, 16];
        for (const count of turns) {
            await page.getByRole('button', { name: market ? /^Restock/ : /^Rest at inn/ }).tap();
            await expect(moves).toHaveCount(count);
        }
        await expect(page.getByRole('status')).toContainText(/Draw|You lost|You won/);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
        await page.reload();
        await page.getByRole('region', { name: 'Play again' }).getByRole('link', { name }).click();
        await expect(page.getByRole('button', { name: 'Expert', pressed: true })).toBeVisible();
    });

    test(name + ' resumes a Friend turn without repeating its reward', async ({ browser }) => {
        test.setTimeout(120000);
        const pages = await startParty(browser, new RegExp(name), 2);
        const [host, guest] = pages;
        try {
            const goal = guest.getByText(/^Your goal/);
            const personal = market ? '' : await goal.innerText();
            await host.getByRole('button', { name: market ? 'Sell Tea' : /^Forest/ }).click();
            await expect(guest.getByText('Your turn', { exact: true })).toBeVisible();
            await reconnect(guest);
            await expect(guest.getByText('Your turn', { exact: true })).toBeVisible();
            if (market) {
                await expect(guest.getByRole('button', { name: 'Sell Tea' })).toBeDisabled();
                await guest.getByRole('button', { name: 'Invest in Tea' }).click();
            }
            else {
                await expect(goal).toHaveText(personal);
                await guest.getByRole('button', { name: /^Quarry/ }).click();
            }
            await expect(host.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveCount(2);
        }
        finally {
            await Promise.all(pages.map((page) => page.close()));
        }
    });
}
