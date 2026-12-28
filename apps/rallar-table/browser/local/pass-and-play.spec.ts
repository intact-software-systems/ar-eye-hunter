import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { checkersTitle } from '../players.ts';

async function chooseLocalGame(page: Page, title: RegExp) {
    await page.goto('/');
    await page.getByRole('button', { name: title }).click();
    await page.getByRole('button', { name: 'Same Screen', exact: true }).click();
    await page.getByLabel('Player 1').fill('Ari');
    await page.getByLabel('Player 2').fill('Bea');
    await expect(page.getByText(/Ari starts/)).toBeVisible();
}

test('two people share a narrow phone offline, win and swap colours without a computer', async ({ browser }) => {
    const page = await browser.newPage({ hasTouch: true, viewport: { width: 320, height: 710 } });
    const workers: string[] = [];
    page.on('worker', (worker) => workers.push(worker.url()));
    await chooseLocalGame(page, /Four in a Row/);
    await page.getByRole('button', { name: 'Pass and play' }).click();
    await page.context().setOffline(true);
    await page.getByRole('button', { name: /Start game/ }).tap();
    const status = page.getByRole('status');
    await expect(status).toContainText('Ari’s turn');
    const handoff = page.getByRole('button', { name: /Ready/ });
    for (let move = 0; move < 7; move++) {
        const column = page.getByRole('button', { name: move % 2 ? /^Column 2 / : /^Column 1 / });
        await column.tap();
        if (move < 6) {
            await expect(column).toBeDisabled();
            await expect(handoff).toContainText(move % 2 ? 'Ari' : 'Bea');
            await handoff.tap();
        }
    }
    await expect(status).toContainText('Ari won');
    await expect(page.getByRole('listitem')).toHaveCount(7);
    await page.getByRole('button', { name: 'Rematch' }).tap();
    await expect(status).toContainText('Bea’s turn');
    await expect(page.getByText('Bea · Red')).toBeVisible();
    await expect(page.getByRole('listitem')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    expect(workers).toEqual([]);
    await page.getByRole('button', { name: 'Game library' }).tap();
    await page.getByRole('button', { name: 'Stay' }).tap();
    await expect(status).toContainText('Bea’s turn');
    await page.getByRole('button', { name: 'Game library' }).tap();
    await page.getByRole('button', { name: 'Leave', exact: true }).tap();
    await expect(page.getByRole('button', { name: checkersTitle })).toBeVisible();
    await page.close();
});

test('on a landscape tablet a complete jump stays with the player until the last capture', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await chooseLocalGame(page, checkersTitle);
    await page.getByRole('button', { name: 'Pass and play' }).click();
    await page.getByLabel('Face the active player').check();
    await page.getByRole('button', { name: /Start game/ }).click();
    const board = page.getByRole('group', { name: 'Checkers board' });
    const ready = page.getByRole('button', { name: /Ready/ });
    for (const [from, to] of [['a3', 'b4'], ['b6', 'a5'], ['b2', 'a3'], ['a7', 'b6'], ['b4', 'c5']]) {
        await board.getByRole('button', { name: new RegExp('^' + from + ' ') }).click();
        await board.getByRole('button', { name: new RegExp('^' + to + ' ') }).click();
        await ready.click();
    }
    await expect(board.getByRole('button').first()).toHaveAccessibleName(/^h1 /);
    await board.getByRole('button', { name: /^b6 / }).click();
    await board.getByRole('button', { name: /^d4 / }).click();
    await expect(page.getByRole('button', { name: 'Couch' })).toBeDisabled();
    await expect(ready).toHaveCount(0);
    await expect(page.getByRole('status')).toContainText('Bea’s turn');
    await board.getByRole('button', { name: /^b2 / }).click();
    await expect(page.getByRole('listitem').last()).toHaveText('b6–d4–b2');
    await expect(board.getByRole('button').first()).toHaveAccessibleName(/^h1 /);
    await ready.click();
    await expect(board.getByRole('button').first()).toHaveAccessibleName(/^a8 /);
    await page.getByRole('button', { name: 'Resign', exact: true }).click();
    await page.getByRole('button', { name: 'Confirm resignation' }).click();
    await expect(page.getByRole('status')).toContainText('Bea won');
    await page.getByRole('button', { name: 'Rematch' }).click();
    await expect(page.getByRole('status')).toContainText('Bea’s turn');
    await expect(page.getByText('Ari · Ivory')).toBeVisible();
});

test('names stay readable on a small screen through a drawn round', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await chooseLocalGame(page, /Four in a Row/);
    const first = 'W'.repeat(18);
    await page.getByLabel('Player 1').fill(first);
    await page.getByLabel('Player 2').fill(first.toLowerCase());
    const start = page.getByRole('button', { name: /Start game/ });
    await expect(start).toBeDisabled();
    await page.getByLabel('Player 2').fill('M'.repeat(18));
    await start.click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    const columns = page.getByRole('group', { name: 'Four in a Row board' }).getByRole('button');
    const ready = page.getByRole('button', { name: /Ready/ });
    for (const [index, column] of [...'342213236153665165335610651521020040404424'].entries()) {
        if (index === 1) {
            await page.getByRole('button', { name: 'Couch' }).press('Enter');
        }
        await columns.nth(Number(column)).press('Enter');
    }
    await expect(page.getByRole('status')).toContainText('Draw');
    await expect(ready).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Rematch' })).toBeEnabled();
});

test('Tabletop lets the next player move immediately on a fixed board', async ({ page }) => {
    await chooseLocalGame(page, /Four in a Row/);
    await expect(page.getByRole('button', { name: 'Tabletop' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: /Start game/ }).click();
    const first = page.getByRole('button', { name: /^Column 1 / });
    const before = await first.boundingBox();
    await first.click();
    await expect(page.getByRole('status')).toContainText('Bea’s turn');
    await expect(page.getByRole('button', { name: /Ready/ })).toHaveCount(0);
    expect(await first.boundingBox()).toEqual(before);
    await page.getByRole('button', { name: /^Column 2 / }).click();
    await expect(page.getByRole('listitem')).toHaveCount(2);
});

test('Checkers keeps opposing seats on a landscape tablet, then both face the couch', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await chooseLocalGame(page, checkersTitle);
    await page.getByRole('button', { name: /Start game/ }).click();
    const upper = page.getByText('Bea · Ivory');
    const lower = page.getByText('Ari · Red');
    const board = page.getByRole('group', { name: 'Checkers board' });
    expect((await upper.boundingBox())!.y).toBeLessThan((await board.boundingBox())!.y);
    expect((await lower.boundingBox())!.y).toBeGreaterThan((await board.boundingBox())!.y);
    expect(await upper.evaluate(readOrientation)).toEqual([-1, 0, 0, -1]);
    await board.getByRole('button', { name: /^a3 / }).press('Enter');
    await board.getByRole('button', { name: /^b4 / }).press('Enter');
    await expect(page.getByRole('status')).toContainText('Bea’s turn');
    await expect(board.getByRole('button').first()).toHaveAccessibleName(/^a8 /);
    await page.getByRole('button', { name: 'Couch' }).press('Enter');
    expect(await upper.evaluate(readOrientation)).toEqual([1, 0, 0, 1]);
    await board.getByRole('button', { name: /^b6 / }).press('Enter');
    await board.getByRole('button', { name: /^a5 / }).press('Enter');
    await expect(page.getByRole('listitem').last()).toHaveText('b6–a5');
});

for (
    const { game, title, target } of [
        { game: 'Checkers', title: checkersTitle, target: /^a3 / },
        { game: 'Four in a Row', title: /Four in a Row/, target: /^Column 1 / }
    ]
) {
    test(`${game} keeps playable targets on landscape phones`, async ({ page }) => {
        await chooseLocalGame(page, title);
        await page.getByRole('button', { name: /Start game/ }).click();
        const move = page.getByRole('button', { name: target });
        await expect(move).toBeEnabled();
        for (const viewport of [{ width: 568, height: 320 }, { width: 844, height: 390 }]) {
            await page.setViewportSize(viewport);
            const box = await move.boundingBox();
            expect.soft(box!.width).toBeGreaterThanOrEqual(32);
            expect.soft(box!.height).toBeGreaterThanOrEqual(32);
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
        }
    });
}

function readOrientation(label: Element) {
    const matrix = new DOMMatrix();
    for (let node: Element | null = label; node; node = node.parentElement) {
        const transform = getComputedStyle(node).transform;
        if (transform !== 'none') {
            matrix.preMultiplySelf(new DOMMatrix(transform));
        }
    }
    return [matrix.a, matrix.b, matrix.c, matrix.d];
}
