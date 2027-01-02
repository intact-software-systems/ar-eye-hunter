import { expect, type Page } from '@playwright/test';

import type { View } from '../src/dominoes/dominoes.ts';
import { test } from './install/library-test.ts';
import { reconnect } from './players.ts';
import { observeComputer, observeViews } from './private-views.ts';
import { startParty } from './start-party.ts';

function dominoesMove(page: Page) {
    return page.getByRole('group', { name: 'Dominoes board' }).getByRole('button', { disabled: false }).first();
}

async function playDominoesTurn(page: Page) {
    await dominoesMove(page).press('Enter');
    const left = page.getByRole('button', { name: 'Play left' });
    if (await left.isVisible()) {
        await left.press('Enter');
    }
}

function checkView(view: View) {
    expect(Object.keys(view).sort()).toEqual(
        ['chain', 'hand', 'opponentCount', 'side', 'stockCount', ...(view.result ? ['result'] : [])].sort()
    );
    expect(view.hand.length + view.opponentCount + view.chain.length + view.stockCount).toBe(28);
}

test('Friends play a private draw round through recovery and rotate seats', async ({ browser }) => {
    test.setTimeout(120000);
    const { updates, watch } = observeViews<View>();
    const pages = await startParty(browser, /Dominoes/, { watch });
    const [host, guest] = pages;
    const done = host.getByRole('button', { name: 'Rematch' });
    for (let ply = 1; ply <= 60; ply++) {
        const position = updates[0].at(-1)!.match!.position;
        const page = pages[position.side];
        await playDominoesTurn(page);
        for (const participant of pages) {
            await expect(participant.getByRole('listitem')).toHaveCount(ply);
        }
        if (ply === 1) {
            const hand = updates[1].at(-1)!.match!.position.hand;
            await reconnect(guest);
            await expect(guest.getByText('Your turn', { exact: true })).toBeVisible();
            expect(updates[1].at(-1)!.match!.position.hand).toEqual(hand);
        }
        if (await done.isVisible()) {
            break;
        }
    }
    for (const [index, page] of pages.entries()) {
        for (const update of updates[index]) {
            if (update.match) {
                checkView(update.match.position);
            }
        }
        await expect(page.getByRole('button', { name: /^Tile / })).toHaveCount(
            updates[index].at(-1)!.match!.position.hand.length
        );
        await page.getByRole('button', { name: 'Rematch' }).click();
    }
    await expect(guest.getByText('You · Ruby')).toBeVisible();
    await Promise.all(pages.map((page) => page.close()));
});

test('Installed Dominoes gives the offline computer only its hand and public information', async ({ installedPhone: page }) => {
    test.setTimeout(120000);
    await observeComputer(page);
    await page.context().setOffline(true);
    await page.reload();
    await page.getByRole('button', { name: /Dominoes/ }).click();
    await page.getByRole('button', { name: 'Ivory' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    const done = page.getByRole('button', { name: 'Rematch' });
    await expect(dominoesMove(page)).toBeVisible();
    const request = JSON.parse((await page.locator('body').getAttribute('data-computer'))!);
    checkView(request.position);
    expect(request.position.hand).toHaveLength(7);
    for (let step = 0; step < 100; step++) {
        await expect(done.or(dominoesMove(page))).toBeVisible();
        if (await done.isVisible()) {
            break;
        }
        await playDominoesTurn(page);
    }
    const chain = page.getByRole('group', { name: 'Chain' });
    const tiles = chain.getByRole('img');
    expect.soft((await tiles.first().boundingBox())!.width).toBeGreaterThan(40);
    const first = await tiles.first().getAttribute('aria-label');
    const last = await tiles.last().getAttribute('aria-label');
    await expect(chain.locator('span').filter({ hasText: /Left|Right/ })).toHaveText([
        'Left · ' + first![0],
        'Right · ' + last!.at(-1)
    ]);
    await done.click();
    await expect(page.getByText('You · Ruby')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
