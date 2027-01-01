import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { startOrientedGame } from './start-oriented-game.ts';

const landscape = { width: 844, height: 390 };
test.use({ hasTouch: true, viewport: { width: 390, height: 844 }, trace: 'off', screenshot: 'off', video: 'off' });

async function uncover(page: Page, player: number) {
    await expect(page.getByRole('status')).toHaveText('Pass to Player ' + player);
    await expect(page.getByRole('group', { name: / board$/, includeHidden: true })).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'Moves', includeHidden: true })).toHaveCount(0);
    // Successive Ready taps at the same coordinates can count as a double tap, which keeps the cover closed.
    await page.getByRole('button', { name: 'Ready · Player ' + player }).press('Enter');
    await expect(page.getByRole('status')).toContainText('Player ' + player + '’s turn');
}

async function keepDealOrder(page: Page) {
    await page.addInitScript(() => {
        const random = crypto.getRandomValues.bind(crypto);
        crypto.getRandomValues = (values) =>
            values instanceof Uint32Array && values.length === 1 ? values.fill(0xffffffff) : random(values);
    });
}

test('Night Market keeps the previous merchant first until Ready and Blue opens day two', async ({ page }) => {
    const face = await startOrientedGame(page, 'Night Market');
    const board = page.getByRole('group', { name: 'Night Market board' });
    const merchants = board.getByText(/^(Red|Blue) · \d+ coins?$/);
    await board.getByLabel('Sell Tea').tap();
    await expect(merchants).toHaveText(['Red · 3 coins', 'Blue · 0 coins']);
    await expect(board.getByLabel('Sell Silk')).toBeDisabled();
    await page.getByRole('button', { name: 'Ready · Player 2' }).tap();
    await expect(merchants).toHaveText(['Blue · 0 coins', 'Red · 3 coins']);
    await expect(board.getByText(/^\d+ crates?$/)).toHaveText(['2 crates', '1 crate']);
    await expect(board.getByRole('row').first().getByRole('columnheader')).toHaveText([
        'Day',
        '1',
        '2',
        '3',
        '4',
        '5',
        '6'
    ]);
    await board.getByLabel('Invest in Silk').press('Enter');
    await page.setViewportSize(landscape);
    await expect(board.getByLabel('Sell Silk')).toHaveText('Sell · 7');
    await face.uncheck();
    await expect(merchants.first()).toHaveText('Red · 3 coins');
    await face.check();
    await expect(merchants.first()).toHaveText('Blue · 0 coins');
    await board.getByLabel('Sell Silk').tap();
    await page.getByRole('button', { name: 'Ready · Player 1' }).tap();
    await expect(merchants).toHaveText(['Red · 3 coins', 'Blue · 7 coins']);
    await expect(page.getByRole('listitem')).toHaveText([
        'Red · Sell Tea',
        'Blue · Invest in Silk',
        'Blue · Sell Silk'
    ]);
});

test('Waypoints keeps each goal and skill with the traveler across handovers', async ({ page }) => {
    await startOrientedGame(page, 'Waypoints');
    await uncover(page, 1);
    const goal = page.getByText(/^Your goal/);
    const redGoal = await goal.innerText();
    await page.getByRole('button', { name: /^Forest/ }).tap();
    await uncover(page, 2);
    await expect(goal).toBeVisible();
    await expect(goal).not.toHaveText(redGoal);
    const scores = page.getByRole('table', { name: 'Journey scores' });
    await expect(scores.getByRole('rowheader')).toHaveText(['Blue', 'Red']);
    await expect(scores.getByRole('cell')).toHaveText(['5', '0', '0', '0', '0', '4', '1', '0', '0', '1']);
    await page.setViewportSize(landscape);
    await page.getByRole('button', { name: /^Quarry · Stone · 1 h/ }).press('Space');
    await uncover(page, 1);
    await expect(goal).toHaveText(redGoal);
    await expect(scores.getByRole('rowheader')).toHaveText(['Red', 'Blue']);
    await expect(scores.getByRole('row', { name: /^Blue/ }).getByRole('cell')).toHaveText(['4', '0', '1', '0', '1']);
    await expect(page.getByRole('listitem')).toHaveText(['Red · Forest', 'Blue · Quarry']);
});

test('Lantern Case separates private notes and keeps a sealed record with Blue', async ({ page }) => {
    await startOrientedGame(page, 'Lantern Case');
    await uncover(page, 1);
    await page.getByRole('button', { name: 'Inspect roster' }).tap();
    await uncover(page, 2);
    const board = page.getByRole('group', { name: 'Lantern Case board' });
    const records = board.getByText(/^(Red|Blue) ·/);
    await expect(records).toHaveText(['Blue · 0 / 6', 'Red · 1 / 6']);
    const notes = page.getByRole('region', { name: 'Private notes' });
    await expect(notes).not.toContainText('Jun →');
    await board.getByRole('button', { name: 'Jun' }).tap();
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await uncover(page, 2);
    await expect(board.getByRole('button', { name: 'Jun', pressed: true })).toBeVisible();
    await page.setViewportSize(landscape);
    await board.getByRole('button', { name: 'Mill' }).press('Space');
    await board.getByRole('button', { name: 'Bell' }).tap();
    await board.getByRole('button', { name: 'Seal conclusion' }).press('Enter');
    await uncover(page, 1);
    await expect(records).toHaveText(['Red · 1 / 6', 'Blue · 0 sealed']);
    await expect(notes).toContainText('Jun →');
    await expect(page.getByRole('listitem')).toHaveText(['Red investigated', 'Blue sealed a conclusion']);
});

test('Word Ferries preserves cargo and chronological deliveries when scores turn', async ({ page }) => {
    await keepDealOrder(page);
    const face = await startOrientedGame(page, 'Word Ferries');
    await uncover(page, 1);
    const word = page.getByRole('textbox', { name: 'Cargo word' });
    await word.fill('arch');
    await word.press('Enter');
    await uncover(page, 2);
    const board = page.getByRole('group', { name: 'Word Ferries board' });
    const scores = board.getByText(/^(Red|Blue) · \d+ pts$/);
    await expect(scores).toHaveText(['Blue · 0 pts', 'Red · 4 pts']);
    const cargo = board.getByRole('group', { name: 'Your cargo' });
    await expect(cargo.getByRole('button')).toHaveText([...'SAILORNT']);
    await cargo.getByRole('button', { name: 'S' }).tap();
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await uncover(page, 2);
    await expect(cargo.getByRole('button', { name: 'S', pressed: true })).toBeDisabled();
    await page.setViewportSize(landscape);
    await face.uncheck();
    await expect(word).toHaveValue('S');
    await face.check();
    await word.press('End');
    await word.pressSequentially('ailor');
    await expect(word).toHaveValue('Sailor');
    await board.getByRole('button', { name: 'Deliver word' }).tap();
    await uncover(page, 1);
    await expect(scores).toHaveText(['Red · 4 pts', 'Blue · 6 pts']);
    await expect(board.getByText('Anchor Bay · Red ARCH · Blue SAILOR')).toBeVisible();
    await expect(word).toHaveValue('');
});

test('Signal Runs commits Blue’s draft in route order after turning the scores', async ({ page }) => {
    await keepDealOrder(page);
    await startOrientedGame(page, 'Signal Runs');
    await uncover(page, 1);
    const board = page.getByRole('group', { name: 'Signal Runs board' });
    for (const name of ['A1', 'A2', 'A3']) {
        await board.getByRole('button', { name, exact: true }).tap();
    }
    const route = board.getByRole('button', { name: 'New route' });
    const commit = board.getByRole('button', { name: 'Commit table' });
    await route.tap();
    await commit.tap();
    await uncover(page, 2);
    const scores = board.getByText(/^(Red|Blue) · \d+ pts/);
    await expect(scores).toHaveText(['Blue · 0 pts · 5 left', 'Red · 6 pts · 2 left']);
    const rack = board.getByRole('group', { name: 'Your rack' });
    await expect(rack.getByRole('button')).toHaveText(['A6', 'A7', 'B1', 'B2', 'B3']);
    for (const name of ['B3', 'B2', 'B1']) {
        await rack.getByRole('button', { name }).press('Space');
    }
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await uncover(page, 2);
    await expect(rack.getByRole('button', { pressed: true })).toHaveText(['B1', 'B2', 'B3']);
    await route.tap();
    await page.setViewportSize(landscape);
    await expect(board.getByRole('button', { name: /^[AB]\d$/ })).toHaveText([
        'A1',
        'A2',
        'A3',
        'B1',
        'B2',
        'B3',
        'A6',
        'A7'
    ]);
    await commit.press('Enter');
    await uncover(page, 1);
    await expect(scores).toHaveText(['Red · 6 pts · 2 left', 'Blue · 6 pts · 2 left']);
    await expect(page.getByRole('listitem')).toHaveText(['Red built · A1A2A3', 'Blue built · A1A2A3 / B1B2B3']);
});
