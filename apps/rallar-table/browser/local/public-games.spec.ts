import {
    expect,
    test,
    type Page
} from '@playwright/test';

const games = ['Nine Men’s Morris', 'Backgammon', 'Mancala', 'Reversi', 'Hex', 'Hnefatafl', 'Shogi', 'Xiangqi'];
const rotating = new Set(['Backgammon', 'Mancala', 'Shogi', 'Xiangqi']);

for (const game of games) {
    for (const layout of ['Tabletop', 'Couch', 'Pass and play']) {
        test(game + ' shares two seats in ' + layout, async ({ page }) => {
            await page.route((url) => url.pathname.startsWith('/api/'), (route) => route.abort());
            await page.routeWebSocket(/.*/, () => {});
            await page.goto('/');
            await page.getByRole('button', { name: new RegExp(game) }).click();
            await page.getByRole('button', { name: 'Same Screen', exact: true }).click();
            if (game === 'Backgammon') {
                await expect(page.getByText(/Player 1 starts/)).toHaveCount(0);
            }
            const passing = layout === 'Pass and play';
            if (layout !== 'Tabletop') {
                await page.getByRole('button', { name: layout }).click();
            }
            if (passing && rotating.has(game)) {
                await page.getByLabel('Face the active player').check();
            }
            await page.getByRole('button', { name: /Start game/ }).click();
            const status = page.getByRole('status');
            await expect(status).toContainText(/Player [12]’s turn/);
            const first = (await status.innerText()).includes('Player 1') ? 1 : 2;
            const next = 'Player ' + (3 - first);
            const ready = page.getByRole('button', { name: /Ready/ });
            await playOpening(page, game);
            if (passing) {
                await expect(ready).toContainText(next);
                await ready.click();
            }
            await expect(ready).toHaveCount(0);
            await expect(status).toContainText(next + '’s turn');
            await playReply(page, game, passing);
        });
    }
}

async function playOpening(page: Page, game: string) {
    const available = page.getByRole('button', { name: /available$/ }).first();
    const couch = page.getByRole('button', { name: 'Couch' });
    if (game === 'Backgammon') {
        await available.click();
        await expect(couch).toBeDisabled();
        await available.click();
        await expect(couch).toBeDisabled();
        await available.click();
        await available.click();
    }
    else if (game === 'Mancala') {
        await page.getByRole('button', { name: /^Pit 3,/ }).click();
        await expect(page.getByRole('status')).toContainText('Player 1’s turn');
        await page.getByRole('button', { name: /^Pit 1,/ }).click();
    }
    else if (game === 'Hex') {
        await page.getByRole('button', { name: /^B3 / }).click();
    }
    else if (game === 'Nine Men’s Morris') {
        await page.getByRole('button', { name: /^a7 / }).click();
    }
    else if (game === 'Reversi') {
        await page.getByRole('button', { name: /^d3 / }).click();
    }
    else {
        const [from, to] = game === 'Hnefatafl' ? ['d11', 'd10'] : game === 'Shogi' ? ['7g', '7f'] : ['a3', 'a4'];
        await page.getByRole('button', { name: new RegExp('^' + from + ' ') }).click();
        await expect(couch).toBeDisabled();
        await page.getByRole('button', { name: new RegExp('^' + to + ' ') }).click();
    }
    await expect(couch).toBeEnabled();
}

async function playReply(page: Page, game: string, passing: boolean) {
    const board = page.getByRole('group', { name: game + ' board' });
    const first = board.getByRole('button').first();
    if (game === 'Xiangqi') {
        await expect(first).toHaveAccessibleName(passing ? /^i0 / : /^a9 /);
        await board.getByRole('button', { name: /^a6 / }).click();
        await board.getByRole('button', { name: /^a5 / }).click();
    }
    if (game === 'Shogi') {
        await expect(first).toHaveAccessibleName(passing ? /^1i / : /^9a /);
        await board.getByRole('button', { name: /^7c / }).click();
        await board.getByRole('button', { name: /^7d / }).click();
    }
    if (game === 'Mancala') {
        await expect(first).toHaveAccessibleName(passing ? /^Pit 6,/ : /^Pit 12,/);
        await expect(page.getByText(passing ? /Sow right/ : /Sow left/)).toBeVisible();
        await board.getByRole('button', { name: /^Pit 7,/ }).click();
    }
    if (game === 'Hex') {
        await page.getByRole('button', { name: 'Swap opening' }).click();
        await expect(board.getByRole('button', { name: /^C2 Blue/ })).toBeVisible();
        await expect(page.getByText('Player 1 · Red')).toBeVisible();
    }
    if (game === 'Hnefatafl') {
        await expect(page.getByText('Player 2 · Defenders')).toBeVisible();
        await board.getByRole('button', { name: /^f8 defender/ }).click();
        await board.getByRole('button', { name: /^f9 / }).click();
    }
    if (game === 'Reversi' || game === 'Nine Men’s Morris') {
        await finishSequence(page, game, passing);
    }
}

async function finishSequence(page: Page, game: string, passing: boolean) {
    const ready = page.getByRole('button', { name: /Ready/ });
    const reversi = game === 'Reversi';
    const moves = reversi ? ['c3', 'b3', 'b2', 'f5', 'a3', 'a1'] : ['b6', 'd7', 'd6'];
    for (const square of moves) {
        await page.getByRole('button', { name: new RegExp('^' + square + ' ') }).click();
        if (passing) {
            await ready.click();
        }
    }
    if (reversi) {
        await page.getByRole('button', { name: /^c1 / }).click();
        await expect(page.getByText(/Black passes/)).toBeVisible();
        await expect(page.getByRole('status')).toContainText('Player 2’s turn');
        await expect(ready).toHaveCount(0);
    }
    else {
        await page.getByRole('button', { name: /^g7 / }).click();
        await expect(page.getByText(/Remove a stone/)).toBeVisible();
        await expect(page.getByRole('button', { name: 'Couch' })).toBeDisabled();
        await expect(ready).toHaveCount(0);
        await page.getByRole('button', { name: /^b6 / }).click();
        await expect(page.getByRole('button', { name: /^b6 empty/ })).toBeVisible();
    }
}
