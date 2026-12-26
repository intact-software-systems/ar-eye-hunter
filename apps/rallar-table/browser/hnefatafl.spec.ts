import { expect, test } from '@playwright/test';

import { play, reconnect, startTable } from './players.ts';

test('Hnefatafl defenders lose by repetition and take the first move on rematch without WebGL', async ({ page }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route('**/hnefatafl-scene.ts*', (route) => route.abort());
    await page.goto('/');
    await page.getByRole('button', { name: /Hnefatafl/ }).click();
    await page.getByRole('button', { name: 'Defenders' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    const board = page.getByRole('group', { name: 'Hnefatafl board' });
    await expect(board.locator('button i:visible')).toHaveCount(37);
    for (const move of 'f8-g8 g8-h8 h8-i8 i8-j8 e7-d7 d7-e7 e7-d7 d7-e7'.split(' ')) {
        await play(page, move.split('-'));
    }
    await expect(page.getByText('You lost')).toBeVisible();
    await expect(page.getByText('Repeated position')).toBeVisible();
    await page.getByText('Rematch').click();
    await board.getByRole('button', { name: /^a4 / }).press('Enter');
    await board.getByRole('button', { name: /^c4 / }).press('Space');
    await expect(page.getByRole('listitem')).toHaveCount(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
test('Hnefatafl friends see the king escape after reconnect and exchange roles', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await browser.newPage();
    const guest = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await startTable(host, guest, /Hnefatafl/);
    const line = 'b6–b8 d6–d3 a4–c4 e5–c5 c4–a4 e6–e3 a4–c4 f6–b6 c4–a4 b6–b1 a4–c4 b1–a1'.split(' ');
    for (const [i, move] of line.entries()) {
        await play(i % 2 ? guest : host, move.split('–'));
        if (i === 7) {
            await expect(host.getByRole('button', { name: /^b6 king/ })).toBeVisible();
            await reconnect(guest);
            await expect(guest.getByText('Friend’s turn', { exact: true })).toBeVisible();
            await expect(guest.getByRole('button', { name: /^b6 king/ })).toBeVisible();
        }
    }
    await expect(host.getByText('You lost')).toBeVisible();
    await expect(guest.getByText('You won')).toBeVisible();
    for (const page of [host, guest]) {
        await expect(page.getByText('King escaped')).toBeVisible();
        await expect(page.getByRole('listitem')).toHaveText(line);
        await page.getByText('Rematch', { exact: true }).click();
    }
    await play(guest, ['a4', 'b4']);
    await expect(host.getByRole('listitem')).toHaveText(['a4–b4']);
    await host.close();
    await guest.close();
});
