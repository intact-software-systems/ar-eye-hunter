import { expect } from '@playwright/test';

import type * as NightMarket from '../../src/night-market/night-market.ts';
import type * as Waypoints from '../../src/waypoints/waypoints.ts';
import { reconnectWithReport } from '../diagnostics/clipboard.ts';
import { test } from '../install/library-test.ts';
import { observeViews } from '../private-views.ts';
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
        const { updates, watch } = observeViews<NightMarket.Position | Waypoints.View>();
        const pages = await startParty(browser, new RegExp(name), { watch });
        const [host, guest] = pages;
        try {
            const goal = guest.getByText(/^Your goal/);
            const personal = market ? '' : await goal.innerText();
            await host.getByRole('button', { name: market ? 'Sell Tea' : /^Forest/ }).click();
            await expect(guest.getByText('Your turn', { exact: true })).toBeVisible();
            await reconnectWithReport(guest);
            if (market) {
                await expect(guest.getByRole('button', { name: 'Sell Tea' })).toBeDisabled();
                await guest.getByRole('button', { name: 'Invest in Tea' }).click();
            }
            else {
                await expect(goal).toHaveText(personal);
                await guest.getByRole('button', { name: /^Quarry/ }).click();
            }
            await expect(host.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveCount(2);
            if (!market) {
                const goals = new Set<number>();
                for (const frames of updates) {
                    const own = new Set<number>();
                    for (const { match } of frames) {
                        if (match && 'goal' in match.position) {
                            expect(match.position).not.toHaveProperty('deal');
                            expect(match.position.goals).toEqual([]);
                            own.add(match.position.goal!);
                        }
                    }
                    expect(own.size).toBe(1);
                    goals.add([...own][0]);
                }
                expect(goals.size).toBe(2);
            }
        }
        finally {
            await Promise.all(pages.map((page) => page.close()));
        }
    });
}
