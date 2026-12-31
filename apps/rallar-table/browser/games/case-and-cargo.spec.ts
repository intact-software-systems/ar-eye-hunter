import { expect, type Page } from '@playwright/test';

import type * as LanternCase from '../../src/lantern-case/lantern-case.ts';
import { findTiles } from '../../src/word-ferries/ports.ts';
import type * as WordFerries from '../../src/word-ferries/word-ferries.ts';
import { checkFriendReport, reconnectWithReport } from '../diagnostics/clipboard.ts';
import { test } from '../install/library-test.ts';
import { observeViews } from '../private-views.ts';
import { startParty } from '../start-party.ts';

test.use({ trace: 'off', screenshot: 'off', video: 'off', hasTouch: true });

async function seal(page: Page) {
    const button = page.getByRole('button', { name: 'Seal conclusion' });
    await expect(button).toBeDisabled();
    for (const name of ['Jun', 'Mill', 'Bell']) {
        await page.getByRole('button', { name, exact: true }).click();
    }
    await button.click();
}

async function loadCargo(page: Page) {
    const rack = page.getByRole('group', { name: 'Your cargo' }).getByRole('button');
    await expect(rack).toHaveCount(8);
    const letters = (await rack.allTextContents()).join('');
    await page.getByText('Word list', { exact: true }).click();
    const list = await page.getByText('6 letters', { exact: true }).locator('..').innerText();
    const word = list.match(/[A-Z]{6}/g)?.find((word) => !findTiles(letters, word).includes(-1));
    if (!word) {
        throw new Error('Expected a six-letter word for this cargo');
    }
    await page.getByRole('textbox', { name: 'Cargo word' }).fill('  ' + word.toLowerCase() + ' ');
    await expect(page.getByText('Ready · +6 points')).toBeVisible();
    await page.getByRole('button', { name: 'Deliver word' }).click();
    return word;
}

for (const name of ['Lantern Case', 'Word Ferries']) {
    const detective = name === 'Lantern Case';
    test(name + ' finishes offline against Expert on a narrow phone', async ({ installedPhone: page }) => {
        test.setTimeout(90000);
        await page.context().setOffline(true);
        await page.getByRole('button', { name }).tap();
        if (!detective) {
            await page.getByText('How to play', { exact: true }).tap();
            await page.getByText('Word list', { exact: true }).tap();
            await expect(page.getByText('6 letters', { exact: true })).toBeVisible();
            await page.getByText('How to play', { exact: true }).tap();
        }
        await page.getByRole('button', { name: 'Expert' }).tap();
        await page.getByRole('button', { name: /Start game/ }).tap();
        await expect(page.getByText('Your turn', { exact: true })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
        if (detective) {
            await page.getByRole('button', { name: 'Inspect roster' }).tap();
            await expect(page.getByRole('region', { name: 'Private notes' })).toContainText('Jun →');
            await seal(page);
            await expect(page.getByText('Case closed')).toBeVisible();
            await expect(page.getByRole('region', { name: 'Private notes' })).toHaveCount(0);
        }
        else {
            for (let crossing = 1; crossing <= 6; crossing++) {
                await loadCargo(page);
                await expect(page.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveCount(2 * crossing);
            }
            await expect(page.getByRole('status')).toContainText('Draw');
            await expect(page.getByRole('status')).toContainText('36 points');
        }
        await page.reload();
        await page.getByRole('region', { name: 'Play again' }).getByRole('link', { name }).click();
        await expect(page.getByRole('button', { name: 'Expert', pressed: true })).toBeVisible();
    });

    test(name + ' restores private information to its owner on Friend reconnect', async ({ browser }) => {
        test.setTimeout(120000);
        const { updates, watch } = observeViews<LanternCase.View | WordFerries.View>();
        const pages = await startParty(browser, new RegExp(name), { watch });
        const [host, guest] = pages;
        try {
            if (detective) {
                await host.getByRole('button', { name: 'Inspect roster' }).click();
                await guest.getByRole('button', { name: 'Inspect witness' }).click();
                await expect(host.getByText('Your turn', { exact: true })).toBeVisible();
                const notes = host.getByRole('region', { name: 'Private notes' });
                const before = await notes.innerText();
                await reconnectWithReport(host);
                await expect(notes).toHaveText(before, { useInnerText: true });
                await expect(notes).not.toContainText('Exclude');
                await expect(guest.getByRole('region', { name: 'Private notes' })).not.toContainText('Jun →');
                await seal(host);
                await expect(guest.getByText('Your turn', { exact: true })).toBeVisible();
                await expect(guest.getByText('Case closed')).toHaveCount(0);
                await seal(guest);
                await expect(host.getByText('Case closed')).toBeVisible();
                await checkFriendReport(host);
            }
            else {
                const cargo = host.getByRole('group', { name: 'Your cargo' });
                const before = await cargo.innerText();
                await reconnectWithReport(host);
                await expect(cargo).toHaveText(before, { useInnerText: true });
                await expect(guest.getByRole('group', { name: 'Your cargo' })).toHaveCount(0);
                const word = await loadCargo(host);
                await expect(guest.getByRole('list', { name: 'Moves' })).toHaveText('Red · ' + word);
                await expect(cargo).toHaveCount(0);
                await guest.getByRole('button', { name: 'Pass crossing' }).click();
                await expect(host.getByRole('list', { name: 'Moves' }).getByRole('listitem')).toHaveCount(2);
            }
            for (const [seat, frames] of updates.entries()) {
                expect(frames.some(({ match }) => match?.revision === 1)).toBe(true);
                for (const { match } of frames) {
                    if (match) {
                        checkProjection(match.position, seat);
                    }
                }
            }
        }
        finally {
            await Promise.all(pages.map((page) => page.close()));
        }
    });
}

function checkProjection(position: LanternCase.View | WordFerries.View, seat: number) {
    expect(position).not.toHaveProperty('deal');
    if ('rack' in position) {
        expect(position.rack).toHaveLength(position.side === seat ? 8 : 0);
        return;
    }
    expect(position).not.toHaveProperty('orders');
    expect(position).not.toHaveProperty('seals');
    expect(position).not.toHaveProperty('inspections');
    if (!position.result) {
        expect(position).not.toHaveProperty('answer');
        expect(position.correct).toEqual([]);
    }
    const own = position.records[seat];
    expect(position.notes.map(({ lead }) => lead)).toEqual(own.count && !own.sealed ? [seat === 0 ? 0 : 3] : []);
}
