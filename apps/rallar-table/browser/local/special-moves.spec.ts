import {
    expect,
    test,
    type Page
} from '@playwright/test';

async function selectSquares(page: Page, ...squares: string[]) {
    for (const square of squares) {
        await page.getByRole('button', { name: new RegExp('^' + square + ' ') }).click();
    }
}

test('Gote promotes and drops the captured bishop facing the active player', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Shogi/ }).click();
    await page.getByRole('button', { name: 'Same Screen', exact: true }).click();
    await page.getByRole('button', { name: 'Pass and play' }).click();
    await page.getByLabel('Face the active player').check();
    await page.getByRole('button', { name: /Start game/ }).click();
    const ready = page.getByRole('button', { name: /Ready/ });
    const board = page.getByRole('group', { name: 'Shogi board' });
    const first = board.getByRole('button').first();
    for (const move of [['7g', '7f'], ['3c', '3d'], ['1g', '1f']]) {
        await selectSquares(page, ...move);
        await ready.click();
    }
    await expect(first).toHaveAccessibleName(/^1i /);
    await selectSquares(page, '2b', '8h');
    await expect(ready).toHaveCount(0);
    await page.getByRole('button', { name: 'Promote', exact: true }).click();
    await expect(ready).toContainText('Player 1');
    await ready.click();
    await expect(first).toHaveAccessibleName(/^9a /);
    await expect(board.getByRole('button', { name: /^8h Gote horse/ })).toBeVisible();
    const drop = page.getByRole('group', { name: 'Gote hand' }).getByRole('button', { name: 'Drop bishop' });
    await expect(drop).toBeDisabled();
    await selectSquares(page, '4i', '5h');
    await ready.click();
    await expect(first).toHaveAccessibleName(/^1i /);
    await drop.click();
    await selectSquares(page, '6h');
    await ready.click();
    await expect(board.getByRole('button', { name: /^6h Gote bishop/ })).toBeVisible();
    await expect(page.getByText('Sente in check')).toBeVisible();
    await expect(drop).toHaveCount(0);
    await expect(page.getByRole('listitem')).toHaveText(['7g7f', '3c3d', '1g1f', '2b8h+', '4i5h', 'B*6h']);
});
