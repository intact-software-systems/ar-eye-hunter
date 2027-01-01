import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { chineseCheckers, type Position } from '../../src/chinese-checkers/chinese-checkers.ts';
import { chooseTurn } from '../../src/chinese-checkers/choose-turn.ts';
import { holes } from '../../src/chinese-checkers/star.ts';
import { reconnect } from '../players.ts';
import { startParty } from '../start-party.ts';

async function move(page: Page, position: Position) {
    const action = chooseTurn(position, 'Hard', 0.5)!;
    await page.getByRole('button', { name: 'Select ' + holes[action.from].label, exact: true }).press('Enter');
    await page.getByRole('button', { name: 'Move to ' + holes[action.to].label, exact: true }).press('Enter');
    return action;
}

test('Six Chinese Checkers seats retain camps through reconnect', async ({ browser }) => {
    test.setTimeout(100000);
    const pages = await startParty(browser, /Chinese Checkers/, 6);
    const rules = chineseCheckers.rules(6);
    let position = rules.initial();
    for (const [index, page] of pages.entries()) {
        await expect(page.getByText('You · ' + chineseCheckers.colours(6)[index])).toBeVisible();
        position = rules.apply(position, await move(page, position)).right!;
        await expect(pages[0].getByRole('listitem')).toHaveCount(index + 1);
        if (index === 0) {
            await reconnect(pages[1]);
            await expect(pages[1].getByText('Your turn', { exact: true })).toBeVisible();
            await expect(pages[1].getByRole('listitem')).toHaveText(await page.getByRole('listitem').allTextContents());
        }
    }
    await pages[0].getByRole('button', { name: 'Resign' }).click();
    await pages[0].getByRole('button', { name: 'Confirm resignation' }).click();
    for (const page of pages) {
        await expect(page.getByRole('button', { name: 'Rematch' })).toBeEnabled();
        await expect(page.getByRole('button', { name: 'Choose another game' })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Game library' })).toBeEnabled();
    }
    await Promise.all(pages.map((page) => page.close()));
});

test('Chinese Checkers friends fill a goal camp and switch sides', async ({ browser }) => {
    test.setTimeout(160000);
    const pages = await startParty(browser, /Chinese Checkers/, 2);
    const rules = chineseCheckers.rules(2);
    let position = rules.initial();
    for (let ply = 0; ply < 300 && !position.result; ply++) {
        const action = await move(pages[position.side], position);
        position = rules.apply(position, action).right!;
    }
    for (const page of pages) {
        await page.getByRole('button', { name: 'Rematch' }).click();
    }
    await expect(pages[0].getByText('You · Ocean')).toBeVisible();
    await Promise.all(pages.map((page) => page.close()));
});

test('Chinese Checkers against a worker on mobile', async ({ page }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.getByRole('button', { name: /Chinese Checkers/ }).click();
    await page.getByRole('button', { name: 'Hard' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    const done = page.getByRole('button', { name: 'Rematch' });
    const source = page.getByRole('button', { name: /^Select / }).first();
    for (let ply = 0; ply < 240; ply++) {
        await expect(done.or(source)).toBeVisible();
        if (await done.isVisible()) {
            break;
        }
        await source.press('Enter');
        await page.getByRole('button', { name: /^Move to / }).first().press('Enter');
    }
    await page.getByRole('button', { name: 'Rematch' }).click();
    await expect(page.getByText('You · Ocean')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
