import { expect, test } from '@playwright/test';

import { play, readBoard, reconnect, startTable } from './players.ts';

test('Chess plays to checkmate without WebGL and swaps board orientation', async ({ page }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route('**/chess-scene.ts*', (route) => route.abort());
    await page.goto('/');
    await page.getByRole('button', { name: /Chess/ }).click();
    await page.getByRole('button', { name: 'Hard' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    const board = page.getByRole('group', { name: 'Chess board' });
    await expect(board.locator('button i:visible')).toHaveCount(32);
    const line = 'f2f3 g2g4 g4g5 g5g6 f3f4 a2a3 a3a4 a4a5 a5a6 b2b3 b3b4 c2c3';
    for (const move of line.split(' ')) {
        await play(page, [move.slice(0, 2), move.slice(2)]);
    }
    await expect(page.getByText('You lost')).toBeVisible();
    await expect(page.getByText('Checkmate', { exact: true })).toBeVisible();
    await page.getByText('Rematch').click();
    await expect(board.getByRole('button').first()).toHaveAccessibleName(/^h1 /);
    await expect(page.getByRole('listitem')).toHaveCount(1);
});

test('Chess friends checkmate, swap and underpromote after reconnect', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await browser.newPage();
    const guest = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await startTable(host, guest, /Chess/);
    await play(host, ['f2', 'f3']);
    await play(guest, ['e7', 'e5']);
    await play(host, ['g2', 'g4']);
    await play(guest, ['d8', 'h4']);
    await expect(host.getByText('You lost')).toBeVisible();
    await expect(guest.getByText('You won')).toBeVisible();
    for (const page of [host, guest]) {
        await expect(page.getByRole('listitem')).toHaveText(['f3', 'e5', 'g4', 'Qh4#']);
        await page.getByText('Rematch', { exact: true }).click();
    }
    const line = 'a2a4 h7h5 a4a5 h5h4 a5a6 h4h3 a6b7 h3g2'.split(' ');
    for (const [index, move] of line.entries()) {
        await play(index % 2 ? host : guest, [move.slice(0, 2), move.slice(2)]);
    }
    await expect(guest.getByRole('listitem')).toHaveCount(8);
    await reconnect(guest);
    await expect(guest.getByText('Your turn', { exact: true })).toBeVisible();
    expect(await readBoard(host, 'Chess board')).toEqual(await readBoard(guest, 'Chess board'));
    await play(guest, ['b7', 'a8']);
    await expect(guest.getByRole('button', { name: /Promote to/ })).toHaveCount(4);
    await expect(host.getByRole('listitem')).toHaveCount(8);
    await guest.getByRole('button', { name: 'Promote to knight' }).press('Enter');
    await expect(host.getByRole('listitem').last()).toHaveText('bxa8=N');
    await expect(host.getByRole('button', { name: /^a8 White knight/ })).toBeVisible();
    await guest.close();
    await host.close();
});

test('resignation while in check clears the check announcement for both players', async ({ browser }) => {
    test.setTimeout(90000);
    const host = await browser.newPage();
    const guest = await browser.newPage();
    await startTable(host, guest, /Chess/);
    await play(host, ['e2', 'e4']);
    await play(guest, ['d7', 'd5']);
    await play(host, ['f1', 'b5']);
    for (const page of [host, guest]) {
        await expect(page.getByText('Black in check')).toBeVisible();
    }
    await guest.getByRole('button', { name: 'Resign', exact: true }).click();
    await guest.getByText('Confirm resignation').click();
    await expect(host.getByText('You won')).toBeVisible();
    await expect(guest.getByText('You lost')).toBeVisible();
    for (const page of [host, guest]) {
        await expect(page.getByText('Black in check')).toHaveCount(0);
    }
    await guest.close();
    await host.close();
});
